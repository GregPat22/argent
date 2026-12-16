# Desktop icons

Lucide Static **1.70.0**, downloaded 6 November 2026 from the official npm registry.
Source: https://registry.npmjs.org/lucide-static/-/lucide-static-1.70.0.tgz

Integrity: `sha512-A9UgY98g94IuHQY7rl7/AFwHX7T1qNpzryim+Kw5CGhdV2STobtBY+ib/Z44ohyqXEJB88gvXFAeJ87uOOHKLw==` (verified before extracting the used subset).

The SVGs here are unmodified package assets, limited to the icons the
desktop uses. The set was re-extracted on 7 November 2026 from the same
package, with the same integrity, for the restyle in
[spec 0015](../../docs/specs/0015-desktop-restyle.md), and `panel-left.svg`
was added on 29 November 2026, again from the same package and integrity, for
the sidebar's collapse control in [spec 0020](../../docs/specs/0020-cockpit.md). The dashboard adds activity, archive, archive-restore, bell, file-diff, git-commit-horizontal, git-pull-request, map and square-pen from the same verified package. Required Lucide ISC and
Feather-derived MIT notices are preserved in [LICENSE](LICENSE) and included
in desktop builds. See [Lucide's license](https://lucide.dev/license).

Use the shared `.icon` and `.icon-NAME` CSS classes for decorative UI icons;
name their containing control and mark the icon `aria-hidden="true"`. Brand
artwork remains separate. No icon JavaScript, font or network request is needed.
