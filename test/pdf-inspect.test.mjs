import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as PDFLib from 'pdf-lib';

const { PDFDocument, StandardFonts } = PDFLib;
const require = createRequire(import.meta.url);
const PDFInspect = require('../src/lib/pdf-inspect.js');
const PDFCore = require('../src/lib/pdf-core.js');
const PDFMerge = require('../src/lib/pdf-merge.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (err) { console.error(`  ✗ ${name}\n    ${err.message}`); process.exitCode = 1; }
}

function approx(actual, expected, epsilon = 0.001) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);
}

const redPixelPng = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAF/gL+4JkU7wAAAABJRU5ErkJggg==',
  'base64'
));

console.log('pdf-inspect');

await test('inspectPdf: reads final boxes, source pixels and resource counts', async () => {
  const doc = await PDFDocument.create();
  const first = doc.addPage([300, 200]);
  first.setMediaBox(-24, -24, 348, 248);
  first.setTrimBox(0, 0, 300, 200);
  first.setBleedBox(-8, -8, 316, 216);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  first.drawText('Vector title', { x: 24, y: 160, font, size: 18 });
  const image = await doc.embedPng(redPixelPng);
  first.drawImage(image, { x: 24, y: 24, width: 36, height: 36 });

  const second = doc.addPage([144, 72]);
  second.drawText('Second page', { x: 12, y: 36, font, size: 12 });

  const bytes = await doc.save();
  const stats = await PDFInspect.inspectPdf(PDFLib, bytes, {
    documentColorProfile: 'SRGB',
    sources: [
      { name: 'Cover', widthPx: 400, heightPx: 266 },
      { name: 'Back', widthPx: 192, heightPx: 96 },
    ],
  });

  assert.equal(stats.byteLength, bytes.length);
  assert.equal(stats.pageCount, 2);
  assert.match(stats.pdfVersion, /^\d+\.\d+$/);
  assert.equal(stats.contentKind, 'mixed');
  assert.equal(stats.editability.level, 'partial');
  assert.equal(stats.documentColorProfile, 'SRGB');
  assert.deepEqual(stats.pages[0].source, { name: 'Cover', widthPx: 400, heightPx: 266 });
  assert.equal(stats.pages[0].mediaBox.explicit, true);
  assert.equal(stats.pages[0].trimBox.explicit, true);
  assert.equal(stats.pages[0].bleedBox.explicit, true);
  approx(stats.pages[0].mediaBox.widthMm, 348 * 25.4 / 72);
  approx(stats.pages[0].trimBox.heightMm, 200 * 25.4 / 72);
  assert.ok(stats.pages[0].resources.images >= 1, 'embedded image should be reported');
  assert.ok(stats.pages[0].resources.fonts >= 1, 'font resource should be reported');
  assert.equal(stats.pages[0].contentKind, 'mixed');
  assert.deepEqual(stats.pages[1].source, { name: 'Back', widthPx: 192, heightPx: 96 });
  assert.equal(stats.pages[1].trimBox.explicit, false);
  assert.equal(stats.pages[1].bleedBox.explicit, false);
  assert.equal(stats.pages[1].contentKind, 'vector');
  approx(stats.pages[1].trimBox.widthMm, 144 * 25.4 / 72);
  assert.deepEqual(stats.resources, { images: 1, fonts: 1, forms: 0 });
  assert.deepEqual(stats.colors, {
    outputIntents: [],
    imageColorSpaces: ['/DeviceRGB'],
    iccBasedImageCount: 0,
  });
});

