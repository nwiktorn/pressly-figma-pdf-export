// Node test harness for native PDF geometry and optimization helpers. Run: npm test
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as PDFLib from 'pdf-lib';

const { PDFDocument, PDFName, PDFRawStream } = PDFLib;
const require = createRequire(import.meta.url);
const PDFCore = require('../src/lib/pdf-core.js');
const PDFMerge = require('../src/lib/pdf-merge.js');
const pako = require('pako');

let passed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (error) { console.error(`  ✗ ${name}\n    ${error.message}`); process.exitCode = 1; }
}

const decodeLatin1 = new TextDecoder('latin1');
const encode = text => new TextEncoder().encode(text);
const decode = bytes => new TextDecoder('latin1').decode(bytes);

console.log('pdf-core');

await test('getPrintGeometry: keeps trim dimensions and reserves only requested print space', () => {
  const plain = PDFCore.getPrintGeometry(300, 200, {});
  assert.deepEqual(plain.trim, { x: 0, y: 0, width: 300, height: 200 });
  assert.deepEqual(plain.media, { x: 0, y: 0, width: 300, height: 200 });
  assert.equal(plain.bleed, null);
  assert.equal(plain.cropMarks, null);

  const cropOnly = PDFCore.getPrintGeometry(300, 200, { cropMarks: true });
  assert.ok(Math.abs(cropOnly.mediaMarginPt - 8 * PDFCore.MM_TO_PT) < 0.01);
  assert.ok(cropOnly.cropMarks);
});

await test('applyPrintMarks: adds vector crop marks and correct print boxes', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  PDFCore.applyPrintMarks(PDFLib, page, { bleedMm: 3, cropMarks: true });

  const margin = 9 * PDFCore.MM_TO_PT;
  const media = page.getMediaBox();
  const trim = page.getTrimBox();
  const bleed = page.getBleedBox();
  assert.ok(Math.abs(media.width - (300 + margin * 2)) < 0.01, 'MediaBox reserves crop-mark space');
  assert.ok(Math.abs(media.height - (200 + margin * 2)) < 0.01, 'MediaBox reserves crop-mark space');
  assert.equal(trim.width, 300);
  assert.equal(trim.height, 200);
  assert.ok(Math.abs(bleed.width - (300 + 6 * PDFCore.MM_TO_PT)) < 0.01, 'BleedBox expands by bleed only');

  const bytes = await doc.save();
  const reloaded = await PDFDocument.load(bytes);
  const contents = reloaded.getPage(0).node.get(PDFName.of('Contents'));
  let operators = '';
  for (let i = 0; i < contents.size(); i++) {
    const stream = reloaded.context.lookup(contents.get(i));
    const raw = stream.getContents();
    const filter = stream.dict.get(PDFName.of('Filter'));
    const inflated = filter && filter.toString() === '/FlateDecode' ? pako.inflate(raw) : raw;
    operators += decodeLatin1.decode(inflated);
  }
  assert.match(operators, /\s+m\n[\s\S]*?\s+l\nS\n/, 'vector move/line/stroke operators present');
});

await test('applyPrintMarks: expands an existing CropBox to keep crop marks visible', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  page.setCropBox(0, 0, 300, 200);

  PDFCore.applyPrintMarks(PDFLib, page, { bleedMm: 3, cropMarks: true });

  const media = page.getMediaBox();
  const crop = page.getCropBox();
  assert.deepEqual(crop, media, 'CropBox must include the new crop-mark area');
  const reloaded = await PDFDocument.load(await doc.save());
  assert.deepEqual(reloaded.getPage(0).getCropBox(), reloaded.getPage(0).getMediaBox());
});

await test('dedupeStreams: collapses identical streams and repoints references', async () => {
  const doc = await PDFDocument.create();
  const context = doc.context;
  const payload = new Uint8Array(4000).fill(7);
  const make = bytes => context.register(PDFRawStream.of(context.obj({ Length: bytes.length }), bytes));
  const first = make(payload);
  const duplicate = make(payload.slice());
  const distinct = make(new Uint8Array(4000).fill(9));
  const page = doc.addPage();
  page.node.set(PDFName.of('S1'), first);
  page.node.set(PDFName.of('S2'), duplicate);
  page.node.set(PDFName.of('S3'), distinct);

  assert.equal(PDFMerge.dedupeStreams(PDFLib, doc), 1, 'one duplicate removed');
  assert.equal(page.node.get(PDFName.of('S2')), first, 'duplicate repointed to canonical stream');
  assert.equal(page.node.get(PDFName.of('S3')), distinct, 'different stream untouched');
  await PDFDocument.load(await doc.save());
});

