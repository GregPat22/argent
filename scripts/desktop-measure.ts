// Measures what the desktop's motion costs in the packaged app, following the
// performance budget of spec 0020: DevTools protocol metrics, three runs of
// ten seconds per case, the median reported. A fake Claude Code CLI keeps a
// turn running in a throwaway repository; no real agent, account or network
// is used. Run it after `npm run desktop:package`:
//
//   ARGENT_PACKAGED_EXECUTABLE=release/Argent-darwin-arm64/Argent.app/Contents/MacOS/Argent \
//     node dist/scripts/desktop-measure.js
//
// The window opens at its default size on the main display and must stay
// uncovered while it runs. The report is printed as JSON.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  isServiceAlive,
  readConnection,
  serviceRequest,
  type ServiceConnection,
} from "../src/desktop/service-client.js";

const executable = process.env.ARGENT_PACKAGED_EXECUTABLE;
if (!executable || !existsSync(executable))
  throw new Error("Set ARGENT_PACKAGED_EXECUTABLE to the packaged app binary");
const RUNS = Number(process.env.ARGENT_MEASURE_RUNS ?? 3);
const SECONDS = Number(process.env.ARGENT_MEASURE_SECONDS ?? 10);

const directory = realpathSync(mkdtempSync(join(tmpdir(), "argent-measure-")));
const repository = join(directory, "repository");
mkdirSync(repository);
const git = (...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Argent Measure",
      "-c",
      "user.email=measure@example.invalid",
      ...args,
    ],
    { cwd: repository, stdio: "ignore" },
  );
git("init", "--quiet", "--initial-branch=main");
writeFileSync(join(repository, "README.md"), "# measure\n");
git("add", "--", ".");
git("commit", "--quiet", "-m", "initial");

// A task containing "hold" keeps the turn running until the release file
// exists; any other task finishes at once with one edit.
const release = join(directory, "release-turn");
const claude = join(directory, "claude");
writeFileSync(
  claude,
  `#!${process.execPath}
const fs = require("node:fs");
if (process.argv[2] === "auth" && process.argv[3] === "status") {
  console.log(JSON.stringify({ authMethod: "claude.ai", loggedIn: true }));
  process.exit(0);
}
if (process.argv.includes("--version")) { console.log("2.1.259 (Claude Code)"); process.exit(0); }
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  const session = args[args.indexOf("--session-id") + 1 || args.indexOf("--resume") + 1];
  const out = (event) => process.stdout.write(JSON.stringify(event) + "\\n");
  out({ type: "system", subtype: "init", session_id: session, model: "measure" });
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: process.cwd() + "/notes.txt" } }] } });
  fs.writeFileSync("notes.txt", input + "\\n");
  const finish = () => {
    out({ type: "assistant", message: { content: [{ type: "text", text: "Added notes.txt." }] } });
    out({ type: "result", subtype: "success", is_error: false, num_turns: 2, duration_ms: 40, result: "done" });
  };
  if (!input.includes("hold")) return finish();
  const wait = setInterval(() => {
    if (!fs.existsSync(${JSON.stringify(release)})) return;
    clearInterval(wait);
    fs.unlinkSync(${JSON.stringify(release)});
    finish();
  }, 200);
});
`,
);
chmodSync(claude, 0o755);

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" ? address!.port : 0));
    });
  });
const port = await freePort();
// The main process's inspector hides and shows the window as the app does.
const inspector = await freePort();

const environment: NodeJS.ProcessEnv = {
  ...process.env,
  ARGENT_DESKTOP_DATA_DIR: directory,
  ARGENT_CLAUDE_PATH: claude,
};
delete environment.ELECTRON_RUN_AS_NODE;
delete environment.ARGENT_DESKTOP_SMOKE;
// A sleeping display would hide the window mid-run.
spawn("/usr/bin/caffeinate", ["-d", "-i", "-w", String(process.pid)], {
  stdio: "ignore",
}).unref();
const child = spawn(
  executable,
  [
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*",
    `--inspect=127.0.0.1:${inspector}`,
  ],
  { env: environment, stdio: ["ignore", "ignore", "pipe"] },
);
let stderr = "";
child.stderr!.on("data", (chunk: Buffer) => {
  stderr = (stderr + chunk.toString()).slice(-4000);
});

async function until<T>(
  read: () => Promise<T | undefined | null | false>,
  label: string,
  timeoutMs = 20000,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const value = await read();
      if (value) return value;
    } catch {
      /* not ready yet */
    }
    await delay(100);
  }
  throw new Error(`Timed out: ${label}\n${stderr}`);
}

