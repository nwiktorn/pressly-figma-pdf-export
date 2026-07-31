# AGENTS.md — Finally: native PDF export for Figma

This is the canonical onboarding guide for agents working in this repository.
Read it before changing the plugin.

## 1. Product and non-negotiable output contract

**Finally — Better exports for Figma** exports Figma frames as one thing only:
**a native Figma PDF**.

The sandbox always calls `node.exportAsync({ format: 'PDF' })`. The UI may merge
or package those PDFs, add native PDF print geometry, and safely optimize vector
operator streams. It must never turn an artwork page into a full-page image or
rebuild artwork through a canvas.

This protects as much editability as the Figma export itself provides:

- text, paths and other vector objects remain present when Figma serializes them
  that way;
- source images remain images;
- masks, effects, transparency, blend modes and fonts may limit editing in a
  downstream editor.

Do not claim guaranteed full Illustrator editability. The UI reports detected
structure and limitations instead.

For a print workflow requiring a particular external conversion or shop-specific
prepress setup, the user should hand the native Figma PDF to the print provider
or an appropriate desktop prepress tool after export. The plugin does not claim
to perform such a conversion.

## 2. Repository map

| Path | Role |
| --- | --- |
| `manifest.json` | Figma manifest: `documentAccess: "dynamic-page"`, no runtime network domains. |
| `code.js` | Sandbox: discovers frames/components, exports each node as native PDF, streams progress and thumbnails, stores settings. |
| `src/ui.html` | **Source** UI iframe and browser-side pipeline. Edit this file. |
| `ui.html` | **Generated** plugin entry point. Never hand-edit; regenerate with `npm run build`. |
| `src/lib/pdf-core.js` | DOM-free geometry/crop-mark helpers and PDF content-stream tokenizer. |
| `src/lib/pdf-merge.js` | Conservative stream dedupe plus allowlisted vector-stream precision optimization. |
| `src/lib/pdf-inspect.js` | DOM-free, read-only final-PDF inspection used by UI and Node tests. |
| `build.mjs` | Inlines libraries and first-party modules into `ui.html`. |
| `assets/icon.svg` | Community/plugin icon. |
| `test/` | Node tests for core helpers, inspector and vector-only contracts. |
| `docs/community.md` | Community listing copy and publication checklist. |

## 3. Build and development

```bash
npm install
npm run build
npm run watch
npm test
```

Import `manifest.json` in Figma Desktop through **Plugins → Development → Import
plugin from manifest…**. After editing `src/ui.html`, run `npm run build` and
reload the plugin.

Golden rules:

- Edit `src/ui.html`, never generated `ui.html`.
- Keep low-level PDF behavior in `src/lib/*.js`; those modules must stay
  DOM-free and testable in Node.
- After a UI script change, syntax-check it using the MSYS-safe pipe:

  ```bash
  awk '/^<script>$/{f=1;next} /^<\/script>$/{f=0} f' src/ui.html | node --check
  ```

- Keep user-facing strings in both `I18N.en` and `I18N.pl`.
- Every new `<button>` style needs explicit `color` in both themes.

## 4. Message flow

`code.js` and `ui.html` communicate with `postMessage`.

- Sandbox → UI `init`: `{ frames, selectedFrameIds, settings,
  documentColorProfile }`.
- Sandbox → UI `thumb`: small PNG bytes for picker previews only; thumbnails are
  not PDF artwork.
- UI → sandbox `export`: `{ frameIds }`.
- Sandbox exports each selected node as `{ format: 'PDF' }`, streams `progress`,
  then returns `exportDone` with `{ name, bytes, width, height }` per source.
- UI → sandbox `saveSettings`: persisted through `figma.clientStorage`.

The UI maps `documentColorProfile` values `LEGACY`, `SRGB`, and `DISPLAY_P3` to
an honest label for the Figma document profile. It must not present that label
as a conversion performed by the plugin.

## 5. PDF pipeline

### Native page handling

- `buildMergedNativePdf` loads each Figma PDF with `PDFDocument.load`, copies
  its pages, and creates one final document.
