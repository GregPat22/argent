# Argent artwork

The silver A folds a single ribbon over an open counter. The crossbar rises
toward the right leg. The wide ARGENT wordmark repeats the polished edges
and satin faces across the six letters.

| Source                                              | Uses                                                           |
| --------------------------------------------------- | -------------------------------------------------------------- |
| [Transparent A](argent-icon-source.png)             | Website and desktop marks, browser icons, native foreground    |
| [Transparent wordmark](argent-wordmark-source.png)  | Navigation, footer and desktop welcome screen                  |
| [Native icon document](../ui/Argent.icon/icon.json) | Light and dark tile materials, tint mask and clear appearances |

The recipe writes the website's exports to [`web/`](web): 96 and 192 px WebP
marks, 800 and 1600 px WebP wordmarks, a 64 px `icon.png`, a browser ICO with
16, 32 and 48 px images, and a touch icon on the full-bleed graphite tile. The
website's source is maintained separately and copies them from there. The
desktop renderer uses the small WebPs.

## Regenerate the artwork

With Xcode and Icon Composer selected, run the following from the repository
root after editing either master or the native document. The recipe uses
`sharp`, which is not a dependency of this repository, so install it without
saving it first.

```sh
npm install --no-save sharp
node brand/render-brand.mjs
```

The native document uses one transparent foreground over a pearl or graphite
tile. Tinted appearances use its silhouette and the system tint. Clear
appearances use the native material. The compiled catalog is checked in so
packaging can use it on build hosts without Icon Composer. The development
Dock exports and classic ICNS include an inset around the tile. At 16 and
32 physical pixels the classic icon uses darker silver faces to keep the A
legible in a Finder list. See the
[native icon contract](../docs/specs/0004-desktop-prototype.md#native-application-icon-in-development).
