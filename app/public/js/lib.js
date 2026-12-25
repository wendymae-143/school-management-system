// Small helpers shared by every screen.
import { ICONS } from './icons.js';

export const S = { user: null, school: {}, roles: {}, grades: [], sy: null, school_years: [], marks: {}, today: '' };
export const can = (...perms) => Boolean(S.user) && perms.some((p) => S.user.perms.includes(p));

// html`...` makes page content. Anything inserted with ${} is made safe automatically.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const put = (v) => (v === null || v === undefined || v === false || v === true ? '' : Array.isArray(v) ? v.map(put).join('') : v instanceof Safe ? v.s : esc(v));
export const html = (parts, ...vals) => new Safe(parts.reduce((out, p, i) => out + p + (i < vals.length ? put(vals[i]) : ''), ''));
export const icon = (name) => new Safe(`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`);
export const lines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);

export const money = (c) => (c < 0 ? '-' : '') + '₱' + (Math.abs(c || 0) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const plain = (c) => (c / 100).toFixed(2);
// What a student is charged at enrollment: fees that are part of the tuition do not add to the total.
export function feeTotal(list) { const l = list.filter((f) => f.active && f.automatic); const sum = (x) => x.reduce((t, f) => t + f.amount, 0); const inside = Math.min(sum(l.filter((f) => f.from_tuition)), sum(l.filter((f) => f.category === 'Tuition'))); return { inside, total: sum(l) - inside }; }
export const day = (d, short) => { if (!d) return ''; const [y, m, dd] = d.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('en-US', { year: 'numeric', month: short ? 'short' : 'long', day: 'numeric' }); };
// What the school calls a grading period: Term, Quarter, Semester or its own word
export const per = (x) => x?.period_name || S.sy?.period_name || 'Term';
export const perLow = (x) => per(x).toLowerCase();
export const monthName = (m, short) => { const [y, n] = m.split('-').map(Number); return new Date(y, n - 1, 1).toLocaleDateString('en-US', short ? { month: 'short' } : { month: 'long', year: 'numeric' }); };
export const age = (b) => { const [y, m, d] = b.split('-').map(Number); const [Y, M, D] = S.today.split('-').map(Number); return Y - y - (M < m || (M === m && D < d) ? 1 : 0); };
export const count = (n, one, many = one + 's') => `${Number(n).toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const initials = (n) => String(n || 'S').replace(/[^\p{L}\s]/gu, '').split(/\s+/).filter((w) => /^\p{Lu}/u.test(w)).slice(0, 2).map((w) => w[0]).join('') || 'S';
export const crest = () => (S.school.logo ? html`<img class="crest" src="${S.school.logo}" alt="">` : html`<span class="crest letters" aria-hidden="true">${initials(S.school.school_name)}</span>`);

export async function api(name, args = {}) {
  let r; let data;
  try { r = await fetch('/api/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-School-App': '1' }, body: args instanceof Blob ? args : JSON.stringify(args) }); data = await r.json(); }
  catch { throw new Error('The school system is not answering. Please check that the main computer is on and the school system window is open.'); }
  sameVersion(r.headers.get('X-App-Version'));
  if (!r.ok) {
    if (r.status === 401 && S.user) { S.user = null; document.querySelectorAll('dialog').forEach((d) => d.remove()); location.hash = '#/login'; toast('You were logged out. Please log in again.', true); }
    throw new Error(data.error || 'Something went wrong. Please try again.');
  }
  return data;
}
// After an update, the page opens again by itself with the new version. If someone is typing, it waits until they finish.
export const V = { seen: null, changed: false, typing: false };
export function sameVersion(v) { if (!v) return; V.seen ||= v; if (v !== V.seen) V.changed = true; }
export function takeUpdate() {
  if (!V.changed) return false; if (V.typing || document.querySelector('dialog') || document.body.classList.contains('printing')) return false;
  try { sessionStorage.setItem('updated', '1'); } catch { /* only for the message */ } location.reload(); return true;
}
export function toast(text, bad) {
  const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.innerHTML = html`${icon(bad ? 'alert' : 'check')}<span>${text}</span>`;
  document.getElementById('toasts').append(t); setTimeout(() => t.remove(), bad ? 8000 : 4500);
}
export const on = (el, type, sel, fn) => el.addEventListener(type, (e) => { const t = e.target.closest(sel); if (t && el.contains(t)) fn(t, e); });
export const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
export const reload = () => window.dispatchEvent(new Event('hashchange'));
export const go = (h) => { if (location.hash === h) reload(); else location.hash = h; };

// ---- Forms. A field is { name, label, type, value, options, hint, optional, w } ----
export function field(f) {
  const id = 'f-' + f.name; const v = f.value ?? ''; const req = f.optional || f.type === 'checkbox' ? '' : 'required'; const w = f.w ? 'w' + f.w : '';
  const label = html`<label class="label" for="${id}">${f.label}${f.optional ? html` <span class="opt">(optional)</span>` : ''}</label>`; const hint = f.hint ? html`<span class="hint" id="${id}-h">${f.hint}</span>` : '';
  const attrs = html`id="${id}" name="${f.name}" ${req} ${f.hint ? html`aria-describedby="${id}-h"` : ''}`;
  if (f.type === 'html') return html`<div class="${w}">${f.html}</div>`;
  if (f.type === 'heading') return html`<h3 style="margin:.4rem 0 .8rem">${f.label}</h3>`;
  if (f.type === 'checkbox') return html`<div class="field ${w}"><label class="check"><input type="checkbox" name="${f.name}" ${f.value ? 'checked' : ''}><span>${f.label}</span></label>${hint}</div>`;
  if (f.type === 'checks') return html`<fieldset class="${w}"><legend>${f.label}</legend>${f.options.map((o) => html`<label class="check"><input type="checkbox" name="${f.name}" data-list value="${o}" ${(f.value || []).includes(o) ? 'checked' : ''}><span>${o}</span></label>`)}${hint}</fieldset>`;
  if (f.type === 'select') return html`<div class="field ${w}">${label}<select ${attrs}>${f.blank !== undefined ? html`<option value="">${f.blank}</option>` : ''}${f.groups ? f.groups.map(([g, l]) => html`<optgroup label="${g}">${l.map(([k, t]) => html`<option value="${k}" ${String(k) === String(v) ? 'selected' : ''}>${t}</option>`)}</optgroup>`) : f.options.map(([k, t]) => html`<option value="${k}" ${String(k) === String(v) ? 'selected' : ''}>${t}</option>`)}</select>${hint}</div>`;
  if (f.type === 'textarea') return html`<div class="field ${w}">${label}<textarea ${attrs} rows="${f.rows || 3}">${v}</textarea>${hint}</div>`;
  if (f.type === 'password') return html`<div class="field ${w}">${label}<div class="passwrap"><input type="password" ${attrs} autocomplete="${f.auto || 'new-password'}"><button type="button" class="link" data-show>Show</button></div>${hint}</div>`;
  const kind = f.type === 'money' ? html`type="text" inputmode="decimal" placeholder="0.00"` : f.type === 'number' ? html`type="number" min="${f.min ?? 0}" max="${f.max ?? ''}" step="${f.step || 1}"` : html`type="${f.type || 'text'}"`;
  return html`<div class="field ${w}">${label}<input ${kind} ${attrs} value="${v}" ${f.auto ? html`autocomplete="${f.auto}"` : html`autocomplete="off"`} ${f.max && f.type === 'date' ? html`max="${f.max}"` : ''}>${hint}</div>`;
}
export function readForm(form) {
  const out = {};
  for (const el of form.elements) { if (!el.name) continue;
    if (el.dataset.list !== undefined) { out[el.name] ||= []; if (el.checked) out[el.name].push(el.value); } else if (el.type === 'checkbox') out[el.name] = el.checked; else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; } else if (el.type !== 'file') out[el.name] = el.value; }
  return out;
}
// Checks for blanks, sends the form once, and shows any problem at the top of the form in plain words.
export function wireForm(form, submit) {
  form.noValidate = true; const box = form.querySelector('.error');
  on(form, 'click', '[data-show]', (b) => { const i = b.previousElementSibling; const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = e.submitter || form.querySelector('[type=submit]'); if (btn?.disabled) return; if (box) box.textContent = '';
    form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
    const bad = [...form.elements].find((i) => i.willValidate && !i.validity.valid);
    const fail = (t) => { if (box) { box.textContent = t; box.scrollIntoView({ block: 'nearest' }); } else toast(t, true); };
    if (bad) { const l = form.querySelector(`label[for="${bad.id}"]`)?.firstChild?.textContent || 'the marked box'; bad.setAttribute('aria-invalid', 'true'); fail(bad.validity.valueMissing ? `Please fill in "${l}".` : `Please check "${l}". The answer does not look right.`); bad.focus(); return; }
    if (btn) btn.disabled = true;
    try { await submit(readForm(form), form); } catch (err) { fail(err.message); } finally { if (btn) btn.disabled = false; }
  });
}
export function dialog({ title, body, wide }) {
  const d = document.createElement('dialog'); if (wide) d.className = 'wide'; d.setAttribute('aria-label', title);
  d.innerHTML = html`<div class="dhead"><h2>${title}</h2><button type="button" class="close" data-close aria-label="Close">${icon('close')}</button></div><div class="dbody">${body}</div>`;
  document.body.append(d); on(d, 'click', '[data-close]', () => d.close()); d.addEventListener('close', () => d.remove()); d.showModal(); return d;
}
export function formBox({ title, intro, fields, ok = 'Save', danger, wide, submit, done, setup }) {
  const d = dialog({ title, wide, body: html`<form><p class="error" role="alert"></p>${intro ? html`<p>${intro}</p>` : ''}<div class="grid">${fields.map(field)}</div><div class="foot"><button type="button" class="btn" data-close>Go back</button><button type="submit" class="btn main ${danger ? 'danger' : ''}">${ok}</button></div></form>` });
  const form = d.querySelector('form'); setup?.(form, d);
  wireForm(form, async (v) => { const r = await submit(v, form); d.close(); if (done !== false) { if (done) toast(done); reload(); } return r; });
  return d;
}
export const ask = ({ title, text, ok, danger }) => new Promise((yes) => { let answer = false; const d = dialog({ title, body: html`<p>${text}</p><div class="foot"><button type="button" class="btn" data-close>Go back</button><button type="button" class="btn main ${danger ? 'danger' : ''}" data-ok>${ok}</button></div>` });
  on(d, 'click', '[data-ok]', () => { answer = true; d.close(); }); d.addEventListener('close', () => yes(answer)); });

// ---- Tables. Column: { h: heading, v: row => value, num, act } ----
export function table(cols, rows, { empty = 'Nothing to show yet.', link, foot, off } = {}) {
  if (!rows.length) return html`<div class="empty">${typeof empty === 'string' ? html`<p>${empty}</p>` : empty}</div>`;
  const cls = (c) => (c.num ? 'num' : c.act ? 'act' : '');
  return html`<div class="scroll"><table><thead><tr>${cols.map((c) => html`<th scope="col" class="${cls(c)}">${c.h}</th>`)}</tr></thead><tbody>${rows.map((r) => html`<tr class="${link ? 'go' : ''} ${off?.(r) ? 'off' : ''}" ${link ? html`data-go="${link(r)}"` : ''}>${cols.map((c) => html`<td class="${cls(c)}">${c.v(r)}</td>`)}</tr>`)}</tbody>${foot ? html`<tfoot><tr>${foot.map((f, i) => html`<td class="${cls(cols[i])}">${f}</td>`)}</tr></tfoot>` : ''}</table></div>`;
}
export const pager = (total, size, page) => (total <= size ? '' : html`<div class="pager"><button class="btn small" data-page="${page - 1}" ${page ? '' : 'disabled'}>Previous</button><span>Showing ${page * size + 1} to ${Math.min(total, (page + 1) * size)} of ${total}</span><button class="btn small" data-page="${page + 1}" ${(page + 1) * size < total ? '' : 'disabled'}>Next</button></div>`);
export const head = (title, sub, actions, back) => html`${back ? html`<a class="crumb" href="${back[0]}">${icon('back')} ${back[1]}</a>` : ''}<div class="head"><div><h1 tabindex="-1">${title}</h1>${sub ? html`<p class="muted">${sub}</p>` : ''}</div>${actions ? html`<div class="actions">${actions}</div>` : ''}</div>`;
export const tabs = (list, now) => html`<nav class="tabs" aria-label="Parts of this page">${list.filter(Boolean).map(([h, t]) => html`<a href="${h}" ${h === now ? html`aria-current="page"` : ''}>${t}</a>`)}</nav>`;
export const badge = (t, kind = '') => html`<span class="badge ${kind}">${t}</span>`;
export const STATUS = { pending: ['Waiting for confirmation', 'warn'], enrolled: ['Enrolled', 'good'], cancelled: ['Cancelled', ''], withdrawn: ['Withdrawn', 'bad'] };
export const statusBadge = (s) => badge(...(STATUS[s] || ['Not enrolled this year', '']));

// A search box that lets people pick students by name
export function studentPicker(box, picked, changed = () => {}) {
  box.innerHTML = html`<input type="search" placeholder="Type a student's name or number" aria-label="Search for a student"><div class="results"></div><div class="picked"></div>`;
  const [input, results, chosen] = box.children; let timer;
  const draw = () => { chosen.innerHTML = html`${picked.map((s) => html`<button type="button" data-drop="${s.id}" title="Remove">${s.name} <b aria-hidden="true">×</b><span class="hidden">Remove</span></button>`)}`; changed(picked); };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(guard(async () => { const q = input.value.trim(); if (q.length < 2) { results.innerHTML = ''; return; } const r = await api('students.list', { q }); results.innerHTML = html`${r.rows.slice(0, 8).map((s) => html`<button type="button" data-pick="${s.id}" data-name="${s.name}"><b>${s.name}</b> <span class="muted">${s.student_no} ${s.grade || ''}</span></button>`)}${r.rows.length ? '' : html`<p class="muted">No student found with that name.</p>`}`; }), 200); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  on(results, 'click', '[data-pick]', (b) => { if (!picked.some((s) => s.id === Number(b.dataset.pick))) picked.push({ id: Number(b.dataset.pick), name: b.dataset.name }); input.value = ''; results.innerHTML = ''; draw(); input.focus(); });
  on(chosen, 'click', '[data-drop]', (b) => { picked.splice(picked.findIndex((s) => s.id === Number(b.dataset.drop)), 1); draw(); }); draw();
}

// ---- Printing ----
export const letterhead = () => html`<header>${crest()}<div><strong>${S.school.school_name}</strong>${S.school.address}${S.school.phone ? html`<br>${S.school.phone}` : ''}${S.school.school_id ? html`<br>School ID ${S.school.school_id}` : ''}</div></header>`;
export function printPages(title, pages) {
  const p = document.getElementById('print'); const y = scrollY;
  p.innerHTML = html`<div class="printbar"><button class="btn" data-back>${icon('back')} Go back</button><span>${title}</span><button class="btn" data-print>${icon('print')} Print or save as PDF</button></div>${pages}`;
  document.body.classList.add('printing'); scrollTo(0, 0);
  p.querySelector('[data-back]').onclick = () => { closePrint(); scrollTo(0, y); }; p.querySelector('[data-print]').onclick = () => print(); p.querySelector('[data-print]').focus();
}
export const closePrint = () => { document.body.classList.remove('printing'); document.getElementById('print').innerHTML = ''; };
export function download(name, rows) {
  // Opens in Excel. Text that looks like a formula is kept as plain text.
  const cell = (v) => { let s = String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = name.replace(/[^\w -]/g, '') + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
