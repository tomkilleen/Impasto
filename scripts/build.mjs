// Builds dist/impasto.global.js: the same code as src/impasto.js, wrapped for a plain <script> tag.
// No dependencies: run with `node scripts/build.mjs`.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const src = readFileSync(new URL('../src/impasto.js', import.meta.url), 'utf8');
const banner = src.match(/^\/\*![\s\S]*?\*\//)[0];
const body = src.slice(banner.length).replace(/^export (const|function) /gm, '$1 ');
const out = `${banner}
(function (root) {
'use strict';
${body}
root.Impasto = { createImpasto, DEFAULTS, PRESETS, PALETTE };
})(typeof window !== 'undefined' ? window : globalThis);
`;
mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('../dist/impasto.global.js', import.meta.url), out);
console.log('Wrote dist/impasto.global.js');
