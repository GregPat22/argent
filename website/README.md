# Argent website

The Argent landing page at [argent.build](https://argent.build/). Public desktop
downloads are not available yet.

This package is separate from the engine: it shares no code or dependencies with
`src/`, and the root `npm run check` does not build it.

## Stack

| Layer      | Technology                                                       |
| ---------- | ---------------------------------------------------------------- |
| Framework  | Next.js 16 (App Router, static prerender), React 19              |
| Styling    | Tailwind CSS 4, tokens in `src/app/globals.css`                  |
| Motion     | Motion for React (`motion/react`), native anchor scrolling       |
| Hero       | Centered copy inside an interactive liquid-silver WebGL field    |
| Typography | Inter headings, Manrope body, JetBrains Mono code                |
| Brand      | The official silver A and wordmark; see `public/brand/README.md` |

## Running it

```sh
cd website
npm ci
npm run dev        # http://localhost:3000
npm run typecheck
npm run build
npx playwright install chromium  # once per machine
npm run test:e2e                 # browser regression tests against the built site
```

The browser suite keeps one worker and separates interactive, reveal and SEO
checks into projects, giving each group a fresh browser process. Run one group
with `npm run test:e2e -- --project=seo`; the default command runs every group.
The [browser-isolation correction](../docs/specs/0014-ci-test-determinism.md#website-browser-process-isolation-in-development)
records the CI evidence and validation limits.
The repository also keeps a static download preview in `website/index.html` and
`website/styles.css`. The root `npm run site:preview` serves it on port 4320 once
a local desktop package exists; Next.js neither serves nor overwrites those files.

## Copy rules

- The copy must match the repository. Say what works today and label everything
  else as planned; never add invented download links, metrics or integrations.
  Shared links and status labels live in `src/lib/site.ts`.
- When the roadmap or capabilities change, update the hero, the roadmap section
  and the FAQ together.
- A branch and worktree belong to a workspace; follow-up tasks reuse it. Local
  execution is not a sandbox. An agent run records changes. The pre-consent review lists recognised changes to tests, commands and dependencies. Separately approved checks produce evidence for the exact commit and display the finding count. After confirmation, a GitHub draft carries that evidence and the judging-changes report. Merging remains a human action.
- History export and read-only restore currently cover simulation history only.
  Export of real Claude Code transcripts and Git changes is planned.
- Planned verification examples carry an explicit label inside the card so a
  screenshot retains the limitation. Do not invent test totals or repair
  findings. See the [copy acceptance criteria](../docs/specs/0016-website-restyle.md#capability-copy-acceptance--12-november-2026).

## Implementation notes

See the [website contract](../docs/specs/0016-website-restyle.md) for section
order, keyboard navigation, responsive layout, motion and fallbacks. The
hero and compact navigation point to `#run`, which offers the real desktop
and the simulated engine demo. The [artwork guide](public/brand/README.md)
and [liquid stills](public/liquid/README.md) document the assets.

## Tests

Playwright launches the built site on loopback port 3100. The suite covers
the section order, the hero's promise and status line, the compact action pill,
the hallmarks and their statuses, the pointer light, the journey on phones,
keyboard navigation, responsive fit, the scroll-linked journey, the comparison slider,
the try-it tabs and clipboard, reduced motion, the atom and liquid rendering,
fallbacks and software-renderer governor, the headline's descenders, the
how-it-works objects, the FAQ (including without JavaScript), the entrance states and
the scripts-blocked failsafe, and icon delivery. Use the `visit()` helper, which
waits for the entrance to settle, and build before running the suite.

## Navigation regression contract

The wordmark dock is 204×68 px when expanded and 68×68 px at top 12 px and
left 20 px when compact. Compact navigation has exactly one button (the logo)
and one link (the action pill to `#run`). These dimensions come from the design implemented in
main `241e6e6`; the earlier 64→48 px assertions described an obsolete icon-only
header. Tests require exact endpoints, an observed intermediate width, keyboard
focus continuity, deep links and live reduced-motion changes. Updating these
expectations must not remove those behavioral checks.

CI: the website job installs this package's lockfile and Chromium, then runs
typecheck, production build and the full browser suite. The separate desktop job
checks native and packaged smoke on macOS Apple Silicon. Neither job signs,
publishes or deploys artifacts. The first hosted run of the website job timed
out in the browser suite; the cause and fix are recorded in
[spec 0004](../docs/specs/0004-desktop-prototype.md#hosted-ci-evidence).

Navigation retains the full set of intersecting sections so
scrolling upward restores the preceding section even when the observer reports
only an exit. The compact menu also provides a Back to top link. The regression
suite checks this boundary reversal and seeks the actual CSS width transition to
its midpoint before checking the final compact geometry; it does not depend on
software rendering producing an intermediate frame inside a fixed time window.

## Search and sharing

Search metadata is defined in `src/lib/site.ts`: the production URL is
`https://argent.build`, with one shared title and description. The home page
owns its canonical; new pages must supply their own. Keep schema in
`src/lib/seo.ts` aligned with visible capabilities. The technical SEO work is
specified in [spec 0017](../docs/specs/0017-website-seo.md) and integrated at
`864188a`. Check every production deployment independently.

The production build generates `/robots.txt`, `/sitemap.xml`, and a social image.
The social preview is a landing-page screenshot. The 1200 × 630 PNG
in `src/app/opengraph-image.png` replaces the generated text card and is served
at `/opengraph-image.png`. Next.js adds the image, dimensions and companion
`.alt.txt` description to Open Graph and X cards. No external image service,
runtime package or account is required. Recapture the hero after visible copy
or artwork changes: use a 1440 × 756 viewport, a device scale factor of 5/6,
reduced motion, and wait for fonts and the liquid field to render. Preserve
the headline and status text without overlays or browser chrome.
The navigation wordmark uses Next.js image optimization at its displayed size.
The [artwork sources and export recipe](public/brand/README.md) cover the
wordmark, silver A and appearance variants.

Production is indexable by default. Vercel preview/development builds emit
`noindex`, allow crawling so robots can read that directive, and omit sitemap
entries. For previews hosted elsewhere, set `ARGENT_SITE_NOINDEX=1` **before
building**. Rebuild when changing deployment environments; do not reuse a
production artifact for a publicly accessible staging host. Neither a robots
directive nor a canonical URL provides access control.

After publishing, check the canonical, crawl files, social image and 404 response
on the live domain. Validate JSON-LD, submit the sitemap in Search Console, and
inspect the home page once domain ownership is verified. Indexing, ranking and
field Core Web Vitals require live observations. The `www` hostname must use a
valid certificate and redirect to the apex domain while preserving paths and
query strings.

For a repository-root deployment on Vercel, select `website` as the Root
Directory, the Next.js framework preset and Node.js 22.x. Install with `npm ci`,
build with `npm run build`, and leave the output directory at the framework
default. The root package builds the desktop engine and is not the website build.
Publishing the static `website/index.html` preview does not publish the Next.js
site or its sharing metadata. Project configuration alone does not connect Git
or deploy future commits; verify the deployment source revision explicitly.
