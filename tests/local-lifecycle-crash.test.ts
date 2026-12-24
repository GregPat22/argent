import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import {
  readConnection,
  serviceRequest,
  type ServiceConnection,
} from "../src/desktop/service-client.js";
import type { RunView, Workspace } from "../src/domain.js";

type Operation = "create" | "archive" | "restore";
/**
 * `before`: the service dies and this Git command never starts.
 * `outlives`: the service dies first, and Git still finishes on its own.
 */
type Death = "before" | "outlives";

async function until(check: () => boolean, label: string) {
  const end = Date.now() + 10000;
  while (!check()) {
    assert.ok(Date.now() < end, `timed out: ${label}`);
    await delay(20);
  }
}

/** The real local service, over a Git stand-in that can kill it. */
class Fixture {
  readonly root = realpathSync(
    mkdtempSync(join(tmpdir(), "argent-lifecycle-crash-")),
  );
  readonly repo = join(this.root, "repo");
  readonly data = join(this.root, "data");
  private readonly bin = join(this.root, "bin");
  private readonly seen = join(this.root, "seen");
  private readonly settled = join(this.root, "settled");
  private readonly realGit = execFileSync("/bin/sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();
  private service: ChildProcess | undefined;
  private connection: ServiceConnection | undefined;

  constructor() {
    for (const directory of [this.repo, this.bin]) mkdirSync(directory);
    this.git(this.repo, "init", "--quiet", "--initial-branch=main");
    writeFileSync(join(this.repo, "README.md"), "# fixture\n");
    this.git(this.repo, "add", ".");
    this.git(this.repo, "commit", "--quiet", "-m", "initial");
    this.arm();
  }

  git(cwd: string, ...args: string[]): string {
    return execFileSync(
      this.realGit,
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd, encoding: "utf8" },
    ).trim();
  }

  /**
   * Number the service's Git commands from here and, when asked, kill the
   * service at one of them. `set -C` refuses to overwrite, so each number is
   * claimed once, without starting another process.
   */
  arm(at?: { command: number; death: Death }): void {
    rmSync(this.seen, { recursive: true, force: true });
    rmSync(this.settled, { force: true });
    mkdirSync(this.seen);
    writeFileSync(
      join(this.bin, "git"),
      `#!/bin/sh
set -C
n=1
until { printf '%s' "$*" > "${this.seen}/$n"; } 2>/dev/null; do n=$((n+1)); done
if [ "$n" = "${at?.command ?? 0}" ]; then
  kill -9 $PPID
  ${at?.death === "outlives" ? `"${this.realGit}" "$@" >/dev/null 2>&1` : ":"}
  printf '' > "${this.settled}"
  exit 1
fi
exec "${this.realGit}" "$@"
`,
      { mode: 0o755 },
    );
  }

  /** The Git commands the service ran since the last arm, in order. */
  commands(): string[] {
    return readdirSync(this.seen)
      .map(Number)
      .sort((a, b) => a - b)
      .map((n) => readFileSync(join(this.seen, String(n)), "utf8"));
  }

  async start(): Promise<void> {
    const service = spawn(
      process.execPath,
      [
        fileURLToPath(
          new URL("../src/desktop/service-main.js", import.meta.url),
        ),
      ],
      {
        env: {
          ...process.env,
          PATH: `${this.bin}${delimiter}${process.env.PATH ?? ""}`,
          PLATFORM_DATA_DIR: this.data,
        },
        stdio: "ignore",
      },
    );
    this.service = service;
    await until(() => {
      const value = readConnection(this.data);
      if (!value || value.pid !== service.pid) return false;
      this.connection = value;
      return true;
    }, "service started");
  }

  request<T>(route: string, method = "GET", body?: unknown, key?: string) {
    return serviceRequest(
      this.connection!,
      route,
      method,
      body,
      key,
      20000,
    ) as Promise<T>;
  }

  run(operation: Operation, id: string): Promise<Workspace> {
    if (operation === "create")
      return this.request("/workspaces", "POST", {
        source: "local",
        path: this.repo,
      });
    return this.request(
      `/workspaces/${id}/${operation}`,
      "POST",
      operation === "archive" ? { discard: [], reviewIdentity: null } : {},
    );
  }

  /** Run the operation until the armed command kills the service; restart. */
  async crash(operation: Operation, id: string): Promise<void> {
    const service = this.service!;
    const exited = once(service, "exit");
    await assert.rejects(this.run(operation, id), /disconnected/);
    await exited;
    assert.equal(service.signalCode, "SIGKILL");
    await until(() => existsSync(this.settled), "Git settled");
    this.arm();
    await this.start();
  }

  /** What Git and the disk hold, read without the service. */
  disk(workspace: Workspace) {
    const { branch, worktreePath } = workspace.local!;
    return {
      tip: this.git(this.repo, "rev-parse", `refs/heads/${branch}`),
      registered: this.git(this.repo, "worktree", "list", "--porcelain")
        .split("\n")
        .includes(`worktree ${worktreePath}`),
      folder: existsSync(worktreePath),
    };
  }

