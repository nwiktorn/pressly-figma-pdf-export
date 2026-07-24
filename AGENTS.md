# AGENTS.md — agent onboarding for Finally — Better exports for Figma

> Vendor-neutral agent guide (read by Cursor and other AI coding tools; Claude
> Code reaches it via the small `CLAUDE.md` pointer). This is the canonical doc.

Read this first. It explains what the project is, how it is built, every feature
and the non-obvious decisions behind them, so you can be productive immediately.

---

## 1. What this is

**Finally — Better exports for Figma** is a **Figma plugin** that exports frames to **print-ready and
share-ready PDFs**. It is aimed at people who need real prepress output (posters,
flyers, CVs, multi-page documents) directly from Figma, not just a screenshot.

Two export engines, chosen by the user:

- **RGB** → **vector** PDF. Uses Figma's native `exportAsync({format:'PDF'})` per
  frame, then merges with `pdf-lib`. Text/shapes stay crisp and selectable,
  resolution-independent. Best for screen, email, and most CVs.
- **CMYK** → **raster** PDF with `DeviceCMYK` images. Frames are exported as PNG,
  drawn on a canvas, converted RGB→CMYK, and assembled into a PDF **by hand**
  (no pdf-lib) in `src/lib/pdf-core.js`. Best for commercial print.

Everything runs **locally inside the plugin** — no network calls, no uploads.

---

## 2. Repository map

| Path | Role |
| --- | --- |
| `manifest.json` | Figma manifest. `documentAccess: "dynamic-page"`, `networkAccess: ["none"]`. |
| `code.js` | Plugin **sandbox** (main thread). Enumerates exportable nodes, runs `exportAsync`, sends bytes to the UI, handles thumbnails + `clientStorage`. |
| `src/ui.html` | **SOURCE** for the UI iframe + all browser-side logic. **Edit this.** |
| `ui.html` | **GENERATED** by the build (`src/ui.html` + libs + ICC inlined). Referenced by the manifest. **Never hand-edit.** |
| `src/lib/pdf-core.js` | Pure, DOM-free CMYK PDF builder + CMYK JPEG encoder. Unit-tested in Node. |
| `src/lib/pdf-merge.js` | Cross-page stream (font/image) deduplication for merged RGB PDFs. |
| `assets/CoatedFOGRA39.icc` | Default CMYK output profile, embedded for PDF/X (see `NOTICE.md`). |
| `assets/icon.svg` | Plugin icon for the Community listing. |
| `build.mjs` | Inlines vendored libs + app modules + ICC profile into `ui.html`. |
| `test/pdf-core.test.mjs` | Node test suite (`npm test`). 32 tests. |
| `docs/community.md` | Figma Community listing copy + publish checklist. |
| `publikacja/screenshots/` | Prepared PNG screenshots for the Figma Community listing. |
| `docs/size-optimization.md` | **Design doc** — why Figma vector PDFs are large (6-digit coords) and the planned precision-reduction shrink that beats Ghostscript while keeping text selectable. |
| `README.md` | User/dev-facing overview. |
| `NOTICE.md` | Third-party attributions (ICC profile, libraries). |

The plugin UI loads **no external resources at runtime**. `pdf-lib`, `jszip`,
`pako` and the ICC profile are all inlined into `ui.html` at build time. This is
deliberate: Figma blocks UI network access unless declared, and we declare none.

---

## 3. Build & dev workflow

```bash
npm install      # pdf-lib, jszip, pako (+ dev: jpeg-js, @pdf-lib/fontkit, chokidar)
npm run build    # generate ui.html from src/ui.html
npm run watch    # rebuild on changes under src/
npm test         # Node test suite for the pure PDF logic
```

Then in Figma desktop: **Plugins → Development → Import plugin from manifest…**,
pick `manifest.json`. After editing `src/ui.html` run `npm run build` and re-run.

**Golden rules**
- Edit `src/ui.html`, **regenerate** `ui.html` with `npm run build`. Both are
  committed (the generated one is the plugin entry point).
- After UI edits, syntax-check the inlined script:
  `awk '/^<script>$/{f=1;next} /^<\/script>$/{f=0} f' src/ui.html > /tmp/app.js && node --check /tmp/app.js`
- Keep PDF logic in `src/lib/*.js` (pure, injected dependencies) so it stays
  Node-testable. `pdf-core.js` must NOT depend on the DOM or pdf-lib.

### How the build injects (markers in `src/ui.html`)
- `<!-- @INJECT:VENDOR_LIBS -->` → pdf-lib, jszip, pako
- `<!-- @INJECT:APP_MODULES -->` → pdf-core.js, pdf-merge.js (depend on `pako`)
- `<!-- @INJECT:ICC_PROFILE -->` → FOGRA39, deflated+base64, inflated at load
  into `window.__ICC_CMYK__`