- Separate mode builds one final native PDF per frame and packages them in ZIP.
- `PDFCore.applyPrintMarks` adds `MediaBox`, `TrimBox`, `BleedBox` and vector
  crop-mark operators. When a source page has a `CropBox`, it expands that box
  with the `MediaBox` so crop marks cannot be clipped. It never creates page
  artwork images.
- `setMeta` writes only user-provided metadata plus the plugin creator.

### Safe size optimization

`PDFMerge.optimizeStreams` handles only a structural allowlist:

1. page `/Contents`;
2. Type3 `/CharProcs`;
3. Form XObjects.

It never writes image data, font programs, metadata or other binary resources.
`PDFCore.reduceOperatorPrecision` is an operator-aware byte tokenizer, not a
blind regex. It must preserve strings, hex strings, names, comments, color
operands and inline-image bytes.

`PDFMerge.dedupeStreams` may repoint streams only when both their encoded bytes
(length + FNV hash + full equality check) **and** serialized stream dictionaries
match. The dictionary check preserves rendering semantics such as `ColorSpace`,
`Decode`, masks, dimensions and filters.

### Final-PDF report

Always inspect the **final bytes**, not a UI setting or source-frame assumption.
`PDFInspect.inspectPdf` reports:

- page count and byte size;
- `MediaBox`, `TrimBox`, `BleedBox` in points and millimetres;
- source dimensions when available;
- image and font resources;
- `vector`, `mixed`, or `raster-only` source-artwork classification before any
  plugin-added crop marks, plus the observed structural content of the final PDF;
- observable image color spaces, output intents and embedded profiles;
- a cautious editability assessment.

In ZIP mode, inspect every PDF individually and render its filename and final
byte size above its report panel.

## 6. UI state and accessibility

State lives in `S` in `src/ui.html`. The important export settings are:

- `mode`: merged PDF or separate ZIP;
- `optimize`: `off`, `standard`, `max`;
- `sizeBudget` and `budgetMb` for merged output;
- `bleed`, `bleedMm`, `cropMarks`;
- metadata, filename, language and theme.

Frame IDs are written into HTML attributes and selectors. Keep using `attrEsc()`
for attributes and `selAttr()` for selectors.

The page-order dialog has a focus trap and keyboard rearranging. Do not replace
semantic buttons, ARIA attributes, or keyboard controls with div-only UI.

## 7. Build gotchas

- `build.mjs` must inject strings with replacement callbacks:
  `.replace(MARKER, () => code)`. Direct replacement strings corrupt minified
  code containing `$` sequences.
- `pako` is resolved in the UI through `getPako()` because a bare global is not
  reliable in the Figma iframe. Keep the `globalThis` / `self` / `window` and
  `.default` handling.
- The generated `ui.html` is expected to be large because vendor libraries are
  inlined. Its size must track current source, not stale generated content.

## 8. Tests and verification

`npm test` runs:

- `test/pdf-core.test.mjs` — print geometry, vector crop marks, tokenizer,
  dedupe and precision optimization;
- `test/pdf-inspect.test.mjs` — read-only final-PDF reporting;
- `test/native-pdf-core-contract.test.mjs` — no old raster core API;
- `test/vector-export-contract.test.mjs` — native sandbox export, source UI,
  build, documentation and asset contracts.

For a meaningful change, run:

```bash
npm test
npm run build
awk '/^<script>$/{f=1;next} /^<\/script>$/{f=0} f' src/ui.html | node --check
git -c core.whitespace=cr-at-eol diff --check
```

Then manually import the rebuilt plugin in Figma for a real document. Verify
merged and ZIP paths, print boxes/crop marks, report accuracy, both themes and
both languages.

## 9. Do not regress

- Do not introduce a hidden alternate raster path, whole-page image fallback or
  canvas-based PDF artwork rewrite.
- Do not infer a fixed page DPI from a vector PDF. Page size is reported from
  actual PDF boxes; pixels are source or image-specific metadata.
- Do not state a universal output color profile. Report the document profile
  supplied by Figma and the structural evidence found in the final PDF.
- Do not hand-edit `ui.html`.