await test('dedupeStreams: preserves same bytes when rendering dictionaries differ', async () => {
  const doc = await PDFDocument.create();
  const context = doc.context;
  const payload = new Uint8Array([10, 20, 30]);
  const makeImage = values => context.register(PDFRawStream.of(context.obj({
    Type: PDFName.of('XObject'),
    Subtype: PDFName.of('Image'),
    BitsPerComponent: 8,
    Length: payload.length,
    ...values,
  }), payload.slice()));
  const rgb = makeImage({ Width: 1, Height: 1, ColorSpace: PDFName.of('DeviceRGB') });
  const gray = makeImage({
    Width: 2,
    Height: 1,
    ColorSpace: PDFName.of('DeviceGray'),
    Decode: context.obj([0, 1]),
  });
  const softMask = makeImage({ Width: 1, Height: 1, ColorSpace: PDFName.of('DeviceGray') });
  const masked = makeImage({
    Width: 1,
    Height: 1,
    ColorSpace: PDFName.of('DeviceRGB'),
    SMask: softMask,
  });
  const page = doc.addPage();
  page.node.set(PDFName.of('RGB'), rgb);
  page.node.set(PDFName.of('Gray'), gray);
  page.node.set(PDFName.of('Masked'), masked);

  assert.equal(PDFMerge.dedupeStreams(PDFLib, doc), 0, 'differing rendering dictionaries must not merge');
  assert.equal(page.node.get(PDFName.of('RGB')), rgb);
  assert.equal(page.node.get(PDFName.of('Gray')), gray);
  assert.equal(page.node.get(PDFName.of('Masked')), masked);
});

await test('dedupeStreams: is a no-op when no streams match', async () => {
  const doc = await PDFDocument.create();
  const context = doc.context;
  const make = bytes => context.register(PDFRawStream.of(context.obj({ Length: bytes.length }), bytes));
  const page = doc.addPage();
  page.node.set(PDFName.of('A'), make(new Uint8Array(100).fill(1)));
  page.node.set(PDFName.of('B'), make(new Uint8Array(100).fill(2)));
  assert.equal(PDFMerge.dedupeStreams(PDFLib, doc), 0);
});

{
  const ARIAL = 'C:/Windows/Fonts/arial.ttf';
  let fontkit = null;
  try { fontkit = require('@pdf-lib/fontkit'); fontkit = fontkit.default || fontkit; } catch (error) {}
  if (fontkit && existsSync(ARIAL)) {
    await test('dedupeStreams: multi-page merge with a full font retains all pages and shrinks output', async () => {
      const arial = readFileSync(ARIAL);
      const makePage = async text => {
        const doc = await PDFDocument.create();
        doc.registerFontkit(fontkit);
        const font = await doc.embedFont(arial, { subset: false });
        doc.addPage([400, 600]).drawText(text, { x: 40, y: 540, size: 18, font });
        return new Uint8Array(await doc.save());
      };
      const merged = await PDFDocument.create();
      for (const text of ['CV', 'Experience', 'Education', 'Skills', 'Contact']) {
        const source = await PDFDocument.load(await makePage(text));
        (await merged.copyPages(source, source.getPageIndices())).forEach(page => merged.addPage(page));
      }
      const before = await merged.save();
      PDFMerge.dedupeStreams(PDFLib, merged);
      const after = await merged.save();
      assert.ok(after.length < before.length * 0.4, `dedup should cut size hard: ${before.length} -> ${after.length}`);
      assert.equal((await PDFDocument.load(after)).getPageCount(), 5, 'all pages preserved');
    });
  } else {
    console.log('  ⊘ dedupeStreams full-font merge (skipped: font/fontkit unavailable)');
  }
}

await test('looksLikeOperatorStream: recognizes operator streams and rejects binary data', () => {
  assert.ok(PDFCore.looksLikeOperatorStream(encode('1.234567 0.000000 m 8.579994 72.000000 l S')));
  assert.ok(!PDFCore.looksLikeOperatorStream(new Uint8Array([49, 46, 50, 0, 51, 32, 109])));
  const binary = new Uint8Array(100);
  for (let i = 0; i < binary.length; i++) binary[i] = 0x80 + (i % 64);
  assert.ok(!PDFCore.looksLikeOperatorStream(binary));
});

await test('reduceOperatorPrecision: rounds geometry at the requested precision', () => {
  assert.equal(decode(PDFCore.reduceOperatorPrecision(encode('1.234567 0.000000 m'), { decimals: 2 })), '1.23 0 m');
  assert.equal(decode(PDFCore.reduceOperatorPrecision(encode('1.234567 0.000000 m'), { decimals: 1 })), '1.2 0 m');
  assert.equal(decode(PDFCore.reduceOperatorPrecision(encode('100 200 m'), { decimals: 2 })), '100 200 m');
  assert.equal(decode(PDFCore.reduceOperatorPrecision(encode('-0.000000 -0.000000 m'), { decimals: 2 })), '0 0 m');
});

