# 0021: Readable local workspaces, archive and delete

Status: acceptance criteria for item 15 in the [work queue](../../ROADMAP.md#work-queue).
[Identify a workspace](#identify-a-workspace) is implemented; see its
[implementation evidence](#naming-implementation-evidence). The
[existing archive](0013-local-mvp.md#local-archive-acceptance) removes
the worktree and keeps the branch. The folded Archived group, Restore and
Delete are planned, and Delete waits for its security review.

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
  collapsed rail); Needs you and attention notifications use the name;
  Workspace details shows the name, symbol and branch; the workspace menu
  offers **Rename workspace…**.

Not yet shown: a desktop walkthrough of creating and renaming in the built
app, and the remaining exit evidence below.

## Choose whether to keep the branch

Archive keeps the local branch and conversation. After confirmed removal,
show the entry only in a collapsed Archived group. Restore attaches a new
managed worktree to the kept branch and returns the same entry to the active
list. Require evidence that the branch and repository still match the archive
record. A missing, moved or already checked-out branch blocks restore; never
reset it, take over another checkout or create a substitute. Record the new
worktree identity before accepting a turn.

Delete removes the entry and the local branch Argent created, plus the
managed worktree if it still exists. Keep remote branches and pull requests
untouched. Show the repository, actual branch, base and what will be removed.
List commits reachable from the branch but not the current base, by short ID
and subject. If the list cannot be established or displayed in full, refuse
deletion. Require explicit confirmation for those commits, separate from
discarding uncommitted or ignored files. Cancel leaves everything intact.

## Branch deletion review criteria

- Resolve the stored repository and creation identity server-side. Never use
  a submitted path, display name or prefix as proof of ownership. Refuse an
  missing or unknown base, the base branch itself, or a branch in another
  worktree. Record the full local base ref at creation; never infer it from
  the source checkout's later HEAD. For an archived entry, require the same
  repository, ref and recorded tip as for Restore before offering deletion.
  Entries without sufficient evidence require manual cleanup.
- Bind consent to the workspace, repository, branch and exact branch and base
  tips. Recheck before removal. A changed comparison needs a fresh preview;
  verify the base tip and delete the branch at its expected old object ID
  in one ref transaction. Both must be direct local branch refs; refuse
  symbolic refs without following them.
- Apply the existing archive ownership, directory, contents and idle-writer
  checks before removing a worktree. Persist the lifecycle claim and event
  together before mutation; exclude competing turns, checks and lifecycle
  actions. Use trusted hook-free Git and no shell.
- Remove the entry only after verifying the intended removals. A crash
  between worktree removal and branch deletion leaves an inspectable entry
  needing attention. Restart, Refresh and repeated requests must not replay
  an uncertain deletion. A local process acting as the developer remains
  outside Argent's control; document remaining races in implementation review.

## Exit evidence

Exercise temporary Git repositories through the service: create concurrently,
rename and reopen, archive and restore, then delete a fully merged branch.
Repeat with two unmerged commits and check both IDs in the preview; advance
the branch after confirmation and verify the new tip survives. Include dirty
and ignored files, a second checkout, missing ownership evidence, a busy
workspace and interruption after each removal. Verify disk, refs and stored
state independently of the response. Move only the base after preview; the
workspace branch must survive. Replace an archived branch at a different
tip; both the replacement and entry must survive. Run an approved check
and open its result in the desktop on both a new and a legacy workspace.

In the desktop, review a renamed workspace containing an unpushed commit.
Someone who wants to resume tomorrow must be able to identify Archive, find
the folded entry and restore it; someone choosing Delete must be able to name
the branch and commit they would lose before confirming. Record the actual
implementation security review and test evidence before closing item 15.

## Planned regression cases

Planned: these cases turn the exit evidence above into test observations for
the folded Archived group, Restore and Delete. None can run yet, because their
entry points do not exist. Each case runs through the service on a temporary
Git repository with a local bare remote, and reads the result from Git, the
disk and a reopened store, not from the response alone.

**Records the cases depend on.** On main `dff3b75`, the worktree record keeps
the base commit (`baseSha`) but not the full base ref, and archive checks the
branch tip before it finishes but does not store it. Restore and Delete both
need the recorded tip, and Delete needs the base ref. Workspaces created or
archived before these are recorded lack that evidence, so the review criteria
above route them to manual cleanup (case 11).

| #   | Case                                                               | Must hold afterwards                                                                                                                        |
| --- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Archive, reopen the store, Restore                                 | The same entry is active again on a new worktree of the kept branch at its recorded tip; the new worktree identity is stored before a turn. |
| 2   | Restore when the branch is missing, moved or checked out elsewhere | Nothing is created, reset or taken over; the branch ref and the other checkout are unchanged; the entry stays archived.                     |
| 3   | Delete a fully merged branch                                       | Worktree, local branch and entry are gone; the remote's branches are unchanged.                                                             |
| 4   | Delete with two unmerged commits                                   | The preview lists both short IDs and subjects; without their confirmation nothing is removed; Cancel changes nothing.                       |
| 5   | The branch advances after confirmation                             | Deletion is refused at the ref update; the new tip survives; a fresh preview is required.                                                   |
| 6   | Only the base moves after the preview                              | Deletion is refused; the workspace branch survives.                                                                                         |
| 7   | An archived branch is replaced at a different tip                  | Restore and Delete are refused; the replacement branch and the entry survive.                                                               |
| 8   | Dirty and ignored files                                            | Their bytes survive the default refusal; discarding them is a confirmation separate from the unmerged commits.                              |
| 9   | Symbolic refs, the base branch itself, an unknown base             | Refused without following the symbolic ref; no ref changes.                                                                                 |
| 10  | A turn, check, commit or publication is active or uncertain        | Refused; the store records no lifecycle claim.                                                                                              |
| 11  | No recorded base ref or archived tip                               | Restore and Delete are refused with the manual-cleanup reason; nothing changes.                                                             |
| 12  | The service is killed after the worktree removal                   | After restart the entry needs attention and the branch still exists; Refresh and a repeated request remove nothing more.                    |
| 13  | The service is killed after the branch deletion                    | After restart the entry needs attention; a repeated request deletes nothing and recreates nothing.                                          |
| 14  | Concurrent Delete and Restore of one entry                         | Exactly one lifecycle claim is stored; the other request is refused.                                                                        |

Cases 12 and 13 stop a real service process at an explicit fixture signal, as
the [crash fixtures in spec 0014](0014-ci-test-determinism.md) do. The desktop
review in the exit evidence stays a human observation: record which entry the
person opens, what they read and what they choose.
