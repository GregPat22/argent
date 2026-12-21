# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub:
[**Report a vulnerability**](https://github.com/GregPat22/argent/security/advisories/new)
(the repository's Security tab → "Report a vulnerability"). Do not open a public
issue, pull request or discussion for a suspected vulnerability.

Include what you found, the affected revision, steps to reproduce and the impact
you expect. Never include real credentials or other people's data in a report.

## Scope and expectations

Argent is an early prototype. The desktop app runs Claude Code, and
Codex in development, in local Git worktrees as the developer: **local execution
is not a sandbox**. The agent has
the developer's filesystem, network and credential access. GitHub-URL workspaces
and cloud execution remain simulated.

The local service is built for one trusted host on loopback (`127.0.0.1`). It is
**not** hardened for remote exposure or multi-tenant use; running it beyond
loopback is outside the supported configuration. See the
[local security model](docs/specs/0013-local-mvp.md#security-model) for process,
environment and Git boundaries.

Reports about the desktop bridge and renderer isolation, the local API's
authentication, local process supervision and worktree inspection, credential
handling in the GitHub pilot, encrypted simulation custody and the
simulation-history export/restore format are especially welcome.

This is a volunteer-maintained project with no bug bounty and no guaranteed
response time. We aim to acknowledge reports and to credit reporters who want
credit once a fix is released.
