// Right-click on a sidebar row: the same workspace actions as the header's
// menu, for that workspace. Each entry only forwards to its header action,
// shown and enabled exactly when that action is, so what an action may do,
// and when, is decided in one place.
import { actions } from "./actions.js";
import { byId, h, icon } from "./dom.js";
import { state } from "./state.js";

type Entry = { target: string; label: string; symbol?: string } | "separator";

const ENTRIES: Entry[] = [
  {
    target: "workspace-rename",
    symbol: "square-pen",
    label: "Rename workspace…",
  },
  {
    target: "workspace-archive",
    symbol: "archive",
    label: "Archive workspace…",
  },
  {
    target: "workspace-restore",
    symbol: "archive-restore",
    label: "Restore workspace",
  },
  "separator",
  { target: "copy-path", label: "Copy worktree path", symbol: "copy" },
  {
    target: "workspace-parallel",
    label: "New workspace from this repository",
    symbol: "plus",
  },
];

/** Opens the menu for a row, selecting its workspace first. */
export async function openRowMenu(
  id: string,
  event: MouseEvent,
): Promise<void> {
  event.preventDefault();
  const row = event.currentTarget as HTMLElement | null;
  let x = event.clientX;
  let y = event.clientY;
  // A context-menu key has no pointer position: open beside the row.
  if (!x && !y && row?.getBoundingClientRect) {
    const box = row.getBoundingClientRect();
    x = box.left + 24;
    y = box.bottom;
  }
  if (state.selectedWorkspace !== id) {
    actions.selectWorkspace(id);
    await actions.refresh();
    // Another selection happened while this one was read.
    if (state.selectedWorkspace !== id) return;
  }
  const menu = byId("row-menu");
  const groups: HTMLElement[][] = [[]];
  for (const entry of ENTRIES) {
    if (entry === "separator") {
      groups.push([]);
      continue;
    }
    const target = byId<HTMLButtonElement>(entry.target);
    if (target.hidden) continue;
    const item = h(
      "button",
      {
        class: "menu-item",
        attrs: { type: "button", role: "menuitem" },
        data: { for: entry.target },
        on: {
          click: () => {
            menu.hidePopover?.();
            if (state.selectedWorkspace === id && !target.disabled)
              target.click();
          },
        },
      },
      entry.symbol && icon(entry.symbol),
      entry.label,
    );
    item.disabled = target.disabled;
    groups.at(-1)!.push(item);
  }
  const filled = groups.filter((group) => group.length);
  if (!filled.length) return;
  const children: HTMLElement[] = [];
  filled.forEach((group, index) => {
    if (index) children.push(h("hr", {}));
    children.push(...group);
  });
  menu.replaceChildren(...children);
  menu.style?.setProperty("left", `${Math.round(x)}px`);
  menu.style?.setProperty("top", `${Math.round(y)}px`);
  menu.showPopover?.();
  // Keep the whole menu inside the window.
  const box = menu.getBoundingClientRect?.();
  if (box) {
    if (box.right > window.innerWidth - 8)
      menu.style.setProperty(
        "left",
        `${Math.max(8, Math.round(window.innerWidth - box.width - 8))}px`,
      );
    if (box.bottom > window.innerHeight - 8)
      menu.style.setProperty(
        "top",
        `${Math.max(8, Math.round(y - box.height))}px`,
      );
  }
  (
    children.find(
      (child) =>
        child.tagName === "BUTTON" && !(child as HTMLButtonElement).disabled,
    ) as HTMLButtonElement | undefined
  )?.focus();
}
