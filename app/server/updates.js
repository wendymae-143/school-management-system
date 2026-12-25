'use strict';
// Automatic updates from GitHub. Only the program is replaced. The data folder is never touched.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const os = require('node:os');
const { spawn } = require('node:child_process');
const C = require('./core');

const APP = path.join(__dirname, '..'); const NEW = APP + '.new'; const OLD = APP + '.old'; const BAD = APP + '.bad';
const FILE = path.join(C.DATA_DIR, 'updates.json'); const API = process.env.SCHOOL_UPDATE_API || 'https://api.github.com';
const EVERY = Number(process.env.SCHOOL_UPDATE_EVERY) || 10 * 60e3; const QUIET = Number(process.env.SCHOOL_UPDATE_QUIET) || 5000;
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const INFO = readJson(path.join(APP, 'version.json'), { version: '0.0.0', repo: '' });

const conf = () => ({ auto: true, repo: '', token: '', bad: [], ...readJson(FILE, {}) });
const save = (x) => { const c = { ...conf(), ...x }; fs.writeFileSync(FILE + '.tmp', JSON.stringify(c, null, 1), { mode: 0o600 }); fs.renameSync(FILE + '.tmp', FILE); };
const repoOf = (c) => c.repo || INFO.repo || '';
const nums = (v) => (/^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(String(v)) || []).slice(1).map(Number);
const newer = (a, b) => { const x = nums(a); const y = nums(b); if (x.length !== 3) return false; for (let i = 0; i < 3; i++) if (x[i] !== (y[i] ?? 0)) return x[i] > (y[i] ?? 0); return false; };
// A developer's copy (with Git) or records kept inside the program folder: never replace the program there.
const allowed = () => path.basename(APP) === 'app' && !fs.existsSync(path.join(APP, '..', '.git')) && !path.resolve(C.DATA_DIR).startsWith(path.resolve(APP) + path.sep);

async function get(url, accept, token, limit) {
  const r = await fetch(API + url, { headers: { Accept: accept, 'User-Agent': 'school-management-system', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, signal: AbortSignal.timeout(limit ? 300e3 : 20e3) });
  if (r.status === 404) throw new Error('The update address was not found on GitHub. If it is private, a read-only key is needed.');
  if (r.status === 401) throw new Error('GitHub did not accept the key.');
  if (r.status === 403 || r.status === 429) throw new Error('GitHub asked us to wait. The system will try again later.');
  if (!r.ok) throw new Error(`GitHub answered with error ${r.status}. The system will try again later.`);
  const b = Buffer.from(await r.arrayBuffer()); if (b.length > (limit || 1e6)) throw new Error('The update is larger than expected, so it was not installed.'); return b;
}

// Unpacks only the "app" folder. Anything that points outside of it stops the update.
function unpack(gz, to) {
  const tar = zlib.gunzipSync(gz, { maxOutputLength: 200e6 }); const text = (b) => { const i = b.indexOf(0); return b.toString('utf8', 0, i < 0 ? b.length : i); }; let at = 0; let long = null; let n = 0;
  while (at + 512 <= tar.length) {
    const h = tar.subarray(at, at + 512); if (!h[0]) break; const size = parseInt(text(h.subarray(124, 136)).trim() || '0', 8); const type = String.fromCharCode(h[156] || 48); const data = tar.subarray(at + 512, at + 512 + size); at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { long = /\d+ path=([^\n]+)\n/.exec(data.toString('utf8'))?.[1] || null; continue; } if (type === 'g') continue;
    const prefix = text(h.subarray(345, 500)); const name = long || (prefix ? prefix + '/' : '') + text(h.subarray(0, 100)); long = null; const parts = name.split('/').slice(1); if (parts[0] !== 'app' || type === '5') continue;
    if (type !== '0') throw new Error('The update has a file type that is not allowed, so it was not installed.');
    if (parts.some((p) => !p || p === '.' || p === '..' || /[\\:]/.test(p))) throw new Error('The update has an unsafe file name, so it was not installed.');
    const f = path.join(to, ...parts.slice(1)); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); n++;
  }
  if (!n || !['server/server.js', 'server/web.js', 'public/index.html', 'version.json'].every((f) => fs.existsSync(path.join(to, f)))) throw new Error('The update is not complete, so it was not installed.');
}
// Starts the new version on a copy of the records. It must open them and answer before it is installed.
function rehearse() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-check-'));
  C.copyTo(path.join(dir, 'school.db'));
  return new Promise((ok, no) => {
    const p = spawn(process.execPath, [...process.execArgv, path.join(NEW, 'server', 'web.js'), '--check'], { stdio: 'ignore', env: { ...process.env, SCHOOL_DATA: dir, NO_OPEN: '1' } });
    const t = setTimeout(() => p.kill('SIGKILL'), 60e3); p.on('error', no); p.on('exit', (code) => { clearTimeout(t); if (code === 0) ok(); else no(Object.assign(new Error('The new version did not pass its check, so it was not installed. The system keeps using the current version.'), { bad: true })); });
  }).finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temporary copy */ } });
}

