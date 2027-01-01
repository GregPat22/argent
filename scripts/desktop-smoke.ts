import { claudeFixtureInput } from "./harness.js";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  readConnection,
  isServiceAlive,
  serviceRequest,
} from "../src/desktop/service-client.js";

if (process.env.ARGENT_PACKAGED_EXECUTABLE) {
  const contents = resolve(process.env.ARGENT_PACKAGED_EXECUTABLE, "../..");
  // macOS refuses notifications from a bundle whose signature does not cover it.
  const bundle = resolve(contents, "..");
  execFileSync(
    "/usr/bin/codesign",
    ["--verify", "--deep", "--strict", bundle],
    { stdio: "inherit" },
  );
  const signature = spawnSync("/usr/bin/codesign", ["-dv", bundle], {
    encoding: "utf8",
  }).stderr;
  assert.match(signature, /^Identifier=dev\.argent\.desktop$/m);
  const iconSetting = (key: string) =>
    execFileSync(
      "/usr/bin/plutil",
      ["-extract", key, "raw", join(contents, "Info.plist")],
      { encoding: "utf8" },
    ).trim();
  assert.equal(iconSetting("CFBundleIconName"), "Argent");
  const resources = join(contents, "Resources");
  assert.deepEqual(
    readFileSync(join(resources, "Assets.car")),
    readFileSync("ui/macos/Assets.car"),
  );
  const classic = readFileSync(
    join(resources, iconSetting("CFBundleIconFile")),
  );
  assert.equal(classic.toString("ascii", 0, 4), "icns");
}

// Keep independent walkthroughs within the same per-process deadline.
const suites = [
  "welcome",
  "workspace",
  "commands",
  "suggestions",
  "permissions",
] as const;
const selected = process.argv[2];
if (selected && !suites.some((suite) => suite === selected))
  throw new Error("Unknown desktop smoke suite");
for (const suite of suites) {
  if (!selected || suite === selected) await runSuite(suite);
}