  async stop(): Promise<void> {
    const service = this.service;
    if (service && service.exitCode === null && service.signalCode === null) {
      const exited = once(service, "exit");
      service.kill("SIGTERM");
      await exited;
    }
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** A workspace with a commit of its own that was never pushed. */
async function worked(f: Fixture): Promise<Workspace> {
  const workspace = await f.run("create", "");
  const { worktreePath } = workspace.local!;
  writeFileSync(join(worktreePath, "README.md"), `${workspace.id}\n`);
  f.git(worktreePath, "commit", "-qam", "unpushed work");
  return workspace;
}

const at = (commands: string[], pattern: RegExp): number => {
  const index = commands.findIndex((command) => pattern.test(command));
  assert.ok(index >= 0, `no Git command matches ${pattern}`);
  return index + 1;
};

for (const operation of ["archive", "restore"] as const) {
  test(
    `the service dying at each stage of ${operation} never repeats it or moves the branch`,
    { timeout: 120000 },
    async () => {
      const f = new Fixture();
      try {
        await f.start();
        // One undisturbed operation gives the order of its Git commands.
        const sample = await worked(f);
        if (operation === "restore") await f.run("archive", sample.id);
        f.arm();
        await f.run(operation, sample.id);
        const commands = f.commands();
        const change = at(
          commands,
          operation === "archive" ? / worktree remove / : / worktree add /,
        );
        const stages: {
          command: number;
          death: Death;
          /** Whether the intent was recorded before the service died. */
          intent: boolean;
          registered: boolean;
        }[] = [
          // Still inspecting: the two commands before the change are its
          // configuration probe and the last read before the intent.
          {
            command: change - 2,
            death: "before",
            intent: false,
            registered: operation === "archive",
          },
          {
            command: change,
            death: "before",
            intent: true,
            registered: operation === "archive",
          },
          {
            command: change,
            death: "outlives",
            intent: true,
            registered: operation === "restore",
          },
          ...(operation === "restore"
            ? (["before", "outlives"] as const).map((death) => ({
                command: at(commands, / reset --hard /),
                death,
                intent: true,
                registered: true,
              }))
            : []),
          // Everything is done except recording the outcome.
          {
            command: commands.length,
            death: "outlives",
            intent: true,
            registered: operation === "restore",
          },
        ];
        for (const { command, death, intent, registered } of stages) {
          const label = `${operation}, ${death}: ${commands[command - 1]}`;
          const workspace = await worked(f);
          const { id } = workspace;
          if (operation === "restore") await f.run("archive", id);
          const before = await f.request<Workspace>(`/workspaces/${id}`);
          const { tip } = f.disk(workspace);

          f.arm({ command, death });
          await f.crash(operation, id);

          const after = await f.request<Workspace>(`/workspaces/${id}`);
          const disk = f.disk(workspace);
          assert.equal(disk.tip, tip, label);
          assert.equal(disk.registered, registered, label);
          if (!intent) {
            // Nothing happened, so the person can simply ask again.
            assert.deepEqual(after, before, label);
            const done = await f.run(operation, id);
            assert.equal(
              done.archiveStatus,
              operation === "archive" ? "archived" : undefined,
              label,
            );
            assert.equal(f.disk(workspace).tip, tip, label);
            continue;
          }
          assert.equal(after.state, "stopped", label);
          assert.equal(
            operation === "archive"
              ? after.archiveStatus
              : after.restoreNeedsAttention && "needs_attention",
            "needs_attention",
            label,
          );
          // Neither a repeated request nor a turn acts on the unknown outcome.
          await assert.rejects(
            f.run(operation, id),
            operation === "archive"
              ? /Archive already requested/
              : /Restore already requested/,
            label,
          );
          await assert.rejects(
            f.request<RunView>(
              "/runs",
              "POST",
              { workspaceId: id, task: "Continue" },
              `after-${id}`,
            ),
            /stopped/,
            label,
          );
          assert.deepEqual(f.disk(workspace), disk, label);
        }
      } finally {
        await f.stop();
      }
    },
  );
}

test(
  "the service dying while it creates a workspace leaves no entry, and the next one adopts nothing",
  { timeout: 60000 },
  async () => {
    const f = new Fixture();
    try {
      await f.start();
      f.arm();
      await f.run("create", "");
      const commands = f.commands();
      const listed = async () =>
        (await f.request<{ items: Workspace[] }>("/workspaces")).items;
      for (const [pattern, death] of [
        [/ branch argent\//, "outlives"],
        [/ worktree add /, "outlives"],
        [/ reset --hard /, "before"],
      ] as const) {
        const command = at(commands, pattern);
        const label = commands[command - 1]!;
        const entries = await listed();
        const branches = () =>
          f
            .git(
              f.repo,
              "for-each-ref",
              "--format=%(refname:short)",
              "refs/heads/argent/",
            )
            .split("\n");
        const known = branches();
        f.arm({ command, death });
        await f.crash("create", "");
        assert.deepEqual(await listed(), entries, label);
        const left = branches().filter((branch) => !known.includes(branch));
        assert.equal(left.length, 1, label);
        const next = await f.run("create", "");
        assert.notEqual(next.local!.branch, left[0], label);
        assert.equal((await listed()).length, entries.length + 1, label);
        // The leftover is a person's to inspect: Argent did not remove it.
        assert.ok(branches().includes(left[0]!), label);
      }
    } finally {
      await f.stop();
    }
  },
);
