'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const os = require('node:os');
const C = require('./core');
const A = require('./access');
const { api, autoBills } = require('./api');
const U = require('./updates');
const CHECK = process.argv.includes('--check'); // used to try a new version on a copy of the records

if (C.wasUpgraded()) { C.tx(() => require('./sample').refresh()); console.log('\n  The system was updated. Your records are kept, and a backup was saved first.'); }

const PORT = CHECK ? 0 : Number(process.env.PORT) || 4321;
const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const HEAD = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
};
const send = (res, status, body, headers = {}) => { res.writeHead(status, { ...HEAD, 'Cache-Control': 'no-store', 'X-App-Version': U.VERSION, ...headers }); res.end(body); };
const json = (res, status, data, headers) => send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
const cookie = (token, age) => ({ 'Set-Cookie': `sid=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}` });

function body(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    req.on('data', (d) => { size += d.length; if (size > limit) { reject(new C.AppError('This file is too large.', 413)); req.destroy(); } else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject);
  });
}
const allowed = (user, perm) => perm === null || (Array.isArray(perm) ? perm : [perm]).some((p) => user.perms.has(p));

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'); const ip = req.socket.remoteAddress || ''; const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
  const token = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
  if (req.method === 'POST') {
    // Other websites cannot send this header, so they cannot act on behalf of a logged-in user.
    C.need(req.headers['x-school-app'] === '1', 'This request was blocked for safety.', 403);
    const name = url.pathname.replace(/^\/api\//, ''); if (name === 'app.version') return json(res, 200, { version: U.VERSION });
    U.used(); const user = A.sessionUser(token);
    if (name === 'settings.restore') {
      C.need(user && user.perms.has('settings.manage'), 'You do not have permission to do this.', 403);
      const file = path.join(C.DATA_DIR, 'incoming.tmp'); fs.writeFileSync(file, await body(req, 5e8));
      try { C.restore(file); } finally { fs.rmSync(file, { force: true }); }
      C.log(user, 'Restored the system from a backup'); return json(res, 200, { ok: true });
    }
    if (name === 'updates.check') { C.need(user && !user.must_change && user.perms.has('settings.manage'), 'You do not have permission to do this.', 403); await U.check(); return json(res, 200, U.info()); }
    const raw = await body(req, 8e6); const call = Object.hasOwn(api, name) ? api[name] : null; C.need(call, 'Not found.', 404);
    let args; try { args = raw.length ? JSON.parse(raw) : {}; } catch { throw new C.AppError('The request could not be read.'); }
    if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
    if (call.perm !== 'public') {
      C.need(user, 'Please log in to continue.', 401);
      C.need(!user.must_change || name === 'auth.password', 'Please choose your own password first.', 403);
      C.need(allowed(user, call.perm), 'You do not have permission to do this. Please ask the Admin.', 403);
    }
    if (name === 'practice.clear') C.backup('before-clearing');
    const ctx = {};
    const out = C.tx(() => {
      const r = call.fn({ user, ip, local, ctx, token, port: PORT }, args);
      if (ctx.login) ctx.token = A.startSession(ctx.login);
      if (ctx.logout) A.endSession(token);
      return r;
    });
    return json(res, 200, out, ctx.token ? cookie(ctx.token, A.HOURS * 3600) : ctx.logout ? cookie('', 0) : undefined);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Not allowed');
  if (url.pathname === '/download/backup') {
    const user = A.sessionUser(token); C.need(user && !user.must_change && user.perms.has('settings.manage'), 'You do not have permission to do this.', 403);
    let name = url.searchParams.get('name'); if (name === 'new') { name = C.backup('manual'); C.log(user, 'Downloaded a backup'); }
    C.need(/^school-[\w-]+\.db$/.test(name || '') && fs.existsSync(path.join(C.BACKUP_DIR, name)), 'The backup was not found.', 404);
    return send(res, 200, fs.readFileSync(path.join(C.BACKUP_DIR, name)), { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` });
  }
  const file = path.join(PUBLIC, path.normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(PUBLIC + path.sep) || !MIME[path.extname(file)] || !fs.existsSync(file)) return send(res, 404, 'Not found');
  return send(res, 200, fs.readFileSync(file), { 'Content-Type': MIME[path.extname(file)], 'Cache-Control': file.endsWith('.woff2') ? 'max-age=604800' : 'no-cache' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!(e instanceof C.AppError)) console.error(new Date().toISOString(), req.url, e);
    if (!res.headersSent) json(res, e instanceof C.AppError ? e.status : 500, { error: e instanceof C.AppError ? e.message : 'Something went wrong and nothing was saved. Please try again.' }); else res.end();
  });
});
const link = `http://localhost:${PORT}`;
function openBrowser() {
  if (process.env.NO_OPEN) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [link]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', link]] : ['xdg-open', [link]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* the address is shown below */ }
}
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log(`\nThe school system is already running. Opening ${link}\n`); openBrowser(); setTimeout(() => process.exit(0), 1500); } else { console.error(e.message); process.exit(1); }
});
server.listen(PORT, async () => {
  if (CHECK) {
    const base = `http://localhost:${server.address().port}`; let good = false;
    try { const h = { 'x-school-app': '1' }; const r = await fetch(base + '/api/app.start', { method: 'POST', headers: h, body: '{}' }); const p = await fetch(base + '/'); const j = await fetch(base + '/js/main.js'); good = r.ok && p.ok && j.ok && 'school' in await r.json(); } catch { /* not good */ }
    process.exit(good ? 0 : 1);
  }
  const lan = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${PORT}`);
  console.log(`\n  The school system is running.\n\n  On this computer:      ${link}${lan.map((l) => `\n  On other computers:    ${l}`).join('')}\n\n  Keep this window open while people are using the system.\n  To stop, close this window.\n`);
  const daily = () => { try { if (C.one("SELECT 1 ok FROM users LIMIT 1") && !C.listBackups().some((b) => b.at === C.today() && b.name.endsWith('-daily.db'))) C.backup('daily'); } catch (e) { console.error('Daily backup failed:', e.message); } };
  daily(); setInterval(daily, 30 * 60e3).unref();
  const bills = () => { try { C.tx(autoBills); } catch (e) { console.error('Automatic bills:', e.message); } }; setTimeout(bills, 1500).unref(); setInterval(bills, 30 * 60e3).unref();
  U.begin(server);
  openBrowser();
});
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { try { C.close(); } catch { /* already closed */ } process.exit(0); });
process.on('disconnect', () => { try { C.close(); } catch { /* already closed */ } process.exit(0); }); // the starter window was closed
