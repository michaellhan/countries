// Sync API for the countries speedrun trainer (michael-han.com/countries/api).
// Auth is possession of a random sync key (header x-sync-key); rows are keyed by its SHA-256.
//   GET  /countries/api/sync?since=N   -> { attempts, next, more, profile }
//   POST /countries/api/attempts        { attempts: [...] } (upsert by id, max 50 per call)
//   PUT  /countries/api/profile         { data, updated }   (last writer wins by `updated`)
//   /countries/api/auth/...              accounts (auth.js); a signed-in request (Authorization: Bearer)
//                                        syncs with its account's store instead of x-sync-key's
//   /countries/api/lb...                 leaderboards, profiles, replays, admin (leaderboard.js)
import { handle as leaderboard } from './leaderboard.js';
import { handleAuth, sessionAccount } from './auth.js';
const MAX_ATTEMPT = 256 * 1024, MAX_PROFILE = 128 * 1024, PAGE = 200, MAX_ROWS = 50000;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function keyHash(req) {
  const k = req.headers.get('x-sync-key') || '';
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(k)) return null;
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('countries:' + k));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/countries\/api/, '') || '/';
    if (path === '/health') return json({ ok: true });
    let k = await keyHash(req);
    try {
      if (path.startsWith('/auth/')) return (await handleAuth(req, env, path, k, json)) || json({ error: 'not found' }, 404);
      if (path === '/lb' || path.startsWith('/lb/')) return (await leaderboard(req, env, path, k, json)) || json({ error: 'not found' }, 404);
      const acc = req.headers.has('authorization') ? await sessionAccount(req, env) : null;
      if (req.headers.has('authorization') && !acc) return json({ error: 'signed out' }, 401);
      if (acc) k = acc.k;
      if (!k) return json({ error: 'missing or malformed x-sync-key' }, 401);
      if (req.method === 'GET' && path === '/sync') {
        const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
        const { results } = await env.DB.prepare('SELECT data, rcv FROM attempts WHERE k = ? AND rcv > ? ORDER BY rcv LIMIT ?').bind(k, since, PAGE + 1).all();
        const more = results.length > PAGE;
        const rows = results.slice(0, PAGE);
        const profile = await env.DB.prepare('SELECT data, updated FROM profiles WHERE k = ?').bind(k).first();
        return json({
          attempts: rows.map((r) => JSON.parse(r.data)),
          next: rows.length ? rows[rows.length - 1].rcv : since,
          more,
          profile: profile ? { data: JSON.parse(profile.data), updated: profile.updated } : null,
        });
      }
      if (req.method === 'POST' && path === '/attempts') {
        const body = await req.json();
        const list = Array.isArray(body.attempts) ? body.attempts.slice(0, 50) : [];
        const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM attempts WHERE k = ?').bind(k).first('n');
        if (count + list.length > MAX_ROWS) return json({ error: 'attempt limit reached' }, 413);
        const base = Date.now() * 1000;
        const stmts = [];
        list.forEach((a, n) => {
          if (!a || typeof a.id !== 'string' || a.id.length > 64 || typeof a.mode !== 'string' || !Number.isFinite(a.ts)) return;
          const data = JSON.stringify(a);
          if (data.length > MAX_ATTEMPT) return;
          stmts.push(env.DB.prepare('INSERT INTO attempts (k, id, ts, mode, rcv, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (k, id) DO UPDATE SET data = excluded.data, rcv = excluded.rcv, ts = excluded.ts, mode = excluded.mode').bind(k, a.id, Math.round(a.ts), a.mode.slice(0, 20), base + n, data));
        });
        if (stmts.length) await env.DB.batch(stmts);
        return json({ ok: true, stored: stmts.length });
      }
      if (req.method === 'PUT' && path === '/profile') {
        const body = await req.json();
        const data = JSON.stringify(body.data ?? {});
        const updated = Math.round(+body.updated || Date.now());
        if (data.length > MAX_PROFILE) return json({ error: 'profile too large' }, 413);
        await env.DB.prepare('INSERT INTO profiles (k, updated, data) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET data = excluded.data, updated = excluded.updated WHERE excluded.updated >= profiles.updated').bind(k, updated, data).run();
        return json({ ok: true });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, 500);
    }
  },
};
