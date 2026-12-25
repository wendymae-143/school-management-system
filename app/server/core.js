'use strict';
// Database connection, small helpers and the table definitions.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.SCHOOL_DATA || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'school.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const need = (cond, message, status) => { if (!cond) throw new AppError(message, status); };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS school_years (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  terms INTEGER NOT NULL DEFAULT 3 CHECK (terms IN (3,4)),
  grading TEXT NOT NULL DEFAULT 'adjusted' CHECK (grading IN ('adjusted','zero')),
  is_current INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS grade_levels (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, sort INTEGER NOT NULL,
  grading TEXT NOT NULL CHECK (grading IN ('number','letter','kinder')));
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, full_name TEXT NOT NULL, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT, email TEXT, role TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','active','rejected','off')),
  note TEXT, salt TEXT NOT NULL, hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0,
  is_sample INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, decided_by INTEGER REFERENCES users(id), decided_at TEXT, last_login TEXT);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS role_permissions (role TEXT NOT NULL, perm TEXT NOT NULL, PRIMARY KEY (role, perm));
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY, student_no TEXT NOT NULL UNIQUE, lrn TEXT UNIQUE,
  last_name TEXT NOT NULL, first_name TEXT NOT NULL, middle_name TEXT, suffix TEXT, sex TEXT NOT NULL CHECK (sex IN ('M','F')),
  birthdate TEXT NOT NULL, birthplace TEXT, address TEXT, previous_school TEXT, medical_notes TEXT,
  mother_name TEXT, mother_phone TEXT, father_name TEXT, father_phone TEXT,
  guardian_name TEXT, guardian_relation TEXT, guardian_phone TEXT, guardian_email TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS parent_students (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE, PRIMARY KEY (user_id, student_id));
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY, sy_id INTEGER NOT NULL REFERENCES school_years(id), grade_level_id INTEGER NOT NULL REFERENCES grade_levels(id),
  name TEXT NOT NULL COLLATE NOCASE, adviser_id INTEGER REFERENCES users(id), room TEXT, capacity INTEGER NOT NULL DEFAULT 40,
  UNIQUE (sy_id, grade_level_id, name));
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY, sy_id INTEGER NOT NULL REFERENCES school_years(id), name TEXT NOT NULL, schedule TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id), sy_id INTEGER NOT NULL REFERENCES school_years(id),
  grade_level_id INTEGER NOT NULL REFERENCES grade_levels(id), section_id INTEGER REFERENCES sections(id), plan_id INTEGER REFERENCES plans(id),
  type TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','enrolled','cancelled','withdrawn')),
  requirements TEXT NOT NULL DEFAULT '[]', remarks TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id),
  confirmed_at TEXT, confirmed_by INTEGER REFERENCES users(id), UNIQUE (student_id, sy_id));
CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY, grade_level_id INTEGER NOT NULL REFERENCES grade_levels(id), name TEXT NOT NULL COLLATE NOCASE,
  ww INTEGER NOT NULL DEFAULT 20, pt INTEGER NOT NULL DEFAULT 50, ex INTEGER NOT NULL DEFAULT 30, by_domain INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, UNIQUE (grade_level_id, name));
CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY, section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE, subject_id INTEGER NOT NULL REFERENCES subjects(id),
  teacher_id INTEGER REFERENCES users(id), schedule TEXT, UNIQUE (section_id, subject_id));
CREATE TABLE IF NOT EXISTS assessments (
  id INTEGER PRIMARY KEY, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE, term INTEGER NOT NULL,
  part TEXT NOT NULL CHECK (part IN ('WW','PT','ST1','ST2','TE')), domain TEXT, title TEXT NOT NULL, max_score REAL NOT NULL CHECK (max_score > 0), given_on TEXT);
CREATE TABLE IF NOT EXISTS scores (
  assessment_id INTEGER NOT NULL REFERENCES assessments(id) ON DELETE CASCADE, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id),
  score REAL, excused INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (assessment_id, enrollment_id));
CREATE TABLE IF NOT EXISTS letter_marks (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id), term INTEGER NOT NULL,
  mark TEXT NOT NULL, PRIMARY KEY (class_id, enrollment_id, term));
CREATE TABLE IF NOT EXISTS submissions (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE, term INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted','returned','approved')), note TEXT,
  submitted_at TEXT, submitted_by INTEGER REFERENCES users(id), decided_at TEXT, decided_by INTEGER REFERENCES users(id), PRIMARY KEY (class_id, term));
CREATE TABLE IF NOT EXISTS term_grades (
  enrollment_id INTEGER NOT NULL REFERENCES enrollments(id), subject_id INTEGER NOT NULL REFERENCES subjects(id), term INTEGER NOT NULL,
  class_id INTEGER, initial REAL, grade INTEGER, mark TEXT, PRIMARY KEY (enrollment_id, subject_id, term));
CREATE TABLE IF NOT EXISTS fees (
  id INTEGER PRIMARY KEY, sy_id INTEGER NOT NULL REFERENCES school_years(id), grade_level_id INTEGER REFERENCES grade_levels(id),
  name TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0), automatic INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS discounts (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('percent','amount')), value INTEGER NOT NULL CHECK (value > 0),
  applies_to TEXT NOT NULL CHECK (applies_to IN ('tuition','all')), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS charges (
  id INTEGER PRIMARY KEY, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id), fee_id INTEGER REFERENCES fees(id),
  name TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), due_date TEXT, automatic INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id), voided_at TEXT, voided_by INTEGER REFERENCES users(id), void_reason TEXT);
CREATE TABLE IF NOT EXISTS student_discounts (
  id INTEGER PRIMARY KEY, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id), discount_id INTEGER REFERENCES discounts(id),
  name TEXT NOT NULL, kind TEXT NOT NULL, value INTEGER NOT NULL, applies_to TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id), voided_at TEXT, voided_by INTEGER REFERENCES users(id), void_reason TEXT);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, receipt_no TEXT NOT NULL UNIQUE, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id),
  amount INTEGER NOT NULL CHECK (amount > 0), method TEXT NOT NULL, reference TEXT, official_no TEXT, paid_on TEXT NOT NULL, payer TEXT, remarks TEXT,
  balance_after INTEGER NOT NULL, created_at TEXT NOT NULL, received_by INTEGER REFERENCES users(id), voided_at TEXT, voided_by INTEGER REFERENCES users(id), void_reason TEXT);
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY, bill_no TEXT NOT NULL UNIQUE, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id),
  issued_on TEXT NOT NULL, due_date TEXT NOT NULL, amount_due INTEGER NOT NULL, balance INTEGER NOT NULL, snapshot TEXT NOT NULL, created_by INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, posted_on TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER, user_name TEXT, action TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attendance (
  enrollment_id INTEGER NOT NULL REFERENCES enrollments(id), day TEXT NOT NULL, mark TEXT NOT NULL CHECK (mark IN ('P','L','A')), note TEXT,
  section_id INTEGER, saved_by INTEGER, saved_at TEXT NOT NULL, PRIMARY KEY (enrollment_id, day));
