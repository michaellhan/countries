// Accounts: email + password (PBKDF2), bearer session tokens. An account owns a sync store (k): the
// one of the browser it was created in, so that browser's history comes along; signing in elsewhere
// uses the account's store from then on.
//   POST   /auth/signup   {email, password, name}  (x-sync-key: the browser's key) -> {token, account}
//   POST   /auth/login    {email, password}                                     -> {token, account}
//   POST   /auth/logout                                                         -> {ok}
//   GET    /auth/me                                                             -> {account}
//   PUT    /auth/name     {name}                                                -> {account}
//   PUT    /auth/password {password, newPassword}                               -> {ok} (signs out other devices)
//   DELETE /auth/account  {password}                                            -> {ok} (account, runs, scores, history)
const ITER = 100000; // the most Workers' PBKDF2 allows
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const rand = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
const b64url = (a) => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hashPw(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256));
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// ---- names (shared with leaderboards) ----
const BLOCK = /(fuck|shit|cunt|nigg|fag|bitch|whore|slut|rape|nazi|hitler|retard|kike|spic|chink|penis|vagina|porn|cock|dick|pussy|admin|moderator|jetpunk)/i;
export function checkName(raw) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 20) return { error: 'Names are 2–20 characters.' };
  if (!/^[A-Za-z0-9 _.\-]+$/.test(name)) return { error: 'Letters, digits, spaces, _ . - only.' };
  if (BLOCK.test(name.replace(/[^A-Za-z]/g, ''))) return { error: 'Pick another name.' };
  return { name };
}
const checkEmail = (raw) => { const e = String(raw ?? '').trim().toLowerCase(); return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null; };
const checkPw = (p) => (typeof p === 'string' && p.length >= 8 && p.length <= 200 ? null : 'Passwords are at least 8 characters.');

export async function isAdmin(env, acc) {
  return !!(acc && env.ADMIN_EMAIL_SHA256 && (await sha256(acc.email_lc)) === env.ADMIN_EMAIL_SHA256);
}
export const publicAccount = async (env, a) => ({ uid: a.uid, name: a.name, email: a.email_lc, created: a.created, admin: (await isAdmin(env, a)) || undefined, banned: a.banned ? true : undefined });

// The signed-in account for a request (Authorization: Bearer <token>), or null.
export async function sessionAccount(req, env) {
  const m = /^Bearer ([A-Za-z0-9_-]{20,64})$/.exec(req.headers.get('authorization') || '');
  if (!m) return null;
  const th = await sha256('session:' + m[1]);
  return env.DB.prepare('SELECT a.* FROM sessions s JOIN accounts a ON a.uid = s.uid WHERE s.th = ?').bind(th).first();
}
async function newSession(env, uid) {
  const token = b64url(rand(32));
  await env.DB.prepare('INSERT INTO sessions (th, uid, created) VALUES (?, ?, ?)').bind(await sha256('session:' + token), uid, Date.now()).run();
  return token;
}

// Too many wrong passwords for an email: 10 per 15 minutes.
async function throttled(env, email) {
  const r = await env.DB.prepare('SELECT n, first FROM auth_fail WHERE email_lc = ?').bind(email).first();
  return r && r.n >= 10 && Date.now() - r.first < 15 * 60000;
}
async function failed(env, email) {
  const now = Date.now();
  await env.DB.prepare('INSERT INTO auth_fail (email_lc, n, first) VALUES (?, 1, ?) ON CONFLICT (email_lc) DO UPDATE SET n = CASE WHEN ? - first > 900000 THEN 1 ELSE n + 1 END, first = CASE WHEN ? - first > 900000 THEN ? ELSE first END').bind(email, now, now, now, now).run();
}