---

## 4. Architecture & message flow

`code.js` (sandbox) ↔ `ui.html` (iframe) via `postMessage`.

- On launch / `currentpagechange`: `code.js` → `init` `{frames, settings}`, then
  streams `thumb` `{id, bytes}` (64px PNG previews) lazily.
- UI → `export` `{frameIds, format, scale}`. `format` is `PNG` for CMYK, `PDF`
  for RGB. `code.js` runs `exportAsync` per node, streams `progress`, then sends
  `exportDone` `{data:[{name,bytes,width,height}]}` (and `exportError` per failed
  frame).
- UI builds the final PDF(s)/ZIP entirely client-side, triggers download, shows
  results with file sizes.
- UI → `saveSettings` `{settings}` on export; `code.js` persists via
  `figma.clientStorage`.

`code.js` uses `figma.getNodeByIdAsync` (required by `documentAccess:dynamic-page`).

---

## 5. Features (and where they live)

All UI state is the `S` object in `src/ui.html`.

### Export modes
- **Merged** (one PDF) vs **Separate** (per-frame → ZIP via jszip).
- RGB merged: `buildMergedRgbPdf` (pdf-lib `copyPages`, then `dedupeStreams`).
- RGB separate: `buildSingleRgbPdf` per frame.
- CMYK: `buildCmykPdf` → `PDFCore.assembleCmykPdf`.

### Print options (`src/lib/pdf-core.js` for CMYK, `addCropMarksRgb` for RGB)
- **Bleed (spad)** in mm → expands MediaBox, sets `BleedBox`.
- **Crop marks** → registration colour (`1 1 1 1 K` in CMYK so they print on
  every separation), drawn outside the trim with a margin so they are never
  clipped. Correct `TrimBox`/`BleedBox`/`MediaBox` on both paths.
- **White background** toggle (CMYK canvas fill).
- **Metadata**: title/author + CreationDate/ModDate + trailer `/ID`. (Previously
  the CMYK path dropped all metadata — fixed.)
- **Live bleed/crop-marks preview** in the Print options card (`updateBleedPreview()`
  in `src/ui.html`, `#bpStage`/`#bpMedia`/`#bpBleed`/`#bpTrim`/`#bpMarks`). A
  schematic diagram — trim box (with the selected frame's thumbnail as
  background), dashed bleed box, and 8 crop-mark ticks — computed in mm using the
  **exact same geometry constants** as the real PDF builders (`gapMm=2, lenMm=5,
  bufMm=1`, mirroring `gap`/`mlen`/`MM_TO_PT` in `addCropMarksRgb`/
  `assembleCmykPdf`), so what the user sees before export matches the real
  output. Recomputed on `bleedCheck`/`bleedMm`/`cropCheck` change, frame
  selection/mode/profile change (`updateBtn()`), thumbnail load, and print-card
  collapse/expand. **Gotcha:** `#bpBleed` and `#bpTrim` must be direct sibling
  children of `#bpMedia` (all `position:absolute`) — nesting one inside the other
  changes which element is the containing block for `left`/`top`, silently
  breaking the centering (this exact bug shipped once and was fixed by
  flattening the hierarchy).

### CMYK colour & files
- **Ink limit / GCR** (`rgbaToCmyk(rgba,w,h,inkLimit)`): caps total ink coverage
  (default 320%, range 0..400%) by pulling overshoot out of CMY into K. Naive,
  not colorimetric.
- **PDF/X-1a**: when enabled, embeds the FOGRA39 OutputIntent and writes the
  `GTS_PDFXVersion`/`GTS_PDFXConformance` keys (both `PDF/X-1a:2001`, matching
  ISO 15930-1). Conformance is only claimed when an ICC is actually embedded.
  ICC is embedded **only** when PDF/X is on (keeps plain CMYK small).
- **Compression**: `flate` (lossless) or `jpeg` (`DCTDecode`) + quality slider.

### RGB size optimization and CMYK resolution clarity
- **Rozmiar pliku PDF** is visible in the sRGB/vector section. It maps to
  `optimize: "off"`, `"standard"` (2 dp), or `"max"` (1 dp), using
  `PDFMerge.optimizeStreams` to reduce Figma's over-precise vector streams while
  keeping text selectable.
- **Jakość rastra CMYK** is visible only for CMYK. It exposes DPI scale pills
  (192/288/384 DPI), JPEG/Flate compression, JPEG quality, ink limit and PDF/X.
