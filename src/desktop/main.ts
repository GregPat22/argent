import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  nativeTheme,
  protocol,
  session,
} from "electron";
import { readModelCatalog } from "./model-catalog.js";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Workspace, Page } from "../domain.js";
import type { WorkspaceSummary } from "../workspace-summary.js";
import {
  AttentionNotifications,
  OPERATIONS,
} from "./attention-notifications.js";
import { APP_URL, DesktopClient, trustedSender } from "./bridge.js";
import { ensureService } from "./service-client.js";
import { WINDOW_BUTTONS } from "./window-chrome.js";

if (process.env.ARGENT_DESKTOP_SMOKE === "1")
  console.log("[ARGENT_STAGE] main module loaded");
app.setName("Argent");
if (process.env.ARGENT_DESKTOP_DATA_DIR)
  app.setPath("userData", process.env.ARGENT_DESKTOP_DATA_DIR);
protocol.registerSchemesAsPrivileged([
  { scheme: "argent", privileges: { standard: true, secure: true } },
]);
const ownsApp = app.requestSingleInstanceLock();
if (!ownsApp) app.quit();
else {
  // Let Electron finish evaluating the entry module before awaiting its ready event.
  void (async () => {
    let window: BrowserWindow | null = null;
    app.on("second-instance", () => {
      window?.show();
      window?.focus();
    });
    await app.whenReady();
    // Packaged apps use their bundle icon so macOS retains its native masking.
    // A raw Dock override bypasses that presentation while the app is running.
    if (process.platform === "darwin" && !app.isPackaged) {
      const updateDockIcon = () => {
        const artwork = nativeTheme.shouldUseDarkColors
          ? "argent-app-icon-macos-dark.png"
          : "argent-app-icon-macos.png";
        app.dock?.setIcon(
          fileURLToPath(new URL(`../../ui/${artwork}`, import.meta.url)),
        );
      };
      updateDockIcon();
      nativeTheme.on("updated", updateDockIcon);
    }
    if (process.env.ARGENT_DESKTOP_SMOKE === "1")
      console.log("[ARGENT_STAGE] electron ready");
    const directory = join(app.getPath("userData"), "execution");
    // The development smoke test cannot drive a native dialog.
    const smokeRepository =
      process.env.ARGENT_DESKTOP_SMOKE === "1"
        ? process.env.ARGENT_DESKTOP_SMOKE_REPOSITORY
        : undefined;
    const client = new DesktopClient(
      directory,
      async () => {
        if (smokeRepository) return smokeRepository;
        // The folder comes only from this native dialog, never from the renderer.
        const options = {
          title: "Choose a Git repository",
          buttonLabel: "Create workspace",
          message:
            "Argent creates a separate worktree for the selected repository. If you chose Send, your message starts there with Edits only. The selected agent runs as you, outside a sandbox.",
          properties: ["openDirectory" as const],
        };
        const result = window
          ? await dialog.showOpenDialog(window, options)
          : await dialog.showOpenDialog(options);
        return result.canceled || !result.filePaths[0]
          ? null
          : result.filePaths[0];
      },
      async () => {
        if (smokeRepository) return "claude-code";
        const options = {
          message: "Choose an agent for this workspace",
          detail:
            "Follow-ups stay with this agent. You can choose a model for each message. Local agents run as you, outside a sandbox.",
          buttons: ["Claude Code", "Codex", "Cancel"],
          defaultId: 0,
          cancelId: 2,
        };
        const { response } = window
          ? await dialog.showMessageBox(window, options)
          : await dialog.showMessageBox(options);
        return response === 0 ? "claude-code" : response === 1 ? "codex" : null;
      },
    );
    const assets = fileURLToPath(new URL("../../ui/", import.meta.url));
    // Only the packaged renderer files, matched by strict names when the app
    // starts: its own modules, stylesheet, brand images, icons and fonts.
    const allowed = new Map([
      ["/index.html", "text/html"],
      ["/styles.css", "text/css"],
      ["/argent-icon.webp", "image/webp"],
      ["/argent-wordmark.webp", "image/webp"],
      ["/turned-silver.webp", "image/webp"],
    ]);
    for (const name of readdirSync(assets)) {
      if (/^[a-z0-9-]+\.js$/.test(name))
        allowed.set(`/${name}`, "text/javascript");
    }
    for (const name of readdirSync(join(assets, "icons"))) {
      if (/^[a-z0-9-]+\.svg$/.test(name))
        allowed.set(`/icons/${name}`, "image/svg+xml");
    }
    for (const name of readdirSync(join(assets, "fonts"))) {
      if (/^[a-z0-9-]+\.woff2$/.test(name))
        allowed.set(`/fonts/${name}`, "font/woff2");
    }
    // Ask the OS for local product icons. No remote assets or user-provided paths.
    async function installedIcon(scheme: string, names: string[]) {
      const info = await app
        .getApplicationInfoForProtocol(scheme + "://")
        .catch(() => null);
      if (
        !info ||
        info.icon.isEmpty() ||
        !names.some(
          (name) => info.path === join("/Applications", name + ".app"),
        )
      )
        return null;
      return new Uint8Array(info.icon.toPNG());
    }
    const [claudeIcon, codexIcon] = await Promise.all([
      installedIcon("claude", ["Claude"]),
      installedIcon("codex", ["Codex", "ChatGPT"]),
    ]);
    const productIcons = new Map<string, Uint8Array>();
    if (claudeIcon) productIcons.set("/claude.png", claudeIcon);
    if (codexIcon) productIcons.set("/codex.png", codexIcon);
    const csp =
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
    protocol.handle("argent", (request) => {
      const url = new URL(request.url);
      const product = productIcons.get(url.pathname);
      const type = product ? "image/png" : allowed.get(url.pathname);
      if (url.host !== "app" || !type || request.method !== "GET" || url.search)
        return new Response("Not found", { status: 404 });
      try {
        return new Response(
          product ?? readFileSync(join(assets, url.pathname.slice(1))),
          {
            headers: {
              "Content-Type": type,
              "Content-Security-Policy": csp,
              "X-Content-Type-Options": "nosniff",
            },
          },
        );
      } catch {
        return new Response("Packaged resource unavailable", { status: 404 });
      }
    });
    session.defaultSession.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    session.defaultSession.setPermissionCheckHandler(() => false);
    const notifications = new AttentionNotifications();
    const listed = new Map<string, Workspace>();
    const banners = new Map<string, Notification>();
    /** This window's commit, publication and archive requests in flight. */
    const operating = new Map<string, number>();
    function notify(workspace: Workspace, reason: string) {
      if (!Notification.isSupported()) return;
      const id = workspace.id;
      banners.get(id)?.close();
      const banner = new Notification({
        title: "Argent needs you",
        body: (workspace.name ?? workspace.local!.branch) + " · " + reason,
      });
      banners.set(id, banner);
      banner.once("close", () => {
        if (banners.get(id) === banner) banners.delete(id);
      });
      banner.once("click", () => {
        const needsWindow = !window;
        const target = window ?? createWindow();
        if (target.isMinimized()) target.restore();
        target.show();
        target.focus();
        const open = () => target.webContents.send("argent:attention", id);
        if (needsWindow || target.webContents.isLoadingMainFrame())
          target.webContents.once("did-finish-load", open);
        else open();
      });
      banner.show();
    }
    ipcMain.handle(
      "argent:call",
      async (event, method: unknown, args: unknown) => {
        if (
          !window ||
          event.sender.id !== window.webContents.id ||
          !trustedSender(
            event.senderFrame?.url ?? "",
            event.senderFrame === window.webContents.mainFrame,
          )
        ) {
          return { ok: false, error: "Untrusted desktop caller" };
        }
        if (method === "modelCatalog" && Array.isArray(args) && !args.length) {
          const catalog =
            process.env.ARGENT_DESKTOP_SMOKE === "1"
              ? await readModelCatalog(app.getPath("userData"))
              : await readModelCatalog(
                  app.getPath("home"),
                  process.env.CLAUDE_CONFIG_DIR,
                );

          if (claudeIcon) catalog["claude-code"].icon = "./claude.png";
          if (codexIcon) catalog.codex.icon = "./codex.png";
          return { ok: true, value: catalog };
        }
        // A summary read that overlaps one of this window's own commit,
        // publication or archive requests says nothing yet about its outcome.
        const overlapping = new Set(operating.keys());
        const target =
          typeof method === "string" &&
          OPERATIONS.has(method) &&
          Array.isArray(args) &&
          typeof args[0] === "string"
            ? args[0]
            : null;
        if (target) operating.set(target, (operating.get(target) ?? 0) + 1);
        let reply;
        try {
          reply = await client.call(method, args);
        } finally {
          if (target) {
            const count = operating.get(target)! - 1;
            if (count) operating.set(target, count);
            else operating.delete(target);
          }
        }
        for (const id of operating.keys()) overlapping.add(id);
        if (reply.ok && method === "listWorkspaces") {
          for (const workspace of (reply.value as Page<Workspace>).items)
            listed.set(workspace.id, workspace);
        } else if (reply.ok && method === "getWorkspace") {
          const workspace = reply.value as Workspace;
          listed.set(workspace.id, workspace);
        } else if (reply.ok && method === "workspaceSummaries") {
          notifications.observe(
            listed,
            reply.value as WorkspaceSummary[],
            notify,
            overlapping,
          );
        }
        return reply;
      },
    );

    function createWindow(): BrowserWindow {
      const created = new BrowserWindow({
        width: 1380,
        height: 900,
        minWidth: 900,
        minHeight: 620,
        title: "Argent",
        backgroundColor: "#08090c",
        titleBarStyle: "hiddenInset",
        trafficLightPosition: { x: WINDOW_BUTTONS.x, y: WINDOW_BUTTONS.y },
        webPreferences: {
          preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
        },
      });
      window = created;
      created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      created.webContents.on("will-navigate", (event, url) => {
        if (url !== APP_URL) event.preventDefault();
      });
      created.webContents.on("will-attach-webview", (event) =>
        event.preventDefault(),
      );
      created.once("closed", () => {
        if (window === created) window = null;
      });
      void created
        .loadURL(APP_URL)
        .catch(() =>
          dialog.showErrorBox(
            "Argent could not open",
            "Rebuild the desktop resources and launch again.",
          ),
        );
      return created;
    }

    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: "Argent",
          submenu: [
            { role: "about" },
            { type: "separator" },
            {
              label: "Show Argent",
              click: () => {
                if (!window) createWindow();
                else {
                  window.show();
                  window.focus();
                }
              },
            },
            {
              label: "Stop local execution service…",
              click: async () => {
                const answer = await dialog.showMessageBox({
                  type: "question",
                  buttons: ["Keep running", "Stop service"],
                  defaultId: 0,
                  cancelId: 0,
                  message: "Stop the local execution service?",
                  detail:
                    "Stopping interrupts active work. After restarting the service, you can check an interrupted agent run’s original process group. Interrupted checks and run commands keep their workspaces blocked. Worktrees and history stay saved.",
                });
                if (answer.response === 1) await client.call("stopService", []);
              },
            },
            { type: "separator" },
            { role: "quit", label: "Quit Argent (keep service running)" },
          ],
        },
        { role: "editMenu" },
        {
          label: "View",
          submenu: [
            { role: "reload" },
            { role: "resetZoom" },
            { role: "zoomIn" },
            { role: "zoomOut" },
            { role: "togglefullscreen" },
          ],
        },
        { role: "windowMenu" },
      ]),
    );
    try {
      await ensureService(directory);
    } catch {
      /* The UI exposes disconnected state and an explicit reconnect action. */
    }
    const initial = createWindow();
    app.on("activate", () => {
      if (!window) createWindow();
    });
    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") app.quit();
    });
    // Controlled development smoke tests execute only when explicitly launched with this flag.
    if (process.env.ARGENT_DESKTOP_SMOKE === "1") {
      const { runDesktopSmoke } = await import("./smoke.js");
      try {
        await runDesktopSmoke(initial, client);
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    }
  })().catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });
}