async function runSuite(suite: (typeof suites)[number]): Promise<void> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "argent-native-")));
  if (suite === "welcome") {
    const codex = join(directory, ".codex");
    mkdirSync(codex);
    writeFileSync(
      join(codex, "models_cache.json"),
      JSON.stringify({
        fetched_at: new Date().toISOString(),
        models: [
          "gpt-6.3-astra",
          "gpt-6.2-sol",
          "gpt-6.1-terra",
          "gpt-6-luna",
        ].map((slug) => ({
          slug,
          visibility: "list",
          supported_reasoning_levels: [
            "low",
            "medium",
            "high",
            "xhigh",
            "max",
            "ultra",
          ].map((effort) => ({ effort })),
        })),
      }),
    );
    const cache = join(directory, ".claude", "cache", "model-catalog");
    mkdirSync(cache, { recursive: true });
    const models = [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-fable-5-2",
      "claude-haiku-5-5",
    ].map((id) => ({
      id,
      section: "main",
      thinking: {
        effort_options: ["low", "medium", "high", "xhigh", "max"].map((id) => ({
          id,
        })),
      },
    }));
    writeFileSync(
      join(cache, "fixture-cc.json"),
      JSON.stringify({
        version: 2,
        fetchedAt: Date.now(),
        catalog: { surface: "cc", config: { models } },
      }),
    );
  }
  // A throwaway repository and a fake Claude Code CLI for the local-workspace flow.
  const repository = join(directory, "repository");
  mkdirSync(repository);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Argent Smoke",
        "-c",
        "user.email=smoke@example.invalid",
        ...args,
      ],
      { cwd: repository, stdio: "ignore" },
    );
  git("init", "--quiet", "--initial-branch=main");
  writeFileSync(join(repository, "README.md"), "# smoke\n");
  writeFileSync(join(repository, "delete-me.txt"), "to delete\n");
  if (suite === "suggestions") {
    // A dependency-free project keeps real npm checks offline in their checkout.
    const metadata = { name: "argent-smoke", version: "1.0.0" };
    writeFileSync(
      join(repository, ".gitignore"),
      ".npm-cache/\nnode_modules/\n",
    );
    writeFileSync(
      join(repository, "package.json"),
      JSON.stringify({
        ...metadata,
        private: true,
        scripts: { test: "node --test smoke.test.cjs" },
      }),
    );
    writeFileSync(
      join(repository, "package-lock.json"),
      JSON.stringify({
        ...metadata,
        lockfileVersion: 3,
        packages: { "": metadata },
      }),
    );
    writeFileSync(
      join(repository, ".npmrc"),
      "offline=true\naudit=false\nfund=false\nupdate-notifier=false\ncache=.npm-cache\n",
    );
    writeFileSync(
      join(repository, "smoke.test.cjs"),
      `const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
require("node:test")("reads the checked README", () => {
  assert.equal(readFileSync("README.md", "utf8"), "# smoke\\n");
});\n`,
    );
  } else {
    // The roadmap card follows this file at the base (spec 0020, step 5). Its
    // text is untrusted: markup in it must stay literal in the window.
    writeFileSync(
      join(repository, "ROADMAP.md"),
      suite === "workspace"
        ? "# Release plan\n## Navigation\n- [x] Organize the sidebar\n- [x] Keep search available\n- [ ] Review the new workspace menu\n  - [ ] Check keyboard navigation\n  - [ ] Try a narrow window\n## Review and release\n- [ ] Verify the staged changes\n- [ ] Prepare release notes\n"
        : "# Plan\n\n- [x] Set up\n- [ ] Ship <img src=x onerror=window.untrustedRoadmap=true>\n- [ ] Review\n",
    );
    // Harmless commands reviewed and executed through the desktop in fresh checkouts.
    writeFileSync(
      join(repository, "argent.json"),
      JSON.stringify({
        version: 1,
        commands: {
          setup: { argv: ["node", "-e", "process.exit(0)"] },
          run: { argv: ["node", "-e", "console.log('run fixture')"] },
          test: {
            argv: [
              "node",
              "-e",
              "process.exit(0)",
              "<img src=x onerror=window.untrustedCommand=true>",
            ],
          },
        },
      }),
    );
  }
  git("add", "--", ".");
  git("commit", "--quiet", "-m", "initial");
  const reply = [
    "Added notes.txt with the requested text.",
    "",
    "2. Go to this worktree (keep the quotes, because the path has spaces):",
    "   ```sh",
    '   cd "/local/Application Support/Argent Preview/execution/worktrees/12345678-abcd-4321-8444-0123456789ab"',
    "   ```",
    "3. Run `npm run desktop`.",
  ].join("\n");
  const claude = join(directory, "claude");
  writeFileSync(
    claude,
    `#!${process.execPath}
const fs = require("node:fs");
if (process.argv[2] === 'auth' && process.argv[3] === 'status') {
  const signedIn = !fs.existsSync(${JSON.stringify(join(directory, "fixture-signed-out"))});
  console.log(JSON.stringify({authMethod: signedIn ? 'claude.ai' : 'none', loggedIn: signedIn}));
  process.exit(signedIn ? 0 : 1);
}
if (process.argv.includes('--version')) { console.log('2.1.259 (Claude Code)'); process.exit(0); }
${claudeFixtureInput}
readTask((input, lines) => {
  const args = process.argv.slice(2);
  const session = args[args.indexOf("--session-id") + 1 || args.indexOf("--resume") + 1];
  const out = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
  out({ type: "system", subtype: "init", session_id: session, model: "smoke" });
  if (input === "Launch the local preview" || input === "Ask about the preview again") {
    const flag = name => args[args.indexOf(name) + 1];
    if (flag("--permission-mode") !== "acceptEdits" || flag("--permission-prompts") !== "host" ||
        flag("--permission-prompt-tool") !== "stdio" || !args.includes("--allow-dangerously-skip-permissions")) process.exit(4);
    const allow = input === "Launch the local preview";
    const command = "npm run desktop";
    out({ type:"control_request", request_id:"fixture", request:{
      subtype:"can_use_tool", tool_name:"Bash", input:{command},
    }});
    let switched = false;
    lines.on("line", line => {
      const event = JSON.parse(line);
      if (event.type === "control_request" && event.request.subtype === "set_permission_mode") {
        if (!allow || switched || event.request.mode !== "bypassPermissions") process.exit(2);
        switched = true;
        out({type:"control_response", response:{subtype:"success",request_id:event.request_id,response:{mode:"bypassPermissions"}}});
        return;
      }
      if (switched !== allow || event.response.request_id !== "fixture" ||
          event.response.response.behavior !== (allow ? "allow" : "deny") ||
          (allow && event.response.response.updatedInput.command !== command)) process.exit(3);
      out({type:"result", subtype:"success", is_error:false, result:"done"});
    });
    return;
  }
  // A held turn changes nothing and ends when the smoke writes the release file.
  if (input.includes("Hold this turn open")) {
    out({ type:"assistant", message:{content:[{type:"text",text:"I’m checking how the workspace menu behaves when the window is narrow."}]} });
    for (let i=0;i<24;i++) out({type:"assistant", message:{content:[{type:"tool_use",name:"Read",input:{file_path:"notes.txt"}}]}});
    const release = ${JSON.stringify(join(directory, "release-turn"))};
    const wait = setInterval(() => {
      if (!fs.existsSync(release)) return;
      clearInterval(wait);
      fs.unlinkSync(release);
      out({ type: "assistant", message: { content: [{ type: "text", text: "Released." }] } });
      out({ type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 40, result: "done" });
    }, 100);
    return;
  }
  // A failed turn: the CLI reports an error result and exits non-zero.
  if (input.includes("Fail this turn")) {
    out({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 1, duration_ms: 10, result: "fixture failure" });
    process.exit(1);
  }
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: process.cwd() + "/notes.txt" } }] } });
  fs.writeFileSync("notes.txt", input + "\\n");
  out({ type: "assistant", message: { content: [{ type: "text", text: input.includes("Write a short note about this repository") ? ${JSON.stringify(reply)} : "Added notes.txt with the requested text." }] } });
  out({ type: "result", subtype: "success", is_error: false, num_turns: 2, duration_ms: 40, result: "done" });
});
`,
  );
  chmodSync(claude, 0o755);
  const screenshot = resolve(`.context/argent-desktop-${suite}.png`);
  mkdirSync(resolve(".context"), { recursive: true });
  const executable =
    process.env.ARGENT_PACKAGED_EXECUTABLE ??
    (createRequire(import.meta.url)("electron") as string);
  const args = process.env.ARGENT_PACKAGED_EXECUTABLE
    ? []
    : [fileURLToPath(new URL("../src/desktop/main.js", import.meta.url))];
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    ARGENT_DESKTOP_DATA_DIR: directory,
    ARGENT_DESKTOP_SMOKE: "1",
    ARGENT_DESKTOP_SMOKE_SUITE: suite,
    ARGENT_SCREENSHOT_PATH: screenshot,
    ARGENT_DESKTOP_SMOKE_REPOSITORY: repository,
    ARGENT_CLAUDE_PATH: claude,
  };
  delete environment.ELECTRON_RUN_AS_NODE;
  let desktopExited = false;
  let failure: unknown;
  let observedService: ReturnType<typeof readConnection> = null;
  try {
    console.log(JSON.stringify({ suite, stage: "starting" }));
    await new Promise<void>((resolve, reject) => {
      const child = spawn(executable, args, {
        env: environment,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let errors = "";
      let output = "";
      let timedOut = false;
      let exitTimer: ReturnType<typeof setTimeout> | undefined;
      const timeoutError = () =>
        new Error(`Desktop smoke timeout (${suite})\n${errors}\n${output}`);
      // A suite holds real check runs of up to 60 s each (untilCheck in
      // src/desktop/smoke.ts); the commands suite alone took 73 s on CI.
      const timer = setTimeout(() => {
        timedOut = true;
        // Signalling the owned handle is not proof that the app has exited.
        exitTimer = setTimeout(() => reject(timeoutError()), 5000);
        child.kill("SIGKILL");
      }, 180000);
      child.stderr.on("data", (chunk: Buffer) => {
        errors = (errors + chunk.toString()).slice(-10000);
      });
      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
      });
      child.once("error", (error) => {
        if (child.pid === undefined) desktopExited = true;
        clearTimeout(timer);
        clearTimeout(exitTimer);
        reject(error);
      });
      child.once("exit", (code) => {
        desktopExited = true;
        clearTimeout(timer);
        clearTimeout(exitTimer);
        if (timedOut) {
          reject(timeoutError());
          return;
        }
        const report = output
          .split("\n")
          .find((line) => line.startsWith("[ARGENT_SMOKE]"));
        if (code !== 0 || !report)
          reject(
            new Error(
              `Desktop smoke failed (${suite}, ${code})\n${errors}\n${output}`,
            ),
          );
        else {
          try {
            const result = JSON.parse(report.slice("[ARGENT_SMOKE]".length));
            assert.equal(result.passed, true);
            assert.equal(result.suite, suite, "the requested suite completed");
            console.log(JSON.stringify(result));
            resolve();
          } catch (error) {
            reject(error);
          }
        }
      });
    });
    observedService = readConnection(join(directory, "execution"));
    if (!observedService || !(await isServiceAlive(observedService)))
      throw new Error(
        "The execution service did not survive desktop process exit",
      );
    console.log(JSON.stringify({ suite, serviceAliveAfterDesktopExit: true }));
  } catch (error) {
    if (
      process.platform === "darwin" &&
      error instanceof Error &&
      /Desktop smoke (timeout|timed out)/.test(error.message)
    )
      console.error(
        "If the Mac slept, locked or the display turned off, this walkthrough is inconclusive. Rerun with the display on and unlocked.",
      );
    failure = error;
    throw error;
  } finally {
    try {
      const connection =
        readConnection(join(directory, "execution")) ?? observedService;
      // A detached daemon may still be starting when the app fails before its
      // connection record appears. Missing identity cannot prove shutdown.
      if (!connection) throw new Error("Service identity was not observed");
      if (await isServiceAlive(connection))
        await serviceRequest(connection, "/service/stop", "POST", {});
      // Observe the authenticated fixture service's PID, never signal it. If a
      // PID is reused, preserving the fixture is safer than assuming shutdown.
      const serviceRunning = () => {
        try {
          process.kill(connection.pid, 0);
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
          throw error;
        }
      };
      const servicePending = () =>
        readConnection(join(directory, "execution")) !== null ||
        serviceRunning();
      const until = Date.now() + 5000;
      while (servicePending() && Date.now() < until)
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!desktopExited || servicePending())
        throw new Error("App or service exit was not confirmed");
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      throw new Error(
        `Desktop smoke cleanup unconfirmed (${suite}); fixture retained at ${directory}`,
        {
          cause:
            failure === undefined
              ? error
              : new AggregateError([failure, error]),
        },
      );
    }
  }
}