- The plugin treats 96 px = 1 inch, so `DPI = 96 × scale`; Figma caps export at
  4×. The CMYK readout shows source px → output px and physical size in mm for
  the selected frame.

### Quality of life
- **Frame thumbnails** in the list.
- **Recursive frame discovery inside sections**: `code.js` walks the current page
  tree through organizational `SECTION`/`GROUP` nodes and exports
  `FRAME`/`COMPONENT` nodes as individual pages. Do not recurse into the contents
  of an exportable frame/component; those children are artwork, not PDF pages.
  Selecting a section selects all exportable frames/components inside it for the
  initial plugin state.
- **Initial selection mirrors Figma**: all exportable frames are shown, but only
  frames selected on the current Figma page start checked. If a section was
  selected, nested exportable frames/components start checked. If nothing
  exportable was selected in Figma, the plugin starts with all frames unchecked.
  Initially checked frames are displayed at the top of the picker for large files;
  this is a visual convenience only, while `pageOrder` still starts in document
  order.
- **Page ordering panel** for merged PDFs: when more than one frame is selected in
  `Jeden PDF` mode, a left-column `Kolejność stron` panel appears under the
  frame list. It mirrors selected frames, uses drag-and-drop insertion indicators
  and mutates `pageOrder` on drop; `getSelectedIds()` exports using that order.
  "Select all" builds `pageOrder` from the visible (checked-first sorted) DOM
  order, not from `frames` document order, so exports follow what the user sees.
  The left column is a split sticky panel: the frame picker and page-order list
  scroll independently so page ordering stays visible in large files.
- **Settings persistence** via `clientStorage` (`collectSettings`/`applySettings`;
  applySettings drives the real controls so dependent UI updates). The same
  settings object stores `lang` and `theme`.
- **Language/theme preferences**: English is the default UI language, Polish is
  available from the topbar, and light/dark theme is also controlled from the
  topbar. User-facing strings live in the `I18N` dictionary in `src/ui.html`;
  keep both `en` and `pl` entries in sync.
- **Filename templates**: `{name} {index} {date} {time} {w} {h}`; auto per-file
  index in ZIP mode (`applyTemplate`).
- **Accessibility**: collapsible card headers are `<button aria-expanded
  aria-controls>`; segmented `radiogroup`s (`#modeSeg`, `#profSeg`) handle
  Arrow-Up/Down/Left/Right to move selection (WAI-ARIA pattern); theme/lang
  toggle buttons expose `aria-pressed`; the Arrange-Mode modal is a
  `role="dialog" aria-modal="true"` with a Tab focus trap and `aria-hidden`
  toggling. The `.page-card` reorder targets expose `role="button"` with
  keyboard reorder via arrow keys.

### Aurora UI (src/ui.html)
- **Two-column layout** (900 px): left column sticky frame list, right column settings stack.
- **Topbar**: inline Finally wordmark with light/dark SVG variants, current
  Figma page dot, compact light/dark theme switcher, and EN/PL language switcher.
- **Brand assets**: `assets/icon.svg` contains the square Community/plugin icon;
  the listing screenshot set lives in `publikacja/screenshots/`.
- **Toggle cards** (`.opt`): selected state uses `::before` masked conic-gradient ring
  (`@property --angle` + `animation: spin`). Same technique on the export CTA button.
- **Collapsible cards**: `<button class="card-h click" aria-expanded>` + chevron SVG;
  collapsed state = `.card.col` (CSS hides `.card-b`).
- **CSS tokens**: `--g1..g4` Google/Gemini spectrum, `--accent #5b5bf0`, `--r 14px`,
  `--spin 5.5s`. `@property --angle` is CSS Houdini — works in Chromium (Figma Desktop).
- **Prototype**: a self-contained local HTML prototype (not tracked in this
  repo). Its tokens/patterns now live in the `src/ui.html` style block — match
  those when making UI changes.
- **`prefers-reduced-motion`**: all conic animations, the `.results-card` rise
  and the `.arrange-view` fade are disabled automatically.
- **`<button>` elements need an explicit `color` in every theme.** Browsers apply
  their own default button text colour (effectively black) unless CSS sets
  `color` explicitly — it is *not* enough to rely on inheriting `--fg` from the
  body. The `.pill` buttons (DPI scale / RGB optimization pill groups) were
  missing this and rendered near-invisible black text in dark mode until
  `color: var(--fg)` was added to the base `.pill` rule. When adding new button
  styles, always set `color` explicitly (check both light and dark themes).

---

## 6. Non-obvious decisions / gotchas (READ before touching these)

