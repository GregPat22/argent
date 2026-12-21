# 0021: Readable local workspaces, archive and restore

Status: acceptance criteria for item 15 in the [work queue](../../ROADMAP.md#work-queue).
[Identify a workspace](#identify-a-workspace) is implemented; see its
[implementation evidence](#naming-implementation-evidence). The
[existing archive](0013-local-mvp.md#local-archive-acceptance) removes
the worktree and keeps the branch, and the
[folded Archived group](#archived-group-implementation-evidence) is
implemented, as is [Restore](#restore-implementation-evidence). There is
no separate Delete ([12 December decision](../DECISIONS.md#removing-a-workspace-is-archive-then-restore--12-december-2026)).

## Identify a workspace

- On creation, reserve a name from a fixed table of chemical elements and
  their symbols. For example, Silver appears beside Ag and starts on
  `argent/silver`. Keep the workspace ID as the directory key.
- Concurrent creations in the same repository must receive distinct names.
  Include archived entries in uniqueness checks. Never adopt an existing
  branch; if no candidate is available, explain why creation cannot proceed.
- Rename changes only the display name. Reject empty, oversized and duplicate
  names, comparing trimmed names without case distinctions in that repository.
  Show the assigned symbol and actual branch even after rename. Restart must
  preserve both. Existing workspaces keep their IDs, history and branches.

### Rename corrections (in development)

At `394fdc1` on 21 December 2026, pasting a 40-character name starting
with an emoji lost the final character in the desktop. The field counted
UTF-16 units while the service counted Unicode code points. Separately,
the API accepted lone surrogates that became the same replacement character
in storage. A delayed workspace list could also replace a confirmed name
with its old value until the next refresh.

- Keep pasted text intact for validation. Accept 40 Unicode code points
  after trimming and NFC normalization. Show an error for 41 and let the
  person correct the draft. Reject unpaired surrogates before storage.
- Ignore a workspace list started before a successful rename. Keep the
  confirmed name visible while the next read is pending.

The native welcome fixture checks both paste lengths. The HTTP fixture
checks malformed text leaves the saved name intact, and a renderer fixture
releases a stale list after confirmation. The broader desktop review in
[Exit evidence](#exit-evidence) remains open.

### Naming implementation evidence

What `main` does:

- The table holds the 118 named elements and their symbols. A new workspace
  takes a random element not used in its repository, as a display name of any
  workspace there (archived included) or as a branch: an `argent/` branch in
  the repository or on a remote it has fetched, any branch Argent recorded,
  or a name another creation in the same service is still reserving. Once all 118 are taken, names continue
  in numbered rounds (`Silver 2` on `argent/silver-2`, up to round 99), and
  past that creation is refused with the reason. Argent's branch record is
  unique across repositories, so an element's branch is never reused in a
  second repository either.
- The element is stored with the worktree record and fixed. Every check that
  used to require `argent/<id prefix>` now requires the branch derived from
  the stored element, or the ID-prefix form for a workspace without one. The
  desktop bridge and the publisher accept only those two forms.
- An element branch can already exist on GitHub, for example when the same
  repository is used through Argent on another computer and not yet fetched
  here. Publication then refuses with "The GitHub workspace branch already
  exists" and pushes nothing; the branch cannot be renamed yet.
- Rename stores a display name only, outside the worktree record, so it never
  marks a check or consent stale. Names are trimmed, 1 to 40 characters,
  without control or invisible formatting characters, and unique in the
  repository ignoring case. Older workspaces show their branch until renamed;
  they keep their ID, history and branch.
- The sidebar shows the name with the element symbol beside it (hidden in the
  collapsed rail until the [dashboard refinement in development](0015-desktop-restyle.md#dashboard-and-model-choice-acceptance-in-development)).
  Needs you and attention notifications use the name;
  Workspace details shows the name, symbol and branch; the workspace menu
  offers **Rename workspace…**.

Not yet shown: a desktop walkthrough of creating and renaming in the built
app, and the remaining exit evidence below.

## Archive and restore

Archive keeps the local branch and conversation. After confirmed removal,
show the entry only in a collapsed Archived group. Restore attaches a new
managed worktree to the kept branch and returns the same entry to the active
list. Require evidence that the branch and repository still match the archive
record. A missing, moved or already checked-out branch blocks restore; never
reset it, take over another checkout or create a substitute. Record the new
worktree identity before accepting a turn.

Argent offers no separate Delete. It never deletes a branch it created; the
branch stays in the repository, where a person can delete it with Git.

### Archive warnings when switching workspaces (in development)

On 21 December 2026 at `394fdc1`, an archive refusal for a dirty worktree
remained visible over a clean workspace. Show the refusal only in the
workspace that requested the archive, including when it arrives after
a switch. Returning there must show the warning until dismissed or a
new action clears it. Switching must never repeat the archive request.
Renderer fixtures cover both response orders and dismissal.

### Archive navigation revision (in development)

Move the folded Archived group to Settings. Show repository and branch
alongside the workspace name. Opening history and restoring the kept branch
must be distinct actions. Keep search, the workspace menu and right-click.
Only confirmed archives leave the sidebar. An uncertain archive or restore
stays visible there. The development fixture against baseline `ccbbb99`
on 18 December 2026 checks a clean archive with a local commit, the Settings
row and a right-click restore at the same tip. The usability review in
[Exit evidence](#exit-evidence) remains open.

### Archived group implementation evidence

What `main` does:

- In the original layout, each repository in the sidebar lists its active workspaces, then a folded
  **Archived** group with a count, shown only when that repository has a
  confirmed archive. An archive still awaiting inspection stays in the main
  list, where it needs a person.
- The group is closed by default. It opens on its own only when the
  workspace in view is inside it, for example right after archiving it, and
  otherwise keeps the open or closed state the person chose while the list
  refreshes. The collapsed rail hides it. Search (Cmd+K) still finds
  archived workspaces.
- Selecting an archived entry shows its conversation and kept branch as
  before.
- Right-clicking a workspace in the sidebar (or using the context-menu key)
  opens it and shows the workspace menu's Rename, Archive, Copy worktree
  path, Restore and New workspace entries beside the pointer. Each entry
  only forwards to the matching workspace-menu action and is shown and
  enabled exactly when that action is, so an archived workspace offers
  Restore instead of Archive and nothing can be used while the service is
  offline.

Tests: a renderer model test separates confirmed archives from ones awaiting
inspection, and a renderer test archives a workspace and follows it into the
open fold, then checks that the person's choice survives refreshes. Both
fail if archived workspaces stay in the main list. A renderer test
right-clicks a row and archives that workspace from its menu, then checks
the entries offered for an archived workspace and while offline; it fails
if right-click is not wired. The desktop workspace walkthrough archives a
clean worktree through a real right-click on its row and checks that the
row is then only inside the open fold.

### Restore evidence recorded

What `main` records for Restore:

- **Base branch.** At creation Argent records the full local ref the
  repository was on (for example `refs/heads/main`). It is recorded only for
  a direct `refs/heads/` branch that passes Git's ref-format check and whose
  tip is the base commit. A detached HEAD, a branch ref that is itself
  symbolic (it is never followed) or a tip that moved after HEAD was read
  records nothing. The record is never inferred later from the repository's
  current HEAD.
- **Archived tip.** Archive records the branch tip it verified, with the
  archive intent and before Git removes the worktree, so a restart that
  finds the intent can still read the expected tip. The confirmed archive
  carries the same tip.

Workspaces created or archived before this have neither record. The base
branch was recorded for a Delete that is no longer planned; it stays as a
record of where a workspace started.

Tests: creation records `refs/heads/main` and a nested branch name; a
detached HEAD and a symbolic branch ref record nothing; a stored value that
is not a branch ref is refused on read; an invalid tip is refused; the tip
is stored with the intent and shown only after the archive is confirmed;
an older database gains both columns empty.

### Restore implementation evidence

What `main` does:

- **Restore workspace** appears in the workspace menu and on right-click for
  a confirmed archive. It asks no confirmation, because it removes nothing.
- Before any change, the service refuses with the reason, and changes
  nothing, when: the archive has no recorded tip (it predates the record) or
  still needs attention; the repository folder is missing, moved or no
  longer a Git repository; the branch is missing, cannot be read, is now a
  symbolic ref, has moved from the recorded tip, or is checked out,
  rebased or bisected in another folder; or a folder already exists, or Git
  still registers a worktree, where the worktree goes. It never resets or
  moves the branch or takes over another checkout, and it creates no
  substitute except in the race listed under the
  [limits](#security-review-of-restore).
- It then records a restore intent, creates the worktree at its old path on
  the kept branch without checkout, confirms the directory and its
  registration, fills the files from the branch tip without naming a commit
  (so the branch cannot move), and confirms the branch, tip and
  registration again. Only then does one transaction record the new
  worktree identity, move that archive's records to a history table and
  return the entry to the active list. The same entry can later be archived
  and restored again.
- An outcome that cannot be confirmed leaves the entry stopped with
  **Restore needs attention**, in the main list and as a reason that needs
  a person. Restart, Refresh and repeated requests never repeat it.
- The conversation continues: the entry keeps its ID, history, agent
  session and worktree path.
- Hook-free Argent Git commands and no shell, as for archive.

Tests: a full archive, restore, archive and restore round trip across a
restart, checking the branch, tip, files, clean status, runs and the
recorded history; each refusal above leaves the entry, records and folder
untouched and the same entry restores once the cause is undone; an archive
without a tip or still needing attention is not restored; an unconfirmed
restore needs attention, blocks turns and is never repeated. A workspace
created before names existed restores on its original branch, and a restored
workspace commits through Argent with the identity Restore recorded. The tip
check and moving the archive records were each disabled once and the tests
failed, and so did these two when Restore kept the old identity. Renderer tests restore from the right-click menu and show the
reason for a restore needing attention. The desktop workspace walkthrough
archives and then restores a workspace through real right-clicks and checks
its worktree, branch and tip on disk.

### Security review of Restore

Restore was reviewed from main `2888798` between 16 and 18 December 2026 by
reading `src/local-restore.ts`, its store transitions, the Git wrapper, the
service route and the desktop bridge, and by probing them with hostile
repositories under Git 2.42 and Apple Git 2.54. The contributor who made the
fixes reviewed it first. Reviewers who had not written them followed in
three rounds; the last reviewed the Git wrapper, Restore's checks and this
record separately, alongside an automated code review. The table is the
state after every round; the findings below name each fix's tests, or their
absence; the limits list what remains.

| Requirement                                                                                  | How Restore meets it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The branch and repository still match the archive record                                     | The repository must be at its recorded real path. One exact listing of the branch's full ref must show a direct ref, and its tip must equal the recorded tip; a missing, unreadable, symbolic or moved branch refuses before any change. The branch, its tip and the worktree registration are checked again after Git has created the worktree.                                                                                                                                                                                                                                                                                                   |
| Never reset or move the branch, take over a checkout or create a substitute                  | Git adds the worktree on the existing branch, with no option that creates, resets or forces it. A registration Git still keeps for the restore folder refuses, and so does a branch checked out in any other folder, including one that another worktree is rebasing or bisecting, which Git lists as detached. The worktree's branch is compared by its full ref name, read without and with following symbolic refs, and both must name the workspace branch. The files are filled with a reset that names no commit, so it cannot move the branch. Git's own fallback to a fetched remote branch is the one exception, listed under the limits. |
| Argent's own Git commands, with no hooks, filters, fsmonitor, credential helper or transport | The Git wrapper, with argument arrays and no shell. Besides switching off hook folders, filters and fsmonitor, it disables every hook named in the configuration the command reads, named or unnamed, which newer Git runs regardless of `core.hooksPath`.                                                                                                                                                                                                                                                                                                                                                                                         |
| Git's state files cannot stall or flood Restore                                              | The rebase and bisect state that an agent can write is opened without following a link or waiting on a pipe, must be a regular file and is read only up to 4 KiB. Anything unreadable refuses with a reason before any change.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| The new worktree is Argent's own, inside its data directory                                  | The path must be the workspace's folder under the real data directory, and nothing may exist there. Argent creates the folder itself (mode 700) and binds its device, inode and birth time, the repository, the common Git directory and the worktree's administrative folder into the identity it records.                                                                                                                                                                                                                                                                                                                                        |
| One restore at a time; an uncertain outcome is never repeated                                | The restore intent is recorded in one transaction that refuses a second intent, active or uncertain runs, and a commit or publication whose outcome needs attention. An intent without a confirmed outcome keeps the entry stopped with Restore needs attention, across restarts and repeated requests.                                                                                                                                                                                                                                                                                                                                            |
| A closed request cannot leave a half-recorded restore                                        | Before the intent, a closed request aborts with nothing changed. After it, only the 120 s deadline applies; the desktop bridge waits up to 250 s for the answer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| The new worktree identity is recorded before a turn is accepted                              | One transaction records the identity, moves the archive's records to the history table and returns the entry to the active list. Until then the entry is archived and refuses turns.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Only an authenticated local request starts it                                                | The route takes an empty request through the loopback service's bearer token; the bridge accepts only a workspace ID in UUID form.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Found and fixed:

1. **The symbolic-branch check failed open.** Any Git failure of that check,
   not only "not symbolic", let Restore continue. It now reads the branch
   with one listing that succeeds either way, so a failure refuses. The base
   branch recorded at creation had the same pattern and now uses the same
   listing. Tests: no test reproduces the old failure, which needs Git to
   fail on that check alone; the refusal tests and a round trip with packed
   references cover the new reading.
2. **Five properties had no test:** a symbolic branch, a repository that is
   no longer a Git repository, two concurrent requests, hostile repository
   configuration while the files are filled, and a Git failure after the
   intent. Each is now tested, the symbolic branch with the reference it
   points to at the recorded tip. Disabling the hook and filter guard fails
   the configuration test. Disabling the transaction's explicit refusal of
   a second intent fails only the direct assertion on its message, because
   a unique constraint on the intent table also refuses it.
3. **Argent's Git commands ran hooks named in configuration.** Apple Git
   2.54 runs `hook.<name>.command`, and an unnamed `hook.command`, for the
   events in the matching `event` key; `core.hooksPath=/dev/null` does not
   turn them off. An agent could add one to the shared repository
   configuration and have Argent's own commands run it, in Restore and
   every other command that goes through the wrapper. Git 2.42 has no such hooks, so tests that resolve it
   could not show this. The wrapper's configuration probe, which already
   listed filters, now lists these hooks and sets `enabled=false` for each.
   It also reads the configuration with the command's own leading options
   (`--git-dir`, `-c`, `-C`): before, a hook set only in the main worktree's
   own configuration ran when a command started in a linked worktree named
   the main Git folder. Tests: create, archive and restore with named hooks
   for four events and an unnamed one, and a hook reached through `--git-dir`.
   Both fail on the earlier wrapper; they skip where no Git on the machine
   runs configuration hooks.
4. **A branch being rebased or bisected in another worktree passed the
   checks,** because Git lists that worktree as detached. Git then refused
   the add after the intent, leaving Restore needing attention for good.
   Restore now reads each worktree's rebase and bisect state first, as Git
   does: with or without the `refs/heads/` prefix, and a bisect only while
   its log exists. Tests: a real rebase and bisect in another worktree, both
   forms written by hand, and a bisect file without its log, which Git
   ignores and Restore allows.
5. **A tag with the branch's name made every restore need attention.** Git
   then shortens the branch to `heads/<branch>`, and the comparison after
   creation failed; the same comparison in turn preparation, the run record
   and base reads refused every turn on that workspace. All four now compare
   the full ref name, read both without and with following symbolic refs,
   and both readings must name the workspace branch: an alias pointing at
   it, or the branch made an alias of another, is refused. Tests: such a tag
   for Restore, turn preparation and the run record, and both kinds of alias
   for turn preparation and the run record; the base reads have no such
   test.
6. **A registration Git kept for the restore folder** was found only by
   Git, after the intent. It now refuses before any change, and is reported
   as a registration even when it still names the branch. Tests: a detached
   registration and one on the branch.
7. **Git's state files could stall Restore.** A pipe in place of a rebase
   file blocked Restore indefinitely, and a link to an endless file would
   have been read without bound. A folder in their place, or a file in place
   of Git's worktree folder, gave an internal error or a failure after the
   intent. Each now refuses with a reason before any change. Tests: a pipe,
   a link to an endless file and a folder in place of the rebase file, and a
   file in place of the worktree folder; the pipe test times out with the
   earlier reading.
8. **A disconnect while the branch tip was read was reported as a missing
   branch.** It is now reported as an interruption. Tests: a request closed
   before Restore starts is reported as interrupted with nothing changed; no
   test closes it during that particular read.

Limits that remain:

- Restore writes the files of the kept branch, which an agent may have
  written. Git's own checkout protections apply, but Argent does not
  inspect the contents. Local execution is not a sandbox.
- The developer's account can change the repository between the checks and
  Git's commands. The checks after creation detect a moved branch or a
  replaced folder, and the outcome then needs attention rather than being
  repeated.
- The Git wrapper reads hook and filter names, then starts Git. A
  configuration change between the two is not covered.
- If the branch is deleted between the checks and Git's add, and a fetched
  remote branch of the same name exists, Git creates a new local branch from
  it, with an upstream. When that remote branch is at the recorded tip the
  checks after creation pass, so the content is the same but the branch is a
  new one. Otherwise they fail and the restore needs attention, with the new
  branch left in the repository.
- Restore reads the rebase and bisect state of every folder under Git's
  worktree folder, where Git reads it only for a detached worktree it still
  lists, and does not tell a `git am` session from a rebase. It can refuse
  where Git would not; the message then still says the branch is checked out
  in another folder.
- On a file system that ignores case, a branch whose name now differs only
  in case is refused as missing.
- No test kills the service or reaches the deadline in the middle of a Git
  command after the intent. The tests make a Git step fail and make the
  final record fail; both leave the intent, which is never repeated.

## Exit evidence

Exercise temporary Git repositories through the service: create concurrently,
rename and reopen, archive and restore. Include dirty and ignored files, a
second checkout, missing ownership evidence, a busy workspace and
interruption after each step. Verify disk, refs and stored state
independently of the response. Replace an archived branch at a different
tip; restore must refuse and both the replacement and entry must survive.
Run an approved check and open its result in the desktop on both a new and
a legacy workspace.

In the desktop, review a renamed workspace containing an unpushed commit.
Someone who wants to resume tomorrow must be able to identify Archive, find
the folded entry and restore it. Record the actual implementation security
review of Restore and test evidence before closing item 15.
