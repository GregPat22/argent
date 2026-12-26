import { DomainError, UncertainExecutionError } from "./domain.js";
import { captureProcess } from "./process-group.js";

const SAFE_GIT = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.untrackedCache=false",
  "-c",
  "core.attributesFile=/dev/null",
  "-c",
  "protocol.allow=never",
  "-c",
  "credential.helper=",
  "-c",
  "submodule.recurse=false",
  "-c",
  "diff.submodule=short",
  // Callers reject gitlinks before recording evidence. Never let even a dirty
  // submodule probe start child Git with its own, uninspected filter config.
  "-c",
  "diff.ignoreSubmodules=all",
];
// Git options before the subcommand whose value is the next argument.
const SEPARATE_VALUE = new Set([
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--namespace",
]);
function environment(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_OPTIONAL_LOCKS: "0",
    // Unlike protocol.allow, this allowlist overrides per-protocol repository
    // configuration. Empty means no transport, including lazy promisor fetches.
    GIT_ALLOW_PROTOCOL: "",
    // Newer Git also understands this guard; transport denial covers older Git.
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    LANG: "C",
  };
}

/**
 * A Git command whose output went over the caller's bound. It keeps the
 * generic failure's status and wording, so a caller that does not ask stays
 * unchanged, and lets a caller that does tell "too large" from "failed".
 */
export class GitOutputLimitError extends DomainError {}

/** No shell, hooks, filter commands, credential helpers or network transports. */
export async function git(
  cwd: string,
  args: string[],
  maxBuffer = 1 << 20,
  signal?: AbortSignal,
  timeoutMs?: number,
  privateIndex?: string,
): Promise<Buffer> {
  const options = { cwd, env: environment() };
  if (privateIndex !== undefined) options.env.GIT_INDEX_FILE = privateIndex;
  // Read names, never command values (which can contain private configuration).
  // Per-command overrides also cover included/worktree config. Do not cache:
  // the developer or agent can change configuration between inspections.
  // The probe takes the command's own leading options (such as --git-dir or
  // -c), so it reads the configuration the command will read.
  const leading: string[] = [];
  for (let index = 0; index < args.length && args[index]!.startsWith("-");) {
    const option = args[index++]!;
    leading.push(option);
    if (SEPARATE_VALUE.has(option) && index < args.length)
      leading.push(args[index++]!);
  }
  const configured = await captureProcess(
    "git",
    [
      ...SAFE_GIT,
      ...leading,
      "config",
      "--null",
      "--name-only",
      "--get-regexp",
      // A hook may also be unnamed: hook.command and hook.event.
      "^(filter\\..*\\.(clean|smudge|process|required)|hook\\.(.*\\.)?(command|event|enabled))$",
    ],
    options,
    { signal, allowedExitCodes: [0, 1] },
  ).catch((error: unknown) => {
    if (error instanceof UncertainExecutionError) throw error;
    if (signal?.aborted) signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    throw new DomainError(
      409,
      "Git filter or hook configuration cannot be read safely",
    );
  });
  const names = configured.toString("utf8").split("\0").filter(Boolean);
  // Keys may contain '=' in the subsection: -c key=value cannot represent
  // those keys. Separate environment fields preserve their exact identity.
  if (!Buffer.from(configured.toString("utf8")).equals(configured))
    throw new DomainError(
      409,
      "Git filter or hook configuration cannot be read safely",
    );
  const overrides = new Map<string, string>();
  for (const name of names) {
    if (name.startsWith("filter."))
      overrides.set(name, name.endsWith(".required") ? "false" : "");
    // Newer Git also runs hooks named in configuration, which
    // core.hooksPath does not turn off. Disable each one by name.
    else
      overrides.set(`${name.slice(0, name.lastIndexOf("."))}.enabled`, "false");
  }
  options.env.GIT_CONFIG_COUNT = String(overrides.size);
  [...overrides].forEach(([name, value], index) => {
    options.env[`GIT_CONFIG_KEY_${index}`] = name;
    options.env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  // Unlike diff.ignoreSubmodules, this option also overrides per-submodule
  // ignore=none. Evidence callers reject all gitlinks rather than omit them.
  const commandArgs =
    args[0] === "diff"
      ? ["diff", "--ignore-submodules=all", ...args.slice(1)]
      : args;
  try {
    return await captureProcess("git", [...SAFE_GIT, ...commandArgs], options, {
      signal,
      maxBuffer,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
  } catch (error) {
    if (error instanceof UncertainExecutionError) throw error;
    if (signal?.aborted) signal.throwIfAborted();
    if (error instanceof DomainError) throw error;
    // Named after the command, after any leading option such as
    // --literal-pathspecs.
    const command = args.find((arg) => !arg.startsWith("-")) ?? "command";
    if (error === "process_output_limit")
      throw new GitOutputLimitError(409, `Git ${command} failed`);
    throw new DomainError(409, `Git ${command} failed`);
  }
}

/**
 * The name and email the developer's own Git would record in this folder.
 * Unlike every other command here it reads the developer's Git configuration,
 * because that is where the identity is. It asks for these keys only, and
 * `git config` runs no hook, filter, helper or transport.
 */
export async function developerIdentity(
  cwd: string,
  signal?: AbortSignal,
): Promise<{ name: string | undefined; email: string | undefined }> {
  const { PATH, LANG, GIT_TERMINAL_PROMPT } = environment();
  const output = await captureProcess(
    "git",
    ["config", "--null", "--get-regexp", "^(user|author)\\.(name|email)$"],
    {
      cwd,
      env: {
        PATH,
        LANG,
        GIT_TERMINAL_PROMPT,
        HOME: process.env.HOME,
        // Git also reads git/config in this folder when it is set.
        XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
      },
    },
    { signal, allowedExitCodes: [0, 1], timeoutMs: 5000 },
  ).catch((error: unknown) => {
    if (error instanceof UncertainExecutionError || signal?.aborted)
      throw error;
    return Buffer.alloc(0);
  });
  // Git lists every value it finds and uses the last one.
  const values = new Map(
    output
      .toString("utf8")
      .split("\0")
      .map((entry): [string, string] => {
        const [key = "", ...value] = entry.split("\n");
        return [key, value.join("\n")];
      }),
  );
  return {
    name: values.get("author.name") || values.get("user.name"),
    email: values.get("author.email") || values.get("user.email"),
  };
}

export const STATUS_ARGS = [
  "status",
  "--porcelain=v1",
  "-z",
  "--untracked-files=all",
];

/** Counts `git status --porcelain=v1 -z` records by index and worktree column. */
export function countChanges(status: string): {
  files: number;
  staged: number;
  unstaged: number;
} {
  const count = { files: 0, staged: 0, unstaged: 0 };
  const records = status.split("\0");
  for (let index = 0; index < records.length; index++) {
    const [staged, unstaged] = records[index]!;
    if (staged === undefined) continue;
    count.files++;
    if (staged !== " " && staged !== "?") count.staged++;
    if (unstaged !== " ") count.unstaged++;
    // A rename or copy is followed by its earlier path.
    if (/[RC]/.test(staged + unstaged)) index++;
  }
  return count;
}