export async function handleAuth(req, env, path, k, json) {
  const db = env.DB;
  const body = req.method === 'GET' ? {} : await req.json().catch(() => ({}));
  if (req.method === 'POST' && path === '/auth/signup') {
    const email = checkEmail(body.email);
    if (!email) return json({ error: 'Enter a valid email.' }, 400);
    const pe = checkPw(body.password);
    if (pe) return json({ error: pe }, 400);
    const c = checkName(body.name);
    if (c.error) return json({ error: c.error }, 400);
    if (await db.prepare('SELECT 1 FROM accounts WHERE email_lc = ?').bind(email).first()) return json({ error: 'An account with that email exists. Sign in instead.' }, 409);
    if (await db.prepare('SELECT 1 FROM accounts WHERE name_lc = ?').bind(c.name.toLowerCase()).first()) return json({ error: 'That name is taken.' }, 409);
    // The browser's sync store comes along, unless another account already owns it.
    let store = k && !(await db.prepare('SELECT 1 FROM accounts WHERE k = ?').bind(k).first()) ? k : await sha256('countries:' + b64url(rand(18)));
    const salt = hex(rand(16));
    const acc = { uid: hex(rand(8)), email_lc: email, name: c.name, name_lc: c.name.toLowerCase(), salt, pw: await hashPw(body.password, salt), k: store, created: Date.now(), banned: 0 };
    try {
      await db.prepare('INSERT INTO accounts (uid, email_lc, name, name_lc, salt, pw, k, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(acc.uid, acc.email_lc, acc.name, acc.name_lc, acc.salt, acc.pw, acc.k, acc.created).run();
    } catch { return json({ error: 'That email or name is taken.' }, 409); }
    return json({ token: await newSession(env, acc.uid), account: await publicAccount(env, acc), adopted: store === k });
  }
  if (req.method === 'POST' && path === '/auth/login') {
    const email = checkEmail(body.email);
    if (!email || typeof body.password !== 'string') return json({ error: 'Wrong email or password.' }, 401);
    if (await throttled(env, email)) return json({ error: 'Too many tries. Wait 15 minutes.' }, 429);
    const acc = await db.prepare('SELECT * FROM accounts WHERE email_lc = ?').bind(email).first();
    if (!acc || !same(await hashPw(body.password, acc.salt), acc.pw)) { await failed(env, email); return json({ error: 'Wrong email or password.' }, 401); }
    await db.prepare('DELETE FROM auth_fail WHERE email_lc = ?').bind(email).run();
    return json({ token: await newSession(env, acc.uid), account: await publicAccount(env, acc) });
  }
  const acc = await sessionAccount(req, env);
  if (!acc) return json({ error: 'Not signed in.' }, 401);
  if (req.method === 'POST' && path === '/auth/logout') {
    const token = (req.headers.get('authorization') || '').slice(7);
    await db.prepare('DELETE FROM sessions WHERE th = ?').bind(await sha256('session:' + token)).run();
    return json({ ok: true });
  }
  if (req.method === 'GET' && path === '/auth/me') return json({ account: await publicAccount(env, acc) });
  if (req.method === 'PUT' && path === '/auth/name') {
    const c = checkName(body.name);
    if (c.error) return json({ error: c.error }, 400);
    if (await db.prepare('SELECT 1 FROM accounts WHERE name_lc = ? AND uid != ?').bind(c.name.toLowerCase(), acc.uid).first()) return json({ error: 'That name is taken.' }, 409);
    await db.prepare('UPDATE accounts SET name = ?, name_lc = ? WHERE uid = ?').bind(c.name, c.name.toLowerCase(), acc.uid).run();
    return json({ account: await publicAccount(env, { ...acc, name: c.name }) });
  }
  if (req.method === 'PUT' && path === '/auth/password') {
    if (!same(await hashPw(String(body.password ?? ''), acc.salt), acc.pw)) return json({ error: 'Current password is wrong.' }, 401);
    const pe = checkPw(body.newPassword);
    if (pe) return json({ error: pe }, 400);
    const salt = hex(rand(16));
    const token = (req.headers.get('authorization') || '').slice(7);
    await db.batch([
      db.prepare('UPDATE accounts SET salt = ?, pw = ? WHERE uid = ?').bind(salt, await hashPw(body.newPassword, salt), acc.uid),
      db.prepare('DELETE FROM sessions WHERE uid = ? AND th != ?').bind(acc.uid, await sha256('session:' + token)),
    ]);
    return json({ ok: true });
  }
  if (req.method === 'DELETE' && path === '/auth/account') {
    if (!same(await hashPw(String(body.password ?? ''), acc.salt), acc.pw)) return json({ error: 'Password is wrong.' }, 401);
    await db.batch([
      db.prepare('DELETE FROM scores WHERE uid = ?').bind(acc.uid),
      db.prepare('DELETE FROM runs WHERE uid = ?').bind(acc.uid),
      db.prepare('DELETE FROM sessions WHERE uid = ?').bind(acc.uid),
      db.prepare('DELETE FROM attempts WHERE k = ?').bind(acc.k),
      db.prepare('DELETE FROM profiles WHERE k = ?').bind(acc.k),
      db.prepare('DELETE FROM accounts WHERE uid = ?').bind(acc.uid),
    ]);
    return json({ ok: true });
  }
  return null;
}
