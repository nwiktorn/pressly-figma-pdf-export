import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

let passed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (err) { console.error(`  ✗ ${name}\n    ${err.message}`); process.exitCode = 1; }
}

function exportHandler(source) {
  const start = source.indexOf("if (msg.type === 'export')");
  const end = source.indexOf("if (msg.type === 'close')", start);
  return source.slice(start, end === -1 ? source.length : end);
}

console.log('vector export contract');

await test('sandbox always exports native PDF and reports the Figma document profile', () => {
  const sandbox = readFileSync('code.js', 'utf8');
  const handler = exportHandler(sandbox);

  assert.match(sandbox, /documentColorProfile/);
  assert.match(handler, /const\s*\{\s*frameIds\s*\}\s*=\s*msg;/);
  assert.match(handler, /const exportSettings = \{ format: 'PDF' \};/);
  assert.doesNotMatch(handler, /format\s*===\s*'PNG'/);
  assert.doesNotMatch(handler, /\bscale\b/);
});

await test('UI exposes one native vector-PDF workflow and a final PDF report', () => {
  const ui = readFileSync('src/ui.html', 'utf8');

  assert.match(ui, /id="vectorOutputCard"/);
  assert.match(ui, /PDFInspect\.inspectPdf/);
  assert.match(ui, /className = 'report-file-name'/);
  assert.match(ui, /reportFileName\.textContent = name/);
  assert.doesNotMatch(ui, /name="profile"/);
  assert.doesNotMatch(ui, /profileCMYKCard|bannerCMYK|qualityCard/);
  assert.doesNotMatch(ui, /buildCmykPdf|pngToRgba|cmykOpts/);
  assert.doesNotMatch(ui, /pdfxCheck|whiteBgCheck|dpiGroup|inkLimit/);
});

await test('UI reports source artwork and complete final-PDF preflight data', () => {
  const ui = readFileSync('src/ui.html', 'utf8');

  assert.match(ui, /inspectSourceArtwork/);
  assert.match(ui, /artworkContentKinds/);
  assert.match(ui, /report\.byteLength/);
  assert.match(ui, /reportMediaBox/);
  assert.match(ui, /reportTrimBox/);
  assert.match(ui, /reportBleedBox/);
  assert.doesNotMatch(ui, /recompresses large photos|downscale JPEG photos/i);
});

await test('document profile remains readable on the light native-PDF information card', () => {
  const ui = readFileSync('src/ui.html', 'utf8');
  assert.match(ui, /\.vector-profile \.lbl\s*\{[^}]*color:\s*#2c4a8f;/);
});

await test('native-PDF processing never rewrites artwork through canvas or JPEG', () => {
  const ui = readFileSync('src/ui.html', 'utf8');
  const merge = readFileSync('src/lib/pdf-merge.js', 'utf8');
  const pkg = readFileSync('package.json', 'utf8');

  assert.doesNotMatch(ui, /getJpegTools|optimizeImages|document\.createElement\('canvas'\)/);
  assert.doesNotMatch(merge, /optimizeImages|downscaleRgba|_collectImageRefs/);
  assert.doesNotMatch(pkg, /"jpeg-js"/);
});

await test('build no longer bundles a legacy print profile', () => {
  const sourceUi = readFileSync('src/ui.html', 'utf8');
  const build = readFileSync('build.mjs', 'utf8');
  const legacyAsset = ['assets', 'Coated' + 'FOGRA39.icc'].join('/');

  assert.doesNotMatch(sourceUi, /@INJECT:ICC_PROFILE/);
  assert.doesNotMatch(build, /ICC_PROFILE|buildIccBlock/);
  assert.equal(existsSync(legacyAsset), false);
});

await test('product documentation and Community assets describe only native PDF export', () => {
  const docs = [
    'README.md',
    'docs/community.md',
    'docs/size-optimization.md',
    'publikacja/README.md',
  ];
  const legacyClaims = /\bCMYK\b|PDF\/X|FOGRA39|raster PDF/i;

  for (const path of docs) {
    const content = readFileSync(path, 'utf8');
    assert.doesNotMatch(content, legacyClaims, `${path} advertises a removed workflow`);
    assert.match(content, /natywn(?:y|ego)\s+(?:\*\*)?PDF\s+Figmy|native Figma PDF/i, `${path} does not describe the current workflow`);
  }

  for (const filename of [
    '01-rgb-vector-export.png',
    '02-cmyk-print-settings.png',
    '03-dark-theme-workflow.png',
    '04-polish-interface.png',
  ]) {
    assert.equal(existsSync(`publikacja/screenshots/${filename}`), false, `${filename} is stale`);
  }
});

await test('generated ui.html bundles the preflight inspector (no stale build)', () => {
  // build.mjs inlines src/lib/pdf-inspect.js (PDFInspect) and copies src/ui.html
  // scripts verbatim into ui.html. If src was edited but ui.html was not
  // regenerated, the inspector module is absent from the shipped plugin entry
  // point — the exact regression where preflight existed in src/ but not in
  // the built bundle. This guards against committing a stale ui.html.
  const built = readFileSync('ui.html', 'utf8');
  assert.match(built, /PDFInspect\.inspectPdf/);
  assert.match(built, /id="vectorOutputCard"/);
  assert.match(built, /className = 'report-file-name'/);
});

await test('sandbox supports cancellation of an in-progress export', () => {
  // exportAsync cannot be interrupted mid-frame, but the loop MUST honor a
  // cancellation request between frames and respond to the UI. It must never
  // fall back to a PNG/raster path — still native PDF only.
  const sandbox = readFileSync('code.js', 'utf8');
  const handler = exportHandler(sandbox);

  assert.match(sandbox, /msg\.type === 'cancelExport'/);   // UI -> sandbox signal
  assert.match(sandbox, /'exportCancelled'/);             // sandbox -> UI response
  assert.match(handler, /cancelRequested/);                 // loop honors the flag
  assert.doesNotMatch(handler, /format\s*===\s*'PNG'/);     // still native PDF
});

await test('UI exposes a cancelable export with ESC and a Stop control', () => {
  const ui = readFileSync('src/ui.html', 'utf8');

  assert.match(ui, /id="btnCancelExport"/);            // Stop button in progress overlay
  assert.match(ui, /type: 'cancelExport'/);            // posts the cancel signal
  assert.match(ui, /'exportCancelled'/);                // handles the cancelled state
  assert.doesNotMatch(ui, /getJpegTools|document\.createElement\('canvas'\)/);
});

await test('UI wires PDF bookmarks/outlines into the native build', () => {
  // Bookmarks are native /Outlines structure — never a raster/canvas fallback.
  const ui = readFileSync('src/ui.html', 'utf8');
  const core = readFileSync('src/lib/pdf-core.js', 'utf8');

  assert.match(core, /function addOutlines\(/);        // DOM-free helper
  assert.match(ui, /PDFCore\.addOutlines\(/);          // wired into merge + single build
  assert.match(ui, /id="bookmarksCheck"/);             // checkbox in metadata card
  assert.match(ui, /bookmarks: false/);                // default off
  assert.match(ui, /S\.bookmarks/);                    // state transfer
  assert.match(ui, /reportBookmarks/);                 // shown in final report
  assert.doesNotMatch(ui, /CMYK|cyan.*magenta|jpeg-js|optimizeImages/);
});

console.log(`\n${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
