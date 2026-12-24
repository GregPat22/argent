import type { StagedReview } from "../src/local-commit.js";
import { actions, api } from "./actions.js";
import { argumentText } from "./commands.js";
import { renderDiff } from "./diff-view.js";
import { byId, enable, h, setClass, setText, show } from "./dom.js";
import { isActive, isLocal, plural, readableError } from "./model.js";
import { currentWorkspace, keepDraft, state } from "./state.js";

let workspaceId = "",
  generation = 0,
  pending = false,
  created = false,
  opening = 0;
let review: StagedReview | null = null;
const dialog = () => byId<HTMLDialogElement>("commit-dialog");
const field = (id: string) => byId<HTMLInputElement>(id);
const details = () => ({
  author: field("commit-author").value.trim(),
  email: field("commit-email").value.trim(),
  message: field("commit-message").value.trim(),
});
/** An unfinished message is kept like an unsent task, under its own key. */
const messageDraft = (id: string) => "commit:" + id;
function clear() {
  generation++;
  review = null;
  pending = false;
  created = false;
  byId("commit-files").replaceChildren();
  setText("commit-status", "");
  enable("commit-confirm", false);
}
export function commitEligible() {
  const w = currentWorkspace();
  return (
    !!w?.local &&
    w.state === "running" &&
    !w.archiveStatus &&
    !w.commitNeedsAttention &&
    state.connected &&
    !state.mutationBusy &&
    !state.sending &&
    state.pending?.workspaceId !== w.id &&
    !state.runs.some((r) => isActive(r.status))
  );
}
export function renderCommit() {
  show(
    "workspace-commit",
    isLocal(currentWorkspace()) && !currentWorkspace()?.archiveStatus,
  );
  enable("workspace-commit", commitEligible());
  if (!dialog().open) return;
  if (workspaceId !== state.selectedWorkspace || !state.connected) {
    clear();
    dialog().close();
    return;
  }
  enable("commit-review", commitEligible() && !pending);
  enable(
    "commit-confirm",
    commitEligible() && !pending && !!review?.files.length,
  );
  // The main button is the next step: review, create the commit, then leave.
  show("commit-review", !created);
  show("commit-confirm", !created);
  show("commit-done", created);
  show("commit-fields", !created);
  setClass(byId("commit-review"), "primary", !review?.files.length);
  setClass(byId("commit-confirm"), "primary", !!review?.files.length);
}
/** Shows a hidden character as an escape, as the review does. */
const lineText = (line: string) => argumentText(line).slice(1, -1);
function openCommit() {
  if (!commitEligible() || dialog().open) return;
  clear();
  workspaceId = state.selectedWorkspace;
  field("commit-author").value = "";
  field("commit-email").value = "";
  field("commit-message").value =
    state.drafts.get(messageDraft(workspaceId)) ?? "";
  show("commit-staged", false);
  setText("commit-copy-path", "Copy worktree path");
  byId("workspace-menu").hidePopover?.();
  dialog().showModal();
  field("commit-message").focus();
  renderCommit();
  void readDefaults(workspaceId, ++opening);
}
/** Fills in what Git knows, without replacing anything already typed. */
async function readDefaults(id: string, opened: number) {
  const current = () =>
    opened === opening &&
    dialog().open &&
    workspaceId === id &&
    state.selectedWorkspace === id;
  try {
    const known = await api().gitDefaults(id);
    if (!current()) return;
    if (!field("commit-author").value)
      field("commit-author").value = known.author ?? "";
    if (!field("commit-email").value)
      field("commit-email").value = known.email ?? "";
    // A review that finished first has the newer answer.
    if (known.files && !review?.files.length && !created)
      showStaged(known.files);
  } catch (error) {
    if (current() && !byId("commit-status").textContent)
      setText("commit-status", readableError(error));
  }
}
function showStaged({
  staged,
  unstaged,
}: {
  staged: number;
  unstaged: number;
}) {
  const left = !unstaged
    ? ""
    : staged
      ? ` ${plural(unstaged, "file")} ${unstaged === 1 ? "has" : "have"} changes that are not staged and will not be in this commit.`
      : ` ${plural(unstaged, "changed file")} ${unstaged === 1 ? "is" : "are"} waiting to be staged.`;
  setText(
    "commit-staged-text",
    staged
      ? `${plural(staged, "file")} staged for this commit.${left}`
      : unstaged
        ? `Nothing is staged yet.${left}`
        : "There is nothing to commit: no file has changed since the last commit.",
  );
  show("commit-stage-help", unstaged > 0);
  show("commit-staged", true);
}
function copyPath() {
  const path = currentWorkspace()?.local?.worktreePath;
  if (!path) return;
  void navigator.clipboard.writeText(path).then(
    () => setText("commit-copy-path", "Path copied"),
    () => setText("commit-copy-path", "The path could not be copied"),
  );
}
export function wireCommit() {
  byId("workspace-commit").addEventListener("click", () => openCommit());
  byId("commit-close").addEventListener("click", () => dialog().close());
  byId("commit-done").addEventListener("click", () => dialog().close());
  byId("commit-copy-path").addEventListener("click", () => copyPath());
  dialog().addEventListener("close", () => {
    clear();
    byId("workspace-menu-button").focus();
  });
  for (const id of ["commit-author", "commit-email", "commit-message"])
    field(id).addEventListener("input", () => {
      if (id === "commit-message")
        keepDraft(messageDraft(workspaceId), field(id).value);
      clear();
      renderCommit();
    });
  byId("commit-review").addEventListener("click", () => void execute(false));
  byId("commit-confirm").addEventListener("click", () => void execute(true));
}
async function execute(confirm: boolean) {
  if (
    !dialog().open ||
    !commitEligible() ||
    workspaceId !== state.selectedWorkspace ||
    pending ||
    (confirm && !review?.files.length)
  )
    return;
  const input = details();
  const empty = (
    [
      ["commit-message", input.message, "a commit message"],
      ["commit-author", input.author, "an author name"],
      ["commit-email", input.email, "an author email"],
    ] as const
  ).find(([, value]) => !value);
  if (empty) {
    clear();
    setText("commit-status", `Enter ${empty[2]}, then review.`);
    renderCommit();
    field(empty[0]).focus();
    return;
  }
  const expected = review?.identity,
    id = workspaceId;
  clear();
  const version = generation;
  pending = true;
  renderCommit();
  const valid = () =>
    version === generation &&
    dialog().open &&
    state.selectedWorkspace === id &&
    state.connected;
  setText(
    "commit-status",
    confirm ? "Creating local commit…" : "Reading the staged tree…",
  );
  try {
    if (confirm && expected) {
      const receipt = await api().commitStagedChanges(id, input, expected);
      actions.noteCommit(id, receipt.commitSha);
      // A poll in flight may still hold the pending commit intent.
      await actions.rereadWorkspace(id);
      // Only the message that was committed: a newer one may be typed by now.
      if (state.drafts.get(messageDraft(id))?.trim() === input.message)
        keepDraft(messageDraft(id), "");
      if (valid()) {
        created = true;
        field("commit-message").value = "";
        show("commit-staged", false);
        setText(
          "commit-status",
          `Created commit ${receipt.commitSha}. It is on this Mac only; nothing was pushed.`,
        );
      }
      void actions.refresh();
      return;
    }
    const result = await api().reviewStagedCommit(id, input);
    if (!valid()) return;
    review = result;
    const fact = (term: string, value: string, mono = false) => [
      h("dt", { text: term }),
      h("dd", { class: mono ? "mono" : "", text: value }),
    ];
    show("commit-staged", false);
    if (result.files.length)
      byId("commit-status").replaceChildren(
        h(
          "dl",
          { class: "review-facts" },
          ...fact("Branch", result.branch, true),
          ...fact("Parent", result.parentSha, true),
          ...fact("Staged tree", result.treeId, true),
          ...fact("Author and committer", `${result.author} <${result.email}>`),
          ...fact("Message", result.message),
        ),
      );
    else {
      setText("commit-status", "");
      await readDefaults(id, opening);
      if (!valid()) return;
      if (byId("commit-staged").hidden)
        setText(
          "commit-status",
          "Nothing is staged yet. Stage your changes, then review again.",
        );
    }
    for (const file of result.files) {
      // Every line stays visible: this is the content about to be committed.
      const pre = h("pre", { class: "review-diff" });
      if (file.binary)
        pre.textContent = `Binary · ${file.oldBytes ?? 0} → ${file.newBytes ?? 0} bytes`;
      else renderDiff(pre, file.diff, lineText, false);
      byId("commit-files").append(
        h(
          "details",
          { class: "command-action" },
          h("summary", {
            text: `${file.status} · ${file.previousPath ? argumentText(file.previousPath) + " → " : ""}${argumentText(file.path)}`,
          }),
          h("p", {
            class: "mono",
            text: `${file.oldMode ?? "absent"} ${file.oldBlobId ?? ""} → ${file.newMode ?? "absent"} ${file.newBlobId ?? ""}`,
          }),
          pre,
        ),
      );
    }
  } catch (error) {
    if (valid()) setText("commit-status", readableError(error));
    if (confirm) void actions.refresh();
  } finally {
    if (valid()) {
      pending = false;
      renderCommit();
      if (created) byId("commit-done").focus();
      // The form fills a small window, so bring what was reviewed into view.
      else if (review?.files.length)
        byId("commit-status").scrollIntoView?.({ block: "start" });
    }
  }
}
