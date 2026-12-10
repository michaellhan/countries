// Local preview: serves site/ at /countries/ (every page folder falls back to index.html, like the
// deploy) and runs the Worker in-process against a node:sqlite database for /countries/api/*.
// Usage: node tools/dev-server.mjs [port]   (data in .wrangler/dev.sqlite)
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { extname, join, normalize as norm } from 'node:path';
import { fakeD1 } from './fake-d1.mjs';
import worker from '../worker/worker.js';

const ROOT = new URL('../site/', import.meta.url).pathname;
const PORT = +(process.argv[2] || 8790);
await mkdir(new URL('../.wrangler/', import.meta.url), { recursive: true });
// Locally the account admin@dev.test is the admin (override with ADMIN_EMAIL_SHA256).
const ADMIN_EMAIL_SHA256 = process.env.ADMIN_EMAIL_SHA256 || createHash('sha256').update('admin@dev.test').digest('hex');
const env = { DB: fakeD1(new URL('../.wrangler/dev.sqlite', import.meta.url).pathname), ADMIN_EMAIL_SHA256 };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/countries/api')) {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))); });
    const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  if (url.pathname === '/ph.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(''); }
  if (!url.pathname.startsWith('/countries/')) { res.writeHead(302, { location: '/countries/' }); return res.end(); }
  let p = join(ROOT, norm(url.pathname.slice('/countries/'.length)));
  if (!(p + '/').startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  try { if ((await stat(p)).isDirectory()) p = join(p, 'index.html'); } catch { p = join(ROOT, 'index.html'); }
  try { const b = await readFile(p); res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(b); }
  catch { const b = await readFile(join(ROOT, 'index.html')); res.writeHead(200, { 'content-type': 'text/html' }); res.end(b); }
}).listen(PORT, () => console.log(`http://localhost:${PORT}/countries/`));
