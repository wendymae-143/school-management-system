'use strict';
// Accounts, passwords, sessions, and what each role is allowed to do.
const crypto = require('node:crypto');
const { one, all, run, insert, need, AppError, currentSY } = require('./core');

const ROLES = { admin: 'Admin', principal: 'Principal', registrar: 'Registrar', cashier: 'Cashier', teacher: 'Teacher', parent: 'Parent or guardian' };
const PERMS = {
  'students.view': 'View student information',
  'students.edit': 'Add and edit student information',
  'enroll.manage': 'Enroll students and confirm enrollment',
  'sections.manage': 'Create sections, assign teachers, make class lists',
  'subjects.manage': 'Set up subjects',
  'attendance.take': 'Take attendance (teachers: only the section they advise)',
  'grades.encode': 'Enter grades for the classes they teach',
  'conduct.encode': 'Enter conduct grades (teachers: only the section they advise)',
  'grades.approve': 'Check and approve grades and conduct',
  'grades.view': 'View report cards and academic reports',
  'billing.view': 'View statements of account',
  'fees.manage': 'Set up fees, discounts and payment plans',
  'charges.manage': "Add charges and discounts to a student's account",
  'payments.receive': 'Receive payments and print receipts',
  'payments.void': 'Cancel a payment that was entered by mistake',
  'bills.generate': 'Generate bills',
  'reports.finance': 'View collection and unpaid balance reports',
  'reports.view': 'View enrollment and class list reports',
  'users.manage': 'Approve sign-ups and manage user accounts',
  'settings.manage': 'Change school settings, school year and backups',
};
const DEFAULTS = {
  principal: ['students.view', 'sections.manage', 'subjects.manage', 'grades.encode', 'grades.approve', 'grades.view', 'billing.view', 'reports.finance', 'reports.view'],
  registrar: ['students.view', 'students.edit', 'enroll.manage', 'sections.manage', 'subjects.manage', 'grades.view', 'reports.view'],
  cashier: ['students.view', 'billing.view', 'fees.manage', 'charges.manage', 'payments.receive', 'bills.generate', 'reports.finance'],
  teacher: ['students.view', 'attendance.take', 'conduct.encode', 'grades.encode', 'grades.view'],
  parent: ['students.view', 'grades.view', 'billing.view'],
};
// Teachers and parents only ever see their own students, so school-wide permissions cannot be given to them.
const LIMIT = { teacher: DEFAULTS.teacher, parent: DEFAULTS.parent };
const canGive = (role, perm) => perm !== 'users.manage' && perm !== 'settings.manage' && (!LIMIT[role] || LIMIT[role].includes(perm));

function permsOf(user) {
  if (user.role === 'admin') return new Set(Object.keys(PERMS));
  return new Set(all('SELECT perm FROM role_permissions WHERE role=?', user.role).map((r) => r.perm).filter((p) => canGive(user.role, p)));
}

const hash = (password, salt) => crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
function makePassword(password) { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: hash(password, salt) }; }
function checkPassword(user, password) {
  const salt = user?.salt || '0'.repeat(32); const got = Buffer.from(hash(String(password || '').slice(0, 200), salt), 'hex');
  return Boolean(user) && crypto.timingSafeEqual(got, Buffer.from(user.hash, 'hex'));
}
function passwordRule(p, username) {
  need(typeof p === 'string' && p.length >= 8, 'The password must have at least 8 characters.');
  need(p.length <= 200, 'The password is too long.');
  need(p.toLowerCase() !== String(username || '').toLowerCase(), 'The password cannot be the same as the username.');
}
function usernameRule(u) {
  const s = String(u || '').trim();
  need(/^[A-Za-z0-9._-]{3,40}$/.test(s), 'The username must be 3 to 40 letters or numbers, with no spaces.');
  return s;
}