- **CMYK JPEG inversion (Adobe convention) — and the explicit `/Decode` fix.**
  `encodeCmykJpeg` stores samples **inverted** (`255 - ink`) and writes an
  **Adobe APP14 marker (transform 0)**. This is the correct, standard
  Photoshop/Adobe convention, and **standalone JPEG decoders** (jpeg-js, Pillow,
  libjpeg) auto-invert it back correctly when opening the JPEG on its own — that
  round-trip is what `test/pdf-core.test.mjs` verifies via jpeg-js.
  **However**, when that same JPEG is embedded via `/Filter /DCTDecode` inside a
  PDF image XObject, real PDF consumers do **NOT** apply that auto-invert — they
  pass the raw (still-inverted) DCT samples straight to the `DeviceCMYK` colour
  space. This was verified two ways: rendering a solid-orange test PDF through
  Ghostscript (`gswin64c -sDEVICE=png16m`) showed it inverted to navy blue, and a
  user independently reported the same inversion (orange→navy, green→magenta) in
  real Adobe Acrobat/Reader, with CMYK+JPEG+bleed+crop-marks export. **Fix:**
  `assembleCmykPdf` now adds an explicit `/Decode [1 0 1 0 1 0 1 0]` array to the
  image XObject dict **only for the JPEG path** (`useJpeg` in the code) — this
  makes the PDF-level colour mapping correct for every renderer regardless of
  whether it honours the Adobe marker heuristic, while the raw JPEG stream is
  unchanged and still round-trips correctly when opened standalone. The Flate
  path stores literal (non-inverted) ink values and must **not** get a `/Decode`
  override. A regression test asserts the array is present for JPEG and absent
  for Flate. **If you ever touch this again: don't trust an isolated
  jpeg-js/Pillow round-trip alone to "prove" PDF-embedded CMYK JPEG colours are
  correct — always also render the actual assembled PDF through Ghostscript (or
  another real PDF interpreter) and eyeball the pixels.**
- **The CMYK encoder is a hand-rolled baseline JPEG encoder** (4 components,
  shared quant + Huffman tables, no subsampling). `canvas.toBlob('image/jpeg')`
  cannot produce CMYK, hence the custom encoder. DCT/Huffman internals follow the
  well-known Thinh Nguyen / Andreas Ritter implementation; do not "optimise" the
  table ordering without re-running the round-trip test.
- **Stream dedup is byte-exact only.** `dedupeStreams` merges streams that match
  on length + FNV hash **and** full byte comparison, so it can never alter
  rendering. It recovers cross-page duplication (full fonts, repeated images).
  It does **NOT** re-subset fonts Figma already embedded (would need a font
  toolkit). Per-frame Figma subsets differ per page and are legitimately not
  merged.
- **Why Figma vector PDFs are big = coordinate precision, not fonts.** Figma
  emits **Type3 fonts** (glyphs are `CharProc` vector streams; **0 embedded font
  bytes**, so font subsetting buys nothing) and writes the page `/Contents` with
  **6 fractional digits on every number** (≈96% of the file). `optimizeStreams`
  rounds that precision (2 dp default ⇒ −55%, beats Ghostscript; 1 dp opt-in)
  and re-deflates. **Two safety rules:** (1) gate by a structural **allowlist** —
  only page `/Contents`, Type3 `/CharProcs`, Form XObjects — never
  `/Image`/ICC/`/Metadata`/font streams (a *denylist* would leak the binary
  ICCBased profile stream); (2) rewrite via a **content-stream tokenizer**, not a
  blind regex, so strings `(...)`, hex `<...>`, names, comments and **inline
  images `BI…ID…EI` (raw binary)** are passed through untouched. Reduce only
  geometry/text operands; **keep colour operands** (avoid banding — they're ~3 KB
  anyway). Full rationale + measurements in `docs/size-optimization.md`.
- **Build injection must preserve `$` literally.** Use replacement callbacks in
  `build.mjs` (`.replace(MARKER, () => code)`) when injecting vendor/app/ICC
  blocks. Plain replacement strings corrupt minified libraries because
  `String.replace` treats `$&`, `$1`, etc. specially; this previously broke
  bundled `pako`.
- **`pako` is not a reliable bare global in Figma's sandbox.** Resolve it through
  `getPako()` in `src/ui.html` and `resolvePako()` in `pdf-core.js`, checking
  `globalThis`, `self`, and `window`, and handling `pako.default`. Do not call
  `PDFMerge.optimizeStreams` with a bare `pako` or `self.pako` directly.
