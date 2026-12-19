# 0022 · Editing a roadmap in a local workspace

**Proposal · 18 December 2026.** The [Roadmap card](0020-cockpit.md#roadmap-file-rules)
reads a chosen file at the workspace base and compares it with a Changes
reading. Writing the file would be a new local service operation. This
proposal leaves the [work queue](../../ROADMAP.md#work-queue), release scope
and [local execution contract](0013-local-mvp.md) unchanged.

## Try the interaction

Open the [standalone prototype](../prototypes/roadmap-editor.html) locally
in a browser. Its sample worktree, edits and conflict are simulated in
memory. Reloading resets everything.

1. Choose **Edit point**. Replace **Done when** with a requirement to show
   the selected model on every run.
2. Choose **Simulate agent edit**. The sample adds a keyboard navigation
   requirement to the same field. Compare the latest text with the draft.
   Save should be unavailable until the conflict is resolved.
3. Include the new sentence, keep the draft, or use the latest version.
   Save a change, then undo it. Undo should retain the intervening edit.
4. Choose **Add below** and insert a point between two existing items.
   The following item should retain its number.

The example covers a single known conflict. It demonstrates neither a
general merge algorithm nor filesystem safety.

## Proposed interaction

The reviewer decides **what should the plan say in this workspace?**
Keep the chosen path and destination branch visible during editing. Distinguish
the starting plan, current worktree text, unsaved draft and independently
collected evidence. The repository file remains the source of the plan.
Marking a point done changes the written status only.

### Direct editing

- Use the compact card for quick corrections and the expanded project map
  for longer edits. Both would share a draft for the same workspace and
  file. Keep the reading view uncluttered. Offer **Edit point** and
  **Add below** on the active row, with double-click to rename as a shortcut.
- Edit the full title, written status, dependencies and completion criteria.
  Preserve free text. Allow adding a criterion, inserting a sibling, moving
  a point or removing it with undo. Keep identifiers stable across renames
  and moves. Insertions must preserve existing references.
- Save explicitly to the selected worktree. Show saved, uncommitted changes
  immediately and offer **See the change**, undo and redo. Keep the original
  base available for comparison. Never stage, commit, send or run a task
  as a consequence of editing.
- Keep focus and scroll position on the affected point. Support keyboard
  alternatives to hover, double-click and drag. Offer Save, Cancel and a
  way to keep a draft when navigating away. Respect reduced motion.

### Visual planning

An expanded map could support nested tasks, individual acceptance criteria,
drag-and-drop ordering and selecting dependencies by point. Show dependency
connections only for unambiguous references. Preserve prose dependencies
and distinguish them from Git ancestry. Keep branch changes, written
completion and verified results visually distinct. Moving a row would
preview any effect on queue order before saving.

### Reviewing agent suggestions

A later experiment could let a reviewer accept, edit, reject or split a
proposed point. A plain Git diff alone cannot identify its author. A
**Discuss with agent** action could quote an explicitly selected passage
into a reviewable composer draft. Only an explicit Send would submit it.
Assigning a point to a workspace would be a separate action. Neither idea
grants access between workspaces or authorizes automatic execution. Sending
roadmap text would require a separate decision on the existing display-only
contract.

## Proposed write contract

- Read the complete current file on explicit edit through the local service.
  The compact parser truncates long fields and skips Markdown constructs.
  Reconstructing the file from displayed rows could silently erase content.
  Locate exact source ranges and change only the requested text. Preserve
  unrelated bytes, comments, inline formatting, escaped pipes and line endings.
- Bind edits to the workspace, worktree identity, chosen file, original
  content digest and unambiguous source range. Revalidate at save. Restrict
  the operation to the selected regular file inside the expected worktree.
  Refuse unsafe paths, link substitutions, unsupported formats, oversized
  inputs, ambiguous targets and archived workspaces. No arbitrary path or
  shell command from the renderer.
- Allow drafting during a run. Defer writes while an agent owns the worktree.
  Recheck after the run. On a stale read, retain the draft and show the
  original, latest and proposed values. Never silently overwrite a concurrent
  edit. Require the same freshness checks for undo and redo.
- Keep writes in the service. Coordinate them with worktree mutations,
  preserve the original on failure and reconcile uncertain outcomes by
  reading state before retrying. Refresh Changes and the map after success.
  Do not assume a successful check covers unsaved or uncommitted edits.

## Decisions and evidence needed

Before implementation, decide which Markdown forms support edits, how to
identify duplicate or unnumbered points without inserting hidden metadata,
and how drafts survive a workspace switch. Start with a lossless parser
trial on queue tables and checkbox lists. Review write safety, including
path replacement and concurrent external writes, before enabling saves.

| Check                                                                      | Expected result                                                                                                 |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Rename a row beside identical titles, a long criterion and an escaped pipe | Only the intended field changes. An ambiguous target blocks saving.                                             |
| Insert a point, reorder it and undo                                        | Existing identifiers and references survive. The original bytes return if no intervening edit occurred.         |
| Change the same criterion externally during editing                        | The draft survives and a stale save cannot replace the latest file.                                             |
| Substitute a link, switch workspaces or archive during editing             | No write reaches another file or worktree.                                                                      |
| Mark a point done after a failed check                                     | The written status changes. The failed check remains visible.                                                   |
| Review at narrow and wide desktop sizes using keyboard and reduced motion  | A reviewer can identify the destination, resolve a conflict and find the resulting diff without losing context. |

A real local worktree trial and human review of these decisions would be
required beyond the sample interaction.
