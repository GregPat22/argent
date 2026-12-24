// The archive dialog: what removing the worktree folder would delete, read
// before anything is confirmed, with one separate choice per kind of file.
import type {
  ArchiveChoice,
  ArchiveClass,
  ArchiveReview,
} from "../src/desktop/contracts.js";
import type { Workspace } from "../src/domain.js";
import { api } from "./actions.js";
import { assign, byId, enable, h, setText, show } from "./dom.js";
import { displayText, plural, readableError, rowLabel } from "./model.js";
import { state } from "./state.js";

let target = "";
let review: ArchiveReview | null = null;
let reading = false;
let failure = "";
const chosen = new Set<ArchiveClass>();

const dialog = () => byId<HTMLDialogElement>("archive-dialog");

/** Most costly first: what no tool and no commit can bring back. */
const SECTIONS: readonly {
  kind: ArchiveClass;
  /** The kind in a sentence, when it is the choice still missing. */
  noun: string;
  title: (count: number) => string;
  consequence: string;
}[] = [
  {
    kind: "changes",
    noun: "uncommitted changes",
    title: (count) => `Delete ${plural(count, "uncommitted change")}`,
    consequence: "This work is not in any commit and cannot be recovered.",
  },
  {
    kind: "ignored",
    noun: "ignored items",
    title: (count) =>
      `Delete ${plural(count, "ignored item")} that Git has no copy of`,
    consequence:
      "Settings and keys are often here, such as .env files. Copy out what you still need first.",
  },
  {
    kind: "rebuildable",
    noun: "reinstallable items",
    title: (count) => `Delete ${plural(count, "item")} that can be reinstalled`,
    consequence:
      "Tools create these again when you install or run the project.",
  },
];

const present = (kind: ArchiveClass) =>
  !!review &&
  (review[kind].total > 0 || (kind === "changes" && review.unlistedChanges));

const files = (path: string, count: number) =>
  path.endsWith("/")
    ? count
      ? ` · ${plural(count, "file")}`
      : " · empty folder"
    : "";

function section(entry: (typeof SECTIONS)[number]): HTMLElement {
  const list = review![entry.kind];
  const hint = `archive-${entry.kind}-hint`;
  const choice = h("input", {
    attrs: {
      type: "checkbox",
      id: `archive-${entry.kind}`,
      "aria-describedby": hint,
    },
    on: {
      change: () => {
        if (choice.checked) chosen.add(entry.kind);
        else chosen.delete(entry.kind);
        renderActions();
      },
    },
  });
  choice.checked = chosen.has(entry.kind);
  const shown = list.items.length;
  return h(
    "section",
    { class: `archive-choice archive-choice-${entry.kind}` },
    h(
      "label",
      {},
      choice,
      h("span", {
        text: list.total
          ? entry.title(list.total)
          : "Delete changes to committed files",
      }),
    ),
    h("p", { text: entry.consequence, attrs: { id: hint } }),
    list.total > 0 &&
      h(
        "ul",
        {
          attrs: {
            // A list that scrolls must be reachable from the keyboard.
            tabindex: list.total > 5 ? "0" : undefined,
            "aria-label": entry.noun,
          },
        },
        ...list.items.map((item) =>
          h(
            "li",
            {},
            h("code", { text: displayText(item.path) }),
            files(item.path, item.files),
          ),
        ),
        list.total > shown &&
          h("li", { text: `and ${list.total - shown} more` }),
      ),
    list.total === 0 &&
      h("p", {
        text: "Git's own status does not list them. Run git diff in the worktree to look.",
      }),
  );
}

function renderActions(): void {
  const missing = SECTIONS.filter(
    ({ kind }) => present(kind) && !chosen.has(kind),
  );
  const something = SECTIONS.some(({ kind }) => present(kind));
  const confirm = byId<HTMLButtonElement>("archive-confirm");
  setText(
    "archive-confirm",
    something ? "Delete these and archive" : "Archive workspace",
  );
  assign(
    confirm,
    "className",
    something || !review ? "button danger" : "button primary",
  );
  enable(
    "archive-confirm",
    !!review && !missing.length && state.connected && !state.mutationBusy,
  );
  setText(
    "archive-status",
    reading
      ? "Looking for files that Git has no copy of…"
      : failure
        ? failure
        : !something
          ? "Everything in the folder is committed. No file will be lost."
          : missing.length && chosen.size
            ? `Still to decide: ${missing.map(({ noun }) => noun).join(" and ")}.`
            : missing.length
              ? "The folder also holds files that are not in any commit. Tick what may be deleted, or keep the workspace."
              : "The ticked files will be deleted for good.",
  );
  assign(
    byId("archive-status"),
    "className",
    `archive-status${failure ? " is-fault" : ""}`,
  );
}

function renderArchiveDialog(): void {
  byId("archive-contents").replaceChildren(
    ...(review
      ? SECTIONS.filter(({ kind }) => present(kind)).map(section)
      : []),
  );
  show("archive-contents", !!review && SECTIONS.some((s) => present(s.kind)));
  renderActions();
}

async function read(id: string): Promise<void> {
  review = null;
  failure = "";
  reading = true;
  chosen.clear();
  renderArchiveDialog();
  let found: ArchiveReview | null = null;
  let error = "";
  try {
    found = await api().reviewArchive(id);
  } catch (caught) {
    error = readableError(caught);
  }
  if (target !== id || !dialog().open) return;
  reading = false;
  review = found;
  failure = error;
  renderArchiveDialog();
}

/** The workspace the open dialog is about, or an empty string. */
export function archiveTarget(): string {
  return dialog().open ? target : "";
}

export function openArchive(workspace: Workspace, repository: string): void {
  target = workspace.id;
  setText("archive-title", `Archive ${rowLabel(workspace)}?`);
  setText("archive-target", `${repository} / ${workspace.local!.branch}`);
  dialog().showModal();
  byId("archive-cancel").focus();
  void read(workspace.id);
}

export function closeArchive(): void {
  target = "";
  if (dialog().open) dialog().close();
}

export function wireArchive(
  archive: (id: string, choice: ArchiveChoice) => void,
): void {
  const cancel = () => {
    closeArchive();
    byId("workspace-menu-button").focus();
  };
  byId("archive-cancel").addEventListener("click", cancel);
  dialog().addEventListener("cancel", (event) => {
    event.preventDefault();
    cancel();
  });
  byId("archive-confirm").addEventListener("click", () => {
    const id = archiveTarget();
    if (!id || !review || byId<HTMLButtonElement>("archive-confirm").disabled)
      return;
    const discard = SECTIONS.map(({ kind }) => kind).filter(
      (kind) => present(kind) && chosen.has(kind),
    );
    const reviewIdentity = discard.length ? review.identity : null;
    cancel();
    archive(id, { discard, reviewIdentity });
  });
}
