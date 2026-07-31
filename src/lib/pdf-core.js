// Pure, environment-agnostic helpers for native Figma PDF post-processing.
//
// UMD wrapper so the same source can be inlined into ui.html and required by
// Node tests. Nothing here touches the DOM or rasterises page artwork.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.PDFCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MM_TO_PT = 72 / 25.4;
  const CROP_MARK_GAP_MM = 2;
  const CROP_MARK_LENGTH_MM = 5;
  const CROP_MARK_BUFFER_MM = 1;

  function nonNegativeNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : fallback;
  }

  // Shared geometry for the vector PDF writer and the UI preflight preview.
  // Artwork remains in its trim coordinate system; only PDF boxes and crop-mark
  // lines extend outside those bounds.
  function getPrintGeometry(trimWidthPt, trimHeightPt, opts) {
    const width = Number(trimWidthPt);
    const height = Number(trimHeightPt);
    if (!(width > 0) || !(height > 0)) {
      throw new RangeError('Trim dimensions must be positive PostScript point values');
    }

    opts = opts || {};
    const bleedPt = nonNegativeNumber(opts.bleedMm, 0) * MM_TO_PT;
    const cropMarks = !!opts.cropMarks;
    const gapPt = CROP_MARK_GAP_MM * MM_TO_PT;
    const lengthPt = CROP_MARK_LENGTH_MM * MM_TO_PT;
    const bufferPt = CROP_MARK_BUFFER_MM * MM_TO_PT;
    const markReservePt = cropMarks ? Math.max(bleedPt, gapPt) + lengthPt + bufferPt : 0;
    const mediaMarginPt = Math.max(bleedPt, markReservePt);
    const mediaOriginPt = mediaMarginPt === 0 ? 0 : -mediaMarginPt;

    return {
      trim: { x: 0, y: 0, width, height },
      media: {
        x: mediaOriginPt,
        y: mediaOriginPt,
        width: width + mediaMarginPt * 2,
        height: height + mediaMarginPt * 2,
      },
      bleed: bleedPt > 0 ? {
        x: -bleedPt,
        y: -bleedPt,
        width: width + bleedPt * 2,
        height: height + bleedPt * 2,
      } : null,
      cropMarks: cropMarks ? {
        offsetPt: bleedPt > 0 ? bleedPt : gapPt,
        lengthPt,
      } : null,
      bleedPt,
      mediaMarginPt,
      constants: { gapPt, lengthPt, bufferPt },
    };
  }

  function applyPrintMarks(PDFLib, page, opts) {
    if (!PDFLib || typeof PDFLib.rgb !== 'function') throw new TypeError('PDFLib.rgb is required');
    if (!page || typeof page.getSize !== 'function') throw new TypeError('A pdf-lib PDFPage is required');

    const { width, height } = page.getSize();
    const geometry = getPrintGeometry(width, height, opts);
    const { media, trim, bleed, cropMarks } = geometry;

    if (media.x || media.y) {
      page.setMediaBox(media.x, media.y, media.width, media.height);
      // A pre-existing CropBox otherwise clips the new bleed/crop-mark area.
      if (typeof page.setCropBox === 'function') page.setCropBox(media.x, media.y, media.width, media.height);
    }
    if (typeof page.setTrimBox === 'function') page.setTrimBox(trim.x, trim.y, trim.width, trim.height);
    if (bleed && typeof page.setBleedBox === 'function') {
      page.setBleedBox(bleed.x, bleed.y, bleed.width, bleed.height);
    }
    if (!cropMarks) return geometry;

    const { offsetPt, lengthPt } = cropMarks;
    const line = (x1, y1, x2, y2) => page.drawLine({
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      thickness: 0.5,
      color: PDFLib.rgb(0, 0, 0),
    });

    line(-offsetPt - lengthPt, 0, -offsetPt, 0);
    line(0, -offsetPt, 0, -offsetPt - lengthPt);
    line(width + offsetPt, 0, width + offsetPt + lengthPt, 0);
    line(width, -offsetPt, width, -offsetPt - lengthPt);
    line(-offsetPt - lengthPt, height, -offsetPt, height);
    line(0, height + offsetPt, 0, height + offsetPt + lengthPt);
    line(width + offsetPt, height, width + offsetPt + lengthPt, height);
    line(width, height + offsetPt, width, height + offsetPt + lengthPt);

    return geometry;
  }

  // Returns false when bytes clearly cannot be a PDF operator stream: any NUL
  // byte or fewer than 85% printable ASCII + whitespace.
  function looksLikeOperatorStream(bytes) {
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0) return false;
    }
    if (bytes.length < 16) return true;
    let ok = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)) ok++;
    }
    return ok / bytes.length >= 0.85;
  }

  // Advance past an inline image block (BI…ID…raw binary…EI).
  function skipInlineImage(bytes, pos, length) {
    const isWhitespace = byte => byte === 0x20 || byte === 0x09 || byte === 0x0A || byte === 0x0D || byte === 0x0C;
    while (pos < length - 2) {
      if (isWhitespace(bytes[pos]) && bytes[pos + 1] === 0x49 && bytes[pos + 2] === 0x44 &&
          (pos + 3 >= length || isWhitespace(bytes[pos + 3]))) {
        pos += 3;
        if (pos < length && isWhitespace(bytes[pos])) pos++;
        while (pos < length) {
          if (pos > 0 && isWhitespace(bytes[pos - 1]) &&
              bytes[pos] === 0x45 && pos + 1 < length && bytes[pos + 1] === 0x49 &&
              (pos + 2 >= length || isWhitespace(bytes[pos + 2]))) {
            return pos + 2;
          }
          pos++;
        }
        return length;
      }
      pos++;
    }
    return length;
  }

  // Operator-aware precision reducer for a decoded PDF content stream. It only
  // changes numeric operands of geometry/text operators. Strings, hex strings,
  // names, comments, color operands, inline-image data and unknown bytes are
  // copied byte-for-byte.
  function reduceOperatorPrecision(bytes, opts) {
    const decimals = opts && opts.decimals != null ? opts.decimals : 2;
    const colourOperators = new Set(['g', 'G', 'rg', 'RG', 'k', 'K', 'sc', 'scn', 'SC', 'SCN', 'cs', 'CS']);
    const reduceOperators = new Set([
      'm', 'l', 'c', 'v', 'y', 're', 'h',
      'cm', 'w', 'M', 'J', 'j', 'i', 'd',
      'Td', 'TD', 'Tm', 'Tc', 'Tw', 'Tz', 'TL', 'Ts', 'Tr', 'Tf',
    ]);
    const isWhitespace = byte => byte === 0x20 || byte === 0x09 || byte === 0x0A || byte === 0x0D || byte === 0x0C;
    const toString = (from, to) => {
      let value = '';
      for (let i = from; i < to; i++) value += String.fromCharCode(bytes[i]);
      return value;
    };
    const roundNumber = value => {
      if (!value.includes('.')) return value;
      const number = Number.parseFloat(value);
      if (!Number.isFinite(number)) return value;
      const factor = Math.pow(10, decimals);
      const rounded = (number < 0 ? -1 : 1) * Math.round(Math.abs(number) * factor) / factor;
      const text = rounded.toFixed(decimals).replace(/\.?0+$/, '');
      return text === '-0' || text === '' ? '0' : text;
    };
    const stringBytes = value => {
      const result = new Uint8Array(value.length);
      for (let i = 0; i < value.length; i++) result[i] = value.charCodeAt(i);
      return result;
    };

    const chunks = [];
    let lastCopied = 0;
    let pos = 0;
    const length = bytes.length;
    let pending = [];
    const pushRange = (from, to) => { if (to > from) chunks.push(bytes.subarray(from, to)); };
    const flushPending = reduce => {
      if (reduce) {
        for (const token of pending) {
          pushRange(lastCopied, token.start);
          chunks.push(stringBytes(roundNumber(token.text)));
          lastCopied = token.end;
        }
      }
      pending = [];
    };

    while (pos < length) {
      const byte = bytes[pos];
      if (isWhitespace(byte)) { pos++; continue; }
      if (byte === 0x25) {
        while (pos < length && bytes[pos] !== 0x0A && bytes[pos] !== 0x0D) pos++;
        continue;
      }
      if (byte === 0x28) {
        pos++;
        let depth = 1;
        while (pos < length && depth > 0) {
          const current = bytes[pos++];
          if (current === 0x5C) pos++;
          else if (current === 0x28) depth++;
          else if (current === 0x29) depth--;
        }
        pending = [];
        continue;
      }
      if (byte === 0x3C) {
        if (pos + 1 < length && bytes[pos + 1] === 0x3C) { pos += 2; pending = []; continue; }
        pos++;
        while (pos < length && bytes[pos] !== 0x3E) pos++;
        if (pos < length) pos++;
        pending = [];
        continue;
      }
      if (byte === 0x3E) {
        if (pos + 1 < length && bytes[pos + 1] === 0x3E) pos++;
        pos++;
        pending = [];
        continue;
      }
      if (byte === 0x2F) {
        pos++;
        while (pos < length) {
          const current = bytes[pos];
          if (isWhitespace(current) || current === 0x2F || current === 0x28 || current === 0x29 ||
              current === 0x3C || current === 0x3E || current === 0x5B || current === 0x5D ||
              current === 0x7B || current === 0x7D || current === 0x25) break;
          pos += current === 0x23 ? 3 : 1;
        }
        pending = [];
        continue;
      }
      if (byte === 0x5B || byte === 0x5D || byte === 0x7B || byte === 0x7D) {
        pos++;
        pending = [];
        continue;
      }
      if ((byte >= 0x30 && byte <= 0x39) || byte === 0x2E ||
          ((byte === 0x2B || byte === 0x2D) && pos + 1 < length &&
           ((bytes[pos + 1] >= 0x30 && bytes[pos + 1] <= 0x39) || bytes[pos + 1] === 0x2E))) {
        const start = pos;
        if (byte === 0x2B || byte === 0x2D) pos++;
        while (pos < length && bytes[pos] >= 0x30 && bytes[pos] <= 0x39) pos++;
        if (pos < length && bytes[pos] === 0x2E) {
          pos++;
          while (pos < length && bytes[pos] >= 0x30 && bytes[pos] <= 0x39) pos++;
        }
        if (pos > start) pending.push({ start, end: pos, text: toString(start, pos) });
        continue;
      }
      if ((byte >= 0x41 && byte <= 0x5A) || (byte >= 0x61 && byte <= 0x7A) || byte === 0x27 || byte === 0x22) {
        const start = pos;
        while (pos < length) {
          const current = bytes[pos];
          if ((current >= 0x41 && current <= 0x5A) || (current >= 0x61 && current <= 0x7A) ||
              current === 0x2A || current === 0x27 || current === 0x22) pos++;
          else break;
        }
        const operator = toString(start, pos);
        if (operator === 'BI') {
          pending = [];
          pos = skipInlineImage(bytes, pos, length);
          continue;
        }
        flushPending(reduceOperators.has(operator) && !colourOperators.has(operator));
        continue;
      }
      pos++;
    }

    pushRange(lastCopied, length);
    let total = 0;
    for (const chunk of chunks) total += chunk.length;
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
  }

  // Builds a native PDF /Outlines (bookmark) tree from an ordered list of page
  // titles and attaches it to the document catalog. Structural only: no content
  // streams, images or fonts are touched — bookmarks stay native PDF structure
  // regardless of optimiseStreams/dedupeStreams. Each item's /Dest points at the
  // matching page (indirect page ref + /Fit). A page title of null/'' falls back
  // to "Page N". No-op for an empty title list.
  function addOutlines(PDFLib, doc, pageTitles) {
    if (!PDFLib || !PDFLib.PDFName) throw new TypeError('PDFLib (PDFName/PDFString/PDFNumber) is required');
    if (!doc || typeof doc.save !== 'function') throw new TypeError('A pdf-lib PDFDocument is required');

    const titles = Array.isArray(pageTitles) ? pageTitles : [];
    if (!titles.length) return;

    const { PDFName, PDFString, PDFNumber } = PDFLib;
    const ctx = doc.context;

    const items = [];
    let prev = null;
    for (let i = 0; i < titles.length; i++) {
      const page = doc.getPage(i);
      const item = ctx.obj({});
      item.set(PDFName.of('Title'), PDFString.of(String(titles[i] == null ? `Page ${i + 1}` : titles[i])));
      item.set(PDFName.of('Dest'), ctx.obj([page.ref, PDFName.of('Fit')]));
      item.set(PDFName.of('Parent'), PDFName.of('Outlines')); // patched to root below
      const ref = ctx.register(item);
      items.push({ item, ref });
      if (prev) prev.item.set(PDFName.of('Next'), ref);
      prev = { item, ref };
    }

    const root = ctx.obj({});
    root.set(PDFName.of('Type'), PDFName.of('Outlines'));
    root.set(PDFName.of('Count'), PDFNumber.of(items.length));
    root.set(PDFName.of('First'), items[0].ref);
    root.set(PDFName.of('Last'), items[items.length - 1].ref);
    const rootRef = ctx.register(root);

    for (const { item } of items) item.set(PDFName.of('Parent'), rootRef);
    doc.catalog.set(PDFName.of('Outlines'), rootRef);
    doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  }

  return {
    MM_TO_PT,
    CROP_MARK_GAP_MM,
    CROP_MARK_LENGTH_MM,
    CROP_MARK_BUFFER_MM,
    getPrintGeometry,
    applyPrintMarks,
    looksLikeOperatorStream,
    reduceOperatorPrecision,
    addOutlines,
  };
});