// Copies KaTeX (maths typesetting) from node_modules into public/vendor/katex so the site serves it
// itself (no CDN). Run after updating the katex dev dependency: npm run vendor
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
const src = new URL('../node_modules/katex/', import.meta.url);
const dst = new URL('../public/vendor/katex/', import.meta.url);
mkdirSync(new URL('fonts/', dst), { recursive: true });
for (const f of ['dist/katex.min.css', 'dist/katex.mjs', 'LICENSE']) cpSync(new URL(f, src), new URL(f.split('/').pop(), dst));
for (const f of readdirSync(new URL('dist/fonts/', src))) if (f.endsWith('.woff2')) cpSync(new URL(`dist/fonts/${f}`, src), new URL(`fonts/${f}`, dst));
console.log('KaTeX copied to public/vendor/katex');