- **Figma frame IDs go into HTML attributes and CSS selectors.** Use the
  `attrEsc()` helper when writing `data-*` attributes (neutralises `&`, `"`, `<`,
  `>`, `'`) and `selAttr()` when building a `[data-x="…"]` selector (escapes `"`
  and `\`). The raw `[data-thumb="${msg.id}"]` pattern previously broke the whole
  `onmessage` handler if an ID ever contained a quote or bracket. Figma IDs
  (`1:23`) are safe today, but keep the helpers.
- **FOGRA39 profile licensing.** ECI profiles are free to use and redistribute
  unmodified (see `NOTICE.md`). The file currently came from a local Adobe/ECI
  install; if provenance matters, replace with the pristine ECI download. Print
  shops can supply their own profile.
- **Generated `ui.html` is large (~1.4 MB)** because of the inlined ICC profile
  (~650 KB) and libraries. That is expected and loads once.
- **Manifest ID.** The Figma Community plugin ID is `1653737759217582417`; keep
  that value in `manifest.json` after publishing starts.
- **`rtk` is NOT installed here** despite the global CLAUDE.md mandating an `rtk`
  prefix on git/npm. Use plain `git`/`npm`. (Also recorded in agent memory.)

---

## 7. Testing

`npm test` runs `test/pdf-core.test.mjs` (no framework, Node assert). Covers:
RGB→CMYK conversion + ink limit, CMYK PDF geometry/metadata/PDF-X/`/ID`, the real
FOGRA39 profile + ICC inflate roundtrip, the CMYK JPEG encoder (markers + colour
round-trip via jpeg-js + size vs Flate), the explicit `/Decode` array required
for correct colours when the JPEG is embedded in a PDF (present for `jpeg`,
absent for `flate`), stream dedup (repointing, no-op, full-font multi-page
shrink), and `optimizeStreams` / `reduceOperatorPrecision` (tokenizer:
strings/hex/inline-image/colour-preserve/binary-guard + end-to-end
reduce+redeflate integration). **32 tests total.**

The pure logic is Node-testable precisely because `pdf-core.js`/`pdf-merge.js`
take their dependencies (pako, PDFLib) by injection and avoid the DOM. **What is
NOT covered: the live Figma runtime** (DOM wiring, canvas, clientStorage,
thumbnails) — verify those by importing the plugin in Figma. For CMYK+JPEG
colour correctness specifically, an isolated jpeg-js/Pillow round-trip is
**not sufficient** (see the `/Decode` gotcha above) — render the actual
assembled PDF with a real interpreter (Ghostscript: `gswin64c -dNOPAUSE -dBATCH
-sDEVICE=png16m -r150 -sOutputFile=out.png in.pdf`) and inspect pixels whenever
touching the CMYK JPEG path.

---

## 8. Status & roadmap

Done (committed): P0 build/bundling/async API · P1 print-correct CMYK core +
tests · P2 bundled FOGRA39 / PDF/X-1a · P3 thumbnails, persisted settings,
filename templates, release prep · CMYK JPEG · DPI readout · font/image dedup ·
  **Aurora UI redesign** (two-column 900 px layout, animated conic-gradient borders,
Google/Gemini palette, Finally logo, SVG icons, accessible collapsible cards) · RGB precision
optimization · page ordering for merged PDFs · explicit CMYK raster quality
controls · light/dark and EN/PL preferences · Community screenshot set ·
**live bleed/crop-marks preview** in Print options · **CMYK JPEG colour
inversion fix** (explicit `/Decode` array — orange/green no longer render as
navy/magenta in Ghostscript/Acrobat when JPEG compression + bleed/crop marks are
combined) · **dark mode pill button text fix** (`.pill` now sets an explicit
`color`) · **async/chunked CMYK JPEG encoding** (yields during large-image JPEG
compression so the UI stays responsive).

Possible next steps (not started):
- **Image downscale/JPEG in the RGB path** — complementary lever for a CV with a
  photo (precision reduction only shrinks geometry, not raster images).
- **Size budget** mode (auto-pick quality to hit e.g. a 2 MB target).
- **True font re-subsetting** of Figma-embedded fonts — the current Figma export
  path emits Type3 fonts with no embedded font program to subset; this would only
  matter if we add a broader PDF import/rewrite path.
- **Multi-node single export** to avoid font duplication at the source.
- Community publish (icon→PNG, cover, screenshots; see `docs/community.md`).
- **Audit other UI controls for the same "missing explicit `color` on
  `<button>`" class of bug** that caused the dark-mode `.pill` regression —
  a quick visual pass over both themes after any new control is added is
  cheaper than relying on inheritance assumptions.

---

## 9. Language note

The plugin UI is **English by default** with a **Polish** switcher. Keep every
user-facing string in both `I18N.en` and `I18N.pl`; code, comments and docs are
in English.