CREATE INDEX IF NOT EXISTS ix_att_day ON attendance(section_id, day);
CREATE INDEX IF NOT EXISTS ix_enr_sy ON enrollments(sy_id, status);
CREATE INDEX IF NOT EXISTS ix_enr_sec ON enrollments(section_id);
CREATE INDEX IF NOT EXISTS ix_chg ON charges(enrollment_id);
CREATE INDEX IF NOT EXISTS ix_sd ON student_discounts(enrollment_id);
CREATE INDEX IF NOT EXISTS ix_pay ON payments(enrollment_id);
CREATE INDEX IF NOT EXISTS ix_payday ON payments(paid_on);
CREATE INDEX IF NOT EXISTS ix_ass ON assessments(class_id, term);
CREATE INDEX IF NOT EXISTS ix_stu ON students(last_name, first_name);
`;

let db; let cache = new Map();
function open() {
  db = new DatabaseSync(DB_FILE);
  cache = new Map();
  // One single file and a full disk sync on every save, so a power cut cannot lose a payment.
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');
  db.exec(SCHEMA);
  addAttendance();
  addTransmutation();
  addPurpose();
  addPartOfTuition();
  addAutoBills();
  addConduct();
  addPeriods();
}
// Version 1.8: any number of grading periods (1 to 6) with the school's own name for them, and one or three exams per period.
// The old table only allowed 3 or 4, so it is copied into a new one. Foreign keys are off only while the copy is made.
function addPeriods() {
  if (db.prepare('PRAGMA table_info(school_years)').all().some((c) => c.name === 'period_name')) return;
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n) backup('before-update');
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    tx(() => {
      db.exec(`CREATE TABLE school_years_new (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
        terms INTEGER NOT NULL DEFAULT 3 CHECK (terms BETWEEN 1 AND 6), grading TEXT NOT NULL DEFAULT 'adjusted' CHECK (grading IN ('adjusted','zero')), is_current INTEGER NOT NULL DEFAULT 0,
        term_ends TEXT, class_days INTEGER NOT NULL DEFAULT 201, att_weight INTEGER NOT NULL DEFAULT 0, late_credit INTEGER NOT NULL DEFAULT 100, own_table TEXT, use_own INTEGER NOT NULL DEFAULT 0,
        period_name TEXT NOT NULL DEFAULT 'Term', exam_style TEXT NOT NULL DEFAULT 'three' CHECK (exam_style IN ('three','one')));
        INSERT INTO school_years_new (id,name,start_date,end_date,terms,grading,is_current,term_ends,class_days,att_weight,late_credit,own_table,use_own,period_name)
          SELECT id,name,start_date,end_date,terms,grading,is_current,term_ends,class_days,att_weight,late_credit,own_table,use_own, CASE terms WHEN 4 THEN 'Quarter' ELSE 'Term' END FROM school_years;
        DROP TABLE school_years; ALTER TABLE school_years_new RENAME TO school_years;`);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('The school years could not be updated safely.');
    });
  } finally { db.exec('PRAGMA foreign_keys = ON'); cache = new Map(); }
}
// Version 1.7: conduct grades, given every term by the class adviser.
function addConduct() {
  if (db.prepare("SELECT 1 ok FROM sqlite_master WHERE type='table' AND name='conduct_marks'").get()) return;
  const inUse = db.prepare('SELECT COUNT(*) n FROM users').get().n > 0; if (inUse) backup('before-update');
  tx(() => {
    db.exec(`CREATE TABLE conduct_items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE conduct_marks (enrollment_id INTEGER NOT NULL REFERENCES enrollments(id), item_id INTEGER NOT NULL REFERENCES conduct_items(id), term INTEGER NOT NULL, mark TEXT NOT NULL, approved INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (enrollment_id, item_id, term));
      CREATE TABLE conduct_status (section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE, term INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('submitted','returned','approved')), note TEXT,
        submitted_at TEXT, submitted_by INTEGER REFERENCES users(id), decided_at TEXT, decided_by INTEGER REFERENCES users(id), PRIMARY KEY (section_id, term));`);
    ['Maka-Diyos (love of God)', 'Makatao (respect for people)', 'Makakalikasan (care for nature)', 'Makabansa (love of country)'].forEach((n, i) => run('INSERT INTO conduct_items (name,sort) VALUES (?,?)', n, i + 1));
    if (inUse) run("INSERT OR IGNORE INTO role_permissions (role,perm) VALUES ('teacher','conduct.encode')");
  });
}
// Version 1.6: bills made automatically before each due date, and whether staff have opened them yet.
function addAutoBills() {
  if (db.prepare('PRAGMA table_info(bills)').all().some((c) => c.name === 'auto')) return;
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n) backup('before-update');
  tx(() => db.exec('ALTER TABLE bills ADD COLUMN auto INTEGER NOT NULL DEFAULT 0; ALTER TABLE bills ADD COLUMN opened_at TEXT; CREATE INDEX IF NOT EXISTS ix_bills ON bills(enrollment_id, due_date);'));
}
// Version 1.5: a fee such as registration can be part of the tuition instead of an extra charge.
function addPartOfTuition() {
  if (db.prepare('PRAGMA table_info(charges)').all().some((c) => c.name === 'from_tuition')) return;
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n) backup('before-update');
  tx(() => db.exec('ALTER TABLE fees ADD COLUMN from_tuition INTEGER NOT NULL DEFAULT 0; ALTER TABLE charges ADD COLUMN from_tuition INTEGER NOT NULL DEFAULT 0;'));
}
// Version 1.4: fees paid in full upon enrollment, and what each payment was for.
function addPurpose() {
  if (db.prepare('PRAGMA table_info(payments)').all().some((c) => c.name === 'purpose')) return;
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n) backup('before-update');
  tx(() => db.exec('ALTER TABLE fees ADD COLUMN at_enrollment INTEGER NOT NULL DEFAULT 0; ALTER TABLE payments ADD COLUMN purpose TEXT; ALTER TABLE payments ADD COLUMN for_text TEXT;'));
}
// Version 1.3: the school's own transmutation table, and activity types such as Quiz or Assignment.
function addTransmutation() {
  if (db.prepare('PRAGMA table_info(school_years)').all().some((c) => c.name === 'own_table')) return;
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n) backup('before-update');
  tx(() => {
    db.exec("ALTER TABLE school_years ADD COLUMN own_table TEXT; ALTER TABLE school_years ADD COLUMN use_own INTEGER NOT NULL DEFAULT 0; ALTER TABLE assessments ADD COLUMN kind TEXT;");
    db.exec("UPDATE assessments SET kind=CASE WHEN title LIKE 'Quiz%' THEN 'Quiz' WHEN title LIKE 'Assignment%' THEN 'Assignment' WHEN title LIKE 'Seatwork%' THEN 'Seatwork' WHEN title LIKE 'Project%' THEN 'Project' WHEN part='WW' THEN 'Other written work' ELSE 'Performance' END WHERE part IN ('WW','PT')");
  });
}
// Last day of each term except the final one. Dates for June openings follow the DepEd calendar for 2026-2027; the school can change them.
function usualTermEnds(start, end, terms) {
  const Y = Number(start.slice(0, 4));
  const usual = { 2: [`${Y}-10-31`], 3: [`${Y}-09-15`, `${Y}-12-18`], 4: [`${Y}-08-20`, `${Y}-10-31`, `${Y + 1}-01-15`] }[terms];
  if (usual && /-0[5-7]-/.test(start) && usual.at(-1) < end) return usual;
  const a = Date.parse(start); const b = Date.parse(end); return Array.from({ length: terms - 1 }, (_, i) => new Date(a + ((b - a) * (i + 1)) / terms).toISOString().slice(0, 10));
}
// Brings a database from the first version up to date. Records are kept, and a backup is saved first.
let upgraded = false;
function addAttendance() {
  if (db.prepare('PRAGMA table_info(school_years)').all().some((c) => c.name === 'term_ends')) return;
  const inUse = db.prepare('SELECT COUNT(*) n FROM users').get().n > 0;
  if (inUse) backup('before-update');
  tx(() => {
    db.exec("ALTER TABLE school_years ADD COLUMN term_ends TEXT; ALTER TABLE school_years ADD COLUMN class_days INTEGER NOT NULL DEFAULT 201; ALTER TABLE school_years ADD COLUMN att_weight INTEGER NOT NULL DEFAULT 0; ALTER TABLE school_years ADD COLUMN late_credit INTEGER NOT NULL DEFAULT 100;");
    for (const y of all('SELECT * FROM school_years')) run('UPDATE school_years SET term_ends=? WHERE id=?', JSON.stringify(usualTermEnds(y.start_date, y.end_date, y.terms)), y.id);
    if (inUse) run("INSERT OR IGNORE INTO role_permissions (role,perm) VALUES ('teacher','attendance.take')");
  });
  upgraded = inUse;
}
const stmt = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
const one = (sql, ...p) => stmt(sql).get(...p);
const all = (sql, ...p) => stmt(sql).all(...p);
const run = (sql, ...p) => stmt(sql).run(...p);
const insert = (table, row) => {
  const keys = Object.keys(row);
  return Number(run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...keys.map((k) => row[k] ?? null)).lastInsertRowid);
};
const update = (table, id, row) => {
  const keys = Object.keys(row);
  return run(`UPDATE ${table} SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => row[k] ?? null), id);
};
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const now = () => { const d = new Date(); return `${today(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const peso = (c) => '₱' + (c / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function nextNo(name) {
  run('INSERT INTO counters (name,value) VALUES (?,1) ON CONFLICT(name) DO UPDATE SET value=value+1', name);
  return one('SELECT value FROM counters WHERE name=?', name).value;
}
const getSetting = (k, d = '') => one('SELECT value FROM settings WHERE key=?', k)?.value ?? d;
const setSetting = (k, v) => run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
const currentSY = () => one('SELECT * FROM school_years WHERE is_current=1');
const log = (user, action) => insert('activity', { at: now(), user_id: user?.id, user_name: user?.full_name || 'System', action });

// ---- Reading what people typed ----
const text = (v, label, { required = false, max = 200 } = {}) => {
  const s = (v === undefined || v === null ? '' : String(v)).trim();
  need(!required || s, `Please fill in "${label}".`);
  need(s.length <= max, `"${label}" is too long. Use ${max} characters or fewer.`);
  return s || null;
};
const date = (v, label, required = true) => {
  if (!v && !required) return null;
  need(/^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v)) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v, `Please choose a valid date for "${label}".`);
  return v;
};
const cents = (v, label) => {
  const s = String(v ?? '').replace(/[₱,\s]/g, '');
  need(/^\d{1,9}(\.\d{1,2})?$/.test(s), `Please type a valid amount for "${label}", for example 1500 or 1500.50.`);
  const [a, b = ''] = s.split('.');
  return Number(a) * 100 + Number(b.padEnd(2, '0'));
};
const pick = (v, list, label) => { need(list.includes(v), `Please choose "${label}".`); return v; };
const whole = (v, label, min, max) => { const n = Number(v); need(Number.isInteger(n) && n >= min && n <= max, `"${label}" must be a whole number from ${min} to ${max}.`); return n; };

function backup(tag) {
  const name = `school-${now().replace(/[: ]/g, '-')}${tag ? '-' + tag : ''}.db`;
  const file = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(file)) db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => /^school-.*\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 40))) fs.rmSync(path.join(BACKUP_DIR, f));
  return name;
}
const copyTo = (file) => db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
const listBackups = () => fs.readdirSync(BACKUP_DIR).filter((f) => /^school-.*\.db$/.test(f)).sort().reverse()
  .map((name) => ({ name, size: fs.statSync(path.join(BACKUP_DIR, name)).size, at: today(fs.statSync(path.join(BACKUP_DIR, name)).mtime) }));

function restore(file) {
  let test;
  try {
    test = new DatabaseSync(file, { readOnly: true });
    const ok = test.prepare('PRAGMA integrity_check').get().integrity_check === 'ok';
    const names = test.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    const admins = names.includes('users') ? test.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND status='active'").get().n : 0;
    if (!ok || !['students', 'enrollments', 'payments', 'settings'].every((t) => names.includes(t)) || !admins) throw new Error('bad');
  } catch { throw new AppError('This file is not a backup from this system, or it is damaged. Nothing was changed.'); }
  finally { try { test?.close(); } catch { /* not opened */ } }
  backup('before-restore');
  db.close();
  fs.copyFileSync(file, DB_FILE);
  open();
}

open();
module.exports = { usualTermEnds, wasUpgraded: () => upgraded, AppError, need, one, all, run, insert, update, tx, today, now, peso, nextNo, getSetting, setSetting, currentSY, log, text, date, cents, pick, whole,
  backup, copyTo, listBackups, restore, BACKUP_DIR, DATA_DIR, close: () => db.close() };
