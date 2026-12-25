import { S, api, html, icon, on, guard, toast, field, wireForm, formBox, crest, lines, day, can, head, closePrint, go, V, takeUpdate } from './lib.js';
import * as people from './people.js';
import * as academics from './academics.js';
import * as money from './money.js';
import * as attendance from './attendance.js';
import * as conduct from './conduct.js';
import * as office from './office.js';

const app = document.getElementById('app');
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };
const setSize = (s) => { document.documentElement.dataset.size = s; store.set('textsize', s); document.querySelectorAll('[data-textsize]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.textsize === s))); };
setSize(store.get('textsize') || 'normal');
const sizes = () => html`<div class="sizes" role="group" aria-label="Text size"><span class="lab small">Text size</span>${[['normal', 'Normal'], ['big', 'Large'], ['biggest', 'Largest']].map(([k, t]) => html`<button type="button" data-textsize="${k}" aria-label="${t} text" title="${t} text" aria-pressed="${String(document.documentElement.dataset.size === k)}">A</button>`)}</div>`;

export async function refresh() { Object.assign(S, await api('app.start')); document.documentElement.dataset.color = S.school.color || 'green'; document.title = S.school.school_name || 'School Management System'; }

// ===== The side menu: people only see what their role can use =====
function menu() {
  const staff = !['parent'].includes(S.user.role); const teacher = S.user.role === 'teacher';
  return [
    [null, [['#/home', 'home', S.user.role === 'parent' ? 'My children' : 'Home', true]]],
    ['Students', [['#/students', 'students', teacher ? 'My students' : 'Student records', staff && can('students.view')], ['#/enroll', 'enroll', 'Enroll a student', can('enroll.manage')], ['#/enrollment', 'list', 'Confirm and assign', can('enroll.manage')], ['#/sections', 'sections', 'Sections and class lists', can('sections.manage')], ['#/subjects', 'subjects', 'Subjects', can('subjects.manage')]]],
    ['Grades and attendance', [['#/classes', 'classes', S.user.role === 'admin' ? 'Class records' : 'My classes', can('grades.encode') && (teacher || S.user.role === 'admin' || S.user.teaches)], ['#/attendance', 'attendance', 'Attendance', staff && can('attendance.take', 'grades.view')], ['#/conduct', 'conduct', 'Conduct', staff && can('conduct.encode')], ['#/approve', 'approve', 'Approve grades', can('grades.approve')]]],
    ['Payments', [['#/accounts', 'accounts', 'Student accounts', staff && can('billing.view')], ['#/bills', 'bills', 'Bills', can('bills.generate')], ['#/fees', 'fees', 'Fees and discounts', can('fees.manage')]]],
    ['Office', [['#/reports', 'reports', 'Reports', staff && !teacher && can('reports.view', 'reports.finance', 'grades.view')], ['#/users', 'users', 'Users and roles', can('users.manage')], ['#/settings', 'settings', 'School settings', can('settings.manage')]]],
  ].map(([t, l]) => [t, l.filter((x) => x[3])]).filter(([, l]) => l.length);
}
function shell(path) {
  const here = '#/' + path[0]; const same = { student: '#/students', section: '#/sections', class: '#/classes', account: '#/accounts', report: '#/reports' }[path[0]];
  app.innerHTML = html`<div class="shell"><aside class="side"><a class="brand" href="#/home">${crest()}<span>${S.school.school_name}</span></a><nav aria-label="Main menu">${menu().map(([t, l]) => html`${t ? html`<h2>${t}</h2>` : ''}${l.map(([h, i, n]) => html`<a href="${h}" ${h === here || h === same ? html`aria-current="page"` : ''}>${icon(i)}<span>${n}</span></a>`)}`)}</nav>${V.seen ? html`<p class="ver">Version ${V.seen}</p>` : ''}</aside>
    <div><div class="top"><button class="btn small menubtn" data-menu>${icon('menu')} Menu</button><div class="who"><b>${S.user.full_name}</b><br><span class="small muted">${S.roles[S.user.role]}${S.sy ? html`, School Year ${S.sy.name}` : ''}</span></div><span class="grow"></span>${sizes()}<button class="btn small" data-password>${icon('key')} Password</button><button class="btn small" data-logout>${icon('logout')} Log out</button></div>
    ${S.practice ? html`<div class="practice">Practice mode: the students and payments shown are made up.${can('settings.manage') ? html` <a href="#/settings/practice">Clear them when you are ready to start</a>` : ''}</div>` : ''}<main></main></div></div>`;
}
on(document, 'click', '[data-textsize]', (b) => setSize(b.dataset.textsize));
on(document, 'click', '[data-go]', (r, e) => { if (!e.target.closest('a,button,input,select,label')) location.hash = r.dataset.go; });
document.addEventListener('click', (e) => { const sh = app.querySelector('.shell'); if (!sh) return; if (e.target.closest('[data-menu]')) sh.classList.toggle('menu'); else if (!e.target.closest('.side') || e.target.closest('.side a')) sh.classList.remove('menu'); });
on(app, 'click', '[data-logout]', guard(async () => { await api('auth.logout'); S.user = null; await refresh(); location.hash = '#/'; }));
on(app, 'click', '[data-password]', () => formBox({ title: 'Change your password', ok: 'Change password', done: 'Password changed', fields: passwordFields, submit: (v) => api('auth.password', v) }));
const passwordFields = [{ name: 'current', label: 'Current password', type: 'password', auto: 'current-password' }, { name: 'password', label: 'New password', type: 'password', hint: 'Use at least 8 characters.' }, { name: 'password2', label: 'Type the new password again', type: 'password' }];

// ===== Pages that do not need a login =====
const pubhead = (links) => html`<header class="pubhead"><a class="brand" href="#/">${crest()}<span>${S.school.school_name || 'School Management System'}</span></a><nav aria-label="School page">${links ? html`<a href="#news" data-jump="news">News</a><a href="#enroll" data-jump="enroll">How to enroll</a><a href="#contact" data-jump="contact">Contact</a>` : ''}</nav>${sizes()}${links ? html`<a class="btn main" href="${S.user ? '#/home' : '#/login'}">${S.user ? 'Open the system' : 'Log in'}</a>` : ''}</header>`;

async function landing() {
  const { announcements } = await api('app.landing'); const c = S.school; const open = c.enrollment_open === '1'; const contact = [['Address', c.address], ['Phone', c.phone], ['Email', c.email], ['Office hours', c.office_hours]].filter((x) => x[1]);
  app.innerHTML = html`<div class="pub">${pubhead(true)}<main style="padding:0;max-width:none">
    <div class="pad1 ${c.school_name.length > 34 ? 'long' : ''}"><h1>${c.school_name}</h1><svg aria-hidden="true"><text x="0" y="1.115em">Aa Bb Cc Dd Ee Ff Gg Hh Ii</text></svg></div>
    <section class="welcome ${c.photo ? '' : 'solo'}"><div><p class="big">${c.tagline}</p><div class="actions"><a class="btn main" href="${S.user ? '#/home' : '#/login'}">${S.user ? 'Open the system' : 'Log in'}</a>${S.user ? '' : html`<a class="btn" href="#/signup">Sign up for an account</a>`}</div><span class="open ${open ? '' : 'no'}">${open ? `Enrollment is open for School Year ${c.sy_name || ''}` : 'Enrollment is closed right now'}</span></div>${c.photo ? html`<img src="${c.photo}" alt="${c.school_name}">` : ''}</section>
    <section class="band tint" id="news"><div class="two"><div><h2>School news</h2>${announcements.length ? announcements.map((a) => html`<article class="news"><h3>${a.title}</h3><p class="muted small" style="margin:.1rem 0 .4rem">${day(a.posted_on)}</p>${lines(a.body).map((l) => html`<p>${l}</p>`)}</article>`) : html`<p>There is no news right now. Please check again soon.</p>`}</div>
      <div><h2>About our school</h2>${lines(c.about).length ? lines(c.about).map((l) => html`<p>${l}</p>`) : html`<p>We teach children from ${S.grades[0]?.name} to ${S.grades.at(-1)?.name}.</p>`}<p><b>Grade levels:</b> ${S.grades.map((g) => g.name).join(', ')}</p></div></div></section>
    <section class="band" id="enroll"><div class="two"><div><h2>How to enroll</h2><ol class="numbered">${lines(c.enroll_steps).map((l) => html`<li><span>${l}</span></li>`)}</ol></div><div><h2>What to bring</h2><ul class="ticks">${lines(c.requirements).map((l) => html`<li>${icon('check')}<span>${l}</span></li>`)}</ul></div></div></section></main>
    <footer class="pubfoot" id="contact"><h2 style="margin-bottom:.8rem">Contact the school</h2>${contact.length ? contact.map(([k, v]) => html`<p><b>${k}:</b> ${v}</p>`) : html`<p>Please visit the school office.</p>`}</footer></div>`;
  on(app.firstElementChild, 'click', '[data-jump]', (a, e) => { e.preventDefault(); document.getElementById(a.dataset.jump).scrollIntoView(); });
}
const door = (body, wide) => { scrollTo({ top: 0, behavior: 'instant' }); app.innerHTML = html`<div style="min-height:100vh">${html`<div style="background:#fff;border-bottom:1px solid var(--line)">${pubhead(false)}</div>`}<main class="door ${wide ? 'wide' : ''}">${body}</main></div>`; return app.querySelector('form'); };
function login() {
  if (S.user) return go('#/home');
  const f = door(html`<div class="panel"><h1>Log in</h1><p class="muted">Type the username and password you use for this school system.</p><form><p class="error" role="alert"></p>${field({ name: 'username', label: 'Username', auto: 'username' })}${field({ name: 'password', label: 'Password', type: 'password', auto: 'current-password' })}<button class="btn main" type="submit">Log in</button></form>
    <p style="margin:1.1rem 0 .3rem">No account yet? <a href="#/signup">Sign up here</a></p><p class="muted small" style="margin:0">Forgot your password? Ask the school Admin to give you a new one.</p></div>
    ${S.practice ? html`<div class="panel"><h2>Practice accounts</h2><p>Use any of these usernames to see what each role can do. The password for all of them is <b>practice123</b>.</p><div class="actions">${['registrar', 'cashier', 'principal', 'teacher', 'parent'].map((u) => html`<button type="button" class="btn small" data-try="${u}">${u}</button>`)}</div></div>` : ''}`);
  f.elements.username.focus();
  const enter = async (v) => { await api('auth.login', v); await refresh(); location.hash = '#/home'; };
  wireForm(f, enter); on(app.firstElementChild, 'click', '[data-try]', guard((b) => enter({ username: b.dataset.try, password: 'practice123' })));
}
function signup() {
  const f = door(html`<div class="panel"><h1>Sign up</h1><p class="muted">Fill in this form to ask for an account. The school Admin checks every request before you can log in.</p><form><p class="error" role="alert"></p><div class="grid">${[
    { name: 'role', label: 'I am a', type: 'select', blank: 'Please choose', options: Object.entries(S.roles).filter(([k]) => k !== 'admin').reverse() }, { name: 'full_name', label: 'Full name', auto: 'name' }, { name: 'phone', label: 'Mobile number', type: 'tel', auto: 'tel', w: 3 }, { name: 'email', label: 'Email', type: 'email', auto: 'email', optional: true, w: 3 },
    { name: 'note', label: 'Message to the Admin', type: 'textarea', optional: true, hint: 'Parents: please write the full name and grade level of your child.' }, { name: 'username', label: 'Choose a username', auto: 'username', hint: 'Letters and numbers only, with no spaces. Example: mariasantos' }, { name: 'password', label: 'Choose a password', type: 'password', hint: 'At least 8 characters.', w: 3 }, { name: 'password2', label: 'Type the password again', type: 'password', w: 3 }].map(field)}</div><button class="btn main" type="submit">Send my request</button></form><p style="margin:1.1rem 0 0">Already have an account? <a href="#/login">Log in here</a></p></div>`, true);
  wireForm(f, async (v) => { await api('auth.signup', v); door(html`<div class="panel"><h1>Your request was sent</h1><p>The school Admin will check it. Once approved, you can log in with the username <b>${v.username}</b>.</p><p>If it takes longer than expected, please ask the school office.</p><a class="btn main" href="#/">Back to the school page</a></div>`); });
}
function setup() {
  const y = Number(S.today.slice(0, 4)) - (Number(S.today.slice(5, 7)) < 4 ? 1 : 0);
  const f = door(html`<div class="panel"><h1>Set up your school</h1><p class="muted">You only do this once. You can change everything later in School settings.</p><form><p class="error" role="alert"></p><div class="grid">${[
    { name: 'school_name', label: 'Name of school' }, { name: 'start_year', label: 'School year now', type: 'select', options: [y - 1, y, y + 1].map((n) => [n, `${n}-${n + 1}`]), value: y }, { name: 'system', label: 'How many times do you give grades in a year?', type: 'select', options: [['trimester', '3 times: trimester (Term 1 to 3)'], ['quarterly', '4 times: quarterly (Quarter 1 to 4)'], ['semester', '2 times: semester (Semester 1 and 2)']], value: 'trimester', hint: 'You can change this or use your own names later in School settings > Grading.' }, { type: 'heading', label: 'Your Admin account' }, { name: 'full_name', label: 'Your full name', auto: 'name' }, { name: 'username', label: 'Username', auto: 'username', hint: 'Letters and numbers only, with no spaces.' },
    { name: 'password', label: 'Password', type: 'password', w: 3, hint: 'At least 8 characters. Please write it down and keep it safe.' }, { name: 'password2', label: 'Type the password again', type: 'password', w: 3 }, { name: 'sample', label: 'Add made-up students and payments so we can practice first', type: 'checkbox', value: true, hint: 'You can clear all of these with one button when you are ready to use the system for real.' }].map(field)}</div><button class="btn main" type="submit">Start using the system</button></form></div>`, true);
  wireForm(f, async (v) => { await api('app.setup', v); await refresh(); go('#/home'); toast('Your school is ready'); });
}
function mustChange() {
  const f = door(html`<div class="panel"><h1>Choose your own password</h1><p>You logged in with a temporary password. Please replace it with one that only you know.</p><form><p class="error" role="alert"></p>${passwordFields.map((x, i) => field(i ? x : { ...x, label: 'Temporary password' }))}<button class="btn main" type="submit">Save my password</button></form></div>`);
  wireForm(f, async (v) => { await api('auth.password', v); await refresh(); go('#/home'); });
}

// ===== Which screen to open for each address =====
const PAGES = { ...people.pages, ...academics.pages, ...attendance.pages, ...conduct.pages, ...money.pages, ...office.pages };
let turn = 0;
async function route() {
  const mine = ++turn; closePrint(); V.typing = false; if (takeUpdate()) return; document.querySelectorAll('dialog').forEach((d) => d.close());
  const path = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  try {
    if (!S.today) await refresh();
    if (!S.ready) return setup();
    if (S.user?.must_change) return mustChange();
    if (!path[0]) { await landing(); return scrollTo({ top: 0, behavior: 'instant' }); }
    if (path[0] === 'login') return login(); if (path[0] === 'signup') return signup();
    if (!S.user) { location.hash = '#/login'; return; }
    try { Object.assign(S, await api('app.now')); } catch (e) { if (!S.user) return; throw e; }
    const page = PAGES[path[0]] || (() => { location.hash = '#/home'; });
    const keep = app.querySelector('.shell .side')?.scrollTop || 0; const y = route.last === path[0] + path[1] ? scrollY : 0; route.last = path[0] + path[1];
    const node = document.createElement('div');
    try { await page(node, ...path.slice(1)); } catch (e) { node.innerHTML = html`${head('This page could not be opened')}<p class="error">${e.message}</p><a class="btn" href="#/home">Go to Home</a>`; }
    if (mine !== turn || !S.user) return;
    shell(path); app.querySelector('.side').scrollTop = keep; app.querySelector('main').append(node); scrollTo(0, y);
    if (!y) node.querySelector('h1')?.focus({ preventScroll: true });
  } catch (e) { app.innerHTML = html`<div class="loading"><p class="error">${e.message}</p><button class="btn main" id="again">Try again</button></div>`; document.getElementById('again').onclick = () => location.reload(); }
}
window.addEventListener('hashchange', route);
app.addEventListener('input', (e) => { if (e.target.type !== 'search') V.typing = true; });
const look = async () => { try { await api('app.version'); } catch { /* it may be starting again */ } takeUpdate(); };
setInterval(look, 30e3); document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
try { if (sessionStorage.getItem('updated')) { sessionStorage.removeItem('updated'); setTimeout(() => toast('The system was updated to the newest version'), 600); } } catch { /* no message */ }
route();
