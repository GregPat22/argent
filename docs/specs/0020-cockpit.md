# The cockpit: review by exception in the desktop

Review by exception was built
[alongside the local release](../DECISIONS.md#review-by-exception-built-alongside-the-first-release--29-november-2026)
and ships with it. The source build at `93a79af` (3 December 2026) includes the card column,
workspace attention, progress lines, Roadmap card, diff-line drafts and
notifications. The [desktop validation](#desktop-validation) records fixture
coverage. The [real-work trial](#real-work-trial-5-december-2026) on
5 December 2026 completed item 10: the maintainers keep the cockpit, and the
defects it found are listed there for a dedicated fix. The layout extends [spec 0015](0015-desktop-restyle.md).
The execution, consent, evidence and accessibility requirements in specs 0013
and 0015 continue to apply unless explicitly amended below.

## Desktop interaction revision (in development)

Acceptance for the conversation and cards supersedes the earlier presentation
rules below. The underlying review and execution boundaries stay in force.

- A busy local turn shows the latest agent comment and a compact account of
  reported activity. Keep errors visible and the chronological log expandable,
  including earlier pages. Preserve the final reply and independent records.
  Remove the Next recommendation and its background command approval lookup.
- Show a card's answer as soon as it arrives, even under the pointer. Avoid
  building folded content or redoing diff counts on each poll. Label any
  previous reading during refresh and keep the existing read triggers.
- Show the chosen plan as an expandable tree. Keep queue criteria and
  dependencies readable. Distinguish the base plan from branch edits, and
  recorded workspace branches from roadmap items. Allow keyboard navigation
  to a workspace or a changed file without guessing Git ancestry, scanning
  other worktrees or treating a written status as verification.
- Test long histories, delayed reads under the pointer, unavailable data,
  hostile text and a box checked only on the branch. Review at both window
  sizes with reduced motion and a local fixture before release.

The map groups loaded worktrees of the selected repository by recorded
base. It does not enumerate every Git ref or claim a merge relationship.
Changed files covers the selected workspace only. Opening that disclosure
is an explicit Changes request. Selecting a file reuses its reading in the
dock. The plan follows document order, with the first unchecked item at
the base highlighted even when a branch edit checks it off. Work queues
label the first two unchecked rows “first open” and “second open” so their
position stays distinct from a written status such as “Next”. A row can
expose its status, dependencies and completion criteria under the same
display limits as its title.

**Fixture coverage, 18 December 2026.** The development walkthrough against
baseline `ccbbb99` uses temporary Git worktrees and a fake CLI. It exercises
a folded log of 24 requests, two branches, nested tasks, the staged file list
and archive and restore through Settings. Renderer fixtures exercise a branch
edit to a checkbox and a delayed Changes response after a workspace switch.
In three paired renderer fixture runs, a one-file Changes response with
the pointer resting over the column took a median 2,004 ms at `ccbbb99`
and 3 ms in development from resolving the request to finding the file in
the fake DOM. This isolates the removed delay. It excludes Git inspection,
layout and paint. The regression test requires the file after the response
settles without advancing a timer or moving the pointer. A signed-in agent
session and a packaged performance comparison remain outside this evidence.

## Product decision

Argent already records what is true about each workspace: the commit an agent
turn ended on, what changed against the base, which approved checks ran on
which commit and whether that result still matches, whether a draft pull
request exists and for which commit. Before the cockpit, a person collected these facts from
a header badge, two dialogs, a docked panel and the end of each turn.

The cockpit gathers them into a still frame whose content follows the work.
Floating cards beside the conversation each say one true thing in one line.
When something is wrong, one click opens the reason, and a second opens the
file. The layout never rearranges; what changes is the text and the state
colour of a card, at the moments Argent records something new.

It follows the decisions of 27 November 2026 in the
[decision register](../DECISIONS.md#how-review-by-exception-is-presented--27-november-2026),
as refined there on 28 November. Six rules hold throughout:

1. **Every line is a view over a record Argent holds.** No card, progress line
   or next step contains, repeats or interprets the agent's own words. A
   missing record is said plainly: "No check recorded for `abc1234`".
2. **Green means verified and nothing else**: a passed check whose latest
   reading matches the workspace. A stale, unchecked or interrupted result, an
   agent run and anything the agent says are never green.
3. **Links go to files, not lines.** A reason opens the docked diff at the
   named file.
4. **Reading moments are unchanged.** Changes and check freshness are read
   only at the moments spec 0013 and spec 0015 allow. Check progress is read
   again only while a check is queued, running or cancelling. Nothing watches
   the files.
5. **No automatic check runs.** Consent to the exact commit stays a separate
   action; no card or next step starts one.
6. **Only what works is shown.** A card that has nothing true to say stays at
   one line; planned features are not shown, not even as disabled controls.

## Words used here

| Word         | Meaning                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Record       | Something Argent stored or observed itself: a run and its events, a worktree record, a check result, a publication receipt.                                                                                                                                                                                                                                                               |
| Reading      | One point-in-time observation the renderer requested, with the time it arrived, such as a changes reading or a check reading with its freshness.                                                                                                                                                                                                                                          |
| Turn head    | The `headSha` of the newest completed agent turn's worktree record (`WorktreeEvidence`).                                                                                                                                                                                                                                                                                                  |
| Latest head  | The head in the newest, by the time Argent recorded or read it, of: the turn record, a changes reading (`WorkspaceChanges.headSha`), a check reading whose freshness is `current`, a commit made through Argent's Commit dialog in this window, and the publication receipt's commit at the time the service recorded the publication. A stale check reading says nothing about the head. |
| Glance line  | A card's folded content: one line, from records only.                                                                                                                                                                                                                                                                                                                                     |
| Island       | A rounded surface that floats over the textured background: the sidebar, the header and the card column.                                                                                                                                                                                                                                                                                  |
| In view      | The workspace whose conversation is open in this window.                                                                                                                                                                                                                                                                                                                                  |
| Short commit | The first seven characters of a commit, in the monospaced face. Its full value is the element's accessible description and is copied on click.                                                                                                                                                                                                                                            |

## Layout

```
┌─────────┐ ┌────────────────────────────────────┐ ┌──────────────┐
│ Sidebar │ │ repository / branch ▾   state  ⋯   │ │ Roadmap      │
│ island  │ └────────────────────────────────────┘ │ Changes      │
│         │                                        │ Evidence  Ag │
│         │   you › message                        │ Pull request │
│         │   ▸ Worked 2m 14s · 9 tool calls        │              │
│         │   Claude Code says …                    │ Needs you    │
│         │   ▸ Argent recorded abc1234 · 5 files   │ (only when   │
│         │   Next  Review abc1234 for checks       │  needed)     │
│         │                                        │              │
│         │      ┌──────── composer ────────┐      │              │
│         │      └──────────────────────────┘      │              │
└─────────┘  engraved silver texture behind all   └──────────────┘
```

### Islands

- The sidebar, the header and the card column are islands: 14 px from the
  window edges and from each other, 14 px radius, a hairline border
  (`rgb(214 220 230 / .12)`), the raised surface at 78 % opacity over the
  texture with a background blur, one static drop shadow and a 1 px inner
  highlight along the top edge, like the bevel of polished metal. None of
  these properties is ever animated.
- The conversation is not an island. It sits directly on the texture, capped
  near 720 px as today, so the texture is visible behind the work itself.
- The composer is narrower than today, about 620 px, centred under the
  conversation. Its own surface is opaque enough for text to stay readable over
  any part of the texture.
- Under a local workspace's composer, beside the key hints, the note reads
  "Runs as you · not a sandbox", in place of today's longer sentence. It stays
  in view whenever a person sends work, in either permission mode. Settings
  keeps the full sentence. A scripted demo keeps its own note.
- The card column is 296 px wide. Cards inside it are 10 px apart. When
  expanded cards do not fit, the column scrolls on its own; the window never
  scrolls and the composer stays in view.
- If the measurement in step 2 shows that the background blur costs more than
  the texture itself while a turn runs, the islands use an opaque fill instead.
  The layout does not change either way. Step 2 found that it does, so the
  islands are opaque ([step 2 evidence](#step-2-evidence)).

### The header

The header island holds what it holds today: `repository / branch`, the state
pill, the Changes, Checks, Run and Commands actions and the workspace menu.
One change: the branch opens **workspace details** instead of copying the
worktree path.

Workspace details is a popover with the records Argent holds for the
workspace: worktree path (with **Copy path**), branch, base commit, latest
head and where it was read, the permission mode of the latest turn and
"Local, not a sandbox: Claude Code runs as you." There is no
environment line (worktree, branch, base) under the composer.

### The rail

The sidebar can collapse to a 56 px rail with `⌘\` or its collapse control.
The rail keeps the brand mark, one state glyph per workspace (with the silver
sliver on the one in view), Add repository and Settings. Each glyph's tooltip
and accessible name give the branch and its reason line. The choice is a
local display preference that persists across launches. The expanded sidebar
remains the default.

The window's own buttons (close, minimise, zoom) sit in the corner above the
rail and reach further right than the rail's column. With the rail, the header
island, or the welcome island where it takes the top row, starts one island
gap after the buttons so that neither covers the other.

### Window sizes

- **1,100 px and wider:** sidebar (or rail), conversation, card column.
- **Narrower than 1,100 px:** the card column becomes the header chip
  described below; the conversation takes its width. The compact layout in
  development gives the workspace name and branch their own row when the
  chip and review actions would crowd them. The 900 × 620 native check
  requires the generated branch name to remain fully readable with a passed
  check in the chip.
- **900 × 620 and 1,380 × 900** show every surface without horizontal scroll,
  with the composer in view, as spec 0015 requires.

## Cards

### Rules for every card

- **Order is fixed:** Roadmap, Changes, Evidence, Pull request, then Needs you
  at the bottom. Needs you is present only when another workspace needs the
  person; because it is last, its arrival moves nothing above it.
- **Every card starts folded** to its title and glance line. A click or Enter
  on the header expands it; expanded cards stay expanded across workspace
  switches for the rest of the window's life.
- **Three depths.** Glance: the folded line. Reason: the expanded card. Source:
  the surface that already exists (Changes dock, Checks dialog, Commands, the
  publication status), opened from the expanded card.
- **Liquid content, still frame.** When a reading changes a glance line, the
  old text fades out in 90 ms and the new text rises 3 px and fades in over
  160 ms. Counters swap; they never count up. Digits use tabular figures so a
  changing number does not shift its neighbours. A changed tone shows as a
  state-coloured edge on the card that fades out over 1.6 s, drawn as an
  overlay whose opacity alone animates.
- **Nothing reorders under the pointer.** Content that would change the height
  of a card above the pointer waits until the pointer leaves the column or
  2 s have passed. This delay and the outgoing glance transition are removed
  in the [interaction revision](#desktop-interaction-revision-in-development).
- **Expanding** changes the layout once, without animating height. The
  revealed content fades and rises 4 px in 180 ms, and the cards below glide to
  their new place by transform from their measured old position.
- **Card style.** The default style shows a small uppercase title (11 px,
  tracked) above the glance line. An optional _assay edge_ style drops the
  titles and marks each card with a 2 px state strip on its left edge; it
  appears as a setting only if it needs no other change to the cards.
- **Accessible names.** Each card header is a button whose name is its title
  and glance line ("Evidence: passed for abc1234, 0 judging changes") and which
  reports whether it is expanded. Only the arrival of Needs you is announced,
  politely.
- **Scripted demo workspaces** show no cards: they have no repository, changes,
  checks or pull request. The header keeps its "Demo" tag.

### Roadmap

A document the developer chooses in the repository, shown as written. The
[roadmap file rules](#roadmap-file-rules) define the choice, the reading and
the parsing.

| Record                                             | Glance line                                                   |
| -------------------------------------------------- | ------------------------------------------------------------- |
| No file chosen, a root `ROADMAP.md` at the base    | "Follow `ROADMAP.md`?" with **Choose…**                       |
| No file chosen, none suggested                     | "Choose a file to follow"                                     |
| Chosen file, work queue rows or checkbox items     | progress track, then "Now · _first unchecked item_"           |
| Chosen file, all items checked                     | progress track, then "All 12 items checked"                   |
| Chosen file, headings only                         | "`ROADMAP.md` · 7 sections, no checkboxes"                    |
| Chosen file, no checkbox items and no headings     | "No checkboxes or headings in `ROADMAP.md`"                   |
| Chosen file absent at this workspace's base        | "`ROADMAP.md` is not in base `9f3c2e1`"                       |
| Unreadable: too large, not UTF-8, a link, an error | "`ROADMAP.md` could not be read: _the reason_" with **Retry** |

- The **progress track** is a fine engraved rule with one notch per item, up to
  24: checked notches are filled with polished silver, the "now" notch is a
  ring, open notches are hollow. A notch whose item changed on this branch
  carries a short silver underline. Beyond 24 items the track gives way to
  "9 of 31".
- **Expanded:** the items in document order, grouped under their headings,
  with "now" and "next" tags. An item checked or added on this branch says
  "Checked on this branch, not at base `9f3c2e1`" with **See the change**,
  which docks the diff at the roadmap file. The footer always reads "As written
  in `ROADMAP.md` at `9f3c2e1`, not checked by Argent" and offers
  **Change file…**.
- A file absent at the base but added on this branch, as a changes reading
  shows, is parsed from that reading and labelled "added on this branch".
- The roadmap is direction written by people or agents. Argent never treats an
  item as done because a box is checked, and no other card reads it.

### Changes

What changed in the workspace against its base.

| Record                                                       | Glance line                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| No completed turn and no reading                             | "No changes recorded yet"                                     |
| Turn record, no reading in this window                       | "5 files at `abc1234` · recorded at turn end"                 |
| Changes reading with files                                   | "5 files · +121 −19" (binary files count as files, not lines) |
| Changes reading with no files                                | "No changes against base `9f3c2e1`"                           |
| Reading refused: too large, missing worktree, timeout, error | the service's reason, with **Retry**                          |
| Archived workspace                                           | "Archived · branch kept at `abc1234`"                         |
| Archived workspace, no commit recorded                       | "Archived · branch kept, no commit recorded"                  |

- The turn-record line uses `WorktreeEvidence.changedFiles`. Line counts exist
  only in a changes reading, so they appear only after one.
- The card shows its latest reading, which can be older than a commit shown
  on the Evidence card after it, for example one made through the Commit
  dialog while the card stays folded. The expanded card gives the reading's
  time, so the two cards are not read as one moment.
- **Expanding the card is a request to read.** An expanded Changes card follows
  the reading rules of the open Changes panel (spec 0015, step 8): it reads
  when expanded, on Retry, when another workspace is selected, after
  reconnecting and once when an agent turn ends. A folded card never reads.
- **Expanded:** the file list with status words and line counts, exactly as the
  panel draws it. Selecting a file docks the diff at that file.
- The card labels every reading as live, with its time, never as a test result.

### Evidence

The latest check for the workspace (`LocalCheckView`) and its freshness, from
the same reading the header's Checks button uses, so the two never disagree.
Readings happen at the existing moments: when the workspace opens, after
reconnecting, when an agent turn ends, and every 3 s while the check is
queued, running or cancelling.

| Record and latest reading                       | Tone           | Glance line                                                | Hallmark |
| ----------------------------------------------- | -------------- | ---------------------------------------------------------- | -------- |
| No reading yet in this window                   | silver         | "Reading the latest check…"                                | absent   |
| No reading yet, the reading failed              | silver         | the reading's error                                        | absent   |
| No reading yet, opened while an agent turn runs | silver         | "Not read while the agent works · read when its turn ends" | absent   |
| No check, no turn record                        | silver         | "No commit recorded yet"                                   | absent   |
| No check, latest head `abc1234`                 | silver         | "No check recorded for `abc1234`"                          | absent   |
| Queued                                          | running, pulse | "Check queued · `abc1234` · 0m 12s"                        | absent   |
| Running                                         | running, pulse | "Checks running · `abc1234` · 1m 02s"                      | absent   |
| Cancelling                                      | running        | "Stopping the check · `abc1234`"                           | absent   |
| Cancelled                                       | silver         | "Check cancelled · `abc1234`"                              | absent   |
| `needs_attention`                               | fault          | "Check interrupted · `abc1234` · needs inspection"         | absent   |
| Failed without a result                         | fault          | "Check failed before a result · `abc1234`"                 | absent   |
| Passed, freshness `current`                     | verified       | "Passed for `abc1234` · 0 judging changes"                 | struck   |
| Passed, freshness `stale`                       | silver         | "Stale · passed on `abc1234`"                              | worn     |
| Passed, freshness `unknown`                     | silver         | "Passed on `abc1234` · freshness not read"                 | absent   |
| Failed, freshness `current`                     | fault          | "Failed for `abc1234` · test exited 1"                     | absent   |
| Failed, freshness `stale`                       | silver         | "Stale · failed on `abc1234`"                              | absent   |
| Failed, freshness `unknown`                     | silver         | "Failed on `abc1234` · freshness not read"                 | absent   |
| Passed, an agent turn running in this workspace | silver         | "Passed on `abc1234` · read before this turn"              | worn     |
| Failed, an agent turn running in this workspace | silver         | "Failed on `abc1234` · read before this turn"              | absent   |

- "judging changes" uses the result's `judgingChangeCount`; a result recorded
  before the count existed says "judging changes not recorded".
- A stale line adds ", workspace at `def5678`" when a later turn record or
  changes reading shows a different head, or a commit receipt in the window
  establishes that the head moved after the check was read.
- The failed line names the first phase that did not exit zero and its
  recorded outcome: "setup exited 1", "test timed out", "test hit the output
  limit".
- **While an agent turn runs in this workspace**, the last reading cannot say
  whether the files still match, and Argent does not read while the agent
  works. The card keeps the outcome but drops green and wears the hallmark
  until the reading at turn end. This tightens step 7 of spec 0015 for the
  header's Checks button as well, so both stay one view.
- **Expanded:** the commit checked, the commands in order with each phase's
  outcome and duration, when the check started, the time of the latest reading
  and whether it matched, and the judging-changes count. The individual
  judging changes are not part of the check record; **Review this commit**
  opens the existing candidate review, which lists them and links each to its
  file. **Open Checks** opens the existing dialog.

#### The hallmark

When a passed check matches the latest reading, the Evidence card carries the
**assay mark**: the same "Ag" punch that the turn record draws, and leaves
unstruck, as "Not verified". The record is the turn's snapshot; the card is
where Argent's own check strikes the mark.

- **Struck:** a passed check whose latest reading is `current`. The mark is
  drawn in polished silver.
- **Worn:** the check passed on an earlier state: the reading is `stale`, or an
  agent turn is running in this workspace. The mark keeps its shape as a faint
  outline, as a hallmark wears on handled silver. Its description says what it
  passed on and why it is worn.
- **Absent:** no check, queued, running, cancelled, interrupted, failed, or
  freshness not read. There is no failed version of the mark.
- **The strike** plays only when this window sees a result become struck for
  the first time: the mark sets down from 1.12 × to its size and fades in over
  420 ms, then one light band crosses it. Reopening the workspace, a restart or
  a turn that left the files as they were shows it struck without playing
  again. Wearing is a 600 ms fade. There is no ripple across the window.
- The mark is an image with an accessible name, for example "Hallmark: checks
  passed for abc1234, matching the reading at 14:02".
- **Its own design session.** The states, their records and the timings above
  are the contract. The mark's drawing, the strike and the wear are designed
  in a session dedicated to this mark, original to Argent, within step 3;
  they landed in step 3's pull request with the cards. The record's assay punch is where the design
  starts, not where it must end; if the drawing changes, the turn record's
  assay mark changes with it, so the two remain one mark.

### Pull request

The publication receipt (`PublicationStatus`) for the workspace, read when the
workspace opens, after reconnecting, when an agent turn ends and after a
publication action. Reading it needs neither the worktree nor GitHub.

| Record                                                                | Tone      | Glance line                                           |
| --------------------------------------------------------------------- | --------- | ----------------------------------------------------- |
| No reading yet in this window                                         | silver    | "Reading the publication record…"                     |
| No reading yet, the reading failed                                    | silver    | the reading's error                                   |
| No receipt                                                            | silver    | "No draft"                                            |
| `needs_attention`, phase `push`                                       | attention | "Branch push outcome unknown · needs inspection"      |
| `needs_attention`, phase `draft`                                      | attention | "Draft creation outcome unknown · needs inspection"   |
| `published`, receipt head equals the latest head, or no head recorded | silver    | "Draft #123 · `abc1234`"                              |
| `published`, receipt head differs from the latest head                | attention | "Draft #123 shows `abc1234` · workspace at `def5678`" |

- The number comes from the recorded URL through the existing
  `publicationNumber` check; a URL that fails it shows "Draft · `abc1234`".
- A draft is never green: a pull request is not evidence.
- **Expanded:** repository, base and branch refs, the published commit, the
  latest head and where it was read, and the URL as text with **Copy URL**.
  Without a receipt: "A draft can be opened with or without a check; its
  description says which." **Draft publication status** opens the existing
  dialog.
- A merge control appears here only once the proposed
  [merge review](0013-local-mvp.md#human-triggered-merge-design-todo) is built.
  Merging stays a person's action.

### Needs you

The other workspaces that wait for the person. It appears only when at least
one does, and disappears when none does.

- **Glance:** "2 workspaces need you · `fix/login-redirect`" (the first in
  order).
- **Expanded:** each such workspace with its state glyph, branch and reason
  line, in order; selecting one switches to it.
- **Which workspaces, in which order,** follow the
  [attention rule](#the-attention-rule). Its records do not exist yet.

## Docked diff and the folded strip

- When Changes docks, it takes the card column's place at the width of the
  current panel. The other cards fold into a strip of one-line chips above it:
  Evidence, Pull request and Needs you, with their tones and glance lines. A
  chip opens its card over the dock.
- Closing the dock unfolds the cards from the strip in place.
- Below 1,100 px the dock covers the conversation over a dimmed backdrop, as it
  does today, and the strip sits at its top.

## The narrow-window chip

Below 1,100 px the header carries one chip in place of the card column:

- The Evidence tone dot and its glance line, shortened to the outcome and
  commit ("Passed · `abc1234`"), with a small hallmark when struck.
- When Needs you is present: " · 2", whose accessible name says "2
  workspaces need you".
- The chip opens the cards as a popover under the header, the same cards in the
  same order, closed by Escape, a click outside or the chip.

## The conversation

### Progress lines

Each phase of work in the conversation is one line, expandable into what
exists today. Every count and time comes from Argent's records.

| Phase and record                       | Line                                                                                                                                                                                    |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent run queued                       | "Queued"                                                                                                                                                                                |
| Agent run running                      | "Working 1m 12s", with the working light; expands into the live step list                                                                                                               |
| Agent run cancelling                   | "Stopping"                                                                                                                                                                              |
| Agent run completed                    | "Worked 2m 14s · 9 tool calls"; " · 2 tool errors" when any; expands into the step list                                                                                                 |
| Agent run failed                       | "Failed after 41s", fault tone; the turn's end says why                                                                                                                                 |
| Agent run cancelled                    | "Cancelled after 1m 02s"                                                                                                                                                                |
| Agent run `needs_attention`            | "Outcome unknown after 3m 10s · needs inspection", fault tone                                                                                                                           |
| Worktree record after a completed turn | "Argent recorded `abc1234` · 5 files · not tested", silver; expands into the existing hallmark record                                                                                   |
| Latest check, active                   | "Checks running · `abc1234` · 0m 41s", running tone                                                                                                                                     |
| Latest check, ended                    | "Checks passed for `abc1234` · 0 judging changes · 41s", or the Evidence card's failed, cancelled or interrupted wording with its duration; green only while the Evidence card is green |
| Publication receipt                    | "Draft #123 opened for `abc1234`", or its needs-inspection line                                                                                                                         |

- **Times** run from the run's `run.started` event to its terminal event. A
  running line advances once a second; a check's seconds advance locally
  between its 3 s readings.
- **Tool counts** are the run's `agent.log` events of kind `tool` and
  `tool_error`: requests the agent's CLI reported, not effects Argent
  observed. If the run reached its event limit, the counts read "at least".
  The line never says the agent "edited" or "ran" anything: file counts
  come only from Argent's worktree record. A
  [Claude Code permission request](0013-local-mvp.md#claude-code-permission-requests-in-development)
  or a grant also gives no evidence that a command ran.
- **"Commands"** joins the line ("9 tool calls · 3 commands") only once the
  event records the kind of request as a field; parsing the recorded summary
  text is not allowed.
- **Placement.** The record line follows its turn. The check and publication
  lines follow the turn whose recorded head they name, or the last turn when
  none matches. Only the latest check and the latest receipt exist as records
  today, so earlier checks do not appear.
- The turn record itself keeps its snapshot ("No checks yet", "Not verified")
  as spec 0015 defines; the check line and the Evidence card say what
  happened after it.

### The next step

Historical design, superseded by the [interaction revision](#desktop-interaction-revision-in-development).

After the latest turn, one line says what to do next, chosen by the first
matching row below. It is computed from records only, never from the agent's
words, and names files only as links to the docked diff.

| Records                                                  | Next                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| An agent run or check is `needs_attention`               | "Check what happened before continuing", with the existing action for that record |
| Commit, publication or archive needs attention           | "Inspect the _commit/publication/archive_ outcome"                                |
| An agent run or check is queued, running or cancelling   | no line: the progress line shows the work                                         |
| The latest agent run failed or was cancelled             | "Send a follow-up or a new task"                                                  |
| Turn head equals base and the record lists changed files | "Commit the changes to check them", with **Review staged changes**                |
| The base commands are not approved                       | "Approve the commands in Commands"                                                |
| No check for the latest head                             | "Review `abc1234` for checks"                                                     |
| The latest check failed and is current                   | "Read the failed phase in Checks, then send a follow-up"                          |
| The latest check is stale                                | "Review `def5678` for checks"                                                     |
| Passed and current, no receipt                           | "Open a draft pull request for `abc1234`"                                         |
| A receipt whose head differs from the latest head        | "The draft shows `abc1234`; the workspace is at `def5678`"                        |
| A receipt for the latest head                            | "Review the draft on GitHub; merging is yours"                                    |

Whether the base commands are approved comes from the existing command
configuration reading, taken once when a turn ends; it reads the base commit
and the stored approval, never the worktree, and the Commands dialog keeps its
own reading rules. The dialog's own readings update the answer too, so an
approval made there replaces "Approve the commands in Commands" without a
further reading. Until either has been read in this window, that row is
skipped rather than guessed. The line is drawn with a hairline silver rule on its left
and the word "Next" in small capitals. It is replaced, not appended, when the
records change.

## The sidebar: one list of every workspace

The [dashboard refinement in development](0015-desktop-restyle.md#dashboard-and-model-choice-acceptance-in-development)
lets long reasons wrap and shows the agent beside active local workspace
names. Search includes the agent. The rail uses the workspace symbol when
available, with working, attention and stopped indicators over it.

Every workspace row keeps its branch and state glyph and gains one reason
line from the [attention rule](#the-attention-rule): "Claude Code working ·
3m", "Checks failed on `7d21f90`", "Draft #124 · `41ab0e2`", "`abc1234`
recorded · not tested". The rail shows the same line in each glyph's tooltip.
The glyph follows the same state: the attention dot for Needs you, the
spinning ring for Working, otherwise ready or stopped. The workspace in view
also shows its own runs, which it reads every second.

| State                | Records                                   | Reason line                                                                                                        |
| -------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Working              | Agent run queued, running, cancelling     | "Claude Code queued", "Claude Code working · 3m" (whole minutes since the run was created), "Stopping Claude Code" |
| Working              | Check queued, running, cancelling         | "Check queued · `abc1234`", "Checks running · `abc1234`", "Stopping the check · `abc1234`"                         |
| Ready for a decision | Archived                                  | "Archived · branch kept"                                                                                           |
| Ready for a decision | Newest line: a completed turn             | "`abc1234` recorded · not tested"                                                                                  |
| Ready for a decision | Newest line: a commit made in this window | "`def5678` committed · not tested"                                                                                 |
| Ready for a decision | Newest line: a cancelled turn             | "Claude Code cancelled"                                                                                            |
| Ready for a decision | Newest line: a check result               | "Checks passed on `abc1234`" or "Checks failed on `abc1234`", never with freshness                                 |
| Ready for a decision | Newest line: a cancelled or broken check  | "Check cancelled · `abc1234`", "Check failed before a result · `abc1234`"                                          |
| Ready for a decision | Newest line: a published receipt          | "Draft #124 · `41ab0e2`"                                                                                           |
| Ready for a decision | No run, check or receipt                  | "No task yet"                                                                                                      |

A scripted demo has no reason line. Until the first summary arrives, a row
shows none.

### The attention rule

**Built in step 4.** A cheap summary of
every listed workspace, read from the store with the existing one-second
poll (`GET /workspace-summaries?id=…`, at most 100 distinct workspaces per
reading, validated field by field by the desktop bridge): the latest agent run's status and end time, the latest check's status,
outcome and checked commit without freshness, the publication status and the
workspace flags. It reads no repository and calls no network; a check's
freshness is never claimed for a workspace that is not in view.

A workspace is in exactly one state, chosen in this order:

1. **Needs you**, with the first matching reason:
   1. an agent run or check is `needs_attention`: "Outcome unknown · needs
      inspection";
   2. a commit, publication or archive needs attention: "Commit outcome
      unknown", "Draft publication needs inspection", "Archive needs
      inspection";
   3. the latest agent run failed ("Last task failed": Argent can refuse a
      task before the agent starts, so the reason is in the conversation) or, in development,
      the local Claude Code adapter has a pending command request ("Claude Code
      needs permission"). Only the running summary carries the live flag.
      Show the command and decision in the selected conversation only.
   4. the latest check failed and no agent turn has ended since: "Checks
      failed on `7d21f90`".
2. **Working:** an agent run or check is queued, running or cancelling.
3. **Ready for a decision:** anything else, with the most recent of the turn,
   check, commit or publication lines as its reason.

Needs you lists only workspaces other than the one in view, ordered by reason
in the order above, then most recent first. A turn that ended in another
workspace, even one the person has not opened since, is ready for a decision,
not a reason for Needs you; the sidebar shows it.

## Roadmap file rules

[Proposal 0022](0022-roadmap-editing.md) explores editing the selected
file. This contract covers reading and comparison only.

### Choosing the file

- The choice is per repository, keyed by the repository identity the command
  approval already uses, and stored by the local service.
- **Choose…** lists text files tracked at the workspace's base commit: regular
  files ending in `.md`, `.markdown` or `.txt`, up to 256 KiB, at most 500
  entries, root first. The renderer sends back one listed path; the service
  accepts it only if it exactly matches an entry of that listing for that
  repository and base. No other path reaches the service.
- When nothing is chosen and a root `ROADMAP.md` exists, the card suggests it.
  Following it takes one click; Argent never adopts a file on its own.

### Reading it

- **At the base:** the chosen file's blob at the workspace's base commit,
  through Argent's own Git commands under the existing bounds for reading
  configuration at the base. The base never moves, so this is read once per
  workspace and window: when the workspace opens, after the file is chosen,
  and on Retry.
- **On this branch:** when the file is among the changed files of a changes
  reading, its new content comes from that reading's whole-file hunk. There is
  no separate read of the worktree, so the branch side updates only at the
  changes reading moments.
- The base is the commit the workspace started from, which Argent records. The
  card does not claim what any other branch holds.

### Parsing

The file is untrusted repository content. It is shown, never executed, never
obeyed, never sent to an agent and never used to decide anything.

1. **Bounds.** At most 256 KiB, at the base and on the branch, valid UTF-8,
   at most 2,000 lines and 500 items. Longer item text is cut at 300 characters with an ellipsis. A file
   over a bound says which bound.
2. **Skipped:** a leading front-matter block between `---` lines, fenced code
   blocks and HTML comments. A checkbox inside them is not an item.
3. **Checkbox items:** list lines whose marker (`-`, `*`, `+` or `1.`) is
   followed by `[ ]`, `[x]` or `[X]` and text. Indentation gives at most two
   levels; deeper items count at the second level.
4. **Work queue table (in development).** Under a `Work queue` heading, a
   pipe table with the columns `#`, `Item`, `Status`, `Depends on` and
   `Done when` and a Markdown divider supplies the items in row order.
   A numbered row takes its name from Item. Only a status of `Done` or
   `Done (…)` counts as checked. An empty status stays open. Escaped pipes
   stay inside the cell. Queue rows take precedence over checkbox lists
   elsewhere in the file and use the same bounds, display and comparison.
5. **Headings:** ATX headings (`#` to `######`) group items. A file with no
   queue or checkbox items lists its headings of the shallowest level that has more
   than one, as sections without a done state.
6. **Text:** item and heading text is shown through `textContent` with the
   visible escapes used for other repository text. Inline code keeps Argent's
   code style; links show their label and never navigate; images never load;
   other Markdown marks stay as typed.

### What "now" means

- **Now** is the first unchecked item in document order. **Next** is the
  unchecked item after it.
- Checked items after an unchecked one stay where they are, and the expanded
  list marks them "checked out of order"; Argent does not reorder the file.
- Several lists under different headings form one sequence in document order.
- All items checked: there is no now. No checkbox items: there is no now, and
  the card says so rather than choosing a heading.

### On this branch

Items are matched between the base and the branch version by their exact text
after collapsing white space. An item checked on the branch, added, removed or
reworded (one removed and one added) is listed as such, with **See the
change**. Two items with the same text are matched in order.

## Texture and motion

### The texture

- Parallel silver curves follow the
  fold of `ui/turned-silver.webp`. Its highlights reveal the lines, with a
  brighter cut at the rim and fine grain in the shadows. The engraving dims
  behind a populated conversation, including its running sheen. At 900×620 and
  1380×900, the workspace message and check state must stay legible with
  the artwork visible. Resting and lit lines follow the same fold after a resize.
- It is drawn once per window size, off the main thread: a dedicated Worker
  draws into an OffscreenCanvas from a bitmap of the packaged image that the
  page passes in, and returns the result for display. The Worker loads nothing
  itself; the renderer's policy forbids it, and none is needed.
- The Worker draws the engraving twice: at rest, and lit, with brighter lines.
  Both are cached by width, height and pixel ratio, for at most two sizes. A
  resize waits 120 ms after the last change; until the new drawings arrive,
  the previous ones are scaled to fit, so no frame is blank. The pixel ratio is
  capped at 2.
- Light is a soft-edged window, shaped by a CSS gradient mask, that shows the
  lit drawing over the resting one. The window and the drawing inside it move
  by opposite transforms, so the lit lines stay registered with the resting
  lines: light falls only on the engraving, never on the surfaces above it.
  No image URL is created, so the renderer's content security policy stays as
  it is.

Desktop review on 3 December 2026 against `2999673` used a temporary
repository with one changed file and a fixture CLI reply. At 1380×900 the
changed file opened from its card and the Evidence card still read “No check
recorded”. At 900×620 the same state was visible in the header. Reduced motion
kept the engraving still during the fixture turn. This was a local Electron
walkthrough with visual inspection.

### Light that reports state

| State                                    | Light                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| The workspace in view has a running turn | A soft sheen crosses the engraving, 5.5 s per pass, only while the turn runs                   |
| Another workspace needs the person       | The engraving warms faintly, and a light follows the pointer across it while the pointer moves |
| Anything else                            | Still. No frame is drawn                                                                       |

- The sheen follows only the workspace in view. With several workspaces,
  something is almost always working elsewhere; their state is in the sidebar
  and in Needs you, not in the background.
- The pointer light eases toward the pointer and stops a second after the
  pointer does. It never runs while the window is unfocused.

### Motion rules

- Everything that moves animates only `transform` and `opacity`. Nothing
  animates `box-shadow`, `background-position`, filters, colours, sizes or
  layout continuously.
- Two existing loops are measured and changed in step 2: the "Working" label
  sheen, which animates `background-position` on clipped text, becomes a light
  band translated across the label in its own clipped box; the running dot
  already animates only `opacity` and keeps a compositor-only pulse.
- Durations and easing follow spec 0015: 120 ms for hover and press, 180 ms
  for panels and card content, 240 ms for dialogs, `cubic-bezier(.22,1,.36,1)`.
- **Hidden window:** every animation pauses while the document is hidden.
  Electron's background throttling stays on.
- **Reduced motion:** one still frame. The texture is drawn; the sheen, the
  pointer light, glance transitions, the strike, the glide of cards and the
  tone edges do not run; the warm tint appears without a transition.

## Performance budget

Measured in the packaged macOS app built by `npm run desktop:package`, through
the DevTools protocol's performance metrics, three runs of ten seconds per
case, reporting the median. Step 2 records each number before and after, with
the commit and the machine.

| Case                                    | Budget                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| Idle: nothing working, pointer still    | No animation frames. A service poll that finds nothing new writes nothing to the page. |
| A turn running in the workspace in view | Motion adds at most 5 style recalculations and 5 ms of main-thread time per second     |
| Window hidden                           | No animation frames                                                                    |
| Resize                                  | At most 2 ms on the main thread per bake; the bake itself under 40 ms in the Worker    |
| Memory                                  | Drawings cached for at most two window sizes                                           |

The same report gives renderer and GPU-process CPU with and without the island
blur. "Motion adds" is the difference from the same build and case with
reduced motion turned on.

The motion and Worker numbers were amended on 29 November 2026, after the
step 2 measurement, from 2 recalculations, 3 ms and 30 ms (see
[Decided in review](#decided-in-review)).

## Records that do not exist yet

| Needed for                               | Record                                                                                               | Step  |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----- |
| Needs you, sidebar reasons               | Summary of every workspace from the store, without repository reads (built in step 4)                | 4     |
| "Commands" in a progress line            | The kind of each tool request as a field of its `agent.log` event (built in step 4)                  | 4     |
| Earlier checks in the conversation       | A list of a workspace's checks; today only the latest is read                                        | later |
| Roadmap card                             | The chosen file per repository, the listing of candidates and the read at the base (built in step 5) | 5     |
| Judging changes inside the Evidence card | Today only the count is stored with a result; the entries come from the candidate review             | open  |
| Merge from the Pull request card         | The proposed merge review                                                                            | later |

Until a record exists, the card or line that needs it is not shown, or says
plainly what is missing. Nothing is guessed.

## Security and privacy

- New repository reads are limited to the roadmap file's listing and blob at
  the base commit, through Argent's own hook-free Git commands, with size and
  time bounds. They need a security review before step 5 lands.
- The only path the renderer sends is a roadmap entry it was offered, checked
  for an exact match by the service.
- The renderer's content security policy is unchanged. The Worker is one of
  the renderer's own packaged modules; the texture's image comes from the page.
- Roadmap text, file names and diff content stay literal text, escaped as
  today.

### Security review of the roadmap reads

The step 5 change, built on `480082a`, was reviewed twice on 2 December
2026, each time by reading the diff and probing it with hostile repositories
and files. The contributor who wrote the change reviewed it first and found
five defects. A second reviewer, who had not written the change, then found
seven more. All twelve are fixed in the same change, each with a test, and
the table below is the state after both reviews.

| Requirement                                                                                                      | How the change meets it                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only Git objects named by the recorded base are read; never the worktree's files                                 | `base-commit.ts`, the reader the command configuration already used, now shared, runs `ls-tree` and `cat-file` on the stored base only. The branch side comes from the existing changes reading.                                                                                                                                                                                                                        |
| Argent's own Git commands, with no hooks, filters, fsmonitor, credential helper, transport or replacement object | The existing hook-free Git wrapper. Tests set hostile hooks, filters, fsmonitor, textconv and a replacement object and see none used.                                                                                                                                                                                                                                                                                   |
| The worktree, the repository and the base are the ones Argent recorded                                           | Their identity is checked before and after every read; an archived, simulated or moved workspace is refused.                                                                                                                                                                                                                                                                                                            |
| A path is a name, never an option, a pattern or a file-system path                                               | Paths follow `--` with `--literal-pathspecs`, and the entry Git returns must name exactly the path asked for. A name such as `:(glob)*.md` is tested. No file-system path is built from it.                                                                                                                                                                                                                             |
| Only a listed path reaches the service's store                                                                   | The bridge forwards a choice only when the path came from the last listing or the last suggestion it validated for that workspace; each new one replaces the one before. The service lists the base again and accepts only an exact match, and stores the choice only after every identity check has passed. A stored path is validated again before Git sees it.                                                       |
| Symbolic links, submodules, folders and files over the bound are never followed or read                          | The listing offers regular files only. A chosen path that is another kind of entry at another base is reported by kind, not read.                                                                                                                                                                                                                                                                                       |
| Fixed bounds and a defined result when one is reached                                                            | 10 s for each request, 8 MiB of tree listing, 500 entries, 1,024-byte names, 256 KiB per file checked before the read, the blob verified against its object ID, and in the renderer 256 KiB again for the branch's text, 2,000 lines, 500 items and 300 characters per item. Each bound says which one was reached. The parser and the comparison run in linear time whatever a line holds.                             |
| No name hides a character                                                                                        | A name with a control, format, line-separator or default-ignorable character (zero-width, bidirectional, soft hyphen, variation selector, filler, tag), a name not in composed (NFC) form, and a name that is not UTF-8 are not offered. Letters of different scripts that look alike, such as a Latin and a Cyrillic O, are still offered; each reads its own file.                                                    |
| The text is shown, never executed, obeyed, sent to an agent or used to decide anything                           | It reaches the page only as text nodes, with controls, bidirectional marks, zero-width spaces, word joiners, soft hyphens, byte-order marks and line separators made visible. The zero-width joiner and non-joiner and variation selectors stay, because scripts and emoji need them. No link, image or markup is created from it. The content security policy is unchanged. No other card, line or next step reads it. |
| No new process type, dependency or network access                                                                | The only processes are the Git commands the configuration reader already ran.                                                                                                                                                                                                                                                                                                                                           |

Defects found by the contributor and fixed:

1. **A crafted heading line could stall the window.** A heading whose text
   held a long run of spaces made two of the parser's patterns backtrack:
   80,000 characters took about 20 s, and the card parsed on every
   one-second render. Headings are now trimmed by hand in linear time; a test
   parses 200,000-character lines of each kind within a second.
2. **The card parsed and rebuilt its body every second.** Both now happen
   only when a reading or the changes reading changes.
3. **One file name that is not UTF-8, anywhere at the base, refused the whole
   listing.** Such a name is now left out; a test commits one.
4. **Zero-width characters were allowed in offered names,** so two entries
   could look the same. They are no longer offered.
5. **A workspace switch during a read could leave the first workspace
   reading forever.** Reads are now versioned per workspace; a test switches
   during a read.

Defects found by the second reviewer and fixed:

6. **A crafted line could still stall the window, for minutes.** The fix for
   defect 1 left two patterns that match the rest of a line with `.`, which
   does not match U+2028 or U+2029. A checkbox or fence line made of a long
   run of spaces or backticks ending in one of them backtracked: 100,000
   characters took about 32 s. An agent could write such a line into the file
   on its branch, which the card parses at every changes reading. The test
   for defect 1 had used only ordinary last characters. The patterns now
   match the rest of a line with `[\s\S]`; a test parses every kind of line
   with each awkward last character within a second, and fails on the
   reviewed code.
7. **The branch's text had no 256 KiB bound.** Only the changes reading's
   1 MiB budget limited it. The parser now applies the 256 KiB bound to any
   text, in UTF-8 bytes; a larger branch version is noted as unreadable and
   not compared, and a larger file that exists only on the branch says
   "over 256 KiB".
8. **Comparing two large versions blocked the window for about 1.5 s.**
   Pairing reworded items scanned every added item for each removed one and
   collapsed both headings each time. Headings are now collapsed once and
   unmatched items wait in a queue per heading; a test compares 500 items
   with 500 within 200 ms.
9. **Names that look the same could both be offered.** A composed and a
   decomposed `é.md` were both listed, and the decomposed one could never be
   followed, because Git on macOS composes the name it is asked for. Soft
   hyphens, fillers, tag characters and variation selectors were also allowed.
   Names must now be in composed form and free of every default-ignorable
   and format character.
10. **Some hidden characters stayed hidden on screen.** The zero-width space,
    word joiners, the byte-order mark, the soft hyphen and the line and
    paragraph separators are now shown as escapes, in every card.
11. **One error message changed in the refactor.** A failed `ls-tree` in the
    command configuration reader was reported as a failed
    `--literal-pathspecs`, because the Git wrapper named the command after
    its first argument. It now names the first argument that is not an
    option.
12. **The bridge kept every path ever listed,** where the rule above says the
    last listing. A new listing, or a new reading's suggestion, now replaces
    the one before.

The second reviewer also confirmed, by testing, that only objects named by
the base are read, that pathspec-shaped and option-shaped names read their
own file, the hook-free Git commands, the refusal of links, submodules and
folders, each bound of the service, that a choice is stored only from the
service's own listing after the final identity check, the route rules, and
that no markup, link or image is created from the file. Two points remain as
they are. A base tree of more than about 60,000 typical paths is over the
8 MiB listing bound, so **Choose…** offers nothing there and says so, while a
suggested root `ROADMAP.md` can still be followed. The renderer can start
several listings at once, as it can with the service's other routes.

Limits. A process running as the developer can write the repository's object
store, which every worktree shares. Git does not verify a loose tree object
when it reads one. Such a process could therefore change which blob the base
tree names, and so which text the card shows. The blob itself is verified
against its object ID. The command configuration reader has the same
exposure. The card says the text is as written and not checked by Argent, and
nothing reads it to decide anything.

## Delivery

One pull request per step, in order, each reviewed before the next.

1. **This spec.**
2. **Visual foundation, no behaviour change:** the compositor-only loops, the
   islands, the centred composer with its shortened not-a-sandbox note, the
   texture Worker and its light layer, the
   rail, reduced motion and hidden-window pausing, with the measurements above.
3. **Card column:** Changes, Evidence with its hallmark (the mark itself from
   its own design session, in the same pull request), and Pull request from existing records; workspace details in the header; the docked diff and its
   strip; the narrow-window chip.
4. **Needs you and the end of each turn,** in two pull requests: first the
   summary record and the attention rule, Needs you and the sidebar's reason
   lines; then the kind of each tool request, the progress lines and the next
   step.
5. **Roadmap card:** the file choice, its reading and parsing, the comparison
   with the base and the link to the diff.
6. **Diff-line comments and notifications:** a comment on a diff line becomes
   a drafted next instruction carrying the commit, file and line, which only
   the person sends; system notifications only for work that needs a person,
   following the attention rule. See the [acceptance criteria](#diff-feedback-and-desktop-notifications).

<a name="diff-feedback-and-desktop-notifications-in-development"></a>

## Diff feedback and desktop notifications

- In the Changes dock, choose a numbered text line to draft a comment. Keep
  the workspace, full commit, quoted path, side and line of that reading.
  Removed lines refer to the base and its previous path on rename. Added and
  context lines refer to the observed worktree at its HEAD, including local
  edits. Metadata and binary content have no line action.
- Adding the comment appends it to the existing composer draft. Cancellation,
  an oversized combined draft, a changed reading or a workspace switch must
  never submit or misdirect a message. Only Send submits the edited draft.
- While the app is running, a newly observed need for a decision produces a
  native notification. With the window closed, the app reads the same
  summaries from the local service every two seconds, until a window opens.
  Quitting Argent ends the notifications, while the service keeps running.
  Use the same reason as the sidebar. The initial reading, ordinary
  completion and repeated unchanged polls are quiet.
  Selecting a notification opens the corresponding workspace, in a new window
  if none is open.
- The store records a commit, publication or archive as needing attention
  before the operation acts, so an interruption leaves it uncertain. While
  the window's own request for one is in flight, that record is not an
  outcome: summary readings that overlap the request raise no notification.
  A record still uncertain after the request settles notifies as usual.

### Desktop validation

On 3 December 2026, the development build at `2999673` passed the native
welcome, workspace, commands and suggested-commands walkthroughs. A first
run reported success inside the commands window but exceeded the harness's
outer timeout. The commands suite passed on unchanged main `1951def` and
the complete walkthrough passed on a fresh checkout of `2999673`.

Renderer tests cover both sides of a rename, preserving an existing draft,
rejecting a comment after a workspace switch, and deferring a notification
click while a confirmation is open. The attention tests cover initial,
repeated, working, completed and failed observations, and a publication
whose intent record is read while its request is in flight. Delivery of banners
depends on macOS notification settings. The
[real-work trial](#real-work-trial-5-december-2026) records the outcome on
real parallel work.

## Acceptance

1. **Every glance line is a table row.** Renderer tests feed each record and
   reading state in the tables above, including every missing and refused
   state, and assert the exact glance text, tone and hallmark state.
2. **No agent text.** Tests run turns whose agent messages contain
   "all tests pass", commit names, file paths and Markdown, and assert that no
   card, progress line, next step, chip or sidebar reason contains them.
3. **Green.** Only a passed check with a `current` reading and no agent turn
   running in the workspace produces the verified tone or a struck hallmark.
4. **Reading moments.** Bridge spies assert that changes are read only when
   the Changes card or dock is open, at the moments listed; that check
   freshness is read only at the existing moments; that check progress is read
   every 3 s only while active; and that no changes or freshness reading
   happens while an agent turn runs.
5. **Still frame.** A glance change, the arrival of Needs you and the end of a
   turn never move a card above the pointer; the order of cards never changes.
6. **Hallmark.** The strike plays once per result in a window; reopening, a
   restart or a re-read with unchanged files shows it struck without playing.
7. **Roadmap.** Parser tests cover checkbox lists, nested items, headings-only
   files, items out of order, several lists, all checked, no items, front
   matter, fenced code, HTML comments, duplicate items, reworded items, every
   bound, invalid UTF-8, and hostile text (HTML, scripts, links, images,
   control and bidi characters) shown as literal text.
8. **Roadmap choice.** The service refuses a path it did not list, a symlink,
   a submodule entry and a file over the bound; the renderer cannot pass any
   other path.
9. **Sizes.** At 900 × 620 and 1,380 × 900 there is no horizontal scroll, the
   composer stays in view with "Runs as you · not a sandbox" under it for a
   local workspace, cards collapse to the chip below 1,100 px, and the
   dock folds the cards into the strip.
10. **Motion.** A static test fails if any `@keyframes` used by the cockpit
    animates a property other than `transform` or `opacity`. The native smoke
    checks that reduced motion draws one still frame and that a hidden window
    produces no animation frames.
11. **Performance.** The step 2 report meets the budget in the packaged app,
    or the pull request says which number does not and why.
12. **Accessibility.** Every card, chip, hallmark and rail glyph has an
    accessible name built from the same records; Needs you is announced
    politely; keyboard focus reaches each card in order.
13. `npm run check` passes for every step, and the native smoke covers the
    cockpit at both sizes.

## Decided in review

On 28 November 2026 the maintainers settled the questions this spec first
left open:

1. **The roadmap's baseline** is the workspace's base commit, which Argent
   records, not a fresh read of the repository's default branch.
2. **Green while a turn runs** is dropped: the Evidence card and the header's
   Checks button show the last outcome without green, and the hallmark wears,
   until the reading at turn end.
3. **Judging changes** stay in the candidate review; the Evidence card shows
   the count and opens the review.
4. **Diff-line comments and notifications** become step 6, specified in an
   amendment to this spec after step 4.
5. **A finished turn the person has not opened** is ready for a decision, not
   a reason for Needs you.
6. **The hallmark** gets its own design session within step 3.
7. **The not-a-sandbox note** stays under the composer, shortened to "Runs as
   you · not a sandbox" beside the key hints. Spec 0013 requires the desktop to
   say plainly that local execution is not a sandbox, and the composer is where
   a person sends work that runs as them, in either permission mode.

On 29 November 2026, after the step 2 measurement:

8. **The motion budget** is at most 5 style recalculations and 5 ms of
   main-thread time per second, not 2 and 3. In Chromium any running
   animation costs a few short style passes a second, even when the motion
   runs on the compositor, so the lower numbers would mean no continuous
   motion while a turn runs.
9. **The Worker's bake** for a new window size is under 40 ms, not 30. It runs
   off the main thread, which spends at most 2 ms showing the result.

On 1 December 2026, after the step 3 review:

10. **The hallmark's drawing** is the shield, the turn record's own assay
    punch: the cheapest choice, since the mark is not a core part of the
    cockpit. The other two candidates are removed.
11. **The hallmark sits on the title row**, smaller, at the right of the
    card's title, so the glance line keeps the column's full width.
12. **One pull request.** The mark landed in step 3's pull request, not in
    its own; [Delivery](#delivery) and [the hallmark](#the-hallmark) say so.
13. **The latest head after a restart.** The publication receipt returns the
    time the service recorded the publication, and the latest head compares
    the receipt's commit with the turn record and readings by time, so a
    draft of a commit made after the newest turn is not called out of date
    after a restart.
14. **States without a record yet** are rows of the Changes, Evidence and
    Pull request tables.
15. **The narrow-window chip** shows " · 2" when Needs you is present; the
    chip's accessible name keeps the full wording ("2 workspaces need you").
    This keeps room for the branch name at 900 px.
16. **An older Changes reading** stays as it is: the Changes card shows its
    latest reading, and the expanded card gives that reading's time.
17. **Step 4 lands in two pull requests,** so each stays small enough to
    review: the summary record with Needs you and the sidebar's reasons, then
    the progress lines with the next step.
18. **The kind of a tool request** is recorded by the adapter from the tool's
    name: `Bash` is a command; `Edit`, `MultiEdit`, `Write` and
    `NotebookEdit` an edit; `Read`, `Glob`, `Grep` and `LS` a read;
    `WebFetch` and `WebSearch` a web request; anything else "other". A tool's
    error result carries the kind of the request it answers. The CLI's own
    failure, recorded as a tool error without a kind, is not counted as a
    tool error; runs recorded before the kind existed count every tool error
    as before and show no command count.
19. **An ended run whose terminal event is not read yet** says only its state
    ("Completed", "Failed"), because its events are still loading
    and a time or count would be partial.

## What this does not change

The run state machine and its transitions; the security model of spec 0013;
consent to the exact commit; how checks run and what they record; what a draft
pull request carries; the turn record; the read-on-request rule for changes
and check freshness; and merge authority, which stays with a person.

The service gains only what the table of missing records lists: a read-only
summary of every workspace from the store (step 4), the kind of each tool
request as a field of its existing event (step 4), and the roadmap file's
listing, stored choice and read at the base commit (step 5). None of them
runs repository code. The roadmap reads use Argent's own Git commands and get a
security review; each addition comes with its own acceptance tests.

## Step 2 evidence

Step 2, the visual foundation, was built on 29 November 2026 on top of
`4c7c065`. It adds no capability; what changes is the layout and the visuals.

- The sidebar, the header and the Changes panel are islands, 14 px from the
  window edges and from each other, with a 14 px radius, a hairline border,
  one static shadow and a 1 px highlight along the top. The conversation sits
  on the engraving. The welcome screen is its own island.
- The islands use the opaque raised surface, not a background blur: while a
  turn runs, the blur cost more GPU-process time than the background light
  (below), so the rule under [Islands](#islands) applies.
- The sidebar collapses to a 56 px rail with its control or `⌘\`, and the
  choice is kept across launches. A rail glyph keeps its row's accessible
  name; its tooltip gives the branch and, for a stopped workspace, its state.
  Reason lines come with step 4.
- The composer is 620 px wide and centred. Under a local workspace's composer
  the note reads "Runs as you · not a sandbox"; Settings keeps the full
  sentence and a scripted demo keeps its own note.
- `ui/texture-worker.js` draws the engraving at rest and lit with the same
  geometry, keeps the drawings of two sizes, waits 120 ms after a resize and
  caps the pixel ratio at 2. Until a new drawing arrives, the previous one is
  stretched to fit.
- While the workspace in view has a running turn, a soft window shows the lit
  drawing, one pass every 5.5 s; it fades out over 700 ms when the turn ends.
  The "Working" label's sheen is a window onto a lit copy of the label, the
  two moving by opposite transforms; the running dots keep still and a ring
  scales out from them and fades; the strike no longer animates a blur. Every
  keyframe animates only `transform` and `opacity`.
- Reduced motion keeps the drawing and removes both lights. While the
  document is hidden, every animation is paused.
- The one-second poll writes to the page only what changed.

**Tests.** Renderer tests check that every `@keyframes` animates only
`transform` and `opacity`, that every animation names a keyframe that exists,
that loops run only in working states, that reduced motion removes both
lights and keeps the drawing, that a hidden document pauses every animation,
and that the islands are opaque and never animated. The Worker's drawing code
is tested for one drawing per size, served again from the cache, the least
recently used of two sizes freed, the pixel ratio capped, nothing drawn
without the photograph or a window, a new photograph freeing the cache, and
no lines where the photograph is dark. The page side is tested for the
photograph handed over once, one drawing after a resize settles, a drawing
for a size the window has left freed instead of shown, the light running,
settling and stopping, and the pause while hidden. Further tests cover the
rail, its persistence and tooltips, the composer note in both permission
modes and for a demo, and the Settings sentence. The native smoke checks, for
a local workspace at 900 × 620 and 1,380 × 900, that nothing scrolls
sideways, that the composer and its note are in view with the exact text and
that the composer is at most 620 px wide; the rail by its control and by
`⌘\`; and, during a held turn, that the light runs and frames are drawn,
that reduced motion leaves no loop running and the drawing shown, that a
hidden window (background throttling on) pauses every animation and draws no
frame in a one-second trace, and that the light stops when the turn ends.

**Measurements.** The packaged app built by `npm run desktop:package`, on an
Apple M1 with 8 GB and macOS 27.0.1, Electron 45.2.3, in a 1,380 × 900 window
at device pixel ratio 1. `npm run desktop:measure` reads the DevTools
protocol's performance metrics over three runs of ten seconds per case and
reports the median, counts frames in one ten-second trace per case, and holds
a turn open with a fake Claude Code CLI. Before is `4c7c065`; after is the
step 2 branch with opaque islands.

| Case                                          | Before     | After                    | Budget            |
| --------------------------------------------- | ---------- | ------------------------ | ----------------- |
| Idle: animation frames per second             | 1          | 0                        | 0: met            |
| Idle: writes to the page per poll             | 41         | 0                        | 0: met            |
| Idle: style recalculations per second         | 3          | 0                        |                   |
| Turn running: style recalculations per second | 87.7       | 5                        |                   |
| Same, reduced motion                          | 3          | 1                        |                   |
| Motion adds, style recalculations per second  | 84.7       | 4                        | At most 5: met    |
| Turn running: main-thread ms per second       | 66.0       | 7.9                      |                   |
| Same, reduced motion                          | 4.4        | 3.4                      |                   |
| Motion adds, main-thread ms per second        | 61.5       | 4.5                      | At most 5: met    |
| Turn running: paints per second               | 122        | 4                        |                   |
| Turn running: renderer CPU                    | 13.3 %     | 4.1 %                    |                   |
| Turn running: GPU-process CPU                 | 19.8 %     | 22.3 %                   |                   |
| Hidden: animation frames per second           | 0          | 0                        | 0: met            |
| Resize: main thread per drawing               | No drawing | At most 1 ms             | At most 2 ms: met |
| Resize: Worker per drawing                    | No drawing | 35 ms new, 0.5 ms cached | Under 40 ms: met  |
| First drawing at launch, in the Worker        | No drawing | 59 ms                    |                   |
| Memory                                        | No drawing | Two sizes, tested        | Two sizes: met    |

The blur was measured on the first step 2 build, which still had it: while a
turn ran, GPU-process CPU was 29.3 % with the blur, 22.0 % without it and
28.0 % without the background light.

Why the motion and Worker numbers were amended: with no loop running, a held turn causes one
style recalculation per second, for its elapsed time. Each running animation,
tried one at a time, whether a CSS animation or a Web Animation, with
iterations of 1 s or 60 s, adds two to four short main-thread style passes per
second, about 1 ms each, although the motion itself runs on the compositor.
The label's lit copy is also rebuilt when the elapsed time changes. Meeting
the first budget, 2 recalculations and 3 ms, would have meant no continuous
motion while a turn runs, and the Worker's 35 ms for a new size was over its
first 30 ms. Both were amended on 29 November 2026; the column above compares
with the amended budget.

Limits: one machine, one window size, at device pixel ratio 1; a Retina window
draws four times the pixels and was not measured. The fake CLI's turn sends
few events; a real turn updates the conversation more often. Main-thread time
is the renderer's total task time, and "motion adds" is the difference from
reduced motion in the same build, run and turn; repeated runs of one build
differed by about one recalculation and 0.5 ms per second. A resize was made
by overriding the viewport through the protocol, not by dragging the window.
CPU percentages come from `ps` over each ten-second sample. The harness keeps
the display awake, brings the window to the front before each case and
repeats any sample in which the page's visibility changed; none was repeated
in these runs.

## Step 3 evidence

Step 3, the card column, was built on 30 November 2026 on top of `2e69a99`.
It adds a capability: the cards show, beside the conversation, records the
desktop already reads. No new record and no new service route were added.

- The card column is the third island, 296 px wide: Changes, Evidence and
  Pull request, in that order, each folded to its title and glance line.
  Every glance line is built by `ui/cards.ts` from the rows of the tables
  above; its inputs are records and readings, never text the agent wrote. A
  click or Enter on a card's header expands it; expanded cards stay expanded
  across workspace switches. Scripted demos show no cards.
- **Reading moments.** Changes are read when the Changes card is expanded
  where it can be seen, or when the dock opens, and then, while either stays
  open, at the moments of spec 0013; the card and the dock share one reading,
  and choosing a file in the card docks the diff at that file without reading
  again. The Evidence card uses the header's Checks reading, so the two never
  disagree. The Pull request card reads the receipt when the workspace opens,
  after reconnecting and when a turn ends; a publication action hands it the
  receipt the service returned, and an uncertain one makes it read again.
  Nothing is read while an agent turn runs.
- **States without a record yet.** Until the first reading in a window, a card
  says so: "Reading the latest check…", "Reading the publication record…", or
  the reading's error. A workspace opened while a turn runs shows "Not read
  while the agent works · read when its turn ends", and an archived workspace
  with no recorded commit shows "Archived · branch kept, no commit recorded".
- **Green.** Only a passed check whose reading is `current`, with no agent
  turn running, gives the verified tone and a struck hallmark. While a turn
  runs, the card and the header's Checks button keep the outcome without green
  and the hallmark wears.
- **The hallmark.** Struck, worn and absent, with the accessible names above.
  The strike sets the mark down from 1.12 × and fades it in over 420 ms, then
  one band of light crosses it; it plays once per result in a window, never on
  opening, a restart, a switch or an unchanged re-read. Wearing is a 600 ms
  opacity fade. The turn record's assay punch is drawn by the same code. The
  drawing is the shield, a double-struck outline around "Ag", and the mark
  sits small on the card's title row, so the glance line keeps the column's
  full width.
- **Docked.** The cards fold into a strip of Evidence and Pull request chips
  above the diff. A chip opens its card over the dock; Escape or a click
  outside closes it.
- **Narrow.** Below 1,100 px the column folds into the header chip, such as
  "Passed · `abc1234`" with a small hallmark when struck. It opens the same
  cards as a popover, closed by Escape, a click outside or the chip. Where the
  chip leaves too little room, the header hides the repository name, which the
  sidebar shows.
- **Workspace details** open from the branch: the worktree path with
  **Copy path**, branch, base, latest head and where it was read, the latest
  turn's permission mode and "Local, not a sandbox: Claude Code runs as you."
  The branch no longer copies the path; the workspace menu still does.
- **Motion.** A changed glance line fades out in 90 ms and the new one rises
  in over 160 ms; a running clock swaps its digits in place; a changed tone
  shows as an edge that fades over 1.6 s; expanding reveals the content in
  180 ms and the cards below glide by transform. Only a displayed element
  animates, and a transition cut short ends at once. While the pointer rests
  in the column, an expanded card's content waits up to 2 s before it changes.
  No card animation loops except the pulse of a queued or running check.

**Tests.** Renderer tests feed every row of the three tables, including the
missing and refused states, and assert the exact glance text, tone and
hallmark state; check that only a passed, current check with no turn running
is green, on the card and the chip; that the draft number follows the
service's rule; and that agent text claiming passing tests, naming a commit
and a file path and using Markdown appears in no card, chip, strip or
accessible name. In the window, bridge spies check that a folded card never
reads, that expanding the Changes card reads once, that polling reads
nothing, that nothing is read while a turn runs, that a turn's end reads each
record once and that reconnecting reads again; that a refused reading shows
its reason with Retry; that the strike plays once per result; the glance
transition, the clock swap and a transition cut short; that nothing animates
where it cannot be seen; the strip and its card over the dock; the chip and
its popover with Escape and focus; workspace details; and that demos show no
cards. A markup test checks the fixed order, that each header is a button
reporting its expansion, and that no element takes a positive tab index. The
motion tests now include the cards. The native smoke, after a real passed
check, checks the Evidence card and its hallmark at 1,380 × 900, the strip
and a card opened over the dock, the chip and the popover at 900 × 620 with
nothing scrolling sideways, and workspace details.

**Measurements.** The packaged app built by `npm run desktop:package`, on the
same Apple M1 with 8 GB and macOS 27.0.1, Electron 45.2.3, in a 1,380 × 900
window at device pixel ratio 1, measured by `npm run desktop:measure` as in
step 2. Before is the step 2 column above; after is this step's branch, with
the cards folded and no check running.

| Case                                          | Step 2 | Step 3 | Budget         |
| --------------------------------------------- | ------ | ------ | -------------- |
| Idle: animation frames per second             | 0      | 0      | 0: met         |
| Idle: writes to the page per poll             | 0      | 0      | 0: met         |
| Idle: style recalculations per second         | 0      | 0      |                |
| Turn running: style recalculations per second | 5      | 5.4    |                |
| Same, reduced motion                          | 1      | 1      |                |
| Motion adds, style recalculations per second  | 4      | 4.4    | At most 5: met |
| Turn running: main-thread ms per second       | 7.9    | 8.7    |                |
| Same, reduced motion                          | 3.4    | 5.6    |                |
| Motion adds, main-thread ms per second        | 4.5    | 3.1    | At most 5: met |
| Turn running: paints per second               | 4      | 6      |                |
| Turn running: renderer CPU                    | 4.1 %  | 5.1 %  |                |
| Turn running: GPU-process CPU                 | 22.3 % | 23.0 % |                |
| Hidden: animation frames per second           | 0      | 0      | 0: met         |

While the turn ran, the animations running were the light, the label's sheen,
the spinner and the ring; no card animation ran.

Limits: one machine, one window size, device pixel ratio 1. The cards were
folded and no check ran, so the glance transitions, the strike and the pulse,
which run only when a reading changes or a check is active, are not in these
samples. With reduced motion and a turn running, main-thread time rose from
3.4 to 5.6 ms per second; this has not yet been traced to its cause. The
first measurement attempt was abandoned because the window was covered
during sampling; these numbers come from a second run in which no sample was
repeated. The harness's diagnostic case without the background blur, which
the islands have not used since step 2, showed 23 style recalculations and
16.2 ms per second; it is not part of the budget and was not investigated.

**After review**, on 1 December 2026: the shield is the only drawing; the
mark moved to the title row, 28 × 18 px; the publication receipt returns the
time the service recorded the publication (`recordedAt`, the time of its
push), and its commit counts toward the latest head at that time, so after a
restart a draft of a commit made after the newest turn is not called out of
date; and with the rail, the header island starts after the window buttons,
which it overlapped by a few pixels. Renderer tests cover the receipt as a
head and the restart case; the bridge refuses a receipt without a valid time;
the native smoke checks that the header clears the window buttons in rail
mode.

**Open for review.** Settled on 1 December 2026, as
[Decided in review](#decided-in-review) items 10 to 16 record. The questions
were:

1. Which hallmark drawing to keep, and whether it sits beside both lines, as
   now, which shortens "5 judging changes" in the 296 px column, or smaller on
   the title row, which leaves the glance line whole.
2. Whether the mark stays in this step's pull request or lands in its own, as
   [Delivery](#delivery) and [Cards](#the-hallmark) say.
3. Whether the states without a record yet, listed above, join the tables.
4. **Latest head after a restart.** A commit made through the Commit dialog
   counts only in the window that made it. After a restart, if the person
   committed after the newest turn and published a draft of that commit, the
   Pull request card compares the receipt with the older turn head and says
   the workspace is elsewhere. The receipt carries no time to compare. A
   proposed fix is to return the publication time the service already stores
   with the receipt and compare by time; it is a new field and is not built.
5. At 900 px the chip and the header's actions leave the branch name almost
   no room; the branch still opens workspace details and the sidebar shows
   it.
6. The Changes card shows its latest reading, which can be older than a
   later commit shown on the Evidence card; the expanded card gives the
   reading's time.
7. The README, the website and the roadmap describe the cards only if this
   step merges before the first release is cut; that is not decided yet.

## Step 4a evidence

The first part of step 4 was built on 1 December 2026 on top of `f7f4f5a`.
It adds a capability: the sidebar says why each local workspace needs the
person, is working or is ready, and the card column lists the other
workspaces that need the person.

- **The summary record.** The local service answers
  `GET /workspace-summaries` for up to 100 distinct workspaces from the store
  alone: the newest agent run's status, creation and end time, and the head
  its worktree record names; the newest check's status, recorded outcome,
  checked commit and end time, without freshness; and the draft receipt's
  status, commit, URL and recorded time. It reads no repository and calls no
  network. The desktop bridge accepts a reply only when every field has
  exactly the expected shape; anything else refuses the whole reply. The
  window reads it with the existing one-second poll; a failed reading keeps
  the last summaries and shows no error.
- **The attention rule** is `ui/attention.ts`, a pure function of the
  workspace record and its summary, following the order above; the reasons
  for Working and Ready are the rows of the sidebar's table.
- **Needs you** is the last card. It is present only while another workspace
  needs the person, lists them by reason and then most recent first, and
  opens a workspace when one is chosen. Its arrival is announced once,
  politely; opening the window or switching workspaces is not an arrival. It
  folds into the strip beside the docked diff, and the narrow chip shows
  " · 2" with "2 workspaces need you" in its accessible name.
- **The sidebar.** Each row shows its reason line under the branch, and its
  glyph follows the rule. Rows are rebuilt only when the list changes;
  glyphs, reasons and tooltips are written only when they change, so a poll
  that finds nothing new writes nothing.

**Tests.** Renderer tests run every Needs you reason in order, the "no agent
turn has ended since" exception, every Working and Ready reason, demos and
unread summaries, and the order of Needs you. In the window: the card appears
only for another workspace, its glance, tone, strip chip, narrow chip and
accessible names, the announcement only on arrival, choosing a workspace
from it, the sidebar's reasons and glyphs, an unchanged poll leaving the rows
as they were, and no agent text in any card, strip, chip or reason. Service
tests read the summary through a real check run without a freshness field,
show that a changed worktree does not change it, and that the route refuses
duplicate, malformed, unknown or more than 100 ids; bridge tests refuse
extra fields, agent text, impossible states and unchecked URLs. The native
smoke, in the workspace suite, reads a new workspace's "No task yet", fails
a turn in a second workspace with the fake CLI, and checks that Needs you
lists it with "Last task failed" and opens it.

**Measurements.** The packaged app, measured by `npm run desktop:measure` on
the same machine and window as step 3, with one workspace and the cards
folded.

| Case                                          | Step 3 | Step 4a | Budget         |
| --------------------------------------------- | ------ | ------- | -------------- |
| Idle: animation frames per second             | 0      | 0       | 0: met         |
| Idle: style recalculations per second         | 0      | 0       |                |
| Turn running: style recalculations per second | 5.4    | 5.1     |                |
| Same, reduced motion                          | 1      | 1       |                |
| Motion adds, style recalculations per second  | 4.4    | 4.1     | At most 5: met |
| Turn running: main-thread ms per second       | 8.7    | 9.1     |                |
| Same, reduced motion                          | 5.6    | 4.7     |                |
| Motion adds, main-thread ms per second        | 3.1    | 4.4     | At most 5: met |
| Hidden: animation frames per second           | 0      | 0       | 0: met         |

Idle shows no style recalculation with the summary read every second, so an
unchanged reading writes nothing to the page. Limits: one machine, one
window size, one workspace; the measurement does not include another
workspace working, whose sidebar glyph spins while it works.

## Step 4b evidence

The second part of step 4 was built on 1 December 2026 on top of step 4a. It
adds a capability: each turn, check and draft in the conversation is one line
from Argent's records, and one line after the latest turn names the next
step.

- **The kind of each tool request.** The Claude Code adapter records the kind
  of each tool request as a field of its `agent.log` event, and gives a
  tool's error result the kind of the request it answers (decided item 18).
  The store refuses an unknown kind, or a kind on any other log line. Nothing
  parses the recorded summary text.
- **Progress lines** are `ui/progress.ts`, pure functions of the run's events,
  the worktree record, the check reading and the publication receipt. The
  turn's status reads "Worked 2m 14s · 9 tool calls · 3 commands"; the
  worktree record folds into "Argent recorded `abc1234` · 5 files · not
  tested", which expands into the existing hallmark record; the latest check
  and receipt follow the turn whose recorded head they name, or the last turn.
  Each line is written only when its text changes. Scripted demos keep their
  plain state.
- **The next step** follows the latest turn and is replaced when the records
  change. Its button is the existing action for the row: Check agent process
  group, Open Checks, Draft publication status, Open Commands, or Review this
  commit. Rows that need the person to read something offer no button.

**Tests.** Unit tests run every progress line and every row of the next-step
table in order, unread readings and unknown approval, the log limit's "at
least", runs recorded before the kind, and agent text in tasks, messages,
tool summaries and failure reasons. In the window: the turn's line, the
folded record, the check line's placement, the next step's text and action,
no next step while a turn works, the approval read once when a turn ends,
and the reconcile action. Service tests record the kind through the fake
CLI, leave the CLI's own failure without one, and refuse unknown or misplaced
kinds. The native smoke checks the turn's line, the folded record and the
next step after a real fake-CLI turn.

**Measurements.** The packaged app, measured by `npm run desktop:measure` on
the same machine and window as step 4a, with one workspace and the cards
folded.

| Case                                          | Step 4a | Step 4b | Budget         |
| --------------------------------------------- | ------- | ------- | -------------- |
| Idle: animation frames per second             | 0       | 0       | 0: met         |
| Idle: style recalculations per second         | 0       | 0       |                |
| Turn running: style recalculations per second | 5.1     | 4.3     |                |
| Same, reduced motion                          | 1       | 1       |                |
| Motion adds, style recalculations per second  | 4.1     | 3.3     | At most 5: met |
| Turn running: main-thread ms per second       | 9.1     | 5.7     |                |
| Same, reduced motion                          | 4.7     | 3.3     |                |
| Motion adds, main-thread ms per second        | 4.4     | 2.4     | At most 5: met |
| Hidden: animation frames per second           | 0       | not run |                |

Idle stays at no style recalculation with the progress lines and the next
step drawn every second, so an unchanged poll writes nothing. The hidden
case was not run: on the measuring machine that day, macOS did not report
the app's hidden window as hidden, on step 4a's build as well, so the case
and the native smoke's matching check could not complete. Nothing in step 4b
touches the pausing rule. Limits: one machine, one window size, one
workspace.

## Step 5 evidence

Step 5, the Roadmap card, was built on 2 December 2026 on top of `480082a`.
It adds a capability: the first card of the column follows a Markdown or text
file the developer chooses for the repository, as written at the workspace's
base commit, and marks what changed in it on the branch. Its repository reads
passed the [security review](#security-review-of-the-roadmap-reads) recorded
above.

- **The service.** Three read-only routes of the desktop service:
  `GET /workspaces/:id/roadmap` returns the stored choice, the chosen file at
  the base (read, absent, or refused with its kind) and, while nothing is
  chosen, a root `ROADMAP.md` to suggest; `GET /workspaces/:id/roadmap-candidates`
  lists the files Choose… offers; `POST /workspaces/:id/roadmap-choice` takes
  one path, accepts it only from its own listing and returns the reading. The
  choice is stored per repository, keyed like the command approval by the Git
  common directory, so every workspace of the repository follows it at its
  own base. The reader of the base commit is the one the command
  configuration already used, moved to `base-commit.ts` unchanged in
  behaviour; its tests pass unchanged.
- **The bridge** accepts each reply only in its exact shape, and forwards a
  choice only for a path it was offered for that workspace.
- **The card** is `ui/roadmap.ts`, a pure parser, comparison and set of
  glance lines, drawn by `cockpit.ts`. It is read when the workspace opens,
  once per window, after a choice and on Retry. The branch side comes from
  the latest changes reading of the workspace in this window, so it updates
  only at the changes reading moments. The track and "now" follow the base;
  an item checked, unchecked, added, reworded or removed on the branch is
  marked with an underline on its notch and a line with **See the change**,
  which docks the diff at the file. A file absent at the base and added on
  the branch is parsed from the changes reading and says so. **Follow** and
  **Choose…** sit in the expanded card, because the card's header is itself
  a button; Choose… opens a dialog of the files at the base, root first.

Choices made within the spec, for review:

1. The base is the baseline. A box checked on the branch is marked and never
   counted, so "now" does not move until the change reaches a base.
2. An archived workspace's card reads "Archived · the roadmap is not read":
   its worktree is gone, and the table has no row for it.
3. A file deleted on the branch keeps showing the base version, with
   "Deleted on this branch, still at base" and **See the change**.
4. The card does not fold into the strip above the docked diff, like Changes.
5. There is no control to stop following a file; **Change file…** replaces
   the choice.

**Tests.** Service tests on real temporary repositories cover the listing's
order, kinds and bounds; a root `ROADMAP.md` suggested only when it could be
chosen; a choice of every unlisted kind refused (outside the base, a
traversal, an absolute path, `.git`, a pattern, a symbolic link, a
submodule, a folder, an oversized file) and nothing stored; a pathspec-shaped
name matched literally; the choice shared by the repository's workspaces and
not by another repository; each refusal at a later base; a byte-order mark;
a name that is not UTF-8 elsewhere in the tree; hostile hooks, filters,
fsmonitor and a replacement object; archived, simulated, unknown and moved
workspaces; a tampered stored path; and the routes' query and body rules.
Bridge tests refuse every malformed reading and listing, and a choice of any
path not offered. Parser tests cover every marker and level, headings-only
files, out-of-order and several lists, all checked, no items, front matter,
fenced code, HTML comments, duplicate and reworded items, every bound,
hostile text, long lines with every awkward last character and the largest
comparison. Window tests cover the reading moments, Follow,
Choose…, the branch's marks and **See the change**, literal text with no
element from the file, a switch during a read and an unchanged poll that
writes nothing. In the native smoke, the commands suite follows a root
`ROADMAP.md` with markup in an item and checks the track, the literal text
and the footer.

**Native smoke.** The welcome, commands and suggestions suites pass. The
workspace suite stops at "hidden window marked for pausing", before any
roadmap step; it stops at the same point on `480082a` without this change,
as step 4b recorded for this machine.

**Measurements** were not taken: the card adds no animation, and the test
above shows that an unchanged poll writes nothing to it.

## Real-work trial, 5 December 2026

The development build at `f7e5001` ran three local workspaces on a clone of
this repository with the official Claude Code CLI (Haiku, low effort, edits
only). An automated session drove the desktop window; the workspaces were
created through the local service's own workspace route, because a native
folder dialog cannot be driven. The trial's data was deleted afterwards and
nothing was pushed.

| Exercised                                    | Observed                                                                                                                                                                                                    |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two turns at once                            | Both ran in parallel. Each ended with its progress line ("Argent recorded `f7e5001` · 1 file · not tested") and the next step ("Commit the changes to check them").                                         |
| A diff-line comment                          | Choosing line 130 of a changed file opened the comment dialog; **Add to draft** appended the quoted path, line and full commit to the composer and sent nothing. Send submitted the edited draft.           |
| The Roadmap card                             | **Follow ROADMAP.md** stored the choice; the card then read "All 1 item checked" (defect T2).                                                                                                               |
| Commit, approval, consent and checks in both | Each commit needed its files staged outside Argent and the author typed in the dialog. Both checks ran at once; the sidebar and the Evidence card updated without Refresh, and both passed in about 17 min. |
| A third turn with a mistyped model name      | It waited as "Claude Code queued" for about 16 min while the two checks held both worker slots (defect T1), then failed after 4 s.                                                                          |
| Needs you                                    | The failed workspace moved to the top of the sidebar with its reason; the Needs you card listed it and opened it, showing the CLI's own error.                                                              |
| The native notification                      | Not observed: the window was in the background of an automated session, and delivery depends on macOS settings (T5).                                                                                        |

**Decision.** The maintainers keep the cockpit as Argent's interface. Item 10
is complete; the defects below are fixed in a dedicated pass,
[work-queue item 14](../../ROADMAP.md#work-queue), before the first release.

### Trial defects

Each one is done when its condition holds, with the tests named.

- [x] **T1. Turns waited behind checks.** The trial used two slots shared
      by agent turns and checks. Done when a turn starts while two checks
      run, the capacity for turns and for checks stays bounded, and a service
      test covers both.
- [x] **T2. The Roadmap card cannot read this repository's work queue.**
      `ROADMAP.md` keeps the queue in a table and the parser reads only
      checkbox lists, so the card showed the one checklist in the file.
      Done when the card shows this repository's work queue, or a recorded
      decision keeps checkbox lists only. Reading tables extends
      [Parsing](#parsing) and its hostile-text tests.
- [x] **T3. The reason line keeps the turn's commit after a commit.** After a
      commit made through Argent, the sidebar still read "`f7e5001` recorded ·
      not tested" while the Evidence card named the new commit. Done when
      both name the same commit, with a renderer test. Recheck first on main
      after `b6e7eb0`, which changed the summaries.
- [x] **T4. The next step names a commit without offering it.** "Commit the
      changes to check them" has no action. Done when the next step opens the
      commit flow, with a renderer test.
- [x] **T5. Native notification delivery and selection.** Done when a maintainer
      sees the banner for a failed turn in the development and the packaged
      build, and choosing it opens that workspace.
- [x] **T6. Checks of this repository are slow.** Two checks running at once
      took about 17 minutes. Done when the time of one check is measured and
      recorded, and either reduced or its cause recorded.

Staging outside Argent and typing the author on each commit belong to
[item 16](../../ROADMAP.md#work-queue); generated branch names such as
`argent/089cbf9a`, which also appear in notifications, belong to item 15.

### Trial defect verification

Regressions exercised on 6 December 2026 against the trial follow-up base
`71f09a8` and the fixes in development:

- **T1.** With three approved checks and three turns in distinct local
  workspaces, the service fixture holds two real check commands open. Two
  fixture CLI processes start and the third job of each kind stays queued.
- **T2.** On the same repository roadmap the earlier parser found one checked
  item. The table reader finds the work queue in file order and shows item
  14 as Now and item 15 as Next on that revision. Fixture coverage includes escaped pipes,
  literal markup, fenced and indented examples, malformed rows and the item limit.
- **T3 and T4.** On the base revision the renderer retained the old turn
  commit after a successful staged commit and hid the action for the commit
  next step. The renderer regressions exercise both paths through the
  controls. A commit receipt for a different head also makes a previously
  passed check stale in the Evidence card and header, without another file
  read. Opening the dialog still requires review before confirmation.
- **T5.** Failed fixture turns reached Needs you in the development build
  and unsigned macOS package. On both, no banner appeared to click. Native
  diagnostics on repeat turns recorded macOS refusing notification
  authorization and scheduling (`UNErrorDomain` code 1). The two app bundles
  also failed signature verification. Disposable copies of both bundles were
  ad-hoc signed, verified with `codesign --verify --deep --strict` and
  launched through macOS Launch Services. With notifications allowed for
  Electron (development) and Argent (packaged), a person selected a failed-turn
  notification for each. The native activation event and the branch in each
  window confirmed that both opened the corresponding failed workspace.
  The development click selected the right branch among two failed workspaces.
  An Electron “displayed” event alone occurred even with permission off.
  See [Electron's macOS notification requirements](https://www.electronjs.org/docs/latest/tutorial/notifications#macos).
- **T6.** A fresh local clone at `71f09a8` ran the two commands in
  `argent.json` once, with a warm package cache. Setup (`npm ci`) took
  0.92 s and `npm run check` passed in 16 min 39 s. The serial Node test
  runner accounted for 16 min 27 s. Its reported test durations include
  4 min 11 s in the local-check suite, 1 min 53 s in command review and
  1 min 26 s in command consent. Those suites exercise real Git repositories,
  candidate inspection and, for local checks, command processes in fresh
  checkouts. These timings cover the configured commands, excluding Argent's
  queue and outer verification checkout. The trial's two-check measurement
  alone does not establish a contention penalty. This pass retains the tests
  and their serial execution. [Item 18](0014-ci-test-determinism.md#parallel-test-files-item-18)
  later ran the test files in parallel.
