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
service. Every connection outside the computer was blocked. No account was used
and no model ran. This shows what the CLIs do with an answer. It does not show
what the real services answer for a real plan.

## What each CLI reports

|                            | Claude Code                                                                    | Codex                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before a message           | `get_usage`, a control request on the stream Argent already uses in Edits only | `account/rateLimits/read`, a request to `codex app-server`                                                                                              |
| Time to answer             | 0.5 to 0.9 s                                                                   | 0.1 to 0.6 s                                                                                                                                            |
| Used share                 | 0 to 100                                                                       | 0 to 100                                                                                                                                                |
| Reset time                 | ISO 8601 text                                                                  | Unix seconds                                                                                                                                            |
| During a run               | `rate_limit_event`, with the share from 0 to 1                                 | Nothing in `codex exec --json`. Only the CLI's private session record holds it                                                                          |
| Signed out                 | `rate_limits_available: false`                                                 | An error that asks for a sign-in                                                                                                                        |
| Service refuses or fails   | `rate_limits_available: true` with `rate_limits: null`                         | An error                                                                                                                                                |
| Service never answers      | Gives up after about 5 s, with `rate_limits: null`                             | No answer within 15 s, and 45 s before the process exited                                                                                               |
| Stability, by its supplier | The SDK types call it experimental and subject to change                       | The CLI's help marks `app-server` as experimental. Its [documentation](https://learn.chatgpt.com/docs/app-server) lists this request without that label |

## What a reader would have to handle

1. **Unknown is not zero.** For Claude Code, `rate_limits_available: true` can
   come with no limits. A missing window, a `null` share and a failed request
   all mean unknown.
2. **Three scales.** Claude Code uses 0 to 100 before a message and 0 to 1
   during a run. The two agents write reset times differently.
3. **Startup hooks and MCP servers.** A plain Claude Code request ran the
   person's `SessionStart` hook and started their MCP server. With
   `--setting-sources ""` and `--strict-mcp-config` neither ran. Codex ran
   neither its configured notification command nor its MCP server.
4. **A deadline.** Codex needs one from Argent. Its process also outlived a
   polite stop request by about 30 s.
5. **Traces.** With `--no-session-persistence`, Claude Code kept no transcript.
   Codex created its usual state files in its home folder.
6. **Older Claude Code versions scan transcripts.** 2.1.259 ignores
   `skip_behaviors`, so it also reads the past week's local transcripts. The
   time this takes with a real history was not measured.
7. **The number ages.** Other apps and devices that use the same account use
   the same limits. A reading is true only for its time. The value in Codex's
   session record can be older still, so it is a poor source.

## Proposal, not accepted

Read the chosen agent's limits when the person opens the composer, at most
every few minutes, and never on a timer in the background. Show one quiet line
beside the message options, for example "5-hour limit 42% used · resets 16:11 ·
read 15:02". Show "Allowance unknown" when there is no value. Never block Send:
the reading can be old, and the CLI has the final word.

The decision this line supports is whether to send now, wait or choose the
other agent. The case to try it with is a five-hour limit that is used up while
the weekly one is nearly untouched. A person who reads only the weekly number
would send and lose the message.

Before building it, the maintainers would need to decide:

- whether Argent may depend on interfaces their suppliers mark as experimental;
- whether a reading may contact the supplier before the person sends anything;
- where it belongs in the [work queue](../../ROADMAP.md#work-queue).

## Not checked

- A real account on either service. Compare one reading with `/usage` in Claude
  Code and `/status` in Codex. This needs the maintainers' authorization.
- Plans with one limit, limits for one model, team plans and extra credits.
- How often either service allows the request.
- Whether a reading can disturb a run in progress, for example by renewing the
  sign-in.
- Versions between the ones listed above.
