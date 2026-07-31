const EXPORTABLE = ['FRAME', 'COMPONENT'];
const WALKABLE = ['SECTION', 'GROUP'];
const SETTINGS_KEY = 'finally-better-exports-settings';
const THUMB_WIDTH = 64; // px wide preview per frame

// Two window sizes: the compact default, and a temporarily larger one used
// only while the user is in "Arrange Mode" (visual page-order grid), which
// needs real screen space for many-page files. Figma clamps figma.ui.resize
// to a max of 1500x1000, so 1280x840 leaves a safe margin on most screens.
const NORMAL_SIZE = { width: 900, height: 660 };
const ARRANGE_SIZE = { width: 1280, height: 840 };

let cachedSettings = null;

// Cancellation flag for an in-progress export. exportAsync cannot be
// interrupted mid-frame, so cancellation is honored at frame granularity:
// the loop checks this between frames and reports back to the UI.
let cancelRequested = false;

figma.showUI(__html__, { width: NORMAL_SIZE.width, height: NORMAL_SIZE.height, title: 'Finally — Better exports for Figma' });

function frameInfo(node, sectionName = '') {
  return {
    id: node.id,
    name: node.name,
    sectionName,
    width: Math.round(node.width),
    height: Math.round(node.height),
  };
}

function collectExportableFrames(nodes, out = [], sectionName = '') {
  for (const node of nodes) {
    const nextSectionName = node.type === 'SECTION' ? node.name : sectionName;
    if (EXPORTABLE.includes(node.type)) {
      out.push(frameInfo(node, sectionName));
      continue;
    }
    if (WALKABLE.includes(node.type) && node.children && node.children.length) {
      collectExportableFrames(node.children, out, nextSectionName);
    }
  }
  return out;
}

function getFrames() {
  return collectExportableFrames(figma.currentPage.children);
}

function getSelectedFrameIds() {
  return collectExportableFrames(figma.currentPage.selection).map(n => n.id);
}

// Send small PNG previews lazily so the list renders instantly, then fills in.
async function sendThumbnails(frames) {
  for (const f of frames) {
    const node = await figma.getNodeByIdAsync(f.id);
    if (!node || typeof node.exportAsync !== 'function') continue;
    try {
      const bytes = await node.exportAsync({
        format: 'PNG', constraint: { type: 'WIDTH', value: THUMB_WIDTH },
      });
      figma.ui.postMessage({ type: 'thumb', id: f.id, bytes: Array.from(bytes) });
    } catch (err) { /* a frame may be too small/large to preview; skip it */ }
  }
}

async function pushInit() {
  let frames = [];
  let selectedFrameIds = [];
  let documentColorProfile = null;
  try {
    frames = getFrames();
    selectedFrameIds = getSelectedFrameIds();
    documentColorProfile = figma.root && figma.root.documentColorProfile || null;
  } catch (err) {
    figma.ui.postMessage({
      type: 'scanError',
      message: String(err && err.message ? err.message : err),
    });
  }
  if (!cachedSettings) {
    try { cachedSettings = await figma.clientStorage.getAsync(SETTINGS_KEY); } catch (e) {}
  }
  figma.ui.postMessage({
    type: 'init',
    frames,
    selectedFrameIds,
    settings: cachedSettings || null,
    documentColorProfile,
  });
  sendThumbnails(frames);
}

async function start() {
  try { cachedSettings = await figma.clientStorage.getAsync(SETTINGS_KEY); } catch (e) {}
  pushInit();
}

start();

// Re-scan when the user switches/edits the page so the frame list stays fresh.
figma.on('currentpagechange', () => { pushInit(); });

figma.ui.onmessage = async (msg) => {
  if (msg.type === 'refresh') {
    pushInit();
    return;
  }

  if (msg.type === 'saveSettings') {
    cachedSettings = msg.settings;
    try { await figma.clientStorage.setAsync(SETTINGS_KEY, cachedSettings); } catch (e) {}
    return;
  }

  if (msg.type === 'setWindowSize') {
    // Driven by Arrange Mode: grow the window for the visual page-order
    // grid, then shrink it back to the compact default when done.
    const size = msg.mode === 'arrange' ? ARRANGE_SIZE : NORMAL_SIZE;
    figma.ui.resize(size.width, size.height);
    return;
  }

  // Cancellation signal from the UI (Cancel button / Escape). Honored at the
  // next frame boundary; never touches the native PDF path.
  if (msg.type === 'cancelExport') {
    cancelRequested = true;
    return;
  }

  if (msg.type === 'export') {
    // Safety net: if Arrange Mode's window was somehow left enlarged,
    // shrink back to the compact default before the progress overlay shows.
    figma.ui.resize(NORMAL_SIZE.width, NORMAL_SIZE.height);
    const { frameIds } = msg;
    const results = [];
    cancelRequested = false;

    for (let i = 0; i < frameIds.length; i++) {
      // Honor a cancellation request between frames (exportAsync itself
      // cannot be aborted mid-flight, so frame-granularity is the limit).
      if (cancelRequested) {
        figma.ui.postMessage({ type: 'exportCancelled' });
        return;
      }

      // dynamic-page documentAccess requires the async node getter.
      const node = await figma.getNodeByIdAsync(frameIds[i]);
      if (!node || typeof node.exportAsync !== 'function') continue;

      figma.ui.postMessage({
        type: 'progress',
        current: i + 1,
        total: frameIds.length,
        name: node.name,
      });

      const exportSettings = { format: 'PDF' };

      try {
        const bytes = await node.exportAsync(exportSettings);
        if (cancelRequested) {
          figma.ui.postMessage({ type: 'exportCancelled' });
          return;
        }
        results.push({
          name: node.name,
          bytes: Array.from(bytes),
          width: node.width,
          height: node.height,
        });
      } catch (err) {
        figma.ui.postMessage({
          type: 'exportError',
          name: node.name,
          message: String(err && err.message ? err.message : err),
        });
      }
    }

    figma.ui.postMessage({ type: 'exportDone', data: results });
    return;
  }

  if (msg.type === 'close') figma.closePlugin();
};
