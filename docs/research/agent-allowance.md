# What each agent reports about the remaining allowance

Checked 2 January 2027 with Claude Code 2.1.358 and 2.1.259 and Codex CLI
0.179.0 and 0.177.1, the newest installed and the oldest versions Argent
supports. This answers the first
[question to revisit](../../ROADMAP.md#questions-to-revisit). It adds no
capability: Argent shows no allowance today.

## Answer

**Both CLIs can report it before a message is sent, without sending one.**
Each gives the used share of the five-hour and weekly limits and when each
resets. When a CLI cannot know, it says so or returns nothing. It does not
return zero.

Neither says how many messages are left. The used share does not show whether
the next message fits.

## How it was checked

The real CLIs ran with a made-up sign-in against a local stand-in for each
service. Direct connections outside the computer were blocked. Name lookups were
not. No account was used and no model ran. This shows what the CLIs do with an
answer. It does not show what the real services answer for a real plan.

The field names and warnings for Claude Code come from the types in its Agent
SDK 0.3.358. Those for Codex come from the protocol types its CLI generates.

## What each CLI reports

|                                      | Claude Code                                                                             | Codex                                                                                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before a message                     | `get_usage`, a control request on the stream Argent already uses in Edits only          | `account/rateLimits/read`, a request to `codex app-server`                                                                                              |
| Used share                           | 0 to 100                                                                                | 0 to 100                                                                                                                                                |
| Reset time                           | ISO 8601 text                                                                           | Unix seconds                                                                                                                                            |
| Startup and answer from the stand-in | 0.5 to 1.1 s                                                                            | 0.1 to 0.7 s                                                                                                                                            |
| During a run                         | `rate_limit_event`, with the share from 0 to 1 and the reset in Unix seconds            | No share in `codex exec --json`. Only the CLI's private session record held it                                                                          |
| When a limit stops a run             | A `rejected` event and a sentence with the reset time                                   | A sentence with the reset time                                                                                                                          |
| Signed out                           | `rate_limits_available: false`                                                          | An error that asks for a sign-in                                                                                                                        |
| Service refuses or fails             | `rate_limits_available: true` with `rate_limits: null`                                  | An error                                                                                                                                                |
| Service never answers                | Gives up after about 5 s, with `rate_limits: null`                                      | No answer within 15 s                                                                                                                                   |
| Stability, by its supplier           | The SDK types say it may change or be removed without notice, and not to rely on it yet | The CLI's help marks `app-server` as experimental. Its [documentation](https://learn.chatgpt.com/docs/app-server) lists this request without that label |

## What a reader would have to handle

1. **Unknown is not zero.** For Claude Code, `rate_limits_available: true` can
   come with no limits. A missing window, a `null` share and a failed request
   all mean unknown.
2. **Unavailable is not signed out.** Claude Code also answers
   `rate_limits_available: false` for a sign-in without the profile permission.
3. **Different scales and time formats.** Claude Code changes both between the
   request and the event. In the event, the declared `utilization` field
   appeared only in the warning case. Otherwise the share was in
   `unifiedWindows`, which the SDK types do not declare.
4. **Windows are not fixed.** Codex returns up to two windows, each with its
   length in minutes. Name a window by its length, not its position.
5. **Startup hooks and MCP servers.** A plain Claude Code request ran the
   person's `SessionStart` hook and started their MCP server. With
   `--setting-sources ""` and `--strict-mcp-config` neither ran. The Codex
   request did not start the configured MCP server.
6. **A deadline.** Codex needs one from Argent. In one run against a service
   that never answered, its process also outlived a polite stop request by about
   30 s.
7. **Other traffic and files.** Starting either CLI also contacts its supplier
   for other reasons, such as the account profile, settings and, for Claude Code,
   event logging. Claude Code kept no conversation transcript. Both CLIs wrote
   their usual state files.
8. **Older Claude Code versions do more work.** 2.1.259 ignores
   `skip_behaviors`, which newer versions use to skip a scan of the past week's
   local transcripts. The time this takes with a real history was not measured.
9. **The number ages.** Other apps and devices that use the same account use
   the same limits. A reading is true only for its time. The value in Codex's
   session record can be older still, so it is a poor source.

## Proposal, not accepted

Read the chosen agent's limits when the person opens the composer, at most
every few minutes, and never on a timer in the background. Show one quiet line
beside the message options for the limit closest to running out, for example
"5-hour limit 42% used · resets 16:11 · read 15:02". Show "Allowance unknown"
when there is no value. Never block Send: the reading can be old, and the CLI
has the final word.

The decision this line supports is whether to send now, wait or choose the
other agent. The case to try it with is a five-hour limit that is used up while
the weekly one is nearly untouched, and then the reverse. A person who sees only
the healthy limit would send, and the run would fail.

Before building it, the maintainers would need to decide:

- whether Argent may depend on interfaces their suppliers mark as experimental;
- whether a reading may contact the supplier before the person sends anything;
- where it belongs in the [work queue](../../ROADMAP.md#work-queue).

## Not checked

- A real account on either service. Compare one reading with `/usage` in Claude
  Code and `/status` in Codex. This needs the maintainers' authorization.
- Plans with one limit, limits for one model, team plans and extra credits.
- How long the real services take to answer, and how often they allow the request.
- Whether a reading can disturb a run in progress, for example by renewing the
  sign-in.
- Versions between the ones listed above.