let busy = false; let status = { text: 'Not checked yet.', at: null, problem: false }; let ready = false; let lastUse = 0;
const note = (text, problem = false) => { status = { text, at: C.now(), problem }; };
async function check() {
  const c = conf(); const repo = repoOf(c);
  if (busy || ready) return status; if (!repo) { note('No update address yet.'); return status; } if (!allowed()) { note('Automatic updates are off for this copy.'); return status; }
  busy = true;
  try {
    const sha = (await get(`/repos/${repo}/commits/HEAD`, 'application/vnd.github.sha', c.token)).toString().trim(); if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('GitHub gave an answer that was not understood.');
    let v; try { v = JSON.parse(await get(`/repos/${repo}/contents/app/version.json?ref=${sha}`, 'application/vnd.github.raw+json', c.token)); } catch (e) { if (e instanceof SyntaxError) throw new Error('The version number on GitHub could not be read.'); throw e; }
    if (!newer(v.version, INFO.version)) { note('You have the newest version.'); return status; }
    if (c.bad.includes(sha)) { note(`Version ${v.version} had a problem, so the system stays on ${INFO.version}. It will install the next fixed version.`, true); return status; }
    const gz = await get(`/repos/${repo}/tarball/${sha}`, 'application/vnd.github+json', c.token, 60e6);
    fs.rmSync(NEW, { recursive: true, force: true });
    try { unpack(gz, NEW); if (readJson(path.join(NEW, 'version.json'), {}).version !== v.version) throw new Error('The update does not match its version number, so it was not installed.'); await rehearse(); }
    catch (e) { fs.rmSync(NEW, { recursive: true, force: true }); if (e.bad) save({ bad: [...c.bad, sha].slice(-20) }); throw e; }
    ready = { version: v.version, sha, since: Date.now() }; note(`Version ${v.version} is ready and will be installed in a moment.`);
  } catch (e) { note(['TimeoutError', 'TypeError'].includes(e.name) ? 'No internet connection. The system works as usual and will check again later.' : e.message, !['TimeoutError', 'TypeError'].includes(e.name)); }
  finally { busy = false; }
  return status;
}
// Installs when nobody has clicked anything for a few seconds (or after 5 minutes at most), then restarts.
function install(server) {
  if (!ready || (Date.now() - lastUse < QUIET && Date.now() - ready.since < 300e3)) return;
  const r = ready; ready = null;
  server.close(() => {
    try {
      C.backup('before-update'); save({ last: { from: INFO.version, to: r.version, sha: r.sha, at: C.now() } }); C.log(null, `Updated the system from version ${INFO.version} to ${r.version}`); C.close();
      fs.rmSync(OLD, { recursive: true, force: true }); fs.renameSync(APP, OLD);
      try { fs.renameSync(NEW, APP); } catch (e) { fs.renameSync(OLD, APP); throw e; }
      console.log(`\n  Version ${r.version} was installed. Starting it now.\n`);
    } catch (e) { console.error('The update could not be installed:', e.message); }
    process.exit(75);
  });
  server.closeIdleConnections(); setTimeout(() => server.closeAllConnections(), 3000).unref();
}
function begin(server) {
  // If the last update had to be undone, remember it so that it is not tried again.
  const c = conf(); if (c.last && c.last.to !== INFO.version && fs.existsSync(BAD) && !c.bad.includes(c.last.sha)) { save({ bad: [...c.bad, c.last.sha].slice(-20), last: { ...c.last, undone: true } }); C.log(null, `Version ${c.last.to} did not start, so the system went back to version ${INFO.version}`); }
  fs.rmSync(BAD, { recursive: true, force: true });
  const run = () => { if (conf().auto) check(); }; setTimeout(run, Math.min(4000, EVERY)).unref(); setInterval(run, EVERY).unref(); setInterval(() => install(server), 1000).unref();
}
const info = () => { const c = conf(); return { version: INFO.version, auto: c.auto, repo: repoOf(c), has_key: Boolean(c.token), last: c.last || null, status, busy, waiting: Boolean(ready), allowed: allowed() }; };
module.exports = { VERSION: INFO.version, begin, check, info, save, used: () => { lastUse = Date.now(); }, unpack, newer };
