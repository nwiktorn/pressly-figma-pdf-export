// Read-only inspection helpers for final PDF bytes.
//
// UMD: PDFLib is injected by the caller so this stays DOM-free and works in
// both the inlined plugin UI and Node unit tests.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.PDFInspect = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PT_TO_MM = 25.4 / 72;
  const VECTOR_OPERATORS = new Set([
    'm', 'l', 'c', 'v', 'y', 're', 'h',
    'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'W', 'W*',
    'BT', 'Tj', 'TJ', "'", '"', 'd0', 'd1',
  ]);

  function ptToMm(value) {
    return Number(value) * PT_TO_MM;
  }

  function formatDocumentColorProfile(profile) {
    switch (profile) {
      case 'LEGACY': return 'Legacy Figma';
      case 'SRGB': return 'sRGB';
      case 'DISPLAY_P3': return 'Display P3';
      default: return null;
    }
  }

  function numberValue(value) {
    if (value && typeof value.asNumber === 'function') return value.asNumber();
    const number = Number(value);
    return Number.isFinite(number) ? number : NaN;
  }

  function resolve(PDFLib, context, value) {
    if (!value) return null;
    if (value instanceof PDFLib.PDFRef) {
      try { return context.lookup(value); } catch (err) { return null; }
    }
    return value;
  }

  function dictionary(PDFLib, context, value) {
    const object = resolve(PDFLib, context, value);
    if (!object) return null;
    if (object.dict && typeof object.dict.get === 'function') return object.dict;
    return typeof object.get === 'function' ? object : null;
  }

  function boxFromCoordinates(values, explicit) {
    const [left, bottom, right, top] = values;
    const widthPt = right - left;
    const heightPt = top - bottom;
    return {
      leftPt: left,
      bottomPt: bottom,
      rightPt: right,
      topPt: top,
      widthPt,
      heightPt,
      widthMm: ptToMm(widthPt),
      heightMm: ptToMm(heightPt),
      explicit,
    };
  }

  function getExplicitPageBox(PDFLib, page, name) {
    const { PDFArray, PDFName } = PDFLib;
    const context = page.doc.context;
    const raw = page.node.get(PDFName.of(name));
    const array = resolve(PDFLib, context, raw);
    if (!(array instanceof PDFArray) || array.size() !== 4) return null;

    const values = [];
    for (let i = 0; i < 4; i++) {
      const value = numberValue(array.get(i));
      if (!Number.isFinite(value)) return null;
      values.push(value);
    }
    return boxFromCoordinates(values, true);
  }

  function getPageBox(PDFLib, page, name, getter) {
    const explicit = getExplicitPageBox(PDFLib, page, name);
    if (explicit) return explicit;
    const fallback = page[getter]();
    return boxFromCoordinates([
      fallback.x,
      fallback.y,
      fallback.x + fallback.width,
      fallback.y + fallback.height,
    ], false);
  }

  function objectKey(PDFLib, value, object) {
    if (value instanceof PDFLib.PDFRef) return `ref:${value.tag}`;
    return object;
  }

  function isWhitespace(byte) {
    return byte === 0x20 || byte === 0x09 || byte === 0x0A || byte === 0x0D || byte === 0x0C;
  }

  function skipInlineImage(bytes, pos) {
    while (pos < bytes.length - 2) {
      if (isWhitespace(bytes[pos]) && bytes[pos + 1] === 0x49 && bytes[pos + 2] === 0x44 &&
          (pos + 3 >= bytes.length || isWhitespace(bytes[pos + 3]))) {
        pos += 3;
        if (pos < bytes.length && isWhitespace(bytes[pos])) pos++;
        while (pos < bytes.length) {
          if (pos > 0 && isWhitespace(bytes[pos - 1]) &&
              bytes[pos] === 0x45 && pos + 1 < bytes.length && bytes[pos + 1] === 0x49 &&
              (pos + 2 >= bytes.length || isWhitespace(bytes[pos + 2]))) {
            return pos + 2;
          }
          pos++;
        }
        return bytes.length;
      }
      pos++;
    }
    return bytes.length;
  }

  // Inspect decoded content syntax rather than inferring vectors from font
  // resources. A shape and a photo may have no font at all, yet are mixed.
  function hasVectorOperators(bytes) {
    let pos = 0;
    while (pos < bytes.length) {
      const byte = bytes[pos];
      if (isWhitespace(byte)) { pos++; continue; }
      if (byte === 0x25) {
        while (pos < bytes.length && bytes[pos] !== 0x0A && bytes[pos] !== 0x0D) pos++;
        continue;
      }
      if (byte === 0x28) {
        pos++;
        let depth = 1;
        while (pos < bytes.length && depth) {
          const current = bytes[pos++];
          if (current === 0x5C) pos++;
          else if (current === 0x28) depth++;
          else if (current === 0x29) depth--;
        }
        continue;
      }
      if (byte === 0x3C) {
        if (pos + 1 < bytes.length && bytes[pos + 1] === 0x3C) { pos += 2; continue; }
        pos++;
        while (pos < bytes.length && bytes[pos] !== 0x3E) pos++;
        if (pos < bytes.length) pos++;
        continue;
      }
      if (byte === 0x2F) {
        pos++;
        while (pos < bytes.length && !isWhitespace(bytes[pos]) && ![0x2F, 0x28, 0x29, 0x3C, 0x3E, 0x5B, 0x5D, 0x7B, 0x7D, 0x25].includes(bytes[pos])) {
          pos += bytes[pos] === 0x23 ? 3 : 1;
        }
        continue;
      }
      if ((byte >= 0x41 && byte <= 0x5A) || (byte >= 0x61 && byte <= 0x7A) || byte === 0x27 || byte === 0x22) {
        const start = pos;
        while (pos < bytes.length) {
          const current = bytes[pos];
          if ((current >= 0x41 && current <= 0x5A) || (current >= 0x61 && current <= 0x7A) ||
              current === 0x2A || current === 0x27 || current === 0x22) pos++;
          else break;
        }
        let operator = '';
        for (let i = start; i < pos; i++) operator += String.fromCharCode(bytes[i]);
        if (operator === 'BI') { pos = skipInlineImage(bytes, pos); continue; }
        if (VECTOR_OPERATORS.has(operator)) return true;
        continue;
      }
      pos++;
    }
    return false;
  }

  function inspectContentStream(PDFLib, context, value, state) {
    const stream = resolve(PDFLib, context, value);
    if (!stream || state.hasVectorContent) return;
    const key = objectKey(PDFLib, value, stream);
    if (state.visitedStreams.has(key)) return;
    state.visitedStreams.add(key);
    if (typeof PDFLib.decodePDFRawStream !== 'function') return;
    try {
      const decoded = PDFLib.decodePDFRawStream(stream).decode();
      if (hasVectorOperators(decoded)) state.hasVectorContent = true;
    } catch (err) { /* Unsupported stream filters are left unclassified. */ }
  }

  function inspectContents(PDFLib, context, value, state) {
    const contents = resolve(PDFLib, context, value);
    if (!contents) return;
    if (contents instanceof PDFLib.PDFArray) {
      for (let i = 0; i < contents.size(); i++) inspectContentStream(PDFLib, context, contents.get(i), state);
      return;
    }
    inspectContentStream(PDFLib, context, value, state);
  }

  function createResourceState() {
    return {
      images: new Set(),
      fonts: new Set(),
      forms: new Set(),
      visitedForms: new Set(),
      imageColorSpaces: new Set(),
      iccBasedImages: new Set(),
    };
  }

  function count(state) {
    return { images: state.images.size, fonts: state.fonts.size, forms: state.forms.size };
  }

  function colorSpaceName(PDFLib, context, value) {
    const object = resolve(PDFLib, context, value);
    if (!object) return null;
    if (object instanceof PDFLib.PDFName) return object.toString();
    if (object instanceof PDFLib.PDFArray && object.size()) {
      const first = resolve(PDFLib, context, object.get(0));
      return first && typeof first.toString === 'function' ? first.toString() : null;
    }
    return null;
  }

  function colors(state, outputIntents) {
    return {
      outputIntents,
      imageColorSpaces: [...state.imageColorSpaces].sort(),
      iccBasedImageCount: state.iccBasedImages.size,
    };
  }

  function walkResources(PDFLib, context, resources, state, contentState) {
    const { PDFName } = PDFLib;
    const resourceDict = dictionary(PDFLib, context, resources);
    if (!resourceDict) return;

    const fonts = dictionary(PDFLib, context, resourceDict.get(PDFName.of('Font')));
    if (fonts && typeof fonts.entries === 'function') {
      for (const [, value] of fonts.entries()) {
        const object = resolve(PDFLib, context, value);
        if (object) state.fonts.add(objectKey(PDFLib, value, object));
      }
    }

    const xObjects = dictionary(PDFLib, context, resourceDict.get(PDFName.of('XObject')));
    if (!xObjects || typeof xObjects.entries !== 'function') return;

    for (const [, value] of xObjects.entries()) {
      const object = resolve(PDFLib, context, value);
      const objectDict = dictionary(PDFLib, context, object);
      if (!object || !objectDict) continue;
      const subtype = objectDict.get(PDFName.of('Subtype'));
      const subtypeName = subtype && subtype.toString();
      const key = objectKey(PDFLib, value, object);
      if (subtypeName === '/Image') {
        state.images.add(key);
        const colorSpace = colorSpaceName(PDFLib, context, objectDict.get(PDFName.of('ColorSpace')));
        if (colorSpace) state.imageColorSpaces.add(colorSpace);
        if (colorSpace === '/ICCBased') state.iccBasedImages.add(key);
      } else if (subtypeName === '/Form') {
        state.forms.add(key);
        if (!state.visitedForms.has(key)) {
          state.visitedForms.add(key);
          if (contentState) inspectContentStream(PDFLib, context, value, contentState);
          walkResources(PDFLib, context, objectDict.get(PDFName.of('Resources')), state, contentState);
        }
      }
    }
  }

  function inspectPageResources(PDFLib, doc, page) {
    const state = createResourceState();
    const contentState = { hasVectorContent: false, visitedStreams: new Set() };
    inspectContents(PDFLib, doc.context, page.node.get(PDFLib.PDFName.of('Contents')), contentState);
    walkResources(PDFLib, doc.context, page.node.get(PDFLib.PDFName.of('Resources')), state, contentState);
    return { resources: count(state), hasVectorContent: contentState.hasVectorContent };
  }

  function inspectDocumentResources(PDFLib, doc) {
    const state = createResourceState();
    for (const page of doc.getPages()) {
      walkResources(PDFLib, doc.context, page.node.get(PDFLib.PDFName.of('Resources')), state);
    }
    return { resources: count(state), colors: colors(state, inspectOutputIntents(PDFLib, doc)) };
  }

  function textValue(value) {
    if (!value) return null;
    if (typeof value.decodeText === 'function') return value.decodeText();
    if (typeof value.asString === 'function') return value.asString();
    return typeof value.toString === 'function' ? value.toString() : null;
  }

  function inspectOutputIntents(PDFLib, doc) {
    const { PDFArray, PDFName } = PDFLib;
    const context = doc.context;
    const raw = doc.catalog && doc.catalog.get(PDFName.of('OutputIntents'));
    const intents = resolve(PDFLib, context, raw);
    if (!(intents instanceof PDFArray)) return [];

    const result = [];
    for (let i = 0; i < intents.size(); i++) {
      const intent = dictionary(PDFLib, context, intents.get(i));
      if (!intent) continue;
      const profile = resolve(PDFLib, context, intent.get(PDFName.of('DestOutputProfile')));
      result.push({
        outputConditionIdentifier: textValue(intent.get(PDFName.of('OutputConditionIdentifier'))),
        hasIccProfile: !!profile,
      });
    }
    return result;
  }

  function classifyContent(resources, hasVectorContent) {
    // This deliberately uses only inspectable PDF resources. It does not claim
    // to understand every effect, mask or blend mode emitted by Figma.
    if (!resources.images) return 'vector';
    return hasVectorContent ? 'mixed' : 'raster-only';
  }

  // Walks the catalog's /Outlines root only to read the (unsigned) item count.
  // Read-only: never mutates the document. Returns 0 when absent or malformed,
  // so it is safe to call on any PDF.
  function readOutlineCount(PDFLib, doc) {
    const { PDFName } = PDFLib;
    const raw = doc.catalog && doc.catalog.get(PDFName.of('Outlines'));
    if (!raw) return 0;
    const dict = dictionary(PDFLib, doc.context, raw);
    if (!dict) return 0;
    if (dict.get(PDFName.of('Type')) !== PDFName.of('Outlines')) return 0;
    const count = numberValue(dict.get(PDFName.of('Count')));
    if (!Number.isFinite(count)) return 0;
    return Math.max(0, Math.floor(Math.abs(count)));
  }

  function combineContentKinds(kinds) {
    if (!kinds.length || kinds.every(kind => kind === 'vector')) return 'vector';
    if (kinds.every(kind => kind === 'raster-only')) return 'raster-only';
    return 'mixed';
  }

  function normalizeArtworkContentKinds(kinds, pageCount) {
    if (!Array.isArray(kinds) || kinds.length !== pageCount) return null;
    const valid = new Set(['vector', 'mixed', 'raster-only']);
    return kinds.every(kind => valid.has(kind)) ? kinds : null;
  }

  function editability(contentKind) {
    return contentKind === 'raster-only'
      ? { level: 'limited', note: 'Raster images are not individually editable as vector artwork.' }
      : { level: 'partial', note: 'Figma-native vectors and text are retained where Figma exports them that way; effects, masks, fonts and images may still limit editing.' };
  }

  function readPdfVersion(bytes) {
    const length = Math.min(bytes.length, 16);
    let header = '';
    for (let i = 0; i < length; i++) header += String.fromCharCode(bytes[i]);
    const match = /^%PDF-(\d+\.\d+)/.exec(header);
    return match ? match[1] : null;
  }

  function normalizeSource(source) {
    if (!source || typeof source.name !== 'string') return null;
    const width = source.widthPx != null ? source.widthPx : source.width;
    const height = source.heightPx != null ? source.heightPx : source.height;
    if (!Number.isFinite(Number(width)) || !Number.isFinite(Number(height))) return null;
    return {
      name: source.name,
      widthPx: Math.round(Number(width)),
      heightPx: Math.round(Number(height)),
    };
  }

  async function inspectPdf(PDFLib, bytes, options) {
    if (!PDFLib || !PDFLib.PDFDocument) throw new TypeError('PDFLib.PDFDocument is required');
    const sourceBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const doc = await PDFLib.PDFDocument.load(sourceBytes);
    const pages = doc.getPages();
    const opts = options || {};
    const sources = Array.isArray(opts.sources) && opts.sources.length === pages.length
      ? opts.sources.map(normalizeSource)
      : null;
    const artworkContentKinds = normalizeArtworkContentKinds(opts.artworkContentKinds, pages.length);

    const documentInspection = inspectDocumentResources(PDFLib, doc);
    const inspectedPages = pages.map((page, index) => {
      const inspection = inspectPageResources(PDFLib, doc, page);
      const observedContentKind = classifyContent(inspection.resources, inspection.hasVectorContent);
      return {
        index: index + 1,
        source: sources ? sources[index] : null,
        mediaBox: getPageBox(PDFLib, page, 'MediaBox', 'getMediaBox'),
        trimBox: getPageBox(PDFLib, page, 'TrimBox', 'getTrimBox'),
        bleedBox: getPageBox(PDFLib, page, 'BleedBox', 'getBleedBox'),
        resources: inspection.resources,
        hasVectorContent: inspection.hasVectorContent,
        observedContentKind,
        contentKind: artworkContentKinds ? artworkContentKinds[index] : observedContentKind,
      };
    });
    const contentKind = combineContentKinds(inspectedPages.map(page => page.contentKind));
    const observedContentKind = combineContentKinds(inspectedPages.map(page => page.observedContentKind));

    return {
      byteLength: sourceBytes.length,
      pdfVersion: readPdfVersion(sourceBytes),
      pageCount: pages.length,
      pipeline: 'figma-native-pdf',
      contentKind,
      observedContentKind,
      classificationScope: artworkContentKinds ? 'source-artwork' : 'final-pdf',
      editability: editability(contentKind),
      documentColorProfile: opts.documentColorProfile || null,
      documentColorProfileLabel: formatDocumentColorProfile(opts.documentColorProfile),
      resources: documentInspection.resources,
      colors: documentInspection.colors,
      outlineCount: readOutlineCount(PDFLib, doc),
      pages: inspectedPages,
    };
  }

  return {
    PT_TO_MM,
    ptToMm,
    formatDocumentColorProfile,
    getExplicitPageBox,
    inspectPdf,
  };
});
