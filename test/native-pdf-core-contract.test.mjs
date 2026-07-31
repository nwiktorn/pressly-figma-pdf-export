import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFCore = require('../src/lib/pdf-core.js');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    throw error;
  }
}

console.log('native PDF core contract');

await test('exposes only native PDF geometry and precision helpers', () => {
  assert.equal(typeof PDFCore.getPrintGeometry, 'function');
  assert.equal(typeof PDFCore.applyPrintMarks, 'function');
  assert.equal(typeof PDFCore.reduceOperatorPrecision, 'function');

  for (const removedApi of [
    'rgbaToCmyk',
    'assembleCmykPdf',
    'encodeCmykPage',
    'encodeCmykPageAsync',
    'encodeCmykPages',
    'encodeCmykPagesAsync',
    'encodeCmykJpeg',
    'encodeCmykJpegAsync',
  ]) {
    assert.equal(
      Object.hasOwn(PDFCore, removedApi),
      false,
      `${removedApi} must not remain in the vector-only PDF core`,
    );
  }
});

console.log(`\n${passed} passed`);
