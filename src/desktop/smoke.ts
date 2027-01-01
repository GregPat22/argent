import { withSmokeSession } from "./smoke-session.js";
import { app, BrowserWindow, powerMonitor } from "electron";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RunView, Workspace, Page } from "../domain.js";
import type { LocalCheckView } from "./contracts.js";
import type { DesktopClient } from "./bridge.js";
import { WINDOW_BUTTONS } from "./window-chrome.js";

export async function runDesktopSmoke(
  initial: BrowserWindow,
  client: DesktopClient,
): Promise<void> {
  await withSmokeSession(powerMonitor, () => walkthrough(initial, client));
}

async function walkthrough(
  initial: BrowserWindow,
  client: DesktopClient,
): Promise<void> {
  const suite = process.env.ARGENT_DESKTOP_SMOKE_SUITE;
  assert.ok(
    suite === "welcome" ||
      suite === "workspace" ||
      suite === "commands" ||
      suite === "permissions" ||
      suite === "suggestions",
    "known smoke suite",
  );
  const started = Date.now();
  const progress = (stage: string) =>
    console.log(
      `[ARGENT_SMOKE_STAGE]${JSON.stringify({ suite, stage, elapsedMs: Date.now() - started })}`,
    );
  let window = initial;
  const js = <T>(script: string) =>
    window.webContents.executeJavaScript(script) as Promise<T>;
  const until = async (
    predicate: () => Promise<unknown>,
    label: string,
    timeoutMs = 15000,
  ) => {
    progress(label);
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await predicate()) return;
      await delay(50);
    }
    throw new Error(
      `Desktop smoke timed out: ${label}; windowFocused=${window.isFocused()} windowVisible=${window.isVisible()}; UI ${await js(`JSON.stringify({focused: document.hasFocus(), active: document.activeElement?.name, focusVisible: document.activeElement?.matches(":focus-visible"), hidden: document.hidden, pauseMarker: document.documentElement.dataset.hidden === "", service: document.querySelector('#service-status')?.textContent, error: document.querySelector('#error-banner')?.hidden ? '' : document.querySelector('#error-text')?.textContent, status: document.querySelector('#composer-status')?.textContent, pill: document.querySelector('#workspace-state')?.textContent})`)}`,
    );
  };
  const call = async <T>(method: string, args: unknown[]): Promise<T> => {
    const result = await client.call(method, args);
    if (!result.ok) throw new Error(result.error);
    return result.value as T;
  };
  const shots = process.env.ARGENT_SCREENSHOT_PATH;
  if (shots) mkdirSync(dirname(shots), { recursive: true });
  const capture = async (name: string) => {
    progress(`capture: ${name}`);
    if (!shots) return;
    // A modal can settle in the DOM while an occluded macOS window retains
    // an older compositor frame. Capture the visible, painted fixture window.
    window.show();
    window.focus();
    window.webContents.setBackgroundThrottling(false);
    await js(
      `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await delay(260);
    writeFileSync(
      shots.replace(/\.png$/, `-${name}.png`),
      (await window.webContents.capturePage()).toPNG(),
    );
  };
  const clickAtCenter = async (selector: string) => {
    const point = await js<{ x: number; y: number }>(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`);
    for (const type of ["mouseDown", "mouseUp"] as const)
      window.webContents.sendInputEvent({
        type,
        ...point,
        button: "left",
        clickCount: 1,
      });
  };
  const rightClick = async (selector: string) => {
    const point = await js<{ x: number; y: number }>(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`);
    for (const type of ["mouseDown", "mouseUp"] as const)
      window.webContents.sendInputEvent({
        type,
        ...point,
        button: "right",
        clickCount: 1,
      });
  };
  const press = (keyCode: string) => {
    window.webContents.sendInputEvent({ type: "keyDown", keyCode });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode });
  };
  const ready = () =>
    until(
      () =>
        js(
          `!!window.argent && !!document.querySelector('#composer-input') && document.querySelector('#service-status').textContent === 'Service online'`,
        ),
      "renderer and service",
    );
  // Send on a row of its own leaves an empty band under the options.
  const sendSharesOptionsRow = () =>
    js<boolean>(`(() => {
      const send = document.querySelector('.composer-actions .send-button:not([hidden])').getBoundingClientRect();
      const options = [...document.querySelectorAll('.composer-options > *')].filter(node => node.getClientRects().length).map(node => node.getBoundingClientRect());
      return options.length > 0 && Math.max(...options.map(box => box.bottom)) > send.top + send.height / 2;
    })()`);
  const text = (selector: string) =>
    js<string>(
      `document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`,
    );
  // A check runs real processes (a fresh checkout, then npm or node), which
  // can outlast the UI deadline on a shared CI machine. Wait longer, stop at
  // once on a failed verdict, and press Refresh at most once a second.
  const untilCheck = async (
    success: string,
    label: string,
    { refresh = false } = {},
  ) => {
    let refreshedAt = 0;
    await until(
      async () => {
        const status = await text("#checks-status");
        if (status.includes(success)) return true;
        if (
          await js<boolean>(
            `!!document.querySelector('#checks-status.verdict-failed')`,
          )
        )
          throw new Error(`Desktop smoke check failed: ${label}; ${status}`);
        if (refresh && Date.now() - refreshedAt >= 1000) {
          refreshedAt = Date.now();
          await js(`document.querySelector('#checks-refresh').click()`);
        }
        return false;
      },
      label,
      60000,
    );
  };
  const send = async (message: string, workspaceId: string) => {
    await until(
      () => js(`!document.querySelector('#composer-input').disabled`),
      "composer enabled",
    );
    await js(
      `{ const input = document.querySelector('#composer-input'); input.value = ${JSON.stringify(message)}; input.dispatchEvent(new Event('input')); }`,
    );
    await until(
      () =>
        js(
          `!document.querySelector('#composer-submit').hidden && !document.querySelector('#composer-submit').disabled`,
        ),
      "send enabled",
    );
    await js(
      `document.querySelector('#composer-input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}))`,
    );
    await until(
      () =>
        js(
          `document.querySelector('#transcript').textContent.includes(${JSON.stringify(message)})`,
        ),
      `message sent: ${message}`,
    );
    assert.equal(
      await js(`document.querySelector('#composer-input').value`),
      "",
      "an accepted message clears the composer",
    );
    return (await call<Page<RunView>>("listRuns", [workspaceId])).items.find(
      (run) => run.task === message,
    )!;
  };

  /**
   * Captures one element and its surroundings at a higher scale, through the
   * DevTools protocol: the same layout and styles, drawn with more pixels.
   */
  const captureElement = async (
    name: string,
    selector: string,
    scale = 4,
    pad = 14,
  ) => {
    progress(`capture: ${name}`);
    if (!shots) return;
    window.show();
    window.focus();
    window.webContents.setBackgroundThrottling(false);
    const clip = await js<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      const box = element.getBoundingClientRect();
      const x = Math.max(0, Math.floor(box.left - ${pad}));
      const y = Math.max(0, Math.floor(box.top - ${pad}));
      return { x, y, width: Math.min(innerWidth - x, Math.ceil(box.width + ${2 * pad})), height: Math.min(innerHeight - y, Math.ceil(box.height + ${2 * pad})) };
    })()`);
    if (!clip) return;
    const debug = window.webContents.debugger;
    const attached = debug.isAttached();
    if (!attached) debug.attach("1.3");
    try {
      const { data } = (await debug.sendCommand("Page.captureScreenshot", {
        format: "png",
        clip: { ...clip, scale },
      })) as { data: string };
      writeFileSync(
        shots.replace(/\.png$/, `-${name}.png`),
        Buffer.from(data, "base64"),
      );
    } finally {
      if (!attached) debug.detach();
    }
  };

  // The card column (spec 0020) after a check Argent ran: the Evidence card
  // shows the passed, current result with its struck hallmark, in a wide
  // window, docked beside Changes and folded into the narrow-window chip.
  const cockpitAfterCheck = async (head: string, worktree: string) => {
    // The viewport is set through the DevTools protocol, so both sizes are
    // checked even on a display too small for a 1,380 px window.
    const debug = window.webContents.debugger;
    const attached = debug.isAttached();
    if (!attached) debug.attach("1.3");
    const viewport = async (width: number, height: number) => {
      await debug.sendCommand("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 0,
        mobile: false,
      });
      await until(
        () => js(`innerWidth === ${width} && innerHeight === ${height}`),
        `viewport ${width} × ${height}`,
      );
    };
    try {
      await viewport(1380, 900);
      await cockpitAtBothSizes(head, worktree, viewport);
    } finally {
      await debug.sendCommand("Emulation.clearDeviceMetricsOverride");
      if (!attached) debug.detach();
    }
  };
  const cockpitAtBothSizes = async (
    head: string,
    worktree: string,
    viewport: (width: number, height: number) => Promise<void>,
  ) => {
    const short = head.slice(0, 7);
    await until(
      () => js(`!document.querySelector('dialog[open]')`),
      "dialogs closed over the cards",
    );
    await until(
      () =>
        js(
          `document.querySelector('#card-evidence-mark').dataset.state === 'struck'`,
        ),
      "evidence card struck",
    );
    assert.equal(
      await js(
        `document.querySelector('#card-evidence-head').getAttribute('aria-label')`,
      ),
      `Evidence: Passed for ${short}, 5 judging changes`,
    );
    assert.equal(
      await js(`document.querySelector('#card-evidence').dataset.tone`),
      "verified",
    );
    assert.match(
      await js<string>(
        `document.querySelector('#card-evidence-mark').getAttribute('aria-label')`,
      ),
      new RegExp(
        `^Hallmark: checks passed for ${short}, matching the reading at `,
      ),
    );
    assert.equal(
      await js(
        `document.querySelector('#card-publication-head').getAttribute('aria-label')`,
      ),
      "Pull request: No draft",
    );
    const displayed = (selector: string) =>
      js<boolean>(
        `(() => { const element = document.querySelector(${JSON.stringify(selector)}); return !!element && element.checkVisibility({ visibilityProperty: true }); })()`,
      );
    assert.equal(await displayed("#cockpit"), true, "wide: the card column");
    assert.equal(await displayed("#cockpit-chip"), false, "wide: no chip");
    assert.equal(
      await js(
        `document.documentElement.scrollWidth <= innerWidth && document.querySelector('#cockpit').getBoundingClientRect().right <= innerWidth`,
      ),
      true,
    );
    await capture("cockpit-wide");
    // The struck hallmark on the Evidence card's title row, enlarged.
    await captureElement("hallmark-card", "#card-evidence");

    // The Roadmap card (step 5): a root ROADMAP.md at the base is suggested,
    // followed with one click, read at the base and shown as written.
    await until(
      async () =>
        (await js(
          `document.querySelector('#card-roadmap-head').getAttribute('aria-label')`,
        )) === "Roadmap: Follow ROADMAP.md?",
      "the roadmap card suggests the root ROADMAP.md",
    );
    await js(`document.querySelector('#card-roadmap-head').click()`);
    await js(
      `Array.from(document.querySelectorAll('#card-roadmap-body button')).find((button) => button.textContent === 'Follow ROADMAP.md').click()`,
    );
    await until(
      async () =>
        (await js(
          `document.querySelector('#card-roadmap-head').getAttribute('aria-label')`,
        )) ===
        "Roadmap: 1 of 3 checked, Now, Ship <img src=x onerror=window.untrustedRoadmap=true>",
      "the followed roadmap is read at the base",
    );
    // The glance swaps after its short fade; its accessible name at once.
    await until(
      () =>
        js(`document.querySelectorAll('#card-roadmap .notch').length === 3`),
      "the progress track has one notch per item",
    );
    assert.equal(
      await js(
        `!document.querySelector('#card-roadmap img') && window.untrustedRoadmap === undefined`,
      ),
      true,
      "the roadmap's markup stays literal text",
    );
    await until(
      async () =>
        /As written in ROADMAP\.md at [0-9a-f]{7}, not checked by Argent/.test(
          await text("#card-roadmap-body"),
        ),
      "the expanded roadmap says it is shown as written",
    );
    await capture("cockpit-roadmap");
    await js(`document.querySelector('#card-roadmap-head').click()`);

    // Docked: the other cards fold into a strip above the diff.
    await js(`document.querySelector('#workspace-changes').click()`);
    await until(
      () =>
        js(
          `document.querySelector('#cockpit').classList.contains('is-docked') && !document.querySelector('#card-strip').hidden`,
        ),
      "docked diff folds the cards into the strip",
    );
    assert.equal(
      await js(
        `document.querySelector('#strip-evidence').getAttribute('aria-label')`,
      ),
      `Evidence: Passed for ${short}, 5 judging changes. Opens the card.`,
    );
    await js(`document.querySelector('#strip-evidence').click()`);
    await until(
      () => displayed("#card-evidence-body"),
      "the strip chip opens its card over the dock",
    );
    await capture("cockpit-docked");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await until(
      async () =>
        !(await displayed("#card-evidence-body")) &&
        (await js(`document.activeElement.id`)) === "strip-evidence",
      "Escape closes the card over the dock",
    );
    await js(`document.querySelector('#changes-close').click()`);
    await until(
      () =>
        js(
          `!document.querySelector('#cockpit').classList.contains('is-docked') && document.querySelector('#card-strip').hidden`,
        ),
      "closing the dock unfolds the cards",
    );

    // Narrow: one chip in the header opens the same cards as a popover.
    await viewport(900, 620);
    await until(
      async () =>
        (await displayed("#cockpit-chip")) && !(await displayed("#cockpit")),
      "narrow: the cards fold into the chip",
    );
    assert.equal(await text("#cockpit-chip-text"), `Passed · ${short}`);
    assert.equal(await displayed("#cockpit-chip-mark"), true);
    assert.equal(
      await js(
        `document.documentElement.scrollWidth <= innerWidth && document.querySelector('.main-header').scrollWidth <= document.querySelector('.main-header').clientWidth + 1`,
      ),
      true,
      "the chip fits the narrow header",
    );
    assert.ok(
      await js(`(() => {
      const branch = document.querySelector('#workspace-branch');
      return branch.clientWidth > 0 && branch.clientWidth >= branch.scrollWidth;
    })()`),
      "the workspace branch stays readable beside the compact review controls",
    );
    await capture("cockpit-narrow");
    await js(`document.querySelector('#cockpit-chip').click()`);
    await until(() => displayed("#cockpit"), "the chip opens the cards");
    assert.equal(await js(`document.activeElement.id`), "card-roadmap-head");
    await capture("cockpit-narrow-open");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await until(
      async () =>
        !(await displayed("#cockpit")) &&
        (await js(`document.activeElement.id`)) === "cockpit-chip",
      "Escape closes the cards and returns to the chip",
    );
    await viewport(1380, 900);
    await until(
      async () =>
        (await displayed("#cockpit")) && !(await displayed("#cockpit-chip")),
      "wide again: the card column returns",
    );

    // The branch opens workspace details instead of copying the path.
    await js(`document.querySelector('#workspace-repository').click()`);
    await until(
      () =>
        js(
          `document.querySelector('#workspace-details').matches(':popover-open')`,
        ),
      "workspace details",
    );
    assert.equal(await text("#details-worktree"), worktree);
    assert.match(await text("#details-head"), new RegExp(`^${short} · `));
    assert.match(
      await text("#workspace-details"),
      /Local, not a sandbox: Claude Code runs as you\./,
    );
    await capture("workspace-details");
    await js(`document.querySelector('#workspace-details').hidePopover()`);
  };

  const confirmAgent = async (label: string) => {
    await until(
      () => js(`document.querySelector('#agent-dialog').open`),
      "agent choice in Argent's own dialog",
    );
    assert.equal(await text("#agent-dialog-submit"), label);
    assert.equal(
      await js(`document.activeElement.id`),
      "new-agent-claude-code",
    );
    await capture(
      label === "Create workspace" ? "new-workspace" : "add-repository",
    );
    await js(`document.querySelector('#agent-dialog-submit').click()`);
  };

  const createLocalWorkspace = async (button: string): Promise<Workspace> => {
    await js(`document.querySelector(${JSON.stringify(button)}).click()`);
    if (button === "#new-workspace") await confirmAgent("Choose repository…");
    await until(
      () =>
        js(
          `document.querySelector('#workspace-project').textContent === 'repository' && document.querySelector('#workspace-title').textContent === document.querySelector('.workspace-row.selected .row-label').textContent && document.querySelector('#composer-agent-note').textContent === 'Runs as you · not a sandbox'`,
        ),
      "local workspace created from the chosen folder",
    );
    const local = (await call<Page<Workspace>>("listWorkspaces", [])).items[0]!;
    assert.equal(local.provider, "local-worktree");
    assert.equal(await text("#workspace-branch"), local.local!.branch);
    assert.deepEqual(
      await js(
        `[document.querySelector('#permission-mode').textContent.trim(), document.querySelector('#limit-select').value]`,
      ),
      ["Edits only", "1800000"],
    );
    assert.equal(
      await js(`document.querySelector('.repo-add').disabled`),
      false,
      "the sidebar can create another workspace after the folder picker returns",
    );
    assert.equal(
      await js(
        `document.querySelector('li > button.workspace-row[aria-current="true"]:not([role])') !== null`,
      ),
      true,
      "the selected workspace retains native button semantics",
    );
    await capture("local-workspace");
    await js(`document.querySelector('#workspace-changes').click()`);
    await until(
      () =>
        js(
          `document.querySelector('#changes-status').textContent.includes('No changes')`,
        ),
      "empty local changes",
    );
    await js(`document.querySelector('#changes-close').click()`);

    return local;
  };

  const checkCommands = async (local: Workspace) => {
    // Review and approve the base commit's command configuration. Approval
    // records a review: it creates no run and executes nothing.
    const beforeApproval = await call("listRuns", [local.id]);
    await js(
      `document.querySelector('#workspace-commands').focus(); document.querySelector('#workspace-commands').click()`,
    );
    await until(
      () =>
        js(
          `!document.querySelector('#commands-content').hidden && !document.querySelector('#commands-approve').disabled`,
        ),
      "command configuration shown for review",
    );
    assert.deepEqual(
      await js(
        `Array.from(document.querySelectorAll('#commands-list .command-action')).map(action => [action.querySelector('h3').textContent, ...Array.from(action.querySelectorAll('li'), item => item.textContent)])`,
      ),
      [
        ["setup", '"node"', '"-e"', '"process.exit(0)"'],
        [
          "test",
          '"node"',
          '"-e"',
          '"process.exit(0)"',
          '"<img src=x onerror=window.untrustedCommand=true>"',
        ],
        ["run", '"node"', '"-e"', "\"console.log('run fixture')\""],
      ],
    );
    assert.match(await text("#commands-approval"), /Not approved/);
    assert.match(
      await text("#commands-notice"),
      /Approving records your review/,
    );
    assert.equal(
      await js(
        `!!window.untrustedCommand || !!document.querySelector('#commands-list img')`,
      ),
      false,
      "configured arguments stay literal text",
    );
    assert.equal(
      await js(
        `getComputedStyle(document.querySelector('#commands-list li')).fontVariantLigatures`,
      ),
      "none",
      "reviewed arguments are not drawn with ligatures",
    );
    await capture("command-review");
    await js(`document.querySelector('#commands-approve').click()`);
    await until(
      () =>
        js(
          `document.querySelector('#commands-approval').textContent.startsWith('Approved ') && document.querySelector('#commands-approve').disabled`,
        ),
      "approval recorded and read back",
    );
    assert.equal(await text("#commands-approve"), "Approved");
    assert.match(await text("#commands-status"), /Review the commit/);
    assert.equal(
      await js(
        `document.documentElement.scrollWidth <= innerWidth && document.querySelector('#commands-dialog').getBoundingClientRect().right <= innerWidth`,
      ),
      true,
      "the command dialog fits the window",
    );
    await capture("command-approved");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await until(
      () => js(`!document.querySelector('#commands-dialog').open`),
      "Escape closes the command configuration",
    );
    assert.equal(await js(`document.activeElement.id`), "workspace-commands");
    assert.deepEqual(await call("listRuns", [local.id]), beforeApproval);
    // Review a committed fixture through the real renderer and service.
    const reviewFiles = {
      ".npmrc": "@sample:registry=https://registry.invalid/fixture\n",
      "review.test.js":
        '// <script>window.untrustedCandidate=true</script>\n//\t\u202e\u200b\ntest.skip("example", () => {});\n',
      "package.json": JSON.stringify({ scripts: { check: "node --version" } }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": {},
          "node_modules/sample": {
            version: "1.0.0",
            resolved: "file:sample.tgz",
            hasInstallScript: true,
          },
        },
      }),
    };
    for (const [path, content] of Object.entries(reviewFiles))
      writeFileSync(join(local.local!.worktreePath, path), content);
    execFileSync("git", ["add", "--", ...Object.keys(reviewFiles)], {
      cwd: local.local!.worktreePath,
      stdio: "ignore",
    });
    await js(
      `document.querySelector('#workspace-menu-button').click(); document.querySelector('#workspace-commit').click()`,
    );
    await js(`{
      for (const [id, value] of [["commit-author","Argent Smoke"],["commit-email","smoke@example.invalid"],["commit-message","Review fixture"]]) {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('input'));
      }
      document.querySelector('#commit-review').click();
    }`);
    await until(
      () => js(`!document.querySelector('#commit-confirm').disabled`),
      "staged fixture reviewed",
    );
    assert.match(await text("#commit-files"), /review\.test\.js/);
    await capture("staged-commit");
    await js(`document.querySelector('#commit-confirm').click()`);
    await until(
      () =>
        js(
          `document.querySelector('#commit-status').textContent.startsWith('Created commit ')`,
        ),
      "fixture committed in the desktop",
    );
    const checkedHead = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: local.local!.worktreePath,
      encoding: "utf8",
    }).trim();
    assert.ok((await text("#commit-status")).includes(checkedHead));
    await js(`document.querySelector('#commit-close').click()`);
    await js(`document.querySelector('#workspace-commands').click()`);
    await until(
      () => js(`!document.querySelector('#commands-review').disabled`),
      "candidate review available",
    );
    await js(`document.querySelector('#commands-review').click()`);
    await until(
      () =>
        js(
          `!document.querySelector('#candidate-content').hidden && !document.querySelector('#candidate-consent').disabled`,
        ),
      "complete committed review",
    );
    assert.match(await text("#candidate-files"), /review\.test\.js/);
    const report = await text("#candidate-files section");
    assert.match(report, /Judging changes/);
    assert.match(report, /added · "@sample:registry"/);
    assert.doesNotMatch(report, /registry\.invalid/);
    assert.match(report, /1 changed test path/);
    assert.match(report, /test\.skip · line 3/);
    assert.match(report, /added · "check"/);
    assert.match(
      report,
      /added · "node_modules\/sample".*newly declares an install script.*local path/,
    );

    assert.match(await text("#candidate-files"), /\\t\\u202e\\u200b/);
    assert.equal(
      await js(
        `Array.from(document.querySelectorAll('#candidate-files, #candidate-files *')).every(element => getComputedStyle(element).fontVariantLigatures === 'none')`,
      ),
      true,
      "reviewed commands and changes are not drawn with ligatures",
    );
    assert.equal(
      await js(
        `!!window.untrustedCandidate || !!document.querySelector('#candidate-files script')`,
      ),
      false,
    );
    assert.equal(
      await js(
        `document.documentElement.scrollWidth <= innerWidth && document.querySelector('#candidate-dialog').getBoundingClientRect().right <= innerWidth`,
      ),
      true,
    );
    await capture("candidate-review");
    await js(`document.querySelector('#candidate-consent').click()`);
    await until(
      () =>
        js(
          `document.querySelector('#candidate-status').textContent.includes('Consent matches this reading')`,
        ),
      "consent recorded and freshly matched",
    );
    assert.equal(
      await js(`document.querySelector('#candidate-consent').disabled`),
      true,
    );
    assert.deepEqual(await call("listRuns", [local.id]), beforeApproval);
    await capture("candidate-consented");
    await js(`document.querySelector('#candidate-run').click()`);
    await until(
      () => js(`document.querySelector('#checks-dialog').open`),
      "check result dialog",
    );
    // The open dialog follows the running check on its own, without Refresh.
    await untilCheck("Checks passed", "setup and test passed");
    assert.match(
      await js(`document.querySelector('#checks-badge').className`),
      /check-badge-passed/,
    );
    assert.match(
      await js(
        `document.querySelector('#workspace-checks').getAttribute('aria-label')`,
      ),
      /Checks · passed, matches the reading at/,
    );
    assert.match(await text("#checks-result"), /setup.*exit 0/s);
    assert.match(await text("#checks-result"), /test.*exit 0/s);
    assert.equal(
      await text("#checks-result > p:first-child"),
      "5 reported judging changes",
    );
    await capture("checks-passed");
    await js(`document.querySelector('#checks-close').click()`);
    await cockpitAfterCheck(checkedHead, local.local!.worktreePath);
    await js(`document.querySelector('#workspace-commands').click()`);
    await until(
      () => js(`!document.querySelector('#commands-review').disabled`),
      "review after check",
    );
    await js(`document.querySelector('#commands-review').click()`);
    await until(
      () => js(`!document.querySelector('#candidate-run').disabled`),
      "consent after check",
    );

    await js(`document.querySelector('#candidate-evidence').click()`);
    await until(
      () => js(`!document.querySelector('#draft-evidence-body').hidden`),
      "draft evidence for checked commit",
    );
    const markdown = await text("#draft-evidence-body");
    for (const pattern of [
      /Checks passed for the reviewed commit/,
      /test: exit 0/,
      /review\.test\.js/,
      /test\.skip, line 3/,
      /added "check"/,
      /node_modules\/sample/,
      /newly declares an install script/,
      /@sample:registry/,
    ])
      assert.match(markdown, pattern);
    assert.doesNotMatch(
      markdown,
      /registry\.invalid|untrustedCommand|untrustedCandidate/,
    );
    assert.ok(
      (await text("#draft-evidence-body")).includes(checkedHead),
      "the preview carries the commit created in the desktop",
    );
    await capture("draft-evidence");
    await until(
      () => js(`!document.querySelector('#publication-form').hidden`),
      "empty publication status read",
    );
    await js(`{
      for (const [id, value] of [["publication-repository","example/project"],["publication-base","main"],["publication-title","Review fixture"]]) {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event('input'));
      }
      document.querySelector('#publication-review').click();
    }`);
    await until(
      () => js(`!document.querySelector('#publication-confirm').disabled`),
      "local publication plan for checked commit",
    );
    const target = await text("#publication-target");
    for (const expected of [
      "example/project",
      "main",
      "Review fixture",
      local.local!.branch,
      local.local!.baseSha,
      checkedHead,
    ])
      assert.ok(target.includes(expected));
    assert.equal(await text("#draft-evidence-body"), markdown);
    assert.match(
      await text("#publication-history"),
      /1 commit since the displayed base/,
    );
    await capture("publication-review");
    await js(
      `{ const field = document.querySelector('#publication-title'); field.value = 'Changed'; field.dispatchEvent(new Event('input')); }`,
    );
    assert.equal(
      await js(`document.querySelector('#publication-confirm').disabled`),
      true,
    );
    assert.equal(await call("publicationStatus", [local.id]), null);
    await js(`document.querySelector('#draft-evidence-close').click()`);

    // Run uses a separate review acknowledgement, checkout and result namespace.
    await js(`document.querySelector('#candidate-close').click()`);
    await js(`document.querySelector('#workspace-commands').click()`);
    await until(
      () => js(`!document.querySelector('#commands-review-run').disabled`),
      "run review available",
    );
    await js(`document.querySelector('#commands-review-run').click()`);
    await until(
      () => js(`!document.querySelector('#candidate-consent').disabled`),
      "run requires separate consent",
    );
    assert.equal(
      await js(`document.querySelector('#candidate-run').disabled`),
      true,
    );
    assert.match(await text("#candidate-notice"), /not test evidence/);
    assert.match(await text("#candidate-files"), /run fixture/);
    await js(`document.querySelector('#candidate-consent').click()`);
    await until(
      () => js(`!document.querySelector('#candidate-run').disabled`),
      "run consent recorded",
    );
    await capture("run-consented");
    await js(`document.querySelector('#candidate-run').click()`);
    await until(
      () => js(`document.querySelector('#checks-dialog').open`),
      "run result dialog",
    );
    await untilCheck("Run command succeeded", "setup and run succeeded", {
      refresh: true,
    });
    assert.match(await text("#checks-status"), /not test evidence/);
    assert.doesNotMatch(await text("#checks-status"), /Checks passed/);
    assert.match(await text("#checks-result"), /run.*exit 0/s);
    await capture("run-succeeded");
    await js(`document.querySelector('#checks-close').click()`);
    await js(`document.querySelector('#workspace-commands').click()`);
    await until(
      () => js(`!document.querySelector('#commands-review').disabled`),
      "test review remains separate",
    );
    await js(`document.querySelector('#commands-review').click()`);
    await until(
      () => js(`!document.querySelector('#candidate-run').disabled`),
      "test consent remains valid",
    );

    // A later commit must not inherit the earlier consent. Remove only this fixture.
    for (const path of Object.keys(reviewFiles))
      unlinkSync(join(local.local!.worktreePath, path));
    for (const args of [
      ["add", "--", ...Object.keys(reviewFiles)],
      ["commit", "--quiet", "-m", "restore review fixture"],
    ])
      execFileSync(
        "git",
        [
          "-c",
          "user.name=Argent Smoke",
          "-c",
          "user.email=smoke@example.invalid",
          ...args,
        ],
        { cwd: local.local!.worktreePath, stdio: "ignore" },
      );
    await js(`document.querySelector('#candidate-refresh').click()`);
    await until(
      () =>
        js(
          `!document.querySelector('#candidate-consent').disabled && document.querySelector('#candidate-files').textContent.includes('No changes from the base')`,
        ),
      "new commit has no matching consent",
    );

    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await until(
      () => js(`!document.querySelector('#candidate-dialog').open`),
      "Escape closes candidate review",
    );
    assert.equal(await js(`document.activeElement.id`), "workspace-commands");
    await js(`document.querySelector('#workspace-checks').click()`);
    await until(
      () =>
        js(
          `document.querySelector('#checks-status').textContent.includes('stale')`,
        ),
      "later commit makes check stale",
    );
    assert.equal(
      await text("#checks-result > p:first-child"),
      "5 reported judging changes",
    );
    await capture("checks-stale");
    // A stale pass is not green on the Checks button either.
    assert.match(
      await js(`document.querySelector('#checks-badge').className`),
      /check-badge-neutral/,
    );
    await js(`document.querySelector('#checks-close').click()`);
  };

  // Each suite starts in a fresh app and service with its own outer deadline.
  if (suite === "welcome") {
    await ready();
    const openPicker = async (selector: string) => {
      await clickAtCenter(selector);
      await until(
        () =>
          js(`!!document.querySelector(${JSON.stringify(selector + ":open")})`),
        `open ${selector} choices`,
      );
    };
    const openChoices = async (id: string) => {
      await clickAtCenter("#" + id + "-model");
      await until(
        () =>
          js(
            "document.querySelector('#model-picker').matches(':popover-open') && document.activeElement.name==='model-options'",
          ),
        "open choices and focus model",
      );
    };
    const closeChoices = async () => {
      press("Escape");
      await until(
        () =>
          js(
            "!document.querySelector('#model-picker').matches(':popover-open')",
          ),
        "Escape dismisses choices",
      );
    };
    const choose = async (group: string, value: string) => {
      const selector = `#${group}-options input[value="${value}"]`;
      await clickAtCenter(selector);
      await until(
        () => js(`document.querySelector('${selector}').checked`),
        "select " + value,
      );
    };
    await until(
      () =>
        js(
          "!!document.querySelector('#model-options input[value=claude-opus-5-5]')",
        ),
      "local catalog ready",
    );
    await openChoices("welcome");
    await choose("agent", "codex");
    await choose("model", "gpt-6.3-astra");
    await choose("effort", "high");
    await delay(430);
    await capture("codex-selection");
    assert.match(await text("#welcome-codex-note"), /cannot read files/);
    assert.ok(
      await js(
        `document.querySelector('#welcome-codex-note').checkVisibility()`,
      ),
      "the first message explains Codex file access before sending",
    );
    assert.ok(
      await js(`(()=>{
      const picker=document.querySelector('#model-picker').getBoundingClientRect();
      const trigger=document.querySelector('#welcome-model').getBoundingClientRect();
      return Math.abs(picker.left-trigger.left)<2 && Math.abs(picker.bottom-trigger.top+6)<2;
    })()`),
      "choices anchor immediately above the trigger",
    );
    assert.ok(
      await js(`(async()=>{
      const images=[...document.querySelectorAll('#agent-options img')];
      await Promise.all(images.map(image=>image.decode()));
      if(images.length<2)return true;
      const canvas=document.createElement('canvas');
      const pixels=images.map(img=>{canvas.getContext('2d').drawImage(img,0,0,32,32);return canvas.toDataURL();});
      return pixels[0]!==pixels[1];
    })()`),
      "installed product icons decode and are distinct",
    );
    assert.equal(await text("#welcome-detail"), "High");
    window.setSize(900, 620);
    await delay(350);
    await capture("welcome-compact-picker");
    assert.ok(
      await js(`(()=>{
     const box=document.querySelector('#model-picker').getBoundingClientRect();
     return box.top>=0 && box.bottom<=innerHeight && box.right<=innerWidth && box.left>=0
    })()`),
      "welcome picker fits the compact window",
    );
    window.setSize(1380, 900);
    await delay(350);
    await choose("agent", "claude-code");
    assert.equal(
      await js("document.querySelector('#welcome-codex-note').hidden"),
      true,
    );
    assert.equal(
      await js("document.querySelector('#welcome-model').value"),
      "",
    );
    assert.equal(await text("#welcome-detail"), "Default");
    await choose("model", "claude-sonnet-5-5");
    await closeChoices();
    assert.equal(
      await js(
        "document.querySelector('#welcome-model').matches(':focus-visible') || document.activeElement===document.querySelector('#welcome-model')",
      ),
      true,
    );
    window.webContents.sendInputEvent({
      type: "keyDown",
      keyCode: "/",
      modifiers: ["meta"],
    });
    window.webContents.sendInputEvent({
      type: "keyUp",
      keyCode: "/",
      modifiers: ["meta"],
    });
    await until(
      () => js("document.activeElement.name==='model-options'"),
      "keyboard shortcut opens the selected model",
    );
    press("Tab");
    await until(
      () =>
        js(
          "document.activeElement.name==='effort-options' && document.activeElement.matches(':focus-visible')",
        ),
      "Tab reaches effort",
    );
    press("Right");
    await until(
      () => js("document.querySelector('#welcome-detail').textContent==='Low'"),
      "arrow chooses effort",
    );
    press("Left");
    press("Return");
    await until(
      () =>
        js(
          "!document.querySelector('#model-picker').matches(':popover-open') && document.activeElement.id==='welcome-input'",
        ),
      "Enter returns to the draft",
    );
    assert.equal(
      await js("document.querySelector('#effort-options input:checked').value"),
      "",
    );
    const firstMessage = "Inspect this repository";
    await js(`document.querySelector('#welcome-input').value = ${JSON.stringify(firstMessage)};
      document.querySelector('#welcome-input').dispatchEvent(new Event('input'));
      document.querySelector('#welcome-input').focus();`);
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Return" });
    await until(
      () => js(`document.querySelector('#transcript .record') !== null`),
      "first message completes in the chosen local workspace",
    );
    const workspaces = (await call<Page<Workspace>>("listWorkspaces", []))
      .items;
    assert.equal(workspaces.length, 1);
    assert.equal(workspaces[0]!.provider, "local-worktree");
    const runs = (await call<Page<RunView>>("listRuns", [workspaces[0]!.id]))
      .items;
    assert.deepEqual(
      runs.map((run) => [run.task, run.permissionMode, run.status]),
      [[firstMessage, "edits", "completed"]],
    );
    assert.equal(runs[0]!.model, "claude-sonnet-5-5");
    assert.equal(await text(".message-request"), "Requested Sonnet 5.5");
    await openChoices("chat");
    assert.equal(
      await js("document.querySelector('#agent-options').hidden"),
      true,
    );
    await choose("effort", "high");
    await capture("workspace-picker");
    await closeChoices();
    assert.equal(
      await js("document.querySelector('#chat-model').value"),
      "claude-sonnet-5-5",
    );
    await clickAtCenter("#sidebar-toggle");
    await until(
      () => js("!!document.querySelector('.rail #chat-model:enabled')"),
      "rail and follow-up controls ready",
    );
    await openChoices("chat");
    await capture("model-picker");
    assert.match(await text("#model-source"), /CLI/);
    await clickAtCenter("#composer-input");
    await until(
      () =>
        js("!document.querySelector('#model-picker').matches(':popover-open')"),
      "draft dismisses choices",
    );
    await openPicker("#limit-select");
    await clickAtCenter('#limit-select option[value="300000"]');
    await until(
      () => js("document.querySelector('#limit-select').value === '300000'"),
      "choose a five minute limit",
    );
    window.setSize(900, 620);
    // The native resize can return before the renderer has moved the button.
    await until(
      () =>
        js(`(() => {
          if (innerWidth !== 900 || innerHeight !== 620) return false;
          const button = document.querySelector('#chat-model');
          const r = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })()`),
      "the compact model trigger is ready for a pointer click",
    );
    await openChoices("chat");
    await choose("model", "claude-opus-5-5");
    await capture("compact-choices");
    assert.ok(
      await js(`(()=>{
      const panel=document.querySelector('#model-picker');
      const box=panel.getBoundingClientRect();
      return box.left>=0 && box.right<=innerWidth && box.top>=0 && box.bottom<=innerHeight &&
        panel.scrollHeight<=panel.clientHeight && !document.querySelector('#model-name');
    })()`),
      "the entire picker fits without a text field",
    );
    await closeChoices();
    window.setSize(1380, 900);
    // Native insertion respects HTML maxlength, which counts UTF-16 units.
    // The service counts Unicode code points and must see the entire name.
    await js(`document.querySelector('#workspace-menu-button').click();
      document.querySelector('#workspace-rename').click()`);
    const name = "🧪" + "a".repeat(39);
    await window.webContents.insertText(name + "b");
    await js("document.querySelector('#rename-confirm').click()");
    await until(
      () => js("!document.querySelector('#rename-error').hidden"),
      "an oversized paste is refused instead of silently shortened",
    );
    await js("document.querySelector('#rename-input').select()");
    await window.webContents.insertText(name);
    await js("document.querySelector('#rename-confirm').click()");
    await until(
      async () => (await text("#workspace-list")).includes(name),
      "a 40-character name with an emoji survives the rename",
    );
    const signedOut = join(
      process.env.ARGENT_DESKTOP_DATA_DIR!,
      "fixture-signed-out",
    );
    writeFileSync(signedOut, "", { flag: "wx" });
    try {
      await js(`const draft = document.querySelector('#composer-input');
        draft.value = 'Explain the changes'; draft.dispatchEvent(new Event('input'));
        document.querySelector('#composer-submit').click();`);
      await until(
        () =>
          js(
            `!document.querySelector('#error-banner').hidden && document.querySelector('#error-text').textContent.includes('claude auth login')`,
          ),
        "signed-out remedy before acceptance",
      );
      assert.equal(
        await js(`document.querySelector('#composer-input').value`),
        "Explain the changes",
      );
      assert.equal(
        await js(`document.querySelector('#composer-input').readOnly`),
        false,
      );
      assert.equal(
        (await call<Page<RunView>>("listRuns", [workspaces[0]!.id])).items
          .length,
        1,
      );
      await capture("sign-in-required");
    } finally {
      unlinkSync(signedOut);
    }
    console.log(
      `[ARGENT_SMOKE]${JSON.stringify({ passed: true, suite, elapsedMs: Date.now() - started })}`,
    );
    return;
  }
  if (suite === "suggestions") {
    await ready();
    const local = await createLocalWorkspace("#welcome-create");
    const { worktreePath, repositoryPath, baseSha } = local.local!;
    const latestCheck = () =>
      call<LocalCheckView | null>("latestCheck", [local.id]);
    const click = (id: string) =>
      js(`document.getElementById(${JSON.stringify(id)}).click()`);
    const enabled = (id: string) =>
      js(`!document.getElementById(${JSON.stringify(id)}).disabled`);
    await click("workspace-commands");
    await until(
      () => enabled("commands-approve"),
      "npm suggestion ready for approval",
    );
    const source = await text("#commands-source");
    for (const expected of [
      "Suggested by Argent",
      "npm",
      "package.json",
      "package-lock.json",
      baseSha.slice(0, 12),
    ])
      assert.ok(
        source.includes(expected),
        `suggestion source includes ${expected}`,
      );
    assert.deepEqual(
      await js(
        `Array.from(document.querySelectorAll('#commands-list .command-action')).map(action => [action.querySelector('h3').textContent, ...Array.from(action.querySelectorAll('li'), item => item.textContent)])`,
      ),
      [
        ["setup", '"npm"', '"ci"'],
        ["test", '"npm"', '"test"'],
      ],
    );
    await click("commands-approve");
    await until(() => enabled("commands-review"), "npm suggestion approved");
    await click("commands-close");
    await click("workspace-commands");
    await until(() => enabled("commands-review"), "reopened approval matches");
    assert.equal(await text("#commands-approve"), "Approved");
    for (const directory of [worktreePath, repositoryPath])
      assert.equal(existsSync(join(directory, "argent.json")), false);
    assert.equal(await latestCheck(), null);
    assert.equal(await call("latestRunAction", [local.id]), null);
    assert.deepEqual(
      (await call<Page<RunView>>("listRuns", [local.id])).items,
      [],
    );
    await capture("suggested-commands");

    await click("commands-review");
    await until(
      () => enabled("candidate-consent"),
      "candidate shown for separate consent",
    );
    assert.equal(await enabled("candidate-run"), false);
    assert.match(await text("#candidate-files"), /Judging changes/);
    await click("candidate-consent");
    await until(
      () => enabled("candidate-run"),
      "consent matches suggested commands and commit",
    );
    assert.equal(await latestCheck(), null);
    await click("candidate-run");
    await untilCheck("Checks passed", "offline npm setup and tests passed", {
      refresh: true,
    });
    const checked = await latestCheck();
    assert.ok(checked?.result);
    assert.equal(checked.headSha, baseSha);
    assert.equal(checked.freshness, "current");
    assert.deepEqual(
      checked.result.phases.map(({ action, argv, exitCode }) => [
        action,
        argv,
        exitCode,
      ]),
      [
        ["setup", ["npm", "ci"], 0],
        ["test", ["npm", "test"], 0],
      ],
    );
    writeFileSync(join(worktreePath, "README.md"), "# edited after checks\n");
    await click("checks-refresh");
    await until(
      async () => (await text("#checks-status")).includes("stale"),
      "edit makes npm result stale",
    );
    const stale = await latestCheck();
    assert.equal(stale?.id, checked.id);
    assert.equal(stale.freshness, "stale");
    assert.deepEqual(stale.result, checked.result);
    console.log(
      `[ARGENT_SMOKE]${JSON.stringify({ passed: true, suite, elapsedMs: Date.now() - started })}`,
    );
    return;
  }
  if (suite === "permissions") {
    await ready();
    window.setSize(1380, 900);
    const local = await createLocalWorkspace("#welcome-create");
    // The fake CLI blocks until the desktop answers the live request.
    for (const allow of [true, false]) {
      if (!allow) window.setSize(900, 620);
      const turn = await send(
        allow ? "Launch the local preview" : "Ask about the preview again",
        local.id,
      );
      assert.equal(turn.permissionMode, "edits");
      await until(
        () =>
          js(`!document.querySelector('#command-request').hidden &&
      document.querySelector('.workspace-row.selected .row-reason').textContent.includes('needs permission')`),
        "permission request visible in the conversation and sidebar",
      );
      assert.equal(await text("#requested-command"), "npm run desktop");
      assert.equal(await text("#permission-label"), "Next message");
      // Selecting a mode for the next draft must leave this request pending.
      await clickAtCenter("#permission-toggle");
      await clickAtCenter("#full-access-keep");
      assert.ok((await call<RunView>("getRun", [turn.id])).permissionRequest);
      if (allow) await capture("permission-request");
      else {
        await until(
          () =>
            js(
              `document.querySelector('#full-access-confirm').matches(':popover-open') === false`,
            ),
          "permission picker closed",
        );
        assert.ok(
          await js(`['#requested-command','#request-actions','#cancel-run'].every(selector => {
          const box = document.querySelector(selector).getBoundingClientRect();
          return box.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth && box.left >= 0;
        })`),
          "the command, decision and Stop stay visible in a compact window",
        );
        await capture("permission-compact");
      }
      await clickAtCenter(
        allow
          ? "#request-actions .warning"
          : "#request-actions button:first-child",
      );
      await until(
        async () =>
          (await call<RunView>("getRun", [turn.id])).status === "completed",
        "the same message continues after the decision",
      );
      assert.equal(
        (await call<RunView>("getRun", [turn.id])).permissionMode,
        allow ? "full" : "edits",
      );
      await until(
        () =>
          js(
            `document.querySelector('#command-request').hidden && !document.querySelector('.turn.is-working')`,
          ),
        "permission prompt cleared",
      );
      assert.equal(await text("#permission-mode"), "Edits only");
    }

    console.log(
      `[ARGENT_SMOKE]${JSON.stringify({ passed: true, suite, elapsedMs: Date.now() - started })}`,
    );
    return;
  }
  if (suite === "commands") {
    await ready();
    await checkCommands(await createLocalWorkspace("#welcome-create"));
    console.log(
      `[ARGENT_SMOKE]${JSON.stringify({
        passed: true,
        suite,
        commandConfigurationApproved: true,
        candidateConsentRecorded: true,
        separateRunConsentAndOutcome: true,
        elapsedMs: Date.now() - started,
      })}`,
    );
    return;
  }

  // First launch: draft a message, choose a local repository or try the demo.
  await ready();
  await until(
    () => js(`!document.querySelector('#welcome').hidden`),
    "welcome",
  );
  await js(`document.querySelector('.welcome-art').decode()`);
  await capture("welcome");
  window.setSize(900, 620);
  await capture("welcome-compact");
  assert.ok(
    await js(`(() => {
    const first = document.querySelector('#welcome-model').getBoundingClientRect();
    const last = document.querySelector('#welcome-send').getBoundingClientRect();
    return Math.abs(first.top + first.bottom - last.top - last.bottom) < 2;
  })()`),
    "default welcome actions share a row at compact width",
  );
  assert.equal(
    await js(`['#welcome-input', '#welcome-create', '#welcome-demo', '#welcome-send'].every(selector => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth &&
        rect.top >= 0 && rect.bottom <= innerHeight;
    })`),
    true,
    "the first-message field and its actions fit the compact window",
  );
  await js(
    `document.querySelector('#service-menu').click(); document.querySelector('#service-toggle').click(); document.querySelector('#service-stop-confirm').click()`,
  );
  await until(
    () =>
      js(`document.querySelector('#reconnect-inline').checkVisibility() &&
      !document.querySelector('#reconnect-inline').disabled &&
      document.querySelector('#welcome-create').disabled`),
    "first-launch recovery remains accessible before choosing a repository",
  );
  await js(`document.querySelector('#reconnect-inline').click()`);
  await ready();
  window.setSize(1380, 900);
  assert.deepEqual(
    await js(
      `Array.from(document.querySelectorAll('#welcome button, #welcome select, #welcome input')).filter(b => b.getClientRects().length).map(b=>b.id)`,
    ),
    ["welcome-model", "welcome-create", "welcome-demo", "welcome-send"],
    "one picker plus the repository, scripted demo and send actions",
  );

  // Bundled fonts, icons and brand images load through the asset allowlist.
  assert.equal(
    await js(
      `document.fonts.ready.then(() => Promise.all(['13px Manrope', '600 15px Inter', '12px "JetBrains Mono"'].map(font => document.fonts.load(font)))).then(sets => sets.every(set => set.length > 0))`,
    ),
    true,
    "bundled fonts load",
  );
  assert.equal(
    await js(
      `Promise.all(Array.from(document.images).map(img => img.decode().then(() => img.naturalWidth > 0, () => false))).then(all => all.every(Boolean))`,
    ),
    true,
    "brand images load",
  );
  assert.equal(
    await js(
      `Array.from(document.querySelectorAll('.icon')).every(icon => getComputedStyle(icon).maskImage !== 'none')`,
    ),
    true,
  );
  assert.equal(
    await js(
      `Math.min(...Array.from(document.querySelectorAll('.icon-button, .button, .send-button')).filter(button => button.getClientRects().length).map(button => button.getBoundingClientRect().height)) >= 24`,
    ),
    true,
  );

  // Settings is one page and returns focus on Escape.
  await js(
    `document.querySelector('#settings-open').focus(); document.querySelector('#settings-open').click()`,
  );
  assert.equal(
    await js(`document.querySelector('#settings-dialog').open`),
    true,
  );
  assert.match(
    await text("#settings-dialog"),
    /Not connected|planned and not connected/,
  );
  await capture("settings");
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await until(
    () => js(`!document.querySelector('#settings-dialog').open`),
    "Escape closes settings",
  );
  assert.equal(await js(`document.activeElement.id`), "settings-open");
  // A real click on the backdrop closes it the same way.
  await js(`document.querySelector('#settings-open').click()`);
  await until(
    () => js(`document.querySelector('#settings-dialog').open`),
    "settings reopened",
  );
  for (const type of ["mouseDown", "mouseUp"] as const)
    window.webContents.sendInputEvent({ type, x: 12, y: 300, clickCount: 1 });
  await until(
    () => js(`!document.querySelector('#settings-dialog').open`),
    "a backdrop click closes settings",
  );
  assert.equal(await js(`document.activeElement.id`), "settings-open");

  // Opening the scripted demo carries the draft without submitting it.
  await js(
    `document.querySelector('#welcome-input').value = 'Draft from welcome'; document.querySelector('#welcome-input').dispatchEvent(new Event('input'));`,
  );
  await js(`document.querySelector('#welcome-demo').click()`);
  assert.equal(
    await js(`document.querySelector('#workspace-dialog').open`),
    true,
  );
  await js(
    `document.querySelector('#repository-input').value = 'https://example.com/repository'; document.querySelector('#workspace-form').requestSubmit();`,
  );
  await until(
    () => js(`!document.querySelector('#workspace-form-error').hidden`),
    "rejected repository URL",
  );
  assert.equal(
    await js(
      `document.querySelector('#repository-input').getAttribute('aria-invalid')`,
    ),
    "true",
  );
  await capture("form-error");
  await js(
    `document.querySelector('#repository-input').value = 'https://github.com/GregPat22/argent'; document.querySelector('#workspace-form').requestSubmit();`,
  );
  await until(
    () =>
      js(
        `!document.querySelector('#workspace-dialog').open && !!document.querySelector('[data-workspace-id]') && !document.querySelector('#composer-input').disabled`,
      ),
    "demo workspace created",
  );
  const workspace = (await call<Page<Workspace>>("listWorkspaces", []))
    .items[0]!;
  assert.equal(await text("#workspace-title"), "argent");
  assert.equal(
    await js(`document.querySelector('#permission-toggle').hidden`),
    true,
  );
  assert.equal(
    await js(`document.querySelector('#composer-input').value`),
    "Draft from welcome",
  );
  assert.equal(
    (await call<Page<RunView>>("listRuns", [workspace.id])).items.length,
    0,
  );
  await capture("demo-empty");
  await js(`document.querySelector('#workspace-changes').click()`);
  assert.match(await text("#changes-status"), /Scripted demo.*no real diff/);
  assert.equal(
    await js(`document.querySelector('#changes-refresh').disabled`),
    true,
  );
  await js(`document.querySelector('#changes-close').click()`);
  await js(`document.querySelector('#workspace-commands').click()`);
  assert.match(
    await text("#commands-status"),
    /Scripted demo.*no command configuration/,
  );
  assert.deepEqual(
    await js(
      `[document.querySelector('#commands-refresh').disabled, document.querySelector('#commands-approve').disabled]`,
    ),
    [true, true],
  );
  await js(`document.querySelector('#commands-close').click()`);

  // Search jumps to workspaces with arrows and Enter.
  await js(`document.querySelector('#search-nav').click()`);
  assert.equal(
    await js(`document.querySelector('#navigation-dialog').open`),
    true,
  );
  await js(
    `document.querySelector('#workspace-search').value = 'no-match-anywhere'; document.querySelector('#workspace-search').dispatchEvent(new Event('input'));`,
  );
  assert.match(await text("#search-summary"), /No matches/);
  await js(
    `document.querySelector('#workspace-search').value = 'argent'; document.querySelector('#workspace-search').dispatchEvent(new Event('input'));`,
  );
  assert.ok(
    (await js<number>(`document.querySelectorAll('.search-result').length`)) >=
      1,
  );
  await capture("palette");
  await js(
    `document.querySelector('#workspace-search').focus(); document.querySelector('#navigation-dialog').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true})); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));`,
  );
  await until(
    () => js(`!document.querySelector('#navigation-dialog').open`),
    "search selection closes the palette",
  );

  for (const [width, height] of [
    [900, 620],
    [1380, 900],
  ]) {
    window.setSize(width!, height!);
    await delay(120);
    assert.equal(
      await js(`document.documentElement.scrollWidth <= innerWidth`),
      true,
    );
    assert.equal(
      await js(
        `(() => { const r = document.querySelector('#composer-submit').getBoundingClientRect(); return r.right <= innerWidth && r.bottom <= innerHeight; })()`,
      ),
      true,
    );
  }

  // Reduced motion removes animation and transitions.
  await window.webContents.debugger.attach("1.3");
  await window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await js(`document.querySelector('#settings-open').click()`);
  assert.equal(
    await js(
      `getComputedStyle(document.querySelector('#settings-dialog')).animationName`,
    ),
    "none",
  );
  assert.equal(
    await js(
      `getComputedStyle(document.querySelector('#settings-open')).transitionDuration`,
    ),
    "0s",
  );
  assert.equal(
    await js(
      `getComputedStyle(document.querySelector('#settings-dialog'), '::backdrop').animationName`,
    ),
    "none",
    "the dialog backdrop also respects reduced motion",
  );
  assert.equal(
    await js(
      `getComputedStyle(document.querySelector('#settings-dialog')).transitionDuration.split(', ').every(value => value === '0s')`,
    ),
    true,
    "dialog enter and exit transitions respect reduced motion",
  );
  await js(`document.querySelector('#settings-dialog').close()`);
  await window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  });
  window.webContents.debugger.detach();

  // Send straight from the composer; the record ends the turn.
  const task = "Inspect durable execution and independently verified artifacts";
  const first = await send(task, workspace.id);
  await until(
    async () =>
      (await call<RunView>("getRun", [first.id])).status === "completed",
    "independent completion",
  );
  await until(
    () =>
      js(
        `!!document.querySelector('.record') && document.querySelector('.record-raw pre').textContent.includes(${JSON.stringify(task)})`,
      ),
    "simulation record rendered",
  );
  assert.match(await text(".record"), /Simulation/);
  window.setSize(900, 620);
  await delay(120);
  await capture("compact");
  window.setSize(1380, 900);
  await delay(120);
  await capture("demo-record");

  const second = await send(
    "Continue this task after the application window closes",
    workspace.id,
  );
  await until(
    async () =>
      (await call<RunView>("getRun", [second.id])).status === "running",
    "run active before window close",
  );
  assert.equal(await js(`document.querySelector('#cancel-run').hidden`), false);
  await capture("demo-working");
  window.close();
  await until(
    async () =>
      (await call<RunView>("getRun", [second.id])).status === "completed",
    "background execution without a window",
  );
  app.emit("activate");
  await until(
    async () => BrowserWindow.getAllWindows().length > 0,
    "reopened window",
  );
  window = BrowserWindow.getAllWindows()[0]!;
  await ready();
  await until(
    () =>
      js(
        `!document.querySelector('#welcome').hidden && !!document.querySelector(${JSON.stringify(`[data-workspace-id="${workspace.id}"]`)})`,
      ),
    "reopened window starts on the welcome screen",
  );
  await js(
    `document.querySelector(${JSON.stringify(`[data-workspace-id="${workspace.id}"]`)}).click()`,
  );
  await until(
    () =>
      js(
        `document.querySelector('#transcript').textContent.includes(${JSON.stringify(second.task)})`,
      ),
    "persisted workspace and conversation restored",
  );

  // Stop from the composer.
  const third = await send("Cancel this simulated task", workspace.id);
  await until(
    () =>
      js(
        `!document.querySelector('#cancel-run').hidden && !document.querySelector('#cancel-run').disabled`,
      ),
    "stop available",
  );
  await js(`document.querySelector('#cancel-run').click()`);
  await until(
    async () =>
      (await call<RunView>("getRun", [third.id])).status === "cancelled",
    "cancellation acknowledged",
  );

  // Stopping the service interrupts a run; it needs review, never a replay.
  const uncertain = await send(
    "Review an interrupted simulation without replaying it",
    workspace.id,
  );
  await until(
    async () =>
      (await call<RunView>("getRun", [uncertain.id])).status === "running",
    "run active before service stop",
  );
  await js(`document.querySelector('#service-menu').click()`);
  await capture("service-popover");
  await js(`document.querySelector('#service-toggle').click()`);
  await until(
    () => js(`document.querySelector('#stop-dialog').open`),
    "stop confirmation",
  );
  await js(`document.querySelector('#service-stop-confirm').click()`);
  await until(
    () =>
      js(
        `document.querySelector('#service-status').textContent === 'Service offline'`,
      ),
    "explicit service stop",
  );
  await until(
    () => js(`!document.querySelector('#disconnected-banner').hidden`),
    "offline notice",
  );
  assert.equal(
    await js(`document.querySelector('#composer-input').disabled`),
    true,
  );
  await capture("offline");
  await js(`document.querySelector('#reconnect-inline').click()`);
  await ready();
  await until(
    () => js(`!!document.querySelector('[data-action="resolve"]')`),
    "uncertain run review",
  );
  assert.equal(
    (await call<RunView>("getRun", [uncertain.id])).status,
    "needs_attention",
  );
  assert.equal(await text("#workspace-state"), "Needs review");
  await capture("needs-review");
  await js(`document.querySelector('[data-action="resolve"]').click()`);
  await capture("resolve-dialog");
  await js(
    `document.querySelector('#resolution-input').value = 'Reviewed native UX smoke interruption; abandon the simulation without replay.'; document.querySelector('#resolve-form').requestSubmit();`,
  );
  await until(
    async () =>
      (await call<RunView>("getRun", [uncertain.id])).status === "failed",
    "audited simulation resolution",
  );
  await until(
    () =>
      js(
        `!document.querySelector('#resolve-dialog').open && document.querySelector('#resolution-submit').getAttribute('aria-busy') === 'false'`,
      ),
    "resolution form released",
  );

  // A local repository with a fake Claude Code CLI (set by the harness).
  const before = (await call<Page<Workspace>>("listWorkspaces", [])).items
    .length;
  const local = await createLocalWorkspace("#new-workspace");
  // Spec 0020: at both window sizes the islands fit without horizontal
  // scroll, and the narrower composer stays in view with its note.
  for (const [width, height] of [
    [900, 620],
    [1380, 900],
  ]) {
    window.setSize(width!, height!);
    await delay(160);
    assert.deepEqual(
      await js(`(() => {
        const inside = (selector) => { const box = document.querySelector(selector).getBoundingClientRect(); return box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight; };
        return [document.documentElement.scrollWidth <= innerWidth, inside('#composer-submit') && inside('#chat-model') && inside('#chat-model-label'), inside('#composer-agent-note'), document.querySelector('#composer-agent-note').textContent, inside('.sidebar'), inside('.main-header'), document.querySelector('#composer-form').getBoundingClientRect().width <= 620];
      })()`),
      [true, true, true, "Runs as you · not a sandbox", true, true, true],
      `local workspace at ${width} × ${height}`,
    );
  }
  // The sidebar collapses to its rail by its control, and back with ⌘\.
  const sidebarWidth = () =>
    js<number>(
      `Math.round(document.querySelector('.sidebar').getBoundingClientRect().width)`,
    );
  await js(`document.querySelector('#sidebar-toggle').click()`);
  assert.equal(await sidebarWidth(), 56);
  assert.ok(
    await js(`(() => {
    const button = document.querySelector('#search-nav');
    const box = button.getBoundingClientRect();
    const glyph = button.querySelector('.icon').getBoundingClientRect();
    return Math.abs((box.left + box.right - glyph.left - glyph.right) / 2) < 1 &&
      Math.abs((box.top + box.bottom - glyph.top - glyph.bottom) / 2) < 1;
  })()`),
    "the search glyph is centered on both axes in the rail",
  );
  // The header island clears the window buttons above the rail.
  const buttons = window.getWindowButtonPosition();
  assert.deepEqual(buttons, { x: WINDOW_BUTTONS.x, y: WINDOW_BUTTONS.y });
  assert.ok(
    (await js<number>(
      `document.querySelector('.main-header').getBoundingClientRect().left`,
    )) >=
      buttons!.x + WINDOW_BUTTONS.width + 14,
    "rail: the header clears the window buttons",
  );
  await capture("rail");
  await js(
    `document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify("\\")}, metaKey: true, bubbles: true }))`,
  );
  assert.equal(await sidebarWidth(), 248);
  await js(`document.querySelector('#permission-toggle').click()`);
  assert.equal(
    await js(
      `document.querySelector('#full-access-confirm').matches(':popover-open')`,
    ),
    true,
  );
  assert.equal(await text("#permission-mode"), "Edits only");
  assert.ok(
    await js(
      `document.querySelector('#full-access-confirm').getBoundingClientRect().bottom <= document.querySelector('#composer-form').getBoundingClientRect().top`,
    ),
    "permissions leave the draft visible",
  );
  await capture("local-full-access");
  await js(`document.querySelector('#full-access-allow').click()`);
  assert.equal(await text("#permission-mode"), "Full access · once");
  const localTask = "Write a short note about this repository";
  await js(`document.querySelector('#model-options input[value=sonnet]').click();
    document.querySelector('#effort-options input[value=high]').click();`);
  const localRun = await send(localTask, local.id);
  assert.equal(
    await text("#permission-mode"),
    "Edits only",
    "full access resets",
  );
  await until(
    () =>
      js(
        `document.querySelector('#transcript').textContent.includes('Added notes.txt') && !!document.querySelector('.record')`,
      ),
    "local Claude Code run recorded",
  );
  const finished = await call<RunView>("getRun", [localRun.id]);
  assert.equal(finished.simulation, false);
  assert.equal(finished.permissionMode, "full");
  assert.equal(finished.model, "sonnet");
  assert.equal(finished.effort, "high");
  assert.equal(
    await text(".message-request"),
    "Requested sonnet · high effort",
  );
  await until(
    () =>
      js(`(() => {
    const reason = document.querySelector('.workspace-row.selected .row-reason');
    return reason.textContent.includes("not tested") && reason.scrollWidth <= reason.clientWidth;
  })()`),
    "the sidebar shows the entire untested reason",
  );
  assert.equal(finished.maxRuntimeMs, 1800000);
  assert.deepEqual(
    await js(
      `[document.querySelectorAll('.record .mark.struck').length, document.querySelectorAll('.record .mark.unstruck').length, document.querySelector('.record .tag').textContent, document.querySelector('#transcript').textContent.includes('Write: notes.txt'), document.querySelector('.message-meta').textContent.includes('Full access')]`,
    ),
    [2, 2, "Not tested", true, true],
    "a Claude Code record strikes only the marks Argent has data for",
  );
  // Spec 0020, "Progress lines" and "The next step": the turn's line counts
  // the CLI's one Write request, the record folds into its own line, and the
  // uncommitted change asks for a commit before any check.
  const lastTurn = `[...document.querySelectorAll('#transcript .turn')].at(-1)`;
  assert.match(
    await js<string>(`${lastTurn}.querySelector('.status-text').textContent`),
    /^Worked \d+s · 1 tool call$/,
  );
  assert.equal(
    await js(`${lastTurn}.querySelector('.record-disclosure').open`),
    false,
    "the record starts folded into its line",
  );
  assert.match(
    await js<string>(
      `${lastTurn}.querySelector('.record-disclosure > summary').textContent`,
    ),
    /^Argent recorded [0-9a-f]{7} · 1 file · not tested$/,
  );
  assert.equal(await js("document.querySelector('#next-step')"), null);
  await js("document.querySelector('#workspace-commit').click()");
  assert.equal(await js("document.querySelector('#commit-dialog').open"), true);
  await js("document.querySelector('#commit-close').click()");
  assert.ok(
    await js(`(() => {
      const code = document.querySelector('.says-text ol li .md-pre');
      return code && code.scrollWidth <= code.clientWidth &&
        code.innerText === 'cd "/local/Application Support/Argent Preview/execution/worktrees/12345678-abcd-4321-8444-0123456789ab"' &&
        code.offsetHeight > 2 * parseFloat(getComputedStyle(code).lineHeight);
    })()`),
    "a quoted command wraps within its step without inserting a newline",
  );
  await capture("local-session");
  await js(
    `document.querySelectorAll('.record-disclosure').forEach((item) => { item.open = true; });
    document.querySelector('.steps-disclosure').open = true; document.querySelector('#conversation').scrollTop = 1e6`,
  );
  await capture("local-record");

  // Spec 0020, motion: the light runs only while the turn in view works,
  // reduced motion leaves one still frame, and a hidden window draws no
  // animation frames. The fixture CLI holds this turn until it is released.
  const held = await send(
    "Hold this turn open while motion is checked",
    local.id,
  );
  window.show();
  window.focus();
  await until(
    () =>
      js(
        `!document.hidden && document.querySelector('#texture').dataset.light === 'working' && !!document.querySelector('#texture').dataset.baked && !!document.querySelector('.is-working .status-light')`,
      ),
    "working light over the drawn engraving",
  );
  await until(
    () =>
      js(
        `document.querySelector('.is-working .live-activity')?.textContent === 'Read requested · 24 tool calls'`,
      ),
    "typed activity updates in place",
  );
  assert.ok(
    await js(
      `document.querySelector('.is-working .live-quote').textContent.includes('workspace menu') && !document.querySelector('.is-working details').open && document.querySelectorAll('.is-working .step-tool').length === 24`,
    ),
  );
  await capture("live-commentary");
  // A runner may report reduced motion itself; state the preference under test.
  const debug = window.webContents.debugger;
  debug.attach("1.3");
  await debug.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  });
  const looping = `document.getAnimations().filter(a => a.playState === 'running' && a.effect.getComputedTiming().iterations === Infinity).map(a => a.animationName)`;
  const running = await js<string[]>(looping);
  const state = await js(
    `({ hidden: document.hidden, paused: document.documentElement.dataset.hidden ?? null, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, light: getComputedStyle(document.querySelector('.texture-light')).display, animations: document.getAnimations().map(a => [a.animationName ?? a.constructor.name, a.playState]) })`,
  );
  for (const name of ["light-pass", "light-counter", "label-pass"])
    assert.ok(
      running.includes(name),
      `${name} runs while working: ${JSON.stringify(state)}`,
    );
  const frames = async () => {
    const renderer = window.webContents.getOSProcessId();
    let count = 0;
    let finish = () => {};
    const complete = new Promise<void>((done) => (finish = done));
    const listen = (
      _event: unknown,
      method: string,
      params: { value?: { name: string; pid: number }[] },
    ) => {
      if (method === "Tracing.tracingComplete") finish();
      if (method !== "Tracing.dataCollected") return;
      count += (params.value ?? []).filter(
        (event) => event.pid === renderer && event.name === "DrawFrame",
      ).length;
    };
    debug.on("message", listen);
    await debug.sendCommand("Tracing.start", {
      categories:
        "disabled-by-default-devtools.timeline.frame,devtools.timeline",
      transferMode: "ReportEvents",
    });
    await delay(1000);
    await debug.sendCommand("Tracing.end");
    await complete;
    debug.off("message", listen);
    return count;
  };
  assert.ok((await frames()) > 0, "the light draws while the turn runs");
  await debug.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  assert.deepEqual(
    await js(
      `[${looping}, getComputedStyle(document.querySelector('.texture-light')).display, getComputedStyle(document.querySelector('.is-working .status-light')).display, getComputedStyle(document.querySelector('.texture-rest')).opacity]`,
    ),
    [[], "none", "none", "1"],
    "reduced motion: the engraving, still, with no light",
  );
  await debug.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  });
  // Screenshots turn throttling off; a real window keeps it on.
  window.webContents.setBackgroundThrottling(true);
  window.hide();
  await until(
    () =>
      js(`document.hidden && document.documentElement.dataset.hidden === ''`),
    "hidden window marked for pausing",
  );
  assert.deepEqual(
    await js(
      `document.getAnimations().filter(a => 'animationName' in a && a.playState === 'running').map(a => a.animationName)`,
    ),
    [],
    "every animation is paused",
  );
  assert.equal(await frames(), 0, "a hidden window draws no frames");
  debug.detach();
  window.show();
  window.focus();
  await until(
    () =>
      js(`!document.hidden && !('hidden' in document.documentElement.dataset)`),
    "shown window resumes",
  );
  writeFileSync(join(process.env.ARGENT_DESKTOP_DATA_DIR!, "release-turn"), "");
  await until(
    async () =>
      (await call<RunView>("getRun", [held.id])).status === "completed",
    "held turn released",
  );
  await until(
    () =>
      js(
        `!document.querySelector('.turn.is-working') && document.querySelector('#texture').dataset.light === undefined`,
      ),
    "the light stops when the turn ends",
  );

  // Real temporary Git content; inspection must not create runs or replace evidence.
  const worktree = local.local!.worktreePath;
  renameSync(join(worktree, "README.md"), join(worktree, "renamed.md"));
  unlinkSync(join(worktree, "delete-me.txt"));
  writeFileSync(join(worktree, "binary.bin"), Buffer.from([0, 1, 2, 255]));
  const hostilePath = "<img src=x onerror=alert(1)>\n\u202e.txt";
  writeFileSync(
    join(worktree, hostilePath),
    "<script>window.untrustedChanges = true</script>\n",
  );
  const beforeInspection = await call("artifact", [localRun.id]);
  const beforeRuns = await call("listRuns", [local.id]);
  await js(
    `document.querySelector('#workspace-changes').focus(); document.querySelector('#workspace-changes').click()`,
  );
  await until(
    () => js(`document.querySelectorAll('#changes-files button').length === 5`),
    "live changes list",
  );
  assert.match(await text("#changes-files"), /renamed.*renamed.md/);
  assert.match(await text("#changes-files"), /deleted.*delete-me.txt/);
  await js(
    `Array.from(document.querySelectorAll('#changes-files button')).find(button => button.dataset.path === 'notes.txt').click()`,
  );
  assert.match(
    await text("#changes-diff"),
    /\+Write a short note about this repository/,
  );
  assert.match(await text("#changes-status"), /not tested/);
  await capture("local-changes");
  await js(
    `Array.from(document.querySelectorAll('#changes-files button')).find(button => button.dataset.path === 'binary.bin').click()`,
  );
  assert.match(await text("#changes-diff"), /Binary or non-UTF-8/);
  await js(
    `Array.from(document.querySelectorAll('#changes-files button')).find(button => button.dataset.path === ${JSON.stringify(hostilePath)}).click()`,
  );
  assert.match(
    await text("#changes-diff"),
    /<script>window.untrustedChanges = true<\/script>/,
  );
  assert.equal(
    await js(
      `!!window.untrustedChanges || !!document.querySelector('#changes-files img, #changes-diff script')`,
    ),
    false,
  );
  for (const width of [900, 1100, 1380]) {
    window.setSize(width, 700);
    await delay(100);
    assert.equal(
      await js(
        `document.documentElement.scrollWidth <= innerWidth && document.querySelector('#changes-panel').getBoundingClientRect().right <= innerWidth`,
      ),
      true,
    );
    // The open panel has real width at every size, covering the conversation
    // on narrow windows, and the record's rows stay inside their card.
    await delay(300);
    if (width === 1100) {
      await capture("changes-intermediate");
      assert.ok(
        await sendSharesOptionsRow(),
        "Send stays beside the options in the narrowest composer",
      );
      assert.ok(
        await js(`['.main-header', '.composer-bar', '.composer-foot', '#chat-model', '#chat-model-label'].every(selector => {
        const node = document.querySelector(selector);
        return node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1;
      })`),
        "the header and composer fit beside the dock at its breakpoint",
      );
    }
    assert.ok(
      (await js<number>(
        `document.querySelector('#changes-panel').getBoundingClientRect().width`,
      )) > 300,
    );
    assert.equal(
      await js(
        `[...document.querySelectorAll('.record')].every((card) => { const edge = card.getBoundingClientRect().right; return [...card.querySelectorAll('.record-field')].every((row) => row.getBoundingClientRect().right <= edge + 1); })`,
      ),
      true,
    );
  }
  // Wide windows dock the panel beside the conversation; it does not cover it.
  await delay(300);
  assert.equal(
    await js(
      `document.querySelector('#conversation').getBoundingClientRect().right <= document.querySelector('#changes-panel').getBoundingClientRect().left + 1`,
    ),
    true,
  );
  await capture("changes-docked");
  writeFileSync(join(worktree, "notes.txt"), "Updated by smoke fixture\n");
  await js(`document.querySelector('#changes-refresh').click()`);
  await until(
    () => js(`!document.querySelector('#changes-refresh').disabled`),
    "manual refresh settles",
  );
  await js(
    `Array.from(document.querySelectorAll('#changes-files button')).find(button => button.dataset.path === 'notes.txt').click()`,
  );
  assert.match(await text("#changes-diff"), /Updated by smoke fixture/);
  await js(`document.querySelector('#changes-diff').focus()`);
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await until(
    () =>
      js(
        `!document.querySelector('#changes-panel').classList.contains('is-open')`,
      ),
    "Escape closes changes",
  );
  assert.equal(await js(`document.activeElement.id`), "workspace-changes");
  assert.deepEqual(await call("artifact", [localRun.id]), beforeInspection);
  assert.deepEqual(await call("listRuns", [local.id]), beforeRuns);

  await js(`document.querySelector('#workspace-menu-button').click()`);
  await capture("workspace-menu");
  await js(`document.querySelector('#workspace-parallel').click()`);
  await confirmAgent("Create workspace");
  await until(
    async () =>
      (await call<Page<Workspace>>("listWorkspaces", [])).items.length ===
      before + 2,
    "parallel local workspace",
  );
  const parallel = (await call<Page<Workspace>>("listWorkspaces", []))
    .items[0]!;
  assert.equal(parallel.local?.repositoryPath, local.local!.repositoryPath);
  assert.notEqual(parallel.local?.branch, local.local!.branch);
  await until(
    () =>
      js(
        `document.querySelector('#workspace-branch').textContent === ${JSON.stringify(parallel.local!.branch)}`,
      ),
    "parallel workspace selected",
  );
  assert.equal(
    await js(`document.querySelectorAll('.repo-group').length`),
    2,
    "workspaces group by repository",
  );
  // Step 4 of spec 0020: every row's reason from the store's summary, and
  // Needs you for another workspace whose agent run failed.
  const rowReason = (id: string) =>
    js<string>(
      `document.querySelector('[data-workspace-id="${id}"] .row-reason')?.textContent ?? ''`,
    );
  await until(
    async () => (await rowReason(parallel.id)) === "No task yet",
    "a new workspace's reason line",
  );
  assert.match(
    await rowReason(local.id),
    /^[0-9a-f]{7} recorded · not tested$|^Claude Code cancelled$|^Checks (passed|failed) on [0-9a-f]{7}$/,
  );
  await send("Fail this turn", parallel.id);
  await until(
    async () =>
      (await call<Page<RunView>>("listRuns", [parallel.id])).items[0]
        ?.status === "failed",
    "the failing turn ends failed",
  );
  await js(
    `document.querySelector('[data-workspace-id="${local.id}"]').click()`,
  );
  await until(
    () => js(`!document.querySelector('#card-needs').hidden`),
    "Needs you lists the failed workspace",
  );
  assert.equal(
    await js(
      `document.querySelector('#card-needs-head').getAttribute('aria-label')`,
    ),
    `Needs you: 1 workspace needs you, ${parallel.name ?? parallel.local!.branch}`,
  );
  assert.equal(await rowReason(parallel.id), "Last task failed");
  assert.equal(
    await js(
      `document.querySelector('[data-workspace-id="${parallel.id}"] .row-glyph').getAttribute('aria-label')`,
    ),
    "Needs you",
  );
  await capture("needs-you");
  await js(`document.querySelector('#card-needs-head').click()`);
  await js(`document.querySelector('#card-needs-body .needs-row').click()`);
  await until(
    () =>
      js(
        `document.querySelector('#workspace-branch').textContent === ${JSON.stringify(parallel.local!.branch)}`,
      ),
    "Needs you opens the workspace",
  );
  await capture("parallel");
  const screenshot = shots;
  if (shots) {
    await delay(200);
    writeFileSync(shots, (await window.webContents.capturePage()).toPNG());
  }
  const parallelPath = parallel.local!.worktreePath;
  writeFileSync(
    join(parallelPath, "staged.txt"),
    "Reviewed from the desktop.\n",
  );
  execFileSync("git", ["add", "--", "staged.txt"], { cwd: parallelPath });
  await js("document.querySelector('#card-roadmap-head').click()");
  await until(
    () =>
      js(
        `Array.from(document.querySelectorAll('#card-roadmap-body button')).some(b=>b.textContent==='Follow ROADMAP.md')`,
      ),
    "base roadmap available",
  );
  await js(
    `Array.from(document.querySelectorAll('#card-roadmap-body button')).find(b=>b.textContent==='Follow ROADMAP.md').click()`,
  );
  await until(
    () => js(`!!document.querySelector('#card-roadmap-body .plan-children')`),
    "nested roadmap",
  );
  await js(
    `document.querySelector('.map-launch').click(); document.querySelector('#map-changes summary').click()`,
  );
  await until(
    () =>
      js(
        `document.querySelector('#map-files').textContent.includes('staged.txt')`,
      ),
    "the map shares the Changes reading",
  );
  assert.equal(
    await js(`document.querySelectorAll('#map-branches .map-branch').length`),
    2,
  );
  for (const [width, height] of [
    [900, 620],
    [1380, 900],
  ] as const) {
    window.setSize(width, height);
    await delay(200);
    assert.ok(
      await js(
        `['#project-map','.map-worktrees','.map-plan'].every(s=>{const el=document.querySelector(s);return el.clientWidth>0 && el.scrollWidth<=el.clientWidth})`,
      ),
    );
    await capture("project-map-" + width);
  }
  await js(
    `document.querySelector('#map-close').click(); document.querySelector('#card-roadmap-head').click()`,
  );
  await js(`document.querySelector('#workspace-menu-button').click(); document.querySelector('#workspace-commit').click();
    document.querySelector('#commit-author').value='Fixture';
    document.querySelector('#commit-email').value='fixture@example.invalid';
    document.querySelector('#commit-message').value='Record staged fixture';
    document.querySelector('#commit-review').click()`);
  await until(
    () => js(`!document.querySelector('#commit-confirm').disabled`),
    "staged commit reviewed",
  );
  assert.match(await text("#commit-files"), /staged.txt/);
  assert.match(
    await text("#commit-status"),
    /Fixture <fixture@example.invalid>/,
  );
  await capture("staged-commit");
  await js(`document.querySelector('#commit-confirm').click()`);
  await until(
    () =>
      js(
        `document.querySelector('#commit-status').textContent.startsWith('Created commit ')`,
      ),
    "staged commit recorded",
  );
  const committedTip = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: parallelPath,
    encoding: "utf8",
  }).trim();
  assert.match(await text("#commit-status"), new RegExp(committedTip));
  assert.notEqual(committedTip, parallel.local!.baseSha);
  await js(`document.querySelector('#commit-close').click()`);
  // Archive through a real right-click on the workspace's sidebar row.
  await rightClick(`#workspace-list [data-workspace-id="${parallel.id}"]`);
  await until(
    () =>
      js(
        `document.querySelector('#row-menu').matches(':popover-open') && [...document.querySelectorAll('#row-menu .menu-item')].map(b => b.textContent.trim()).join('|') === 'Rename workspace…|Archive workspace…|Copy worktree path|New workspace from this repository'`,
      ),
    "row menu opened by right-click",
  );
  await capture("row-menu");
  await js(
    `document.querySelector('#row-menu [data-for="workspace-archive"]').click()`,
  );
  assert.equal(
    await js(`document.querySelector('#row-menu').matches(':popover-open')`),
    false,
  );
  assert.equal(
    await js(`document.querySelector('#archive-dialog').open`),
    true,
  );
  await until(
    () =>
      js(
        `document.querySelector('#archive-status').textContent.includes('No file will be lost') && !document.querySelector('#archive-confirm').disabled`,
      ),
    "archive review found nothing in the way",
  );
  assert.equal(
    await text("#archive-target"),
    `repository / ${parallel.local!.branch}`,
  );
  await capture("archive-confirmation");
  await js(`document.querySelector('#archive-confirm').click()`);
  await until(
    () =>
      js(
        `document.querySelector('#workspace-state').textContent === 'Archived'`,
      ),
    "clean worktree archived",
  );
  await until(
    () =>
      js(
        `document.querySelector('.archived-group').open && document.querySelector('.archived-group [data-workspace-id="${parallel.id}"]').checkVisibility() && !document.querySelector('.repo-group > .repo-rows [data-workspace-id="${parallel.id}"]')`,
      ),
    "archived workspace visible under its repository",
  );
  await capture("archived-in-sidebar");
  assert.ok(
    await js(`(() => {
      const notice = document.querySelector('#archived-notice');
      const restore = document.querySelector('#archived-restore');
      const box = restore.getBoundingClientRect();
      return notice.textContent.includes(${JSON.stringify(parallel.local!.branch)}) &&
        !document.querySelector('#composer-form').checkVisibility() && !restore.disabled &&
        notice.scrollWidth <= notice.clientWidth && box.width > 0 && box.bottom <= innerHeight;
    })()`),
    "the archive explanation and Restore are visible in full where a message would go",
  );
  assert.equal(existsSync(parallel.local!.worktreePath), false);
  assert.equal(
    execFileSync(
      "git",
      ["rev-parse", "--verify", `refs/heads/${parallel.local!.branch}`],
      { cwd: parallel.local!.repositoryPath },
    )
      .toString()
      .trim(),
    committedTip,
  );
  assert.equal(
    await js(
      `document.querySelector('#composer-input').disabled && !document.querySelector('#workspace-checks').disabled`,
    ),
    true,
  );
  // Right-clicking an archived row still opens its workspace menu.
  await rightClick(`.archived-group [data-workspace-id="${parallel.id}"]`);
  await until(
    () =>
      js(
        `document.querySelector('#row-menu').matches(':popover-open') && !!document.querySelector('#row-menu [data-for="workspace-restore"]') && !document.querySelector('#row-menu [data-for="workspace-archive"]')`,
      ),
    "row menu offers Restore for an archived workspace",
  );
  await capture("row-menu-restore");
  await js(
    `document.querySelector('#row-menu [data-for="workspace-restore"]').click()`,
  );
  await until(
    () =>
      js(
        `!document.querySelector('.archived-group') && !!document.querySelector('.repo-group > .repo-rows [data-workspace-id="${parallel.id}"]') && document.querySelector('#workspace-state').textContent !== 'Archived' && !document.querySelector('#composer-input').disabled`,
      ),
    "archived workspace restored to the main list",
  );
  await capture("restored");
  assert.equal(existsSync(parallel.local!.worktreePath), true);
  assert.equal(
    execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: parallel.local!.worktreePath,
      encoding: "utf8",
    }).trim(),
    committedTip,
  );
  assert.equal(
    execFileSync("git", ["symbolic-ref", "HEAD"], {
      cwd: parallel.local!.worktreePath,
      encoding: "utf8",
    }).trim(),
    `refs/heads/${parallel.local!.branch}`,
  );
  // A list longer than the smallest window: the archived row must be inside
  // the scrolling sidebar, not merely rendered below its edge.
  window.setSize(900, 620);
  const crowd: string[] = [];
  for (let index = 0; index < 10; index++)
    crowd.push(
      (await call<Workspace>("createLocalWorkspace", [local.id, "claude-code"]))
        .id,
    );
  const newest = crowd.at(-1)!;
  await until(
    () => js(`!!document.querySelector('[data-workspace-id="${newest}"]')`),
    "a long workspace list",
  );
  await js(
    `document.querySelector('.sidebar-scroll').scrollTop = 0; document.querySelector('[data-workspace-id="${newest}"]').click()`,
  );
  await until(
    () => js(`!document.querySelector('#workspace-archive').disabled`),
    "the newest workspace can be archived",
  );
  // Work that Git's status leaves out, beside work that it shows, and a
  // settings file inside a dependency folder: each is named before consent.
  const crowded = (
    await call<Page<Workspace>>("listWorkspaces", [])
  ).items.find(({ id }) => id === newest)!.local!;
  const inside = (...parts: string[]) => join(crowded.worktreePath, ...parts);
  writeFileSync(
    join(crowded.repositoryPath, ".git", "info", "exclude"),
    "node_modules/\n",
  );
  execFileSync("git", ["update-index", "--assume-unchanged", "README.md"], {
    cwd: crowded.worktreePath,
  });
  writeFileSync(inside("README.md"), "a hidden edit\n");
  writeFileSync(inside("second.txt"), "scratch\n");
  mkdirSync(inside("node_modules", "pkg"), { recursive: true });
  writeFileSync(inside("node_modules", "pkg", "index.js"), "\n");
  writeFileSync(inside("node_modules", ".env.local"), "KEY=fixture\n");
  await js(`document.querySelector('#workspace-archive').click()`);
  await until(
    () => js(`!!document.querySelector('#archive-rebuildable')`),
    "the newest workspace's review",
  );
  await capture("archive-mixed-review");
  assert.deepEqual(
    await js(
      `Array.from(document.querySelectorAll('#archive-contents li')).map(item => item.textContent)`,
    ),
    [
      "README.md · not shown by git status",
      "second.txt",
      "node_modules/.env.local",
      "node_modules/ · 1 file",
    ],
  );
  await js(
    `document.querySelector('#archive-changes').click(); document.querySelector('#archive-rebuildable').click()`,
  );
  assert.equal(
    await js(`document.querySelector('#archive-confirm').disabled`),
    true,
    "the settings file still needs its own choice",
  );
  await js(`document.querySelector('#archive-ignored').click()`);
  await js(`document.querySelector('#archive-confirm').click()`);
  await until(
    () =>
      js(
        `!!document.querySelector('.archived-group [data-workspace-id="${newest}"]')`,
      ),
    "the newest workspace archived",
  );
  await capture("archived-in-long-list");
  const inSidebar = (selector: string) =>
    js<{ inside: boolean; list: number[]; row: number[] }>(`(() => {
      const list = document.querySelector('.sidebar-scroll').getBoundingClientRect();
      const row = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { inside: row.top >= list.top && row.bottom <= list.bottom, list: [list.top, list.bottom], row: [row.top, row.bottom] };
    })()`);
  const placed = await inSidebar(
    `.archived-group [data-workspace-id="${newest}"]`,
  );
  assert.ok(
    placed.inside,
    `the archived row is inside the visible list: ${JSON.stringify(placed)}`,
  );
  // Folding by keyboard keeps the place across refreshes, so Tab goes on.
  await js(`document.querySelector('.archived-group > summary').focus()`);
  const onHeading = () =>
    js<boolean>(
      `document.activeElement === document.querySelector('.archived-group > summary')`,
    );
  for (const open of [false, true]) {
    press("Space");
    await until(
      () => js(`document.querySelector('.archived-group').open === ${open}`),
      `Archived ${open ? "unfolded" : "folded"} by keyboard`,
    );
    await delay(1500);
    assert.ok(await onHeading(), "a refresh leaves focus on the heading");
  }
  await call("renameWorkspace", [local.id, "Renamed meanwhile"]);
  await until(
    async () =>
      (await text(`[data-workspace-id="${local.id}"] .row-label`)) ===
      "Renamed meanwhile",
    "a rebuilt list",
  );
  assert.ok(await onHeading(), "a rebuilt list leaves focus on the heading");
  press("Tab");
  await until(
    () => js(`document.activeElement?.dataset?.workspaceId === '${newest}'`),
    "Tab goes from the heading to the archived row",
  );
  await capture("archived-keyboard");
  console.log(
    `[ARGENT_SMOKE]${JSON.stringify({
      passed: true,
      suite,
      elapsedMs: Date.now() - started,
      simulation: true,
      archivedRowInView: true,
      foldKeepsFocus: true,
      workspaceArchived: true,
      workspaceRestored: true,
      welcome: true,
      composerSendsDirectly: true,
      fullAccessConfirmedAndReset: true,
      desktopSizes: [
        [900, 620],
        [1380, 900],
      ],
      bundledFonts: true,
      keyboardSearch: true,
      reducedMotion: true,
      localIconAssets: true,
      formValidation: true,
      uncertaintyRecovery: true,
      localWorkspace: true,
      honestRecord: true,
      liveChanges: true,
      changesKeyboardClose: true,
      parallelWorkspace: true,
      workspaceId: workspace.id,
      verifiedRun: first.id,
      backgroundRun: second.id,
      cancelledRun: third.id,
      rendererIsolation: true,
      windowReopened: true,
      serviceRestarted: true,
      screenshot,
    })}`,
  );
}
