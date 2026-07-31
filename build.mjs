// Build script for Finally — Better exports for Figma.
//
// Figma plugin UIs are a single self-contained HTML document with no access to
// the local filesystem or relative URLs. To avoid depending on a CDN at runtime
// (which newer Figma blocks unless declared in manifest.networkAccess), we inline
// the vendored libraries directly into the HTML at build time.
//
//   src/ui.html  --(inject libs)-->  ui.html   (referenced by manifest.json)
//
// Usage:
//   node build.mjs           one-off build
//   node build.mjs --watch    rebuild on src changes

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));

// Vendored libraries, inlined in order. Each must self-register on window.
const VENDOR = [
  { name: 'pdf-lib', path: 'node_modules/pdf-lib/dist/pdf-lib.min.js' },
  { name: 'jszip', path: 'node_modules/jszip/dist/jszip.min.js' },
  { name: 'pako', path: 'node_modules/pako/dist/pako.min.js' },
];

// First-party modules, inlined after the vendor libs (they depend on `pako`).
const APP_MODULES = [
  { name: 'pdf-core', path: 'src/lib/pdf-core.js' },
  { name: 'pdf-merge', path: 'src/lib/pdf-merge.js' },
  { name: 'pdf-inspect', path: 'src/lib/pdf-inspect.js' },
];

const VENDOR_MARKER = '<!-- @INJECT:VENDOR_LIBS -->';
const MODULES_MARKER = '<!-- @INJECT:APP_MODULES -->';

async function inlineScripts(list) {
  const parts = [];
  for (const item of list) {
    const code = await readFile(join(root, item.path), 'utf8');
    parts.push(`<!-- ${item.name} -->\n<script>${code}</script>`);
  }
  return parts.join('\n');
}

async function build() {
  const src = await readFile(join(root, 'src/ui.html'), 'utf8');
  for (const marker of [VENDOR_MARKER, MODULES_MARKER]) {
    if (!src.includes(marker)) {
      throw new Error(`Injection marker "${marker}" not found in src/ui.html`);
    }
  }
  const vendor = await inlineScripts(VENDOR);
  const modules = await inlineScripts(APP_MODULES);
  const banner = '<!-- GENERATED FILE — do not edit. Source: src/ui.html. Build: npm run build -->';
  const out = `${banner}\n${src
    .replace(VENDOR_MARKER, () => vendor)
    .replace(MODULES_MARKER, () => modules)}`;
  for (const marker of [VENDOR_MARKER, MODULES_MARKER]) {
    if (out.includes(marker)) {
      throw new Error(`Injection marker "${marker}" leaked into generated ui.html`);
    }
  }
  await writeFile(join(root, 'ui.html'), out, 'utf8');
  const kb = (Buffer.byteLength(out) / 1024).toFixed(0);
  console.log(`✓ built ui.html (${kb} KB, inlined ${VENDOR.length} libs + ${APP_MODULES.length} modules)`);
}

await build();

if (process.argv.includes('--watch')) {
  const { default: chokidar } = await import('chokidar');
  console.log('watching src/ …');
  chokidar.watch(join(root, 'src')).on('change', () => {
    build().catch(err => console.error('build failed:', err.message));
  });
}