// ---------------------------------------------------------- DevTools client
interface Message {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}
class Protocol {
  private next = 1;
  private pending = new Map<
    number,
    { done: (value: Record<string, unknown>) => void; fail: (e: Error) => void }
  >();
  private listeners = new Set<(message: Message) => void>();
  private constructor(private socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as Message;
      if (message.id !== undefined) {
        const waiting = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) waiting?.fail(new Error(message.error.message));
        else waiting?.done(message.result ?? {});
      } else for (const listener of this.listeners) listener(message);
    });
  }
  static async open(url: string): Promise<Protocol> {
    const socket = new WebSocket(url);
    await new Promise((done, fail) => {
      socket.addEventListener("open", done, { once: true });
      socket.addEventListener("error", fail, { once: true });
    });
    return new Protocol(socket);
  }
  send(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const id = this.next++;
    return new Promise((done, fail) => {
      this.pending.set(id, { done, fail });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  on(listener: (message: Message) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  close(): void {
    this.socket.close();
  }
}

let page: Protocol | undefined;
let connection: ServiceConnection | null = null;
try {
  const target = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    const list = (await response.json()) as {
      id: string;
      type: string;
      url: string;
      webSocketDebuggerUrl: string;
    }[];
    return list.find(
      (target) => target.type === "page" && target.url.startsWith("argent://"),
    );
  }, "renderer target");
  page = await Protocol.open(target.webSocketDebuggerUrl);
  const tab = page;
  const js = async <T>(expression: string): Promise<T> => {
    const reply = await tab.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    const result = reply.result as { value?: T };
    if (reply.exceptionDetails)
      throw new Error(`Evaluation failed: ${expression}`);
    return result.value as T;
  };

  connection = await until(async () => {
    const value = readConnection(join(directory, "execution"));
    return value && (await isServiceAlive(value)) ? value : null;
  }, "local service");
  const service = connection;
  const request = (
    route: string,
    method = "GET",
    body?: unknown,
    key?: string,
  ) => serviceRequest(service, route, method, body, key);

  await until(
    () =>
      js<boolean>(
        `document.querySelector('#service-status')?.textContent === 'Service online'`,
      ),
    "renderer online",
  );
  const workspace = (await request("/workspaces", "POST", {
    source: "local",
    path: repository,
  })) as { id: string };
  await until(
    () =>
      js<boolean>(
        `!!document.querySelector('[data-workspace-id="${workspace.id}"]')`,
      ),
    "workspace listed",
  );
  await js(
    `document.querySelector('[data-workspace-id="${workspace.id}"]').click()`,
  );
  const startRun = async (task: string) =>
    (await request(
      "/runs",
      "POST",
      {
        workspaceId: workspace.id,
        task,
        maxRuntimeMs: 1800000,
        permissionMode: "edits",
      },
      randomUUID(),
    )) as { id: string };
  const runStatus = async (id: string) =>
    ((await request(`/runs/${id}`)) as { status: string }).status;

  const first = await startRun("Write the notes file");
  await until(
    async () => (await runStatus(first.id)) === "completed",
    "first turn completed",
  );
  await until(
    () =>
      js<boolean>(
        `!!document.querySelector('.record') && !document.querySelector('.turn.is-working')`,
      ),
    "first turn rendered",
  );

  // ------------------------------------------------------------ measurement
  // Frames are drawn only for a visible window: bring it to the front, or
  // hide it the way Command-H does.
  const application = (verb: "hide" | "show") =>
    execFileSync("/usr/bin/osascript", [
      "-l",
      "JavaScript",
      "-e",
      `ObjC.import("AppKit"); const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${child.pid}); ${verb === "hide" ? "app.hide" : "app.unhide; app.activateWithOptions($.NSApplicationActivateAllWindows)"}`,
    ]);
  application("show");
  const pidOf = (type: "renderer" | "gpu-process") => {
    const rows = execFileSync("/bin/ps", ["-axo", "pid=,ppid=,command="], {
      encoding: "utf8",
    })
      .split("\n")
      .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
      .filter((match): match is RegExpMatchArray => !!match);
    const found = rows.find(
      (row) =>
        Number(row[2]) === child.pid && row[3]!.includes(` --type=${type} `),
    );
    return found ? Number(found[1]) : undefined;
  };
  const cpuSeconds = (pid: number | undefined) => {
    if (!pid) return 0;
    const time = execFileSync("/bin/ps", ["-o", "time=", "-p", String(pid)], {
      encoding: "utf8",
    }).trim();
    const parts = time.split(":").map(Number);
    return parts.reduce((total, part) => total * 60 + part, 0);
  };
  const renderer = pidOf("renderer");
  const gpu = pidOf("gpu-process");
  await tab.send("Performance.enable", { timeDomain: "threadTicks" });
  const metrics = async () => {
    const reply = (await tab.send("Performance.getMetrics")) as {
      metrics: { name: string; value: number }[];
    };
    return Object.fromEntries(
      reply.metrics.map((metric) => [metric.name, metric.value]),
    );
  };

  interface Sample {
    recalcPerSecond: number;
    layoutPerSecond: number;
    mainThreadMsPerSecond: number;
    scriptMsPerSecond: number;
    rendererCpuPercent: number;
    gpuCpuPercent: number;
  }
  async function sample(): Promise<Sample> {
    const before = await metrics();
    const cpu = [cpuSeconds(renderer), cpuSeconds(gpu)];
    const started = performance.now();
    await delay(SECONDS * 1000);
    const seconds = (performance.now() - started) / 1000;
    const after = await metrics();
    const delta = (name: string) => (after[name] ?? 0) - (before[name] ?? 0);
    return {
      recalcPerSecond: delta("RecalcStyleCount") / seconds,
      layoutPerSecond: delta("LayoutCount") / seconds,
      mainThreadMsPerSecond: (delta("TaskDuration") * 1000) / seconds,
      scriptMsPerSecond: (delta("ScriptDuration") * 1000) / seconds,
      rendererCpuPercent: ((cpuSeconds(renderer) - cpu[0]!) / seconds) * 100,
      gpuCpuPercent: ((cpuSeconds(gpu) - cpu[1]!) / seconds) * 100,
    };
  }

  /** Compositor frames and paints over one window, from a trace. */
  async function frames(): Promise<{
    framesPerSecond: number;
    paintsPerSecond: number;
  }> {
    const events: { name: string; pid: number }[] = [];
    const stop = tab.on((message) => {
      if (message.method === "Tracing.dataCollected")
        events.push(
          ...(message.params!.value as { name: string; pid: number }[]),
        );
    });
    const complete = new Promise<void>((done) => {
      const off = tab.on((message) => {
        if (message.method === "Tracing.tracingComplete") {
          off();
          done();
        }
      });
    });
    await tab.send("Tracing.start", {
      categories:
        "disabled-by-default-devtools.timeline.frame,devtools.timeline",
      transferMode: "ReportEvents",
    });
    await delay(SECONDS * 1000);
    await tab.send("Tracing.end");
    await complete;
    stop();
    const mine = events.filter((event) => event.pid === renderer);
    const count = (name: string) =>
      mine.filter((event) => event.name === name).length;
    return {
      framesPerSecond: count("DrawFrame") / SECONDS,
      paintsPerSecond: count("Paint") / SECONDS,
    };
  }

  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  };
  // A sample counts only if the page stayed as expected throughout: shown and
  // in front, or hidden. A covered window or a sleeping display pauses
  // animations and would understate their cost, so such a sample is retried.
  await js(
    `window.__visibilityChanges = 0; document.addEventListener('visibilitychange', () => window.__visibilityChanges++)`,
  );
  const steady = async (hidden: boolean) =>
    (await js<boolean>("document.hidden")) === hidden;
  async function measure(label: string, hidden = false) {
    const samples: Sample[] = [];
    let retried = 0;
    while (samples.length < RUNS) {
      if (!hidden) {
        application("show");
        await until(() => steady(false), "window in front");
        await delay(500);
      }
      const changes = await js<number>("window.__visibilityChanges");
      const result = await sample();
      if (
        (await steady(hidden)) &&
        (await js<number>("window.__visibilityChanges")) === changes
      )
        samples.push(result);
      else if (++retried > 5) throw new Error(`${label}: window not steady`);
    }
    let trace = await frames();
    for (let attempt = 0; !(await steady(hidden)) && attempt < 3; attempt++) {
      if (!hidden) application("show");
      await until(() => steady(hidden), "window steady for the trace");
      trace = await frames();
    }
    const keys = Object.keys(samples[0]!) as (keyof Sample)[];
    const result = Object.fromEntries(
      keys.map((key) => [
        key,
        Number(median(samples.map((value) => value[key])).toFixed(2)),
      ]),
    );
    const measured = { ...result, ...trace, retriedSamples: retried };
    console.error(`[measured] ${label} ${JSON.stringify(measured)}`);
    return measured;
  }

  const shell = (file: string, ...args: string[]) =>
    execFileSync(file, args, { encoding: "utf8" }).trim();
  const report: Record<string, unknown> = {
    executable: resolve(executable),
    harnessCommit: shell("/usr/bin/git", "rev-parse", "--short", "HEAD"),
    machine: `${shell("/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string")}, ${shell("/usr/sbin/sysctl", "-n", "hw.memsize")} bytes, macOS ${shell("/usr/bin/sw_vers", "-productVersion")}`,
    userAgent: await js<string>("navigator.userAgent"),
    devicePixelRatio: await js<number>("devicePixelRatio"),
    viewport: await js<number[]>("[innerWidth, innerHeight]"),
    runs: RUNS,
    seconds: SECONDS,
  };
  await delay(2000);
  if (process.env.ARGENT_MEASURE_MUTATIONS)
    report.idleMutations = await js<unknown>(`new Promise(done => {
      const seen = [];
      const name = (node) => node.nodeType === 1 ? (node.id ? '#' + node.id : node.tagName + '.' + String(node.className).split(' ')[0]) : 'text<' + (node.parentElement?.id || node.parentElement?.className) + '>';
      const observer = new MutationObserver(list => { for (const m of list) seen.push([m.type, name(m.target), m.attributeName ?? '']); });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      setTimeout(() => { observer.disconnect(); done(seen); }, 3000);
    })`);
  report.idle = await measure("idle");

  const held = await startRun("hold the turn open while measuring");
  await until(
    () => js<boolean>(`!!document.querySelector('.turn.is-working')`),
    "turn working in view",
  );
  await delay(2000);
  report.workingState = await js<unknown>(
    `({ visibility: document.visibilityState, focus: document.hasFocus(), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, animations: document.getAnimations().map(a => [a.animationName ?? a.constructor.name, a.playState, String(a.effect?.target?.className ?? '')]) })`,
  );
  report.working = await measure("working");

  await tab.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await delay(1000);
  report.workingReducedMotion = await measure("working, reduced motion");
  await tab.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  });

  // Without the islands' background blur, then without the background light,
  // everything else unchanged: spec 0020 keeps the blur only if it costs less
  // than the texture itself while a turn runs.
  const without = async (label: string, rule: string) => {
    await js(
      `document.styleSheets[0].insertRule(${JSON.stringify(rule)}, document.styleSheets[0].cssRules.length)`,
    );
    await delay(1000);
    const result = await measure(label);
    await js(
      `document.styleSheets[0].deleteRule(document.styleSheets[0].cssRules.length - 1)`,
    );
    return result;
  };
  report.workingWithoutBlur = await without(
    "working, no blur",
    "*, *::before, *::after { backdrop-filter: none !important; }",
  );
  report.workingWithoutLight = await without(
    "working, no background light",
    ".texture-light { display: none !important; }",
  );

  // Hide the window while the turn keeps running, through Electron's own
  // BrowserWindow.hide() in the main process.
  const main = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${inspector}/json/list`);
    const [target] = (await response.json()) as {
      webSocketDebuggerUrl: string;
    }[];
    return target;
  }, "main process inspector");
  const mainProcess = await Protocol.open(main.webSocketDebuggerUrl);
  const windows = (verb: "hide" | "show") =>
    mainProcess.send("Runtime.evaluate", {
      expression: `require("electron").BrowserWindow.getAllWindows().forEach((window) => window.${verb}())`,
      includeCommandLineAPI: true,
    });
  await windows("hide");
  await until(() => js<boolean>("document.hidden"), "window hidden");
  await delay(1000);
  report.hidden = await measure("hidden", true);
  await windows("show");
  application("show");
  await until(() => js<boolean>("!document.hidden"), "window shown");
  mainProcess.close();

  // Resize the real window through the browser target: narrow, then back to
  // the first size, which the texture should still hold. Each bake leaves a
  // User Timing measure, if this build has a texture.
  // Electron has no browser-level window bounds over the protocol, so the
  // viewport is overridden instead: the page sees the same resize.
  for (const [width, height] of [
    [900, 620],
    [0, 0],
  ]) {
    if (width)
      await tab.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 0,
        mobile: false,
      });
    else await tab.send("Emulation.clearDeviceMetricsOverride");
    await delay(1500);
  }
  report.resize = "viewport 1380x900 -> 900x620 -> 1380x900";
  report.bakes = await js<unknown>(
    `performance.getEntriesByType('measure').filter(entry => entry.name.startsWith('argent-texture')).map(entry => ({ name: entry.name, ms: Number(entry.duration.toFixed(2)), detail: entry.detail }))`,
  );

  writeFileSync(release, "");
  await until(
    async () => (await runStatus(held.id)) === "completed",
    "held turn completed",
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  page?.close();
  connection ??= readConnection(join(directory, "execution"));
  if (connection)
    await serviceRequest(connection, "/service/stop", "POST", {}).catch(
      () => undefined,
    );
  child.kill();
  await delay(1500);
  rmSync(directory, { recursive: true, force: true });
}