await test('inspectPdf: distinguishes vector, mixed and raster-only documents', async () => {
  const vectorDoc = await PDFDocument.create();
  vectorDoc.addPage([120, 80]).drawRectangle({ x: 10, y: 10, width: 40, height: 20 });
  const vectorStats = await PDFInspect.inspectPdf(PDFLib, await vectorDoc.save());
  assert.equal(vectorStats.contentKind, 'vector');
  assert.equal(vectorStats.editability.level, 'partial');

  const rasterDoc = await PDFDocument.create();
  const rasterImage = await rasterDoc.embedPng(redPixelPng);
  rasterDoc.addPage([120, 80]).drawImage(rasterImage, { x: 10, y: 10, width: 40, height: 20 });
  const rasterStats = await PDFInspect.inspectPdf(PDFLib, await rasterDoc.save());
  assert.equal(rasterStats.contentKind, 'raster-only');
  assert.equal(rasterStats.editability.level, 'limited');

  const shapeAndImageDoc = await PDFDocument.create();
  const shapeAndImage = await shapeAndImageDoc.embedPng(redPixelPng);
  const shapeAndImagePage = shapeAndImageDoc.addPage([120, 80]);
  shapeAndImagePage.drawImage(shapeAndImage, { x: 10, y: 10, width: 40, height: 20 });
  shapeAndImagePage.drawRectangle({ x: 60, y: 10, width: 40, height: 20 });
  const shapeAndImageStats = await PDFInspect.inspectPdf(PDFLib, await shapeAndImageDoc.save());
  assert.equal(shapeAndImageStats.contentKind, 'mixed');
  assert.equal(shapeAndImageStats.pages[0].contentKind, 'mixed');
});

await test('inspectPdf: keeps the artwork classification when plugin crop marks add vectors', async () => {
  const source = await PDFDocument.create();
  const image = await source.embedPng(redPixelPng);
  source.addPage([120, 80]).drawImage(image, { x: 10, y: 10, width: 40, height: 20 });
  const sourceStats = await PDFInspect.inspectPdf(PDFLib, await source.save());
  assert.equal(sourceStats.contentKind, 'raster-only');

  const finalDoc = await PDFDocument.load(await source.save());
  PDFCore.applyPrintMarks(PDFLib, finalDoc.getPage(0), { cropMarks: true });
  const finalStats = await PDFInspect.inspectPdf(PDFLib, await finalDoc.save(), {
    artworkContentKinds: ['raster-only'],
  });

  assert.equal(finalStats.contentKind, 'raster-only');
  assert.equal(finalStats.observedContentKind, 'mixed');
  assert.equal(finalStats.classificationScope, 'source-artwork');
  assert.equal(finalStats.editability.level, 'limited');
  assert.equal(finalStats.pages[0].contentKind, 'raster-only');
  assert.equal(finalStats.pages[0].observedContentKind, 'mixed');
});

await test('inspectPdf: leaves sources unassigned when page count does not match', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([72, 72]);
  doc.addPage([72, 72]);
  const stats = await PDFInspect.inspectPdf(PDFLib, await doc.save(), {
    sources: [{ name: 'Only one source', widthPx: 96, heightPx: 96 }],
  });

  assert.equal(stats.pages[0].source, null);
  assert.equal(stats.pages[1].source, null);
  assert.equal(PDFInspect.formatDocumentColorProfile('DISPLAY_P3'), 'Display P3');
  assert.equal(PDFInspect.formatDocumentColorProfile(null), null);
});

await test('inspectPdf: reports /Outlines bookmark count when present', async () => {
  const withBookmarks = await PDFDocument.create();
  withBookmarks.addPage([120, 80]);
  withBookmarks.addPage([120, 80]);
  assert.equal(typeof PDFCore.addOutlines, 'function');
  PDFCore.addOutlines(PDFLib, withBookmarks, ['First', 'Second']);
  const stats = await PDFInspect.inspectPdf(PDFLib, await withBookmarks.save());
  assert.equal(stats.outlineCount, 2, 'outlineCount reflects added bookmarks');

  const plain = await PDFDocument.create();
  plain.addPage([120, 80]);
  const plainStats = await PDFInspect.inspectPdf(PDFLib, await plain.save());
  assert.equal(plainStats.outlineCount, 0, 'no outlines -> 0');
});

await test('bookmarks survive dedupeStreams and stay readable on final bytes', async () => {
  // Final pipeline runs dedupeStreams after addOutlines; bookmarks must persist
  // (dedupe only repoints identical content/CharProcs/Form XObject streams,
  // never the catalog /Outlines dictionary).
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) doc.addPage([120, 80]);
  PDFCore.addOutlines(PDFLib, doc, ['Alpha', 'Beta', 'Gamma']);
  PDFMerge.dedupeStreams(PDFLib, doc);
  const stats = await PDFInspect.inspectPdf(PDFLib, await doc.save());
  assert.equal(stats.outlineCount, 3, 'outlines survive the final pipeline');
});

console.log(`\n${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
