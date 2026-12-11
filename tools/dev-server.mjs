// Local server for development and tests: serves public/, routes /api/* to the functions, runs the
// background function without waiting (like Netlify does), and uses an in-memory store.
// Pass { fetchImpl } to replace YouTube and Gemini with fakes (the end-to-end test does).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.LECTURE_STORE ||= 'memory';
const root = fileURLToPath(new URL('../public/', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.woff2': 'font/woff2', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const toml = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
const prodHeaders = Object.fromEntries([...toml.matchAll(/^\s{4}([A-Za-z-]+) = "(.*)"$/gm)].map((m) => [m[1], m[2]]));

const routes = {
  '/api/lecture': () => import('../netlify/functions/lecture.mjs'),
  '/api/notes': () => import('../netlify/functions/notes.mjs'),
  '/api/status': () => import('../netlify/functions/status.mjs'),
  '/api/work': () => import('../netlify/functions/work.mjs'),
  '/api/track': () => import('../netlify/functions/track.mjs'),
  '/api/export': () => import('../netlify/functions/export.mjs'),
};

export function start({ port = Number(process.env.PORT) || 8888, fetchImpl = fetch, env = process.env } = {}) {
  // Calls to our own /api/work go to the local handler; everything else to fetchImpl.
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      if (routes[url.pathname]) {
        const mod = await routes[url.pathname]();
        const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((r) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => r(d)); });
        const request = new Request(url, { method: req.method, headers: req.headers, body });
        const localFetch = (u, init) => {
          const target = new URL(String(u), url);
          if (target.host === url.host && target.pathname === '/api/work') {
            routes['/api/work']().then((m) => m.run(new Request(target, init), { env, fetchImpl })).catch((e) => console.error('work failed', e));
            return Promise.resolve(new Response(null, { status: 202 }));
          }
          return fetchImpl(u, init);
        };
        const out = await mod.run(request, { env, fetchImpl: localFetch, ip: req.socket.remoteAddress || '' });
        if (url.pathname === '/api/work') { res.writeHead(202); res.end(); return; }
        res.writeHead(out.status, Object.fromEntries(out.headers));
        res.end(Buffer.from(await out.arrayBuffer()));
        return;
      }
      let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
      if (path.endsWith('/')) path += 'index.html';
      const file = join(root, path);
      if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
      const data = await readFile(file);
      res.writeHead(200, { ...prodHeaders, 'content-type': types[extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(e);
      res.writeHead(e.code === 'ENOENT' ? 404 : 500); res.end(e.code === 'ENOENT' ? 'Not found' : 'Error');
    }
  });
  return new Promise((r) => server.listen(port, () => r(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  start().then((s) => console.log(`Studly dev server on http://localhost:${s.address().port}`));
}