const HOURS = 10;
const digest = (t) => crypto.createHash('sha256').update(t).digest('hex');
function startSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  run('DELETE FROM sessions WHERE expires < ?', Date.now());
  insert('sessions', { token: digest(token), user_id: userId, expires: Date.now() + HOURS * 3600e3 });
  return token;
}
function sessionUser(token) {
  if (!token) return null;
  const u = one("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.status='active'", digest(token), Date.now());
  if (u) u.perms = permsOf(u);
  return u || null;
}
const endSession = (token) => run('DELETE FROM sessions WHERE token=?', digest(token || ''));

// Slows down password guessing: 5 wrong tries locks that username on that computer for 5 minutes.
const tries = new Map();
function checkTries(key) {
  const t = tries.get(key);
  if (t && t.n >= 5 && Date.now() - t.at < 3e5) throw new AppError('Too many wrong tries. Please wait 5 minutes, then try again.', 429);
  if (t && Date.now() - t.at >= 3e5) tries.delete(key);
}
const wrongTry = (key) => { const t = tries.get(key) || { n: 0 }; tries.set(key, { n: t.n + 1, at: Date.now() }); if (tries.size > 5000) tries.clear(); };
const goodTry = (key) => tries.delete(key);

// A teacher only sees the grade level where they are an adviser: the section they advise, plus subjects they teach in other sections of that same grade level.
// Uses "x" for sections and needs the teacher's id three times.
const TEACHER_SECTION = `(x.adviser_id=? OR (EXISTS (SELECT 1 FROM classes tc WHERE tc.section_id=x.id AND tc.teacher_id=?) AND EXISTS (SELECT 1 FROM sections adv WHERE adv.adviser_id=? AND adv.grade_level_id=x.grade_level_id AND adv.sy_id=x.sy_id)))`;
const advises = (userId, gradeId, syId) => Boolean(one('SELECT 1 ok FROM sections WHERE adviser_id=? AND grade_level_id=? AND sy_id=?', userId, gradeId, syId));
// True when the assigned person can really open the class (c = classes, x = sections). Other staff roles are not limited by grade level.
const CAN_OPEN = `(c.teacher_id IS NOT NULL AND ((SELECT role FROM users WHERE id=c.teacher_id)<>'teacher' OR EXISTS (SELECT 1 FROM sections adv WHERE adv.adviser_id=c.teacher_id AND adv.grade_level_id=x.grade_level_id AND adv.sy_id=x.sy_id)))`;

// ---- Which students can this person see? Returns SQL to add to a WHERE, using "s" for students ----
function studentScope(user) {
  if (user.role === 'parent') return { sql: 's.id IN (SELECT student_id FROM parent_students WHERE user_id=?)', args: [user.id] };
  if (user.role === 'teacher') {
    return { sql: `s.id IN (SELECT e.student_id FROM enrollments e JOIN sections x ON x.id=e.section_id WHERE e.status='enrolled' AND e.sy_id=? AND ${TEACHER_SECTION})`, args: [currentSY()?.id ?? 0, user.id, user.id, user.id] };
  }
  return { sql: '1=1', args: [] };
}
function assertStudent(user, studentId) {
  const sc = studentScope(user);
  need(one(`SELECT s.id FROM students s WHERE s.id=? AND ${sc.sql}`, Number(studentId) || 0, ...sc.args), 'You do not have access to this student.', 403);
}
// Full report cards: office staff, the parent, or the class adviser (not every subject teacher).
function assertReportCard(user, studentId) {
  if (user.role === 'teacher') {
    need(one("SELECT 1 ok FROM enrollments e JOIN sections x ON x.id=e.section_id WHERE e.student_id=? AND e.status='enrolled' AND x.adviser_id=? AND e.sy_id=?", studentId, user.id, currentSY()?.id ?? 0),
      'Only the class adviser can open the full report card of this student.', 403);
  } else assertStudent(user, studentId);
}

module.exports = { TEACHER_SECTION, CAN_OPEN, advises, ROLES, PERMS, DEFAULTS, canGive, permsOf, makePassword, checkPassword, passwordRule, usernameRule, startSession, sessionUser, endSession, checkTries, wrongTry, goodTry,
  studentScope, assertStudent, assertReportCard, HOURS };
