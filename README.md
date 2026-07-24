# Finally — Better exports for Figma

Print-ready PDF export plugin for Figma.

- **RGB** — vector PDF (text/shapes stay crisp), multi-page merge or per-frame ZIP.
  Merged PDFs deduplicate identical fonts/images across pages to keep files small.
  The "Standard" preset trims vector precision, while "Max" also downscales safe
  RGB JPEG images and recompresses them when that saves space.
- **Size optimization** — Figma writes coordinates with 6 redundant decimals;
  the RGB path can round them (2 dp standard, 1 dp maximum option), re-deflate
  streams, and in Max mode recompress large photos. There is also a merged-PDF
  size budget mode that tries Off → Standard → Max and stops at the first result
  under your target.
  See [`docs/size-optimization.md`](docs/size-optimization.md).
- **CMYK** — raster PDF with `DeviceCMYK` images, ink-limit/GCR control, and
  explicit DPI plus JPEG/Flate compression controls. JPEG encoding is chunked
  so large frames yield the UI while they compress.
- **PDF/X-1a** — embeds a Coated FOGRA39 OutputIntent for print shops.
- **Bleed** (spad), **crop marks** in registration color, correct `TrimBox`/`BleedBox`,
  white background, PDF metadata (title/author/dates/ID).
- **Quality of life** — recursive frame discovery inside Figma sections, frame
  thumbnails, initial selection mirrored from Figma and shown first in the picker,
  English UI by default with Polish switcher, light/dark theme switcher, settings
  remembered via `clientStorage`, always-visible page ordering for merged PDFs, filename
  templates (`{name}`
  `{index}` `{date}` `{time}` `{w}` `{h}`).

Runs fully locally — no network access (see `manifest.json`).

## UI — Aurora design

The plugin uses the "Aurora" visual identity: a two-column layout (900 px wide),
animated conic-gradient borders on selected options and the export button, and a
Google/Gemini-spectrum colour palette (`#4285F4 / #9b72cb / #d96570 / #3ec6c0`).
Animations are disabled automatically via `@media (prefers-reduced-motion)`.

The Aurora UI design is defined in-repo by the `src/ui.html` token block and
component styles (`--g1..g4` palette, `--accent #5b5bf0`, `--r 14px`, animated
conic-gradient borders). Match those tokens and component patterns when making
UI changes. (The original design came from a self-contained local prototype
that is not tracked in this repo.)

## Architecture

| File | Role |
| --- | --- |
| `manifest.json` | Figma plugin manifest. Declares `documentAccess: dynamic-page` and `networkAccess` (no domains — everything is bundled). |
| `code.js` | Plugin sandbox. Enumerates exportable nodes on the current page and runs `exportAsync`. |
| `src/ui.html` | **Source** for the plugin UI + all PDF-building logic. |
| `ui.html` | **Generated** — `src/ui.html` with `pdf-lib`, `jszip`, `pako` inlined. Referenced by the manifest. Do not edit by hand. |
| `src/lib/pdf-core.js` | Pure (DOM-free) CMYK PDF builder — unit-tested in Node. |
| `src/lib/pdf-merge.js` | Cross-page stream (font/image) deduplication for merged RGB PDFs. |
| `assets/CoatedFOGRA39.icc` | Default CMYK output profile (ECI, see `NOTICE.md`), embedded for PDF/X. |
| `assets/icon.svg` | Community/plugin icon based on the Finally logo mark. |
| `publikacja/screenshots/` | Prepared PNG screenshots for the Figma Community listing. |
| `build.mjs` | Inlines the vendored libraries, `pdf-core`, and the ICC profile into `src/ui.html` → `ui.html`. |
| `test/` | Node tests for the PDF core. Run `npm test`. |

The libraries are inlined at build time so the plugin works offline and needs no
network access, which keeps it compatible with Figma's `networkAccess` policy.
`build.mjs` injects large vendor strings with replacement callbacks rather than
plain replacement strings, so `$` sequences inside minified libraries cannot be
misinterpreted by JavaScript's `String.replace`.

## Development

```bash
npm install        # fetch pdf-lib / jszip / pako into node_modules
npm run build      # generate ui.html from src/ui.html
npm run watch      # rebuild on changes to src/
npm test           # run the PDF-core unit tests (Node)
```

Then in Figma desktop: **Plugins → Development → Import plugin from manifest…**
and pick `manifest.json`. After editing `src/ui.html` run `npm run build` and
re-run the plugin.

> Edit `src/ui.html`, never the generated `ui.html`.

## Publishing

The manifest uses the Figma Community plugin ID `1653737759217582417`.
Community listing copy lives in [`docs/community.md`](docs/community.md), and
the current screenshot set is in `publikacja/screenshots/`.