await test('reduceOperatorPrecision: preserves color operands and literal values', () => {
  const color = '0.054902 0.054902 0.062745 scn';
  assert.equal(decode(PDFCore.reduceOperatorPrecision(encode(color), { decimals: 2 })), color);

  const literal = '(price 1.234567 eur) 2.345678 72.000000 Td';
  const literalResult = decode(PDFCore.reduceOperatorPrecision(encode(literal), { decimals: 2 }));
  assert.ok(literalResult.startsWith('(price 1.234567 eur)'));
  assert.ok(literalResult.endsWith('2.35 72 Td'));

  const hex = '<312e3231> 1.234567 0.000000 Td';
  const hexResult = decode(PDFCore.reduceOperatorPrecision(encode(hex), { decimals: 2 }));
  assert.ok(hexResult.includes('<312e3231>'));
  assert.ok(hexResult.endsWith('1.23 0 Td'));
});

await test('reduceOperatorPrecision: leaves inline image bytes untouched and resumes afterward', () => {
  const before = encode('1.234567 m BI /W 1 /H 1 /BPC 8 /CS /G ID ');
  const imageData = new Uint8Array([0xAB, 0xCD, 0x28, 0x39, 0xFF]);
  const after = encode(' EI 8.579994 l');
  const stream = new Uint8Array(before.length + imageData.length + after.length);
  stream.set(before);
  stream.set(imageData, before.length);
  stream.set(after, before.length + imageData.length);

  const result = PDFCore.reduceOperatorPrecision(stream, { decimals: 2 });
  const text = decode(result);
  assert.ok(text.startsWith('1.23 m'));
  assert.ok(text.endsWith('8.58 l'));
  const imageStart = text.indexOf('ID ') + 3;
  for (let i = 0; i < imageData.length; i++) assert.equal(result[imageStart + i], imageData[i]);
});

await test('reduceOperatorPrecision: preserves colors while rounding nearby geometry', () => {
  const input = '0.054902 rg 1.234567 0.000000 m 8.579994 l';
  const result = decode(PDFCore.reduceOperatorPrecision(encode(input), { decimals: 2 }));
  assert.ok(result.includes('0.054902 rg'));
  assert.ok(result.includes('1.23 0 m'));
  assert.ok(result.includes('8.58 l'));
});

await test('optimizeStreams: reduces eligible content and leaves binary streams untouched', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const contentBytes = encode('1.234567 2.345678 3.456789 4.567890 5.678901 6.789012 c\n0.054902 rg\n');
  const contentRef = doc.context.register(PDFRawStream.of(doc.context.obj({ Length: contentBytes.length }), contentBytes));
  page.node.set(PDFName.of('Contents'), contentRef);

  const binaryBytes = new Uint8Array(200);
  for (let i = 0; i < binaryBytes.length; i++) binaryBytes[i] = 0x80 + (i % 64);
  const binaryRef = doc.context.register(PDFRawStream.of(doc.context.obj({ Length: binaryBytes.length }), binaryBytes));

  PDFMerge.optimizeStreams(PDFLib, pako, PDFCore, doc, { decimals: 2 });
  const updatedContent = doc.context.lookup(contentRef);
  const filter = updatedContent.dict.get(PDFName.of('Filter'));
  assert.ok(filter && filter.toString() === '/FlateDecode');
  const decoded = decode(pako.inflate(updatedContent.contents || updatedContent.getContents()));
  assert.ok(decoded.includes('1.23'));
  assert.ok(decoded.includes('0.054902 rg'));

  const binaryContent = doc.context.lookup(binaryRef).contents || doc.context.lookup(binaryRef).getContents();
  assert.deepEqual([...binaryContent], [...binaryBytes]);
  assert.equal((await PDFDocument.load(await doc.save())).getPageCount(), 1);
});

await test('addOutlines: creates a readable /Outlines tree from page titles', async () => {
  assert.equal(typeof PDFCore.addOutlines, 'function', 'addOutlines must exist');
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  doc.addPage([100, 100]);
  doc.addPage([100, 100]);
  PDFCore.addOutlines(PDFLib, doc, ['Cover', 'Inner', 'Back']);

  const reloaded = await PDFDocument.load(await doc.save());
  const outlinesRoot = reloaded.context.lookup(reloaded.catalog.get(PDFName.of('Outlines')));
  assert.ok(outlinesRoot, '/Outlines root present after roundtrip');
  assert.equal(outlinesRoot.get(PDFName.of('Count')).asNumber(), 3, 'Count == page count');

  const titles = [];
  let item = outlinesRoot.get(PDFName.of('First'));
  let seen = 0;
  while (item && seen < 10) {
    const node = reloaded.context.lookup(item);
    assert.ok(node.get(PDFName.of('Dest')), 'each item has a /Dest');
    assert.ok(node.get(PDFName.of('Title')), 'each item has a /Title');
    titles.push(node.get(PDFName.of('Title')).value);
    item = node.get(PDFName.of('Next'));
    seen++;
  }
  assert.deepEqual(titles, ['Cover', 'Inner', 'Back'], 'titles preserve order via /Next');
});

console.log(`\n${passed} passed${process.exitCode ? ' (with failures)' : ''}`);