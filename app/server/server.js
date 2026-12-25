'use strict';
// Starts the system and keeps it running. When an update was installed, it starts the new version.
// This part is small on purpose: the real server is in web.js.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '..'); const OLD = APP + '.old'; const BAD = APP + '.bad';
const RESTART = 75; let child; let afterUpdate = false; let stopping = false;

function start(first) {
  const began = Date.now();
  child = spawn(process.execPath, [...process.execArgv, path.join(APP, 'server', 'web.js')], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...process.env, ...(first ? {} : { NO_OPEN: '1' }) } });
  child.on('exit', (code) => {
    if (stopping) return process.exit(0);
    if (code === RESTART) { afterUpdate = true; return start(false); }
    // A new version that stops within its first minute is taken out, and the version before it comes back.
    if (code && afterUpdate && Date.now() - began < 60e3 && fs.existsSync(OLD)) {
      afterUpdate = false; console.log('\n  The new version did not start. Going back to the version before it.\n');
      try { fs.rmSync(BAD, { recursive: true, force: true }); fs.renameSync(APP, BAD); fs.renameSync(OLD, APP); return start(false); } catch (e) { console.error(e.message); }
    }
    process.exit(code ?? 1);
  });
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { stopping = true; if (child?.exitCode === null) child.kill('SIGTERM'); else process.exit(0); });
start(true);
