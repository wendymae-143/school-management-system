'use strict';
const os = require('node:os');
const C = require('./core');
const A = require('./access');
const G = require('./grading');
const { account, olderBalance, coversText } = require('./billing');
const T = require('./attendance');
const U = require('./updates');
const { need, one, all, run, insert, update, today, now, peso, text, date, cents, pick, whole, log, currentSY } = C;

const api = {};
// perm: 'public' = anyone, null = any logged-in user, text = that permission, list = any one of them
const def = (name, perm, fn) => { api[name] = { perm, fn }; };
const has = (u, p) => u.perms.has(p);
const sy = (id) => { const y = id ? one('SELECT * FROM school_years WHERE id=?', Number(id)) : currentSY(); need(y, 'Please set the current school year first.'); return y; };
const NAME = "s.last_name || ', ' || s.first_name || COALESCE(' ' || NULLIF(s.suffix,''),'') || COALESCE(' ' || substr(NULLIF(s.middle_name,''),1,1) || '.','')";
const BYNAME = 's.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE';
const get = (table, id, what) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, Number(id) || 0); need(r, `${what} was not found. It may have been removed.`, 404); return r; };
const per = (y) => y?.period_name || currentSY()?.period_name || 'Term'; // what this school calls a grading period
const SYSTEMS = { trimester: [3, 'Term', 'three'], quarterly: [4, 'Quarter', 'one'], semester: [2, 'Semester', 'one'] };
const bool = (v) => (v === true || v === 1 || v === '1' || v === 'on' ? 1 : 0);

// ===== School page, setup, log in, sign up =====
const PUBLIC_KEYS = ['school_name', 'tagline', 'about', 'address', 'phone', 'email', 'office_hours', 'logo', 'photo', 'color', 'enroll_steps', 'requirements', 'enrollment_open', 'school_id', 'principal_name'];
const school = () => Object.fromEntries(PUBLIC_KEYS.map((k) => [k, C.getSetting(k)]));
const isSetUp = () => Boolean(one("SELECT 1 ok FROM users WHERE role='admin'"));

const me = (user) => ({ id: user.id, full_name: user.full_name, role: user.role, must_change: user.must_change, perms: [...user.perms],
  teaches: Boolean(one('SELECT 1 ok FROM sections x LEFT JOIN classes c ON c.section_id=x.id WHERE x.adviser_id=? OR c.teacher_id=?', user.id, user.id)),
  advises: all('SELECT x.id, x.name, g.name grade FROM sections x JOIN grade_levels g ON g.id=x.grade_level_id JOIN school_years y ON y.id=x.sy_id WHERE y.is_current=1 AND x.adviser_id=? ORDER BY g.sort, x.name', user.id) });
// A small check on every page, so that a change of role, adviser, school year or grading period reaches everyone right away
def('app.now', null, ({ user }) => ({ user: me(user), sy: currentSY(), today: today(), practice: C.getSetting('practice') === '1' }));
def('app.start', 'public', ({ user }) => ({
  ready: isSetUp(), school: { ...school(), sy_name: currentSY()?.name || '' }, roles: A.ROLES, practice: C.getSetting('practice') === '1', today: today(),
  user: user && me(user),
  school_years: user ? all('SELECT * FROM school_years ORDER BY name DESC') : [], sy: user ? currentSY() : null,
  grades: all('SELECT id,name,grading FROM grade_levels ORDER BY sort'),
  marks: G.MARKS,
}));
def('app.landing', 'public', () => ({ announcements: all('SELECT id,title,body,posted_on FROM announcements ORDER BY posted_on DESC, id DESC LIMIT 6') }));

def('app.setup', 'public', ({ local, ctx }, a) => {
  need(!isSetUp(), 'This system is already set up. Please log in.');
  need(local, 'For safety, the first setup must be done on the computer where the system is installed.', 403);
  const name = text(a.school_name, 'School name', { required: true, max: 90 });
  const full = text(a.full_name, 'Your full name', { required: true, max: 80 });
  const username = A.usernameRule(a.username); A.passwordRule(a.password, username);
  need(a.password === a.password2, 'The two passwords are not the same. Please type them again.');
  const y = whole(a.start_year, 'School year', 2020, 2100);
  const how = a.system ? SYSTEMS[pick(a.system, Object.keys(SYSTEMS), 'Grading periods')] : null; require('./starter').starter({ name, y, ...(how ? { terms: how[0], period_name: how[1], exam_style: how[2] } : {}) });
  const id = insert('users', { full_name: full, username, role: 'admin', status: 'active', ...A.makePassword(a.password), created_at: now() });
  if (bool(a.sample)) require('./sample').load(id);
  log({ id, full_name: full }, 'Set up the system');
  ctx.login = id;
  return { ok: true };
});

def('auth.login', 'public', ({ ip, ctx }, a) => {
  const username = String(a.username || '').trim().slice(0, 60); const key = ip + '|' + username.toLowerCase();
  A.checkTries(key);
  const u = one('SELECT * FROM users WHERE username=?', username);
  if (!A.checkPassword(u, a.password)) { A.wrongTry(key); need(false, 'The username or password is not correct. Please check and try again.', 401); }
  need(u.status !== 'pending', 'Your account is still waiting for the Admin to approve it. Please try again later or ask the school office.', 403);
  need(u.status === 'active', 'This account is turned off. Please ask the school Admin.', 403);
  A.goodTry(key); ctx.login = u.id;
  run('UPDATE users SET last_login=? WHERE id=?', now(), u.id);
  return { ok: true };
});
def('auth.logout', 'public', ({ ctx }) => { ctx.logout = true; return { ok: true }; });
def('auth.signup', 'public', ({ ip }, a) => {
  need(isSetUp(), 'The system is not set up yet.');
  A.checkTries('signup|' + ip);
  const role = pick(a.role, Object.keys(A.ROLES).filter((r) => r !== 'admin'), 'I am a');
  const username = A.usernameRule(a.username); A.passwordRule(a.password, username);
  need(a.password === a.password2, 'The two passwords are not the same. Please type them again.');
  need(!one('SELECT 1 ok FROM users WHERE username=?', username), 'That username is already taken. Please choose another one.');
  need(one("SELECT COUNT(*) n FROM users WHERE status='pending'").n < 200, 'There are too many sign-ups waiting. Please ask the school office.');
  insert('users', { full_name: text(a.full_name, 'Full name', { required: true, max: 80 }), username, role, status: 'pending', phone: text(a.phone, 'Mobile number', { required: true, max: 30 }),
    email: text(a.email, 'Email', { max: 100 }), note: text(a.note, 'Note', { max: 400 }), ...A.makePassword(a.password), created_at: now() });
  return { ok: true };
});
def('auth.password', null, ({ user, token }, a) => {
  need(A.checkPassword(user, a.current), 'Your current password is not correct.');
  A.passwordRule(a.password, user.username);
  need(a.password === a.password2, 'The two new passwords are not the same. Please type them again.');
  need(a.password !== a.current, 'Please choose a password that is different from the current one.');
  update('users', user.id, { ...A.makePassword(a.password), must_change: 0 });
  run('DELETE FROM sessions WHERE user_id=? AND token<>?', user.id, require('node:crypto').createHash('sha256').update(token).digest('hex'));
  log(user, 'Changed own password');
  return { ok: true };
});

// ===== Home page: what needs attention =====
def('home', null, ({ user }) => {
  const y = currentSY(); const out = { tasks: [], stats: {} };
  const count = (sql, ...p) => one(sql, ...p).n;
  const task = (n, one_, many, link, button) => { if (n) out.tasks.push({ n, text: n === 1 ? one_ : many, link, button }); };
  if (has(user, 'users.manage')) task(count("SELECT COUNT(*) n FROM users WHERE status='pending'"), 'person signed up and is waiting for your approval', 'people signed up and are waiting for your approval', '#/users', 'Review sign-ups');
  if (!y) return out;
  if (has(user, 'enroll.manage')) {
    task(count("SELECT COUNT(*) n FROM enrollments WHERE sy_id=? AND status='pending'", y.id), 'student is waiting for enrollment confirmation', 'students are waiting for enrollment confirmation', '#/enrollment', 'Confirm enrollment');
    task(count("SELECT COUNT(*) n FROM enrollments WHERE sy_id=? AND status='enrolled' AND section_id IS NULL", y.id), 'enrolled student has no section yet', 'enrolled students have no section yet', '#/enrollment/nosection', 'Assign sections');
  }
  if (has(user, 'sections.manage')) task(count('SELECT COUNT(*) n FROM classes c JOIN sections x ON x.id=c.section_id JOIN subjects j ON j.id=c.subject_id WHERE x.sy_id=? AND j.active=1 AND NOT ' + A.CAN_OPEN, y.id), 'subject has no teacher who can open it', 'subjects have no teacher who can open them', '#/sections', 'Assign teachers');
  if (has(user, 'grades.approve')) task(count("SELECT COUNT(*) n FROM submissions b JOIN classes c ON c.id=b.class_id JOIN sections x ON x.id=c.section_id WHERE b.status='submitted' AND x.sy_id=?", y.id) + count("SELECT COUNT(*) n FROM conduct_status b JOIN sections x ON x.id=b.section_id WHERE b.status='submitted' AND x.sy_id=?", y.id), 'class has grades waiting for your approval', 'classes have grades waiting for your approval', '#/approve', 'Check grades');
  if (has(user, 'conduct.encode') && user.role === 'teacher') task(count("SELECT COUNT(*) n FROM conduct_status b JOIN sections x ON x.id=b.section_id WHERE b.status='returned' AND x.sy_id=? AND x.adviser_id=?", y.id, user.id), 'conduct record was returned to you for correction', 'conduct records were returned to you for correction', '#/conduct', 'Open conduct');
  if (has(user, 'grades.encode')) task(count("SELECT COUNT(*) n FROM submissions b JOIN classes c ON c.id=b.class_id JOIN sections x ON x.id=c.section_id WHERE b.status='returned' AND x.sy_id=? AND c.teacher_id=? AND " + A.CAN_OPEN, y.id, user.id), 'class was returned to you for correction', 'classes were returned to you for correction', '#/classes', 'See my classes');
  if (['admin', 'principal', 'registrar'].includes(user.role)) {
    out.byGrade = all(`SELECT g.name, COUNT(e.id) n, SUM(CASE WHEN s.sex='M' THEN 1 ELSE 0 END) boys, SUM(CASE WHEN s.sex='F' THEN 1 ELSE 0 END) girls FROM grade_levels g
      LEFT JOIN enrollments e ON e.grade_level_id=g.id AND e.sy_id=? AND e.status='enrolled' LEFT JOIN students s ON s.id=e.student_id GROUP BY g.id ORDER BY g.sort`, y.id);
    out.stats.enrolled = out.byGrade.reduce((t, r) => t + r.n, 0);
  }
  if (has(user, 'reports.finance')) {
    out.stats.collected_today = one('SELECT COALESCE(SUM(amount),0) n FROM payments WHERE paid_on=? AND voided_at IS NULL', today()).n;
    out.stats.collected_month = one('SELECT COALESCE(SUM(amount),0) n FROM payments WHERE substr(paid_on,1,7)=? AND voided_at IS NULL', today().slice(0, 7)).n;
    const accts = all("SELECT id FROM enrollments WHERE sy_id=? AND status<>'cancelled'", y.id).map((e) => account(e.id));
    out.stats.unpaid = accts.reduce((t, x) => t + Math.max(0, x.balance), 0);
    out.stats.overdue = accts.reduce((t, x) => t + x.overdue, 0);
    out.stats.overdue_students = accts.filter((x) => x.overdue > 0).length;
  }
  if (has(user, 'bills.generate')) task(count('SELECT COUNT(*) n FROM bills WHERE auto=1 AND opened_at IS NULL AND due_date>=?', today()), 'new bill is ready to print', 'new bills are ready to print', '#/bills', 'Print bills');
  if (user.role === 'parent') {
    out.children = all(`SELECT s.id, ${NAME} name FROM students s JOIN parent_students p ON p.student_id=s.id WHERE p.user_id=? ORDER BY ${BYNAME}`, user.id).map((s) => {
      const e = one("SELECT e.id,e.status,g.name grade,x.name section FROM enrollments e JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id WHERE e.student_id=? AND e.sy_id=? AND e.status<>'cancelled'", s.id, y.id);
      const ac = e && has(user, 'billing.view') ? account(e.id) : null;
      return { ...s, enrollment: e, due_now: ac?.due_now, balance: ac?.balance, next_due: ac?.next_due, attendance: e?.status === 'enrolled' && has(user, 'grades.view') ? T.count(e.id, y.start_date, y.end_date) : null };
    });
  }
  if (has(user, 'settings.manage')) out.last_backup = C.listBackups()[0]?.at || null;
  return out;
});

// ===== Students =====
const STUDENT_FIELDS = [['last_name', 'Last name', true, 60], ['first_name', 'First name', true, 60], ['middle_name', 'Middle name', false, 60], ['suffix', 'Suffix', false, 10], ['birthplace', 'Place of birth', false, 120],
  ['address', 'Home address', true, 250], ['previous_school', 'Previous school', false, 150], ['medical_notes', 'Health notes', false, 500], ['mother_name', "Mother's name", false, 100], ['mother_phone', "Mother's mobile number", false, 30],
  ['father_name', "Father's name", false, 100], ['father_phone', "Father's mobile number", false, 30], ['guardian_name', 'Guardian or contact person', true, 100], ['guardian_relation', 'Relationship to student', false, 40],
  ['guardian_phone', 'Contact number', true, 30], ['guardian_email', 'Email', false, 100]];
function readStudent(a, id = 0) {
  const r = Object.fromEntries(STUDENT_FIELDS.map(([k, l, required, max]) => [k, text(a[k], l, { required, max })]));
  r.sex = pick(a.sex, ['M', 'F'], 'Sex'); r.birthdate = date(a.birthdate, 'Date of birth'); need(r.birthdate < today(), 'The date of birth must be before today.');
  r.lrn = text(a.lrn, 'LRN', { max: 12 });
  if (r.lrn) { need(/^\d{12}$/.test(r.lrn), 'The LRN must have exactly 12 digits. Leave it blank if the student has none yet.'); need(!one('SELECT 1 ok FROM students WHERE lrn=? AND id<>?', r.lrn, id), 'Another student already has this LRN.'); }
  if (!id && !bool(a.allow_same_name)) need(!one('SELECT 1 ok FROM students WHERE last_name=? COLLATE NOCASE AND first_name=? COLLATE NOCASE AND birthdate=?', r.last_name, r.first_name, r.birthdate), 'A student with the same name and date of birth is already on record. Please search for that student and enroll them as an existing student.');
  return r;
}
const LATEST = `(SELECT id FROM enrollments WHERE student_id=s.id AND status<>'cancelled' ORDER BY (sy_id=?) DESC, sy_id DESC LIMIT 1)`;
def('students.list', 'students.view', ({ user }, a) => {
  const y = currentSY(); const sc = A.studentScope(user); const where = [sc.sql]; const args = [...sc.args];
  const q = String(a.q || '').trim();
  for (const w of q.split(/[\s,]+/).filter(Boolean).slice(0, 5)) { where.push("(s.last_name LIKE ? OR s.first_name LIKE ? OR s.middle_name LIKE ? OR s.student_no LIKE ? OR s.lrn LIKE ?)"); args.push(...Array(5).fill('%' + w.replace(/[%_]/g, '') + '%')); }
  if (a.grade) { where.push('e.grade_level_id=? AND e.sy_id=?'); args.push(Number(a.grade), y?.id ?? 0); }
  if (a.status === 'enrolled') { where.push("e.status='enrolled' AND e.sy_id=?"); args.push(y?.id ?? 0); }
  if (a.status === 'none') { where.push('(e.id IS NULL OR e.sy_id<>?)'); args.push(y?.id ?? 0); }
  const from = `FROM students s LEFT JOIN enrollments e ON e.id=${LATEST} LEFT JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id LEFT JOIN school_years sy ON sy.id=e.sy_id WHERE ${where.join(' AND ')}`;
  const page = Math.max(0, Number(a.page) || 0); const size = 30;
  return { total: one(`SELECT COUNT(*) n ${from}`, y?.id ?? 0, ...args).n, size,
    rows: all(`SELECT s.id, s.student_no, s.lrn, s.sex, ${NAME} name, e.id enrollment_id, e.status, e.sy_id=? this_year, sy.name sy, g.name grade, x.name section ${from} ORDER BY ${BYNAME} LIMIT ${size} OFFSET ?`, y?.id ?? 0, y?.id ?? 0, ...args, page * size) };
});
def('students.get', 'students.view', ({ user }, a) => {
  A.assertStudent(user, a.id);
  const s = one(`SELECT s.*, ${NAME} name FROM students s WHERE s.id=?`, a.id);
  s.enrollments = all(`SELECT e.id, e.status, e.type, e.sy_id, e.requirements, e.remarks, e.grade_level_id, e.section_id, e.confirmed_at, sy.name sy, sy.is_current, g.name grade, x.name section, u.full_name adviser
    FROM enrollments e JOIN school_years sy ON sy.id=e.sy_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id LEFT JOIN users u ON u.id=x.adviser_id WHERE e.student_id=? ORDER BY sy.name DESC`, s.id);
  if (!has(user, 'grades.view') && !has(user, 'students.edit')) { delete s.medical_notes; s.no_health = true; } // health notes are not for the cashier
  s.can_report = has(user, 'grades.view');
  if (s.can_report && user.role === 'teacher') { try { A.assertReportCard(user, s.id); } catch { s.can_report = false; } }
  if (has(user, 'users.manage')) s.parents = all('SELECT u.id,u.full_name,u.username FROM parent_students p JOIN users u ON u.id=p.user_id WHERE p.student_id=?', s.id);
  return s;
});
def('students.update', 'students.edit', ({ user }, a) => {
  const s = get('students', a.id, 'The student');
  update('students', s.id, readStudent(a, s.id)); log(user, `Updated information of ${s.last_name}, ${s.first_name}`);
  return { ok: true };
});

// ===== Enrollment =====
const TYPES = ['New student', 'Old student', 'Transferee', 'Returning student'];
function addAutomaticFees(enrollmentId, y, gradeId, user) {
  for (const f of all('SELECT * FROM fees WHERE sy_id=? AND active=1 AND automatic=1 AND amount>0 AND (grade_level_id IS NULL OR grade_level_id=?) ORDER BY id', y, gradeId)) {
    if (one('SELECT 1 ok FROM charges WHERE enrollment_id=? AND fee_id=? AND voided_at IS NULL', enrollmentId, f.id)) continue;
    insert('charges', { enrollment_id: enrollmentId, fee_id: f.id, name: f.name, category: f.category, amount: f.amount, automatic: 1, due_date: f.at_enrollment ? today() : null, from_tuition: f.from_tuition, created_at: now(), created_by: user?.id });
  }
}
const readPlan = (id, y) => { if (!id) return null; const p = one('SELECT id FROM plans WHERE id=? AND sy_id=? AND active=1', Number(id), y); need(p, 'Please choose a payment plan.'); return p.id; };
def('enroll.options', ['enroll.manage', 'charges.manage'], () => { const y = sy(); return {
  plans: all('SELECT id,name FROM plans WHERE sy_id=? AND active=1 ORDER BY id', y.id), types: TYPES, requirements: C.getSetting('requirements').split('\n').map((x) => x.trim()).filter(Boolean),
  fees: all('SELECT name,category,amount,grade_level_id,at_enrollment,from_tuition,1 automatic,1 active FROM fees WHERE sy_id=? AND active=1 AND automatic=1 ORDER BY id', y.id) }; });
def('enroll.lookup', 'enroll.manage', (_, a) => {
  const words = String(a.q || '').trim().split(/[\s,]+/).filter(Boolean).slice(0, 5); if (!words.length) return []; const y = sy();
  return all(`SELECT s.id, s.student_no, s.lrn, s.birthdate, ${NAME} name, g.name last_grade, g.sort last_sort, sy.name last_sy, (SELECT status FROM enrollments z WHERE z.student_id=s.id AND z.sy_id=? AND z.status<>'cancelled') this_year
    FROM students s LEFT JOIN enrollments e ON e.id=${LATEST} LEFT JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN school_years sy ON sy.id=e.sy_id
    WHERE ${words.map(() => '(s.last_name LIKE ? OR s.first_name LIKE ? OR s.student_no LIKE ? OR s.lrn LIKE ?)').join(' AND ')} ORDER BY ${BYNAME} LIMIT 12`, y.id, y.id, ...words.flatMap((w) => Array(4).fill('%' + w.replace(/[%_]/g, '') + '%')));
});
def('enroll.create', 'enroll.manage', ({ user }, a) => {
  const y = sy(); let s;
  const g = get('grade_levels', a.grade_level_id, 'The grade level'); const plan = readPlan(a.plan_id, y.id); const type = pick(a.type, TYPES, 'Type of student');
  if (a.student_id) s = get('students', a.student_id, 'The student');
  else {
    need(has(user, 'students.edit'), 'You do not have permission to add new students.', 403);
    const r = readStudent(a.student || {}); const n = C.nextNo('student-' + y.start_date.slice(0, 4));
    s = { ...r, id: insert('students', { ...r, student_no: `${y.start_date.slice(0, 4)}-${String(n).padStart(4, '0')}`, created_at: now() }) };
  }
  const old = one('SELECT * FROM enrollments WHERE student_id=? AND sy_id=?', s.id, y.id);
  need(!old || old.status === 'cancelled', 'This student already has an enrollment for this school year.');
  const row = { student_id: s.id, sy_id: y.id, grade_level_id: g.id, section_id: null, plan_id: plan, type, status: 'pending', requirements: JSON.stringify((a.requirements || []).map(String).slice(0, 30)), created_at: now(), created_by: user.id, confirmed_at: null, confirmed_by: null };
  let id; if (old) { update('enrollments', old.id, row); id = old.id; } else id = insert('enrollments', row);
  addAutomaticFees(id, y.id, g.id, user);
  log(user, `Recorded enrollment of ${s.last_name}, ${s.first_name} for ${g.name}`);
  return { id, student_id: s.id };
});
def('enroll.list', ['enroll.manage', 'sections.manage'], (_, a) => {
  const y = sy(); const w = { pending: "e.status='pending'", nosection: "e.status='enrolled' AND e.section_id IS NULL", enrolled: "e.status='enrolled'" }[a.view] || "e.status='pending'";
  const needPay = C.getSetting('pay_before_confirm') === '1';
  return { need_payment: needPay, required: C.getSetting('requirements').split('\n').map((x) => x.trim()).filter(Boolean),
    rows: all(`SELECT e.id, e.student_id, e.type, e.status, e.requirements, e.created_at, e.grade_level_id, s.student_no, s.sex, ${NAME} name, g.name grade, x.name section,
    (SELECT COALESCE(SUM(amount),0) FROM payments p WHERE p.enrollment_id=e.id AND p.voided_at IS NULL) paid FROM enrollments e JOIN students s ON s.id=e.student_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id
    WHERE e.sy_id=? AND ${w} ORDER BY g.sort, ${BYNAME}`, y.id) };
});
def('enroll.confirm', 'enroll.manage', ({ user }, a) => {
  let n = 0;
  for (const id of a.ids || []) {
    const e = get('enrollments', id, 'The enrollment'); if (e.status !== 'pending') continue; const s = get('students', e.student_id, 'The student');
    if (C.getSetting('pay_before_confirm') === '1') need(one('SELECT 1 ok FROM payments WHERE enrollment_id=? AND voided_at IS NULL', e.id), `${s.first_name} ${s.last_name} has no payment yet. The school settings require a first payment before confirming.`);
    update('enrollments', e.id, { status: 'enrolled', confirmed_at: now(), confirmed_by: user.id }); n++;
    log(user, `Confirmed enrollment of ${s.last_name}, ${s.first_name}`);
  }
  need(n, 'Please select at least one student.'); return { n };
});
def('enroll.update', 'enroll.manage', ({ user }, a) => {
  const e = get('enrollments', a.id, 'The enrollment'); const row = {};
  if (a.requirements) row.requirements = JSON.stringify(a.requirements.map(String).slice(0, 30));
  if (a.type) row.type = pick(a.type, TYPES, 'Type of student');
  if (a.grade_level_id && Number(a.grade_level_id) !== e.grade_level_id) {
    need(e.status === 'pending', 'The grade level can only be changed before the enrollment is confirmed.');
    const g = get('grade_levels', a.grade_level_id, 'The grade level'); row.grade_level_id = g.id;
    run("UPDATE charges SET voided_at=?, voided_by=?, void_reason='Grade level changed' WHERE enrollment_id=? AND automatic=1 AND voided_at IS NULL", now(), user.id, e.id);
    addAutomaticFees(e.id, e.sy_id, g.id, user);
  }
  update('enrollments', e.id, row); return { ok: true };
});
def('enroll.assign', ['enroll.manage', 'sections.manage'], ({ user }, a) => {
  const x = a.section_id ? get('sections', a.section_id, 'The section') : null; need((a.ids || []).length, 'Please select at least one student.');
  for (const id of a.ids) {
    const e = get('enrollments', id, 'The enrollment'); need(e.status === 'enrolled', 'Only students with confirmed enrollment can be placed in a section.');
    need(!x || (x.grade_level_id === e.grade_level_id && x.sy_id === e.sy_id), 'The section must be in the same grade level as the student.');
    update('enrollments', e.id, { section_id: x?.id ?? null });
  }
  if (x) { const n = one("SELECT COUNT(*) n FROM enrollments WHERE section_id=? AND status='enrolled'", x.id).n; need(n <= x.capacity, `Section ${x.name} can only hold ${x.capacity} students. This would make it ${n}. Choose fewer students or raise the limit in the section details.`); }
  log(user, x ? `Placed ${a.ids.length} student(s) in section ${x.name}` : `Removed ${a.ids.length} student(s) from their section`);
  return { n: a.ids.length };
});
def('enroll.stop', 'enroll.manage', ({ user }, a) => {
  const e = get('enrollments', a.id, 'The enrollment'); const s = get('students', e.student_id, 'The student'); const why = text(a.reason, 'Reason', { required: true, max: 300 });
  if (e.status === 'pending') {
    need(!one('SELECT 1 ok FROM payments WHERE enrollment_id=? AND voided_at IS NULL', e.id), 'This student already has a payment. Ask the Admin to cancel the payment first.');
    run('UPDATE charges SET voided_at=?, voided_by=?, void_reason=? WHERE enrollment_id=? AND voided_at IS NULL', now(), user.id, 'Enrollment cancelled', e.id);
    run('UPDATE student_discounts SET voided_at=?, voided_by=?, void_reason=? WHERE enrollment_id=? AND voided_at IS NULL', now(), user.id, 'Enrollment cancelled', e.id);
    update('enrollments', e.id, { status: 'cancelled', remarks: why });
  } else { need(e.status === 'enrolled', 'This enrollment is already closed.'); update('enrollments', e.id, { status: 'withdrawn', remarks: why }); }
  log(user, `${e.status === 'pending' ? 'Cancelled enrollment of' : 'Marked as withdrawn:'} ${s.last_name}, ${s.first_name}. Reason: ${why}`);
  return { ok: true };
});

// ===== Subjects, sections and classes =====
const syncClasses = () => run(`INSERT OR IGNORE INTO classes (section_id, subject_id) SELECT x.id, j.id FROM sections x JOIN subjects j ON j.grade_level_id=x.grade_level_id AND j.active=1 JOIN school_years y ON y.id=x.sy_id AND y.is_current=1`);
def('subjects.list', ['subjects.manage', 'sections.manage'], () => all('SELECT j.*, g.name grade, g.grading FROM subjects j JOIN grade_levels g ON g.id=j.grade_level_id ORDER BY g.sort, j.active DESC, j.sort, j.id'));
def('subjects.save', 'subjects.manage', ({ user }, a) => {
  const old = a.id ? get('subjects', a.id, 'The subject') : null; const g = get('grade_levels', old?.grade_level_id ?? a.grade_level_id, 'The grade level');
  const r = { name: text(a.name, 'Subject name', { required: true, max: 80 }), active: a.active === undefined ? 1 : bool(a.active) };
  if (g.grading === 'number') {
    r.by_domain = bool(a.by_domain);
    [r.ww, r.pt, r.ex] = r.by_domain ? [20, 50, 30] : [whole(a.ww, 'Written work', 0, 100), whole(a.pt, 'Performance tasks', 0, 100), whole(a.ex, 'Examinations', 0, 100)];
    need(r.ww + r.pt + r.ex === 100, `The three weights must add up to 100%. They now add up to ${r.ww + r.pt + r.ex}%.`);
    if (old && ['ww', 'pt', 'ex', 'by_domain'].some((k) => old[k] !== r[k])) need(!one("SELECT 1 ok FROM submissions b JOIN classes c ON c.id=b.class_id JOIN sections x ON x.id=c.section_id JOIN school_years y ON y.id=x.sy_id WHERE c.subject_id=? AND y.is_current=1 AND b.status IN ('submitted','approved')", old.id),
      'The weights cannot be changed because grades for this subject were already sent or approved this school year.');
  }
  need(!one('SELECT 1 ok FROM subjects WHERE grade_level_id=? AND name=? AND id<>?', g.id, r.name, old?.id ?? 0), `${g.name} already has a subject called ${r.name}.`);
  if (old) update('subjects', old.id, r); else insert('subjects', { ...r, grade_level_id: g.id, sort: one('SELECT COALESCE(MAX(sort),0)+1 n FROM subjects WHERE grade_level_id=?', g.id).n });
  syncClasses(); log(user, `Saved subject ${r.name} (${g.name})`); return { ok: true };
});
def('sections.list', ['sections.manage', 'enroll.manage', 'reports.view', 'bills.generate'], () => all(`SELECT x.*, g.name grade, u.full_name adviser, (SELECT COUNT(*) FROM enrollments e WHERE e.section_id=x.id AND e.status='enrolled') students,
  (SELECT COUNT(*) FROM classes c JOIN subjects j ON j.id=c.subject_id WHERE c.section_id=x.id AND NOT ${A.CAN_OPEN} AND j.active=1) no_teacher
  FROM sections x JOIN grade_levels g ON g.id=x.grade_level_id LEFT JOIN users u ON u.id=x.adviser_id WHERE x.sy_id=? ORDER BY g.sort, x.name`, sy().id));
def('sections.teachers', 'sections.manage', () => all("SELECT id, full_name, role FROM users WHERE status='active' AND role IN ('teacher','principal','admin','registrar') ORDER BY role='teacher' DESC, full_name").map((u) => ({ ...u, advises: all('SELECT DISTINCT grade_level_id g FROM sections WHERE adviser_id=? AND sy_id=?', u.id, sy().id).map((r) => r.g) })));
def('sections.save', 'sections.manage', ({ user }, a) => {
  const old = a.id ? get('sections', a.id, 'The section') : null; const y = sy(old?.sy_id); const g = get('grade_levels', old?.grade_level_id ?? a.grade_level_id, 'The grade level');
  const r = { name: text(a.name, 'Section name', { required: true, max: 40 }), room: text(a.room, 'Room', { max: 40 }), capacity: whole(a.capacity, 'Most students allowed', 1, 100), adviser_id: a.adviser_id ? get('users', a.adviser_id, 'The adviser').id : null };
  need(!one('SELECT 1 ok FROM sections WHERE sy_id=? AND grade_level_id=? AND name=? AND id<>?', y.id, g.id, r.name, old?.id ?? 0), `${g.name} already has a section called ${r.name}.`);
  const id = old ? (update('sections', old.id, r), old.id) : insert('sections', { ...r, sy_id: y.id, grade_level_id: g.id });
  syncClasses();
  if (!old && r.adviser_id && bool(a.teach_all)) run('UPDATE classes SET teacher_id=? WHERE section_id=? AND teacher_id IS NULL', r.adviser_id, id);
  log(user, `Saved section ${g.name} - ${r.name}`); return { id };
});
def('sections.remove', 'sections.manage', ({ user }, a) => {
  const x = get('sections', a.id, 'The section'); need(!one('SELECT 1 ok FROM enrollments WHERE section_id=?', x.id), 'This section still has students. Move them to another section first.');
  need(!one('SELECT 1 ok FROM assessments q JOIN classes c ON c.id=q.class_id WHERE c.section_id=?', x.id), 'This section already has grade records, so it cannot be removed.');
  run('DELETE FROM sections WHERE id=?', x.id); log(user, `Removed section ${x.name}`); return { ok: true };
});
function assertSection(user, id) {
  const x = one('SELECT x.*, g.name grade, g.grading, u.full_name adviser, y.name sy, y.terms FROM sections x JOIN grade_levels g ON g.id=x.grade_level_id JOIN school_years y ON y.id=x.sy_id LEFT JOIN users u ON u.id=x.adviser_id WHERE x.id=?', Number(id) || 0);
  need(x, 'The section was not found.', 404);
  if (!['sections.manage', 'enroll.manage', 'reports.view'].some((p) => has(user, p))) need(user.role === 'teacher' && one(`SELECT 1 ok FROM sections x WHERE x.id=? AND ${A.TEACHER_SECTION}`, x.id, user.id, user.id, user.id), 'You can only open the grade level where you are the adviser.', 403);
  return x;
}
const roster = (sectionId) => all(`SELECT e.id enrollment_id, s.id student_id, s.student_no, s.lrn, s.sex, s.birthdate, ${NAME} name, s.guardian_name, s.guardian_phone FROM enrollments e JOIN students s ON s.id=e.student_id WHERE e.section_id=? AND e.status='enrolled' ORDER BY s.sex='F', ${BYNAME}`, sectionId);
def('sections.get', 'students.view', ({ user }, a) => {
  need(user.role !== 'parent', 'This page is for school staff.', 403);
  const x = assertSection(user, a.id);
  x.students = roster(x.id);
  x.classes = all('SELECT c.id, c.teacher_id, c.schedule, j.name subject, u.full_name teacher, ' + A.CAN_OPEN + ' can_open FROM classes c JOIN sections x ON x.id=c.section_id JOIN subjects j ON j.id=c.subject_id LEFT JOIN users u ON u.id=c.teacher_id WHERE c.section_id=? AND j.active=1 ORDER BY j.sort', x.id);
  return x;
});
def('classes.save', 'sections.manage', ({ user }, a) => {
  const c = get('classes', a.id, 'The class'); const x = get('sections', c.section_id, 'The section'); const t = a.teacher_id ? get('users', a.teacher_id, 'The teacher') : null;
  need(!t || t.role !== 'teacher' || A.advises(t.id, x.grade_level_id, x.sy_id), `${t?.full_name} is not an adviser in this grade level, so they could not open this class. Choose an adviser from this grade level.`);
  update('classes', c.id, { teacher_id: t?.id ?? null, schedule: text(a.schedule, 'Schedule', { max: 100 }) }); log(user, 'Updated a class teacher or schedule'); return { ok: true };
});

// ===== Entering and approving grades =====
const CLASS = `SELECT c.*, j.name subject, j.ww, j.pt, j.ex, j.by_domain, x.name section, x.adviser_id, x.sy_id, x.grade_level_id, g.name grade, g.grading, u.full_name teacher, y.terms, CASE WHEN y.use_own=1 THEN y.own_table ELSE y.grading END method, y.use_own, y.name sy, y.start_date, y.end_date, y.term_ends, y.att_weight, y.late_credit, y.period_name, y.exam_style
  FROM classes c JOIN subjects j ON j.id=c.subject_id JOIN sections x ON x.id=c.section_id JOIN grade_levels g ON g.id=x.grade_level_id JOIN school_years y ON y.id=x.sy_id LEFT JOIN users u ON u.id=c.teacher_id`;
function openClass(user, id, edit) {
  const c = one(CLASS + ' WHERE c.id=?', Number(id) || 0); need(c, 'The class was not found.', 404);
  const mine = has(user, 'grades.encode') && ((c.teacher_id === user.id && (user.role !== 'teacher' || A.advises(user.id, c.grade_level_id, c.sy_id))) || user.role === 'admin');
  need(mine || (!edit && has(user, 'grades.approve')), user.role === 'teacher' ? 'You can only open your classes in the grade level where you are the adviser.' : 'You can only open the classes you teach.', 403);
  c.can_edit = mine; return c;
}
const sub = (classId, term) => one('SELECT * FROM submissions WHERE class_id=? AND term=?', classId, term);
const editable = (s) => !s || s.status === 'returned';
const termOf = (c, t) => whole(t, 'Grading period', 1, c.terms);
def('classes.mine', 'grades.encode', ({ user }) => all(CLASS + ' WHERE x.sy_id=? AND j.active=1 AND ((c.teacher_id=? AND ' + A.CAN_OPEN + ') OR ?=1) ORDER BY g.sort, x.name, j.sort', sy().id, user.id, user.role === 'admin' ? 1 : 0).map((c) => ({
  id: c.id, grade_level_id: c.grade_level_id, subject: c.subject, section: c.section, section_id: c.section_id, grade: c.grade, schedule: c.schedule, teacher: c.teacher, terms: c.terms,
  students: one("SELECT COUNT(*) n FROM enrollments WHERE section_id=? AND status='enrolled'", c.section_id).n, status: Array.from({ length: c.terms }, (_, i) => sub(c.id, i + 1)?.status || (one('SELECT 1 ok FROM assessments WHERE class_id=? AND term=?', c.id, i + 1) || one('SELECT 1 ok FROM letter_marks WHERE class_id=? AND term=?', c.id, i + 1) ? 'started' : 'none')) })));
def('classes.advisory', 'students.view', ({ user }) => all("SELECT x.id, x.name, g.name grade, (SELECT COUNT(*) FROM enrollments e WHERE e.section_id=x.id AND e.status='enrolled') students FROM sections x JOIN grade_levels g ON g.id=x.grade_level_id WHERE x.sy_id=? AND x.adviser_id=?", sy().id, user.id));

function sheet(c, term) {
  const list = all('SELECT * FROM assessments WHERE class_id=? AND term=? ORDER BY CASE part WHEN \'WW\' THEN 1 WHEN \'PT\' THEN 2 WHEN \'ST1\' THEN 3 WHEN \'ST2\' THEN 4 ELSE 5 END, id', c.id, term);
  const by = new Map();
  for (const r of all('SELECT z.* FROM scores z JOIN assessments q ON q.id=z.assessment_id WHERE q.class_id=? AND q.term=?', c.id, term)) { if (!by.has(r.enrollment_id)) by.set(r.enrollment_id, new Map()); by.get(r.enrollment_id).set(r.assessment_id, r); }
  const marks = new Map(all('SELECT enrollment_id, mark FROM letter_marks WHERE class_id=? AND term=?', c.id, term).map((r) => [r.enrollment_id, r.mark]));
  const [from, to] = T.termRange(c, term);
  const rows = roster(c.section_id).map((s) => {
    const att = T.count(s.enrollment_id, from, to, c.late_credit);
    const done = one('SELECT * FROM term_grades WHERE enrollment_id=? AND subject_id=? AND term=? AND class_id<>?', s.enrollment_id, c.subject_id, term, c.id); // moved here from another section
    const m = by.get(s.enrollment_id) || new Map();
    const r = { enrollment_id: s.enrollment_id, name: s.name, sex: s.sex, att, from_other: done ? (done.grade ?? done.mark) : null };
    if (c.grading === 'number') { r.scores = Object.fromEntries([...m].map(([k, v]) => [k, v.excused ? 'E' : v.score])); r.result = G.compute(c, list, m, c.method, { score: att.score, weight: c.att_weight }); } else r.mark = marks.get(s.enrollment_id) || null;
    return r;
  });
  return { list, rows };
}
def('classes.open', ['grades.encode', 'grades.approve'], ({ user }, a) => {
  const c = openClass(user, a.id); const term = termOf(c, a.term || 1); const s = sub(c.id, term);
  const { list, rows } = sheet(c, term);
  return { ...c, method: c.use_own ? 'school' : c.method, table: c.grading === 'number' ? G.tableOf(c.method) : null, kinds: KINDS, exam_name: G.examName(c.period_name), term, submission: s || null, can_edit: c.can_edit && editable(s), assessments: list, rows, parts: G.parts(c), gaps: c.grading === 'number' ? G.setupGaps(c, list) : [] };
});
const forEdit = (user, id, term) => { const c = openClass(user, id, true); termOf(c, term); need(editable(sub(c.id, term)), 'These grades were already sent to the Principal, so they are locked.'); return c; };
// The kinds of activities teachers can record, and which part of the grade each one belongs to
const KINDS = { WW: ['Quiz', 'Assignment', 'Seatwork', 'Essay', 'Recitation or oral work', 'Other written work'], PT: ['Project', 'Performance', 'Group activity', 'Experiment', 'Portfolio', 'Other performance task'] };
const PART_NAMES = { WW: 'Written work', PT: 'Performance task', ST1: 'Summative Test 1', ST2: 'Summative Test 2', TE: 'Term Exam' };
const partName = (c, part) => (part === 'TE' ? G.examName(c.period_name) : PART_NAMES[part]);
def('assessments.save', 'grades.encode', ({ user }, a) => {
  const old = a.id ? get('assessments', a.id, 'The activity') : null; const c = forEdit(user, old?.class_id ?? a.class_id, old?.term ?? a.term); need(c.grading === 'number', 'This grade level uses letters, not scores.');
  const kindOf = (k) => Object.keys(KINDS).find((p) => KINDS[p].includes(k)); let part = old?.part ?? null; let kind = old?.kind ?? null;
  if (a.kind && kindOf(a.kind) && (!old || KINDS[old.part])) { kind = a.kind; part = kindOf(kind); } else if (!old) { part = pick(a.part || a.kind, Object.keys(PART_NAMES), 'Type of activity'); kind = part === 'WW' ? 'Other written work' : part === 'PT' ? 'Other performance task' : null; }
  const termNo = old?.term ?? Number(a.term); const named = kind?.startsWith('Other') ? PART_NAMES[part] : kind; const autoName = () => { if (!KINDS[part]) return partName(c, part); for (let i = 1; ; i++) if (!one('SELECT 1 ok FROM assessments WHERE class_id=? AND term=? AND title=? COLLATE NOCASE AND id<>?', c.id, termNo, `${named} ${i}`, old?.id ?? 0)) return `${named} ${i}`; }; const max = Number(a.max_score); need(max > 0 && max <= 1000, 'Please type the highest possible score, for example 20.');
  const domains = { WW: ['Cognitive', 'Affective'], PT: ['Cognitive', 'Affective', 'Behavioral'] }[part];
  const r = { part, kind, title: text(a.title, 'Name of activity', { max: 60 }) || autoName(), max_score: max, given_on: date(a.given_on, 'Date given', false), domain: c.by_domain && domains ? pick(a.domain, domains, 'Domain') : null };
  if (old) { const top = one('SELECT MAX(score) n FROM scores WHERE assessment_id=?', old.id).n; need(top == null || top <= max, `A student already has a score of ${top}. The highest possible score cannot be lower than that.`); update('assessments', old.id, r); return { id: old.id }; }
  need(c.exam_style !== 'one' || !part.startsWith('ST'), 'This school uses one exam in each grading period.');
  if (part.startsWith('ST') || part === 'TE') need(!one('SELECT 1 ok FROM assessments WHERE class_id=? AND term=? AND part=?', c.id, Number(a.term), part), `${partName(c, part)} is already in this class record.`);
  return { id: insert('assessments', { ...r, class_id: c.id, term: termNo }) };
});
def('assessments.usual', 'grades.encode', ({ user }, a) => {
  const c = forEdit(user, a.class_id, a.term); need(c.grading === 'number' && !one('SELECT 1 ok FROM assessments WHERE class_id=? AND term=?', c.id, Number(a.term)), 'This class record already has activities.');
  const list = c.by_domain ? [['WW', 'Quiz 1', 20, 'Cognitive'], ['WW', 'Essay 1', 20, 'Affective'], ['WW', 'Assignment 1', 20, 'Cognitive'], ['PT', 'Project 1', 50, 'Cognitive'], ['PT', 'Performance 1', 50, 'Affective'], ['PT', 'Performance 2', 50, 'Behavioral']]
    : [['WW', 'Quiz 1', 20], ['WW', 'Quiz 2', 20], ['WW', 'Assignment 1', 20], ['PT', 'Project 1', 50], ['PT', 'Performance 1', 50]];
  if ((c.by_domain ? 30 : c.ex) > 0) list.push(...(c.exam_style === 'one' ? [] : [['ST1', 'Summative Test 1', 30], ['ST2', 'Summative Test 2', 30]]), ['TE', G.examName(c.period_name), 40]);
  for (const [part, title, max_score, domain] of list) insert('assessments', { class_id: c.id, term: Number(a.term), part, title, max_score, domain, kind: KINDS[part] ? title.replace(/ \d+$/, '') : null }); return { ok: true };
});
def('assessments.remove', 'grades.encode', ({ user }, a) => { const q = get('assessments', a.id, 'The activity'); forEdit(user, q.class_id, q.term); run('DELETE FROM assessments WHERE id=?', q.id); return { ok: true }; });
const inClass = (c, id) => need(one("SELECT 1 ok FROM enrollments WHERE id=? AND section_id=? AND status='enrolled'", Number(id) || 0, c.section_id), 'This student is not in this class.');
def('scores.save', 'grades.encode', ({ user }, a) => {
  const q = get('assessments', a.assessment_id, 'The activity'); const c = forEdit(user, q.class_id, q.term); inClass(c, a.enrollment_id);
  const v = String(a.value ?? '').trim().toUpperCase();
  if (v === '') run('DELETE FROM scores WHERE assessment_id=? AND enrollment_id=?', q.id, a.enrollment_id);
  else {
    const n = v === 'E' ? null : Number(v); need(v === 'E' || (/^\d+(\.\d{1,2})?$/.test(v) && n <= q.max_score), `Please type a score from 0 to ${q.max_score}, or E if the student is excused.`);
    run('INSERT INTO scores (assessment_id,enrollment_id,score,excused) VALUES (?,?,?,?) ON CONFLICT(assessment_id,enrollment_id) DO UPDATE SET score=excluded.score, excused=excluded.excused', q.id, a.enrollment_id, n, v === 'E' ? 1 : 0);
  }
  const { result, att } = sheet(c, q.term).rows.find((r) => r.enrollment_id === Number(a.enrollment_id)); return { result, att };
});
def('marks.save', 'grades.encode', ({ user }, a) => {
  const c = forEdit(user, a.class_id, a.term); inClass(c, a.enrollment_id); need(c.grading !== 'number', 'This grade level uses scores, not letters.');
  if (!a.mark) run('DELETE FROM letter_marks WHERE class_id=? AND enrollment_id=? AND term=?', c.id, a.enrollment_id, Number(a.term));
  else run('INSERT INTO letter_marks (class_id,enrollment_id,term,mark) VALUES (?,?,?,?) ON CONFLICT(class_id,enrollment_id,term) DO UPDATE SET mark=excluded.mark', c.id, a.enrollment_id, Number(a.term), pick(a.mark, Object.keys(G.MARKS[c.grading]), 'Mark'));
  return { ok: true };
});
def('grades.submit', 'grades.encode', ({ user }, a) => {
  const c = forEdit(user, a.class_id, a.term); const term = Number(a.term); const { list, rows } = sheet(c, term); need(rows.length, 'This class has no students yet.');
  const todo = rows.filter((r) => r.from_other == null);
  if (c.grading === 'number') {
    const gaps = G.setupGaps(c, list); need(!gaps.length, `Please add ${gaps.join(', ')} before sending.`);
    const short = todo.filter((r) => r.result.missing || r.result.grade == null); need(!short.length, `Some scores are still blank for ${short.length} student(s): ${short.slice(0, 4).map((r) => r.name).join('; ')}${short.length > 4 ? '; and others' : ''}. Type 0 if not submitted, or E if excused.`);
    const noAtt = todo.filter((r) => r.result.no_attendance); need(!noAtt.length, `Attendance counts in the grade, but there is no attendance for ${per(c)} ${term} yet for ${noAtt.length} student(s): ${noAtt.slice(0, 4).map((r) => r.name).join('; ')}. The class adviser should record it first.`);
  } else { const short = todo.filter((r) => !r.mark); need(!short.length, `${short.length} student(s) have no mark yet: ${short.slice(0, 4).map((r) => r.name).join('; ')}.`); }
  run("INSERT INTO submissions (class_id,term,status,submitted_at,submitted_by) VALUES (?,?,'submitted',?,?) ON CONFLICT(class_id,term) DO UPDATE SET status='submitted', submitted_at=excluded.submitted_at, submitted_by=excluded.submitted_by, note=NULL", c.id, term, now(), user.id);
  log(user, `Sent ${per(c)} ${term} grades for approval: ${c.subject}, ${c.grade} - ${c.section}`); return { ok: true };
});
def('grades.queue', 'grades.approve', () => all(`SELECT b.class_id, b.term, b.status, b.submitted_at, j.name subject, x.name section, g.name grade, u.full_name teacher FROM submissions b JOIN classes c ON c.id=b.class_id JOIN subjects j ON j.id=c.subject_id JOIN sections x ON x.id=c.section_id
  JOIN grade_levels g ON g.id=x.grade_level_id LEFT JOIN users u ON u.id=b.submitted_by WHERE x.sy_id=? ORDER BY b.status='submitted' DESC, b.term DESC, g.sort, x.name, j.sort`, sy().id).map((r) => ({ ...r, link: `#/class/${r.class_id}/${r.term}` })).concat(all(`SELECT b.section_id, b.term, b.status, b.submitted_at, 'Conduct' subject, x.name section, g.name grade, u.full_name teacher FROM conduct_status b JOIN sections x ON x.id=b.section_id JOIN grade_levels g ON g.id=x.grade_level_id LEFT JOIN users u ON u.id=b.submitted_by WHERE x.sy_id=? ORDER BY b.term DESC, g.sort, x.name`, sy().id).map((r) => ({ ...r, link: `#/conduct/${r.section_id}/${r.term}` }))));
def('grades.decide', 'grades.approve', ({ user }, a) => {
  const c = one(CLASS + ' WHERE c.id=?', Number(a.class_id) || 0); need(c, 'The class was not found.', 404); const term = termOf(c, a.term); const s = sub(c.id, term); const what = `${per(c)} ${term} grades: ${c.subject}, ${c.grade} - ${c.section}`;
  if (a.decision === 'approve') {
    need(s?.status === 'submitted', 'These grades are not waiting for approval.');
    for (const r of sheet(c, term).rows) if (r.from_other == null) {
      need(c.grading === 'number' ? r.result.grade != null && !r.result.missing && !r.result.no_attendance : r.mark, `${r.name} was added to this class and has no complete grade yet. Return this to the teacher.`);
      run('INSERT INTO term_grades (enrollment_id,subject_id,term,class_id,initial,grade,mark) VALUES (?,?,?,?,?,?,?) ON CONFLICT(enrollment_id,subject_id,term) DO UPDATE SET class_id=excluded.class_id, initial=excluded.initial, grade=excluded.grade, mark=excluded.mark', r.enrollment_id, c.subject_id, term, c.id, r.result?.initial ?? null, r.result?.grade ?? null, r.mark ?? null);
    }
    run("UPDATE submissions SET status='approved', decided_at=?, decided_by=?, note=NULL WHERE class_id=? AND term=?", now(), user.id, c.id, term); log(user, 'Approved ' + what);
  } else {
    need(s && s.status !== 'returned', 'These grades are already with the teacher.'); const note = text(a.note, 'What should be corrected', { required: true, max: 500 });
    run('DELETE FROM term_grades WHERE class_id=? AND term=?', c.id, term);
    run("UPDATE submissions SET status='returned', decided_at=?, decided_by=?, note=? WHERE class_id=? AND term=?", now(), user.id, note, c.id, term); log(user, `Returned for correction ${what}`);
  }
  return { ok: true };
});

// ===== Conduct =====
const SCALE = { type: 'marks', marks: [['AO', 'Always observed'], ['SO', 'Sometimes observed'], ['RO', 'Rarely observed'], ['NO', 'Not observed']] };
const conductScale = () => { try { return JSON.parse(C.getSetting('conduct_scale')) || SCALE; } catch { return SCALE; } };
const conductItems = () => all('SELECT id,name FROM conduct_items WHERE active=1 ORDER BY sort, id');
function conductSection(user, id, term, edit) {
  const mine = has(user, 'conduct.encode'); need(mine || !edit, 'You do not have permission to enter conduct grades.', 403);
  const { list, x } = attSection(mine && !has(user, 'grades.approve') ? user : { ...user, role: user.role === 'teacher' ? 'teacher' : 'staff' }, id); if (!x) return { list, x };
  const t = whole(term || 1, 'Grading period', 1, sy().terms); const st = one('SELECT * FROM conduct_status WHERE section_id=? AND term=?', x.id, t); const open = mine && (!st || st.status === 'returned');
  need(!edit || open, 'These conduct grades were already sent to the Principal, so they are locked.'); return { list, x, t, st, open };
}
const checkMark = (v) => { const s = conductScale(); if (s.type === 'number') { const n = Number(v); need(String(v).trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 100, 'Please type a whole number from 0 to 100.'); return String(n); } return pick(String(v), s.marks.map((m) => m[0]), 'Conduct grade'); };
const putMark = (e, i, t, m) => run('INSERT INTO conduct_marks (enrollment_id,item_id,term,mark) VALUES (?,?,?,?) ON CONFLICT(enrollment_id,item_id,term) DO UPDATE SET mark=excluded.mark, approved=0', e, i, t, m);
def('conduct.open', ['conduct.encode', 'grades.approve'], ({ user }, a) => {
  const { list, x, t, st, open } = conductSection(user, a.section_id, a.term); if (!x) return { sections: list, section: null }; const by = {}; for (const m of all('SELECT m.* FROM conduct_marks m JOIN enrollments e ON e.id=m.enrollment_id WHERE e.section_id=? AND m.term=?', x.id, t)) (by[m.enrollment_id] ||= {})[m.item_id] = m.mark;
  return { sections: list, section: x, term: t, terms: sy().terms, status: st || null, can_edit: open, items: conductItems(), scale: conductScale(), adviser: one('SELECT full_name FROM users WHERE id=?', x.adviser_id ?? 0)?.full_name || '', rows: roster(x.id).map((s) => ({ enrollment_id: s.enrollment_id, name: s.name, sex: s.sex, marks: by[s.enrollment_id] || {} })) };
});
def('conduct.save', 'conduct.encode', ({ user }, a) => {
  const { x, t } = conductSection(user, a.section_id || -1, a.term, true); need(one("SELECT 1 ok FROM enrollments WHERE id=? AND section_id=? AND status='enrolled'", Number(a.enrollment_id) || 0, x.id), 'This student is not in this section.'); need(conductItems().some((i) => i.id === Number(a.item_id)), 'This conduct item is no longer used.');
  if (a.mark === '' || a.mark == null) run('DELETE FROM conduct_marks WHERE enrollment_id=? AND item_id=? AND term=?', Number(a.enrollment_id), Number(a.item_id), t); else putMark(Number(a.enrollment_id), Number(a.item_id), t, checkMark(a.mark)); return { ok: true };
});
def('conduct.fill', 'conduct.encode', ({ user }, a) => { const { x, t } = conductSection(user, a.section_id || -1, a.term, true); const mark = checkMark(a.mark); let n = 0; for (const s of roster(x.id)) for (const i of conductItems()) if (!one('SELECT 1 ok FROM conduct_marks WHERE enrollment_id=? AND item_id=? AND term=?', s.enrollment_id, i.id, t)) { putMark(s.enrollment_id, i.id, t, mark); n++; } return { n }; });
def('conduct.submit', 'conduct.encode', ({ user }, a) => {
  const { x, t } = conductSection(user, a.section_id || -1, a.term, true); const items = conductItems(); const list = roster(x.id); need(list.length, 'This section has no students yet.'); need(items.length, 'There are no conduct items yet. Ask the Admin to add them in School settings.');
  const short = list.filter((s) => items.some((i) => !one('SELECT 1 ok FROM conduct_marks WHERE enrollment_id=? AND item_id=? AND term=?', s.enrollment_id, i.id, t))); need(!short.length, `Conduct is not complete yet for ${short.length} student(s): ${short.slice(0, 4).map((s) => s.name).join('; ')}${short.length > 4 ? '; and others' : ''}.`);
  run("INSERT INTO conduct_status (section_id,term,status,submitted_at,submitted_by) VALUES (?,?,'submitted',?,?) ON CONFLICT(section_id,term) DO UPDATE SET status='submitted', submitted_at=excluded.submitted_at, submitted_by=excluded.submitted_by, note=NULL", x.id, t, now(), user.id); log(user, `Sent ${per()} ${t} conduct grades for approval: ${x.grade} - ${x.name}`); return { ok: true };
});
def('conduct.decide', 'grades.approve', ({ user }, a) => {
  const { x, t, st } = conductSection(user, a.section_id || -1, a.term); const what = `${per()} ${t} conduct grades: ${x.grade} - ${x.name}`; const ids = roster(x.id).map((s) => s.enrollment_id);
  if (a.decision === 'approve') { need(st?.status === 'submitted', 'These conduct grades are not waiting for approval.'); for (const id of ids) { need(conductItems().every((i) => one('SELECT 1 ok FROM conduct_marks WHERE enrollment_id=? AND item_id=? AND term=?', id, i.id, t)), 'A student or conduct item was added and has no grade yet. Return this to the teacher.'); run('UPDATE conduct_marks SET approved=1 WHERE enrollment_id=? AND term=?', id, t); }
    run("UPDATE conduct_status SET status='approved', decided_at=?, decided_by=?, note=NULL WHERE section_id=? AND term=?", now(), user.id, x.id, t); log(user, 'Approved ' + what); }
  else { need(st && st.status !== 'returned', 'These conduct grades are already with the teacher.'); const note = text(a.note, 'What should be corrected', { required: true, max: 500 }); for (const id of ids) run('UPDATE conduct_marks SET approved=0 WHERE enrollment_id=? AND term=?', id, t); run("UPDATE conduct_status SET status='returned', decided_at=?, decided_by=?, note=? WHERE section_id=? AND term=?", now(), user.id, note, x.id, t); log(user, `Returned for correction ${what}`); }
  return { ok: true };
});
def('conduct.setup', 'settings.manage', () => ({ items: conductItems(), scale: conductScale(), usual: SCALE, used: Boolean(one('SELECT 1 ok FROM conduct_marks m JOIN enrollments e ON e.id=m.enrollment_id WHERE e.sy_id=?', currentSY()?.id ?? 0)) }));
def('conduct.setsetup', 'settings.manage', ({ user }, a) => {
  const items = (a.items || []).map((i) => ({ id: Number(i.id) || 0, name: text(i.name, 'Conduct item', { required: true, max: 120 }) })); need(items.length >= 1 && items.length <= 12, 'Please keep 1 to 12 conduct items.'); need(new Set(items.map((i) => i.name.toLowerCase())).size === items.length, 'Two conduct items have the same name.');
  const type = pick(a.type, ['marks', 'number'], 'How conduct is graded'); let marks = conductScale().marks || SCALE.marks;
  if (type === 'marks') { marks = (a.marks || []).map((m) => [text(m[0], 'Mark', { required: true, max: 6 }), text(m[1], 'Meaning', { required: true, max: 60 })]); need(marks.length >= 2 && marks.length <= 10, 'Please keep 2 to 10 marks.'); need(new Set(marks.map((m) => m[0])).size === marks.length, 'Two marks are the same.'); }
  run('UPDATE conduct_items SET active=0'); items.forEach((i, k) => { if (i.id && one('SELECT 1 ok FROM conduct_items WHERE id=?', i.id)) update('conduct_items', i.id, { name: i.name, sort: k + 1, active: 1 }); else insert('conduct_items', { name: i.name, sort: k + 1 }); });
  C.setSetting('conduct_scale', JSON.stringify({ type, marks })); log(user, 'Changed how conduct is graded'); return { ok: true };
});

// ===== Report card =====
function reportCard(enrollmentId) {
  const e = one(`SELECT e.*, s.lrn, s.student_no, s.sex, s.birthdate, ${NAME} name, y.name sy, y.terms, y.period_name, y.start_date, y.end_date, y.class_days, g.name grade, g.grading, x.name section, u.full_name adviser FROM enrollments e JOIN students s ON s.id=e.student_id JOIN school_years y ON y.id=e.sy_id
    JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id LEFT JOIN users u ON u.id=x.adviser_id WHERE e.id=?`, enrollmentId);
  const got = all('SELECT * FROM term_grades WHERE enrollment_id=?', e.id);
  const subjects = all('SELECT id,name,active FROM subjects WHERE grade_level_id=? ORDER BY sort', e.grade_level_id).filter((j) => j.active || got.some((t) => t.subject_id === j.id));
  const lines = subjects.map((j) => {
    const terms = Array.from({ length: e.terms }, (_, i) => { const t = got.find((r) => r.subject_id === j.id && r.term === i + 1); return t ? t.grade ?? t.mark : null; });
    const final = e.grading === 'number' && terms.every((t) => t != null) ? G.average(terms) : null;
    return { subject: j.name, terms, final, remark: final == null ? '' : final >= G.PASSING ? 'Passed' : 'Did not pass', level: G.describe(final) };
  });
  const complete = e.grading === 'number' && lines.length > 0 && lines.every((l) => l.final != null); const average = complete ? G.average(lines.map((l) => l.final)) : null;
  const failed = lines.filter((l) => l.final != null && l.final < G.PASSING).length;
  const attendance = T.year(e.id, e);
  const marks = all('SELECT m.*, i.name, i.active, i.sort FROM conduct_marks m JOIN conduct_items i ON i.id=m.item_id WHERE m.enrollment_id=? AND m.approved=1', e.id); const scale = conductScale();
  const conduct = marks.length ? { scale, items: all('SELECT * FROM conduct_items ORDER BY active DESC, sort').filter((i) => i.active || marks.some((m) => m.item_id === i.id)).map((i) => ({ name: i.name, terms: Array.from({ length: e.terms }, (_, t) => marks.find((m) => m.item_id === i.id && m.term === t + 1)?.mark ?? null) })) } : null;
  return { ...e, lines, attendance, conduct, average, average_level: G.describe(average), honors: complete && average >= 90 && lines.every((l) => l.final >= 80),
    result: !complete ? null : attendance.over ? 'For the School Head to decide (absent more than 20% of class days)' : failed === 0 ? 'Promoted' : failed <= 2 ? 'For summer remedial classes' : 'Retained' };
}
def('report.card', 'grades.view', ({ user }, a) => {
  const list = [];
  for (const id of (a.enrollment_ids || []).slice(0, 100)) { const e = get('enrollments', id, 'The enrollment'); A.assertReportCard(user, e.student_id); if (e.status !== 'cancelled') list.push(reportCard(e.id)); }
  return list;
});
def('report.history', 'grades.view', ({ user }, a) => { A.assertReportCard(user, a.student_id); return all("SELECT e.id FROM enrollments e JOIN school_years y ON y.id=e.sy_id WHERE e.student_id=? AND e.status<>'cancelled' ORDER BY y.name DESC", Number(a.student_id)).map((e) => reportCard(e.id)); });

// ===== Attendance =====
const attSections = (user) => all(`SELECT x.id, x.name, x.adviser_id, g.name grade FROM sections x JOIN grade_levels g ON g.id=x.grade_level_id WHERE x.sy_id=? ${user.role === 'teacher' ? 'AND x.adviser_id=?' : ''} ORDER BY g.sort, x.name`, ...(user.role === 'teacher' ? [sy().id, user.id] : [sy().id]));
function attSection(user, id) {
  need(user.role !== 'parent', 'This page is for school staff.', 403); const list = attSections(user);
  if (!id) return { list, x: list[0] || null }; const x = list.find((s) => s.id === Number(id)); need(x, user.role === 'teacher' ? 'You can only open the attendance of the section you advise.' : 'The section was not found.', 403); return { list, x };
}
const attDay = (y, d) => { date(d, 'Date'); need(d <= today(), 'Attendance cannot be recorded for a day that has not come yet.'); need(d >= y.start_date && d <= y.end_date, `Please choose a day inside School Year ${y.name}.`); return d; };
def('attendance.open', 'attendance.take', ({ user }, a) => {
  const y = sy(); const { list, x } = attSection(user, a.section_id); const last = today() < y.end_date ? today() : y.end_date;
  if (!x) return { sections: list, section: null }; if (last < y.start_date) return { sections: list, section: x, before: y.start_date };
  const day = attDay(y, a.day || last); const got = new Map(all('SELECT v.*, u.full_name who FROM attendance v JOIN enrollments e ON e.id=v.enrollment_id LEFT JOIN users u ON u.id=v.saved_by WHERE e.section_id=? AND v.day=?', x.id, day).map((r) => [r.enrollment_id, r]));
  const rows = roster(x.id).map((s) => ({ enrollment_id: s.enrollment_id, student_id: s.student_id, name: s.name, sex: s.sex, mark: got.get(s.enrollment_id)?.mark || null, note: got.get(s.enrollment_id)?.note || '' })); const any = [...got.values()][0];
  return { sections: list, section: x, day, first: y.start_date, last, rows, saved: any ? { at: any.saved_at, who: any.who } : null };
});
def('attendance.save', 'attendance.take', ({ user }, a) => {
  const y = sy(); const { x } = attSection(user, a.section_id || -1); const day = attDay(y, a.day); const list = roster(x.id); need(list.length, 'This section has no students yet.'); const by = new Map((a.rows || []).map((r) => [Number(r.enrollment_id), r]));
  for (const s of list) { const r = by.get(s.enrollment_id); need(r && Object.hasOwn(T.MARKS, r.mark), `Please choose Present, Late or Absent for ${s.name}.`); const note = r.mark === 'P' ? null : text(r.note, 'Reason', { max: 120 });
    run('INSERT INTO attendance (enrollment_id,day,mark,note,section_id,saved_by,saved_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(enrollment_id,day) DO UPDATE SET mark=excluded.mark, note=excluded.note, section_id=excluded.section_id, saved_by=excluded.saved_by, saved_at=excluded.saved_at', s.enrollment_id, day, r.mark, note, x.id, user.id, now()); }
  log(user, `Saved attendance of ${x.grade} - ${x.name} for ${day}`); return { ok: true };
});
def('attendance.clear', 'attendance.take', ({ user }, a) => { const { x } = attSection(user, a.section_id || -1); const n = run('DELETE FROM attendance WHERE enrollment_id IN (SELECT id FROM enrollments WHERE section_id=?) AND day=?', x.id, attDay(sy(), a.day)).changes; need(n, 'There is no saved attendance for this day.'); log(user, `Removed attendance of ${x.grade} - ${x.name} for ${a.day}`); return { ok: true }; });
def('attendance.sheet', ['attendance.take', 'grades.view'], ({ user }, a) => {
  const y = sy(); const { list, x } = attSection(user, a.section_id); const months = T.months(y); const m = months.includes(a.month) ? a.month : months.includes(today().slice(0, 7)) ? today().slice(0, 7) : months[0]; if (!x) return { sections: list, section: null };
  const days = all('SELECT DISTINCT v.day FROM attendance v JOIN enrollments e ON e.id=v.enrollment_id WHERE e.section_id=? AND substr(v.day,1,7)=? ORDER BY v.day', x.id, m).map((r) => r.day);
  return { sections: list, section: x, month: m, months, days, adviser: one('SELECT full_name FROM users WHERE id=?', x.adviser_id ?? 0)?.full_name || '', rows: roster(x.id).map((s) => { const t = T.year(s.enrollment_id, y); return { name: s.name, sex: s.sex, student_id: s.student_id, marks: Object.fromEntries(all('SELECT day, mark FROM attendance WHERE enrollment_id=? AND substr(day,1,7)=?', s.enrollment_id, m).map((r) => [r.day, r.mark])), month: T.count(s.enrollment_id, m + '-01', m + '-31'), year: { absent: t.absent, late: t.late, near: t.near, over: t.over, limit: t.limit } }; }) };
});
def('attendance.student', 'grades.view', ({ user }, a) => { A.assertReportCard(user, a.student_id); return all("SELECT e.id, y.*, e.id eid, g.name grade, x.name section FROM enrollments e JOIN school_years y ON y.id=e.sy_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id WHERE e.student_id=? AND e.status IN ('enrolled','withdrawn') ORDER BY y.name DESC", Number(a.student_id)).map((e) => ({ sy: e.name, grade: e.grade, section: e.section, ...T.year(e.eid, e), events: T.events(e.eid, e) })); });

// ===== Fees, discounts, payment plans =====
const CATEGORIES = ['Tuition', 'Registration', 'Miscellaneous', 'Books and supplies', 'Uniform', 'Activities', 'Other'];
def('fees.all', 'fees.manage', () => { const y = sy(); return { categories: CATEGORIES, late_rule: C.getSetting('late_rule', 'catchup'),
  fees: all('SELECT f.*, g.name grade FROM fees f LEFT JOIN grade_levels g ON g.id=f.grade_level_id WHERE f.sy_id=? ORDER BY f.active DESC, f.category<>\'Tuition\', g.sort IS NOT NULL, g.sort, f.id', y.id),
  discounts: all('SELECT * FROM discounts ORDER BY active DESC, name'), plans: all('SELECT * FROM plans WHERE sy_id=? ORDER BY active DESC, id', y.id).map((p) => ({ ...p, schedule: JSON.parse(p.schedule) })) }; });
def('fees.save', 'fees.manage', ({ user }, a) => {
  const r = { name: text(a.name, 'Name of fee', { required: true, max: 80 }), category: pick(a.category, CATEGORIES, 'Kind of fee'), amount: cents(a.amount, 'Amount'), automatic: bool(a.automatic), at_enrollment: bool(a.at_enrollment), from_tuition: a.category === 'Tuition' ? 0 : bool(a.from_tuition === 'yes' || a.from_tuition), active: a.active === undefined ? 1 : bool(a.active), grade_level_id: a.grade_level_id ? get('grade_levels', a.grade_level_id, 'The grade level').id : null };
  need(r.amount > 0, 'The amount must be more than zero.');
  if (a.id) update('fees', get('fees', a.id, 'The fee').id, r); else insert('fees', { ...r, sy_id: sy().id }); log(user, `Saved fee ${r.name}: ${peso(r.amount)}`); return { ok: true };
});
const missingFee = (f) => all(`SELECT e.id FROM enrollments e WHERE e.sy_id=? AND e.status IN ('pending','enrolled') AND (? IS NULL OR e.grade_level_id=?) AND NOT EXISTS (SELECT 1 FROM charges c WHERE c.enrollment_id=e.id AND c.fee_id=? AND c.voided_at IS NULL)`, f.sy_id, f.grade_level_id, f.grade_level_id, f.id);
def('fees.missing', 'fees.manage', (_, a) => ({ n: missingFee(get('fees', a.id, 'The fee')).length }));
def('fees.apply', 'fees.manage', ({ user }, a) => {
  const f = get('fees', a.id, 'The fee'); need(f.active && f.amount > 0, 'This fee is turned off.'); const due = date(a.due_date, 'Due date', false); const list = missingFee(f);
  for (const e of list) insert('charges', { enrollment_id: e.id, fee_id: f.id, name: f.name, category: f.category, amount: f.amount, due_date: due, from_tuition: f.from_tuition, created_at: now(), created_by: user.id });
  log(user, `Added fee ${f.name} to ${list.length} student account(s)`); return { n: list.length };
});
def('discounts.save', 'fees.manage', ({ user }, a) => {
  const kind = pick(a.kind, ['percent', 'amount'], 'Type of discount'); let value;
  if (kind === 'percent') { const n = Number(a.value); need(n > 0 && n <= 100 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-9, 'The percent must be from 0.01 to 100.'); value = Math.round(n * 100); } else { value = cents(a.value, 'Discount'); need(value > 0, 'The discount must be more than zero.'); }
  const r = { name: text(a.name, 'Name of discount', { required: true, max: 80 }), kind, value, applies_to: pick(a.applies_to, ['tuition', 'all'], 'Applies to'), active: a.active === undefined ? 1 : bool(a.active) };
  if (a.id) update('discounts', get('discounts', a.id, 'The discount').id, r); else insert('discounts', r); log(user, `Saved discount ${r.name}`); return { ok: true };
});
def('plans.late', 'fees.manage', ({ user }, a) => { const names = { catchup: 'pay the missed dates on enrollment day', day: 'split over enrollment day and the dates left', left: 'split over the dates left' }; const r = pick(a.rule, Object.keys(names), 'Rule for late enrollees'); C.setSetting('late_rule', r); log(user, `Changed the rule for late enrollees: ${names[r]}`); return { ok: true }; });
def('plans.save', 'fees.manage', ({ user }, a) => {
  const list = (a.schedule || []).map((s, i) => ({ label: text(s.label, `Name of payment ${i + 1}`, { required: true, max: 40 }), date: date(s.date, `Due date of payment ${i + 1}`), percent: Number(s.percent) }));
  need(list.length && list.length <= 14, 'A payment plan needs 1 to 14 payments.'); need(list.every((s) => s.percent > 0), 'Each payment must be more than 0%.');
  const total = Math.round(list.reduce((t, s) => t + s.percent, 0) * 100) / 100; need(total === 100, `The payments must add up to 100%. They now add up to ${total}%.`);
  list.sort((p, q) => p.date.localeCompare(q.date)); const r = { name: text(a.name, 'Name of payment plan', { required: true, max: 60 }), schedule: JSON.stringify(list), active: a.active === undefined ? 1 : bool(a.active) };
  if (a.id) update('plans', get('plans', a.id, 'The plan').id, r); else insert('plans', { ...r, sy_id: sy().id }); log(user, `Saved payment plan ${r.name}`); return { ok: true };
});

// ===== Student accounts and payments =====
const METHODS = ['Cash', 'GCash', 'Maya', 'Bank deposit or transfer', 'Check', 'Card'];
def('account.get', 'billing.view', ({ user }, a) => {
  A.assertStudent(user, a.student_id);
  const s = one(`SELECT s.id, s.student_no, s.lrn, s.address, s.guardian_name, s.guardian_phone, ${NAME} name FROM students s WHERE s.id=?`, a.student_id);
  s.accounts = all("SELECT e.id FROM enrollments e JOIN school_years y ON y.id=e.sy_id WHERE e.student_id=? AND (e.status<>'cancelled' OR EXISTS (SELECT 1 FROM payments p WHERE p.enrollment_id=e.id)) ORDER BY y.name DESC", s.id).map((e) => account(e.id));
  if (has(user, 'charges.manage')) { const y = currentSY(); s.options = { methods: METHODS, categories: CATEGORIES, discounts: all('SELECT id,name,kind,value,applies_to FROM discounts WHERE active=1 ORDER BY name'), plans: all('SELECT id,name FROM plans WHERE sy_id=? AND active=1', y?.id ?? 0) }; } else if (has(user, 'payments.receive')) s.options = { methods: METHODS };
  return s;
});
def('billing.find', 'billing.view', ({ user }, a) => {
  need(user.role !== 'parent', 'This page is for school staff.', 403); const y = sy();
  const words = String(a.q || '').trim().split(/[\s,]+/).filter(Boolean).slice(0, 5); const like = words.flatMap((w) => Array(4).fill('%' + w.replace(/[%_]/g, '') + '%'));
  let rows = all(`SELECT e.id, e.status, s.id student_id, s.student_no, ${NAME} name, g.name grade, x.name section FROM enrollments e JOIN students s ON s.id=e.student_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id
    WHERE e.sy_id=? AND e.status<>'cancelled' ${words.map(() => 'AND (s.last_name LIKE ? OR s.first_name LIKE ? OR s.student_no LIKE ? OR s.lrn LIKE ?)').join(' ')} ${a.grade ? 'AND e.grade_level_id=?' : ''} ORDER BY ${BYNAME}`, y.id, ...like, ...(a.grade ? [Number(a.grade)] : []));
  rows = rows.map((r) => { const c = account(r.id); return { ...r, net: c.net, paid: c.paid, balance: c.balance, due_now: c.due_now, overdue: c.overdue }; });
  if (a.show === 'overdue') rows = rows.filter((r) => r.overdue > 0); if (a.show === 'balance') rows = rows.filter((r) => r.balance > 0);
  const page = Math.max(0, Number(a.page) || 0); const size = 30; return { total: rows.length, size, rows: rows.slice(page * size, (page + 1) * size) };
});
const openEnrollment = (id) => { const e = get('enrollments', id, 'The account'); need(e.status !== 'cancelled', 'This enrollment was cancelled.'); e.who = one(`SELECT ${NAME} n FROM students s WHERE s.id=?`, e.student_id).n; return e; };
def('charges.add', 'charges.manage', ({ user }, a) => {
  const e = openEnrollment(a.enrollment_id); const r = { name: text(a.name, 'What is the charge for', { required: true, max: 80 }), category: pick(a.category, CATEGORIES, 'Kind of charge'), amount: cents(a.amount, 'Amount'), due_date: date(a.due_date, 'Due date', false), from_tuition: a.category !== 'Tuition' && a.from_tuition === 'yes' ? 1 : 0 }; need(r.amount > 0, 'The amount must be more than zero.');
  insert('charges', { ...r, enrollment_id: e.id, created_at: now(), created_by: user.id }); log(user, `Added charge ${r.name} ${peso(r.amount)} to ${e.who}`); return { ok: true };
});
def('charges.tuition', 'charges.manage', ({ user }, a) => { const c = get('charges', a.id, 'The charge'); need(!c.voided_at, 'This charge was already removed.'); need(c.category !== 'Tuition', 'This is the tuition itself.'); const e = openEnrollment(c.enrollment_id); const part = a.from_tuition === 'yes' ? 1 : 0;
  need(!part || one("SELECT 1 ok FROM charges WHERE enrollment_id=? AND category='Tuition' AND voided_at IS NULL", e.id), 'This student has no tuition charge, so there is nothing to take this fee from.');
  update('charges', c.id, { from_tuition: part }); log(user, `Made ${c.name} ${peso(c.amount)} ${part ? 'part of the tuition' : 'separate from the tuition'} for ${e.who}`); return { ok: true }; });
def('charges.void', 'charges.manage', ({ user }, a) => { const c = get('charges', a.id, 'The charge'); need(!c.voided_at, 'This charge was already removed.'); const why = text(a.reason, 'Reason', { required: true, max: 200 });
  update('charges', c.id, { voided_at: now(), voided_by: user.id, void_reason: why }); log(user, `Removed charge ${c.name} ${peso(c.amount)} from ${openEnrollment(c.enrollment_id).who}. Reason: ${why}`); return { ok: true }; });
def('charges.discount', 'charges.manage', ({ user }, a) => { const e = openEnrollment(a.enrollment_id); const d = get('discounts', a.discount_id, 'The discount'); need(d.active, 'This discount is turned off.');
  need(!one('SELECT 1 ok FROM student_discounts WHERE enrollment_id=? AND discount_id=? AND voided_at IS NULL', e.id, d.id), 'This student already has this discount.');
  insert('student_discounts', { enrollment_id: e.id, discount_id: d.id, name: d.name, kind: d.kind, value: d.value, applies_to: d.applies_to, created_at: now(), created_by: user.id }); log(user, `Gave discount ${d.name} to ${e.who}`); return { ok: true }; });
def('charges.undiscount', 'charges.manage', ({ user }, a) => { const d = get('student_discounts', a.id, 'The discount'); need(!d.voided_at, 'This discount was already removed.'); const why = text(a.reason, 'Reason', { required: true, max: 200 });
  update('student_discounts', d.id, { voided_at: now(), voided_by: user.id, void_reason: why }); log(user, `Removed discount ${d.name} from ${openEnrollment(d.enrollment_id).who}. Reason: ${why}`); return { ok: true }; });
def('charges.plan', 'charges.manage', ({ user }, a) => { const e = openEnrollment(a.enrollment_id); update('enrollments', e.id, { plan_id: readPlan(a.plan_id, e.sy_id) }); log(user, `Changed payment plan of ${e.who}`); return { ok: true }; });
def('payments.add', 'payments.receive', ({ user }, a) => {
  const e = openEnrollment(a.enrollment_id); const amount = cents(a.amount, 'Amount received'); need(amount > 0, 'The amount must be more than zero.'); const method = pick(a.method, METHODS, 'How they paid'); const before = account(e.id);
  need(amount <= before.balance, before.balance > 0 ? `The remaining balance is only ${peso(before.balance)}. Please type that amount or less.` : 'This account is already fully paid.');
  const paid_on = date(a.paid_on || today(), 'Date paid'); need(paid_on <= today(), 'The date paid cannot be in the future.'); const reference = text(a.reference, 'Reference number', { required: method !== 'Cash', max: 60 });
  const official_no = text(a.official_no, 'Official receipt or invoice number', { max: 40 }); if (official_no) need(!one('SELECT 1 ok FROM payments WHERE official_no=? AND voided_at IS NULL', official_no), 'This official receipt number was already used.');
  let purpose = null; if (a.purpose) { purpose = String(a.purpose); need(purpose === 'plan' || before.schedule.some((l) => l.charge_id && 'c' + l.charge_id === purpose && l.paid < l.amount), 'Please choose what this payment is for.'); }
  const receipt_no = `AR-${paid_on.slice(0, 4)}-${String(C.nextNo('receipt-' + paid_on.slice(0, 4))).padStart(5, '0')}`;
  const id = insert('payments', { receipt_no, enrollment_id: e.id, amount, method, reference, official_no, paid_on, payer: text(a.payer, 'Paid by', { max: 80 }), remarks: text(a.remarks, 'Note', { max: 200 }), balance_after: before.balance - amount, purpose, created_at: now(), received_by: user.id });
  update('payments', id, { for_text: coversText(account(e.id).payments.find((p) => p.id === id)) });
  log(user, `Received ${peso(amount)} from ${e.who} (${receipt_no})`); return { id, receipt_no };
});
def('payments.get', 'billing.view', ({ user }, a) => {
  const p = one(`SELECT p.*, u.full_name cashier, e.student_id, y.name sy, g.name grade, x.name section, s.student_no, ${NAME} name FROM payments p JOIN enrollments e ON e.id=p.enrollment_id JOIN students s ON s.id=e.student_id JOIN school_years y ON y.id=e.sy_id JOIN grade_levels g ON g.id=e.grade_level_id
    LEFT JOIN sections x ON x.id=e.section_id LEFT JOIN users u ON u.id=p.received_by WHERE p.id=?`, Number(a.id) || 0); need(p, 'The receipt was not found.', 404); A.assertStudent(user, p.student_id); p.for_text ||= p.voided_at ? '' : coversText(account(p.enrollment_id).payments.find((x) => x.id === p.id)); return p; });
def('payments.void', 'payments.void', ({ user }, a) => { const p = get('payments', a.id, 'The payment'); need(!p.voided_at, 'This payment was already cancelled.'); const why = text(a.reason, 'Reason', { required: true, max: 200 });
  update('payments', p.id, { voided_at: now(), voided_by: user.id, void_reason: why }); log(user, `Cancelled payment ${p.receipt_no} ${peso(p.amount)}. Reason: ${why}`); return { ok: true }; });

// ===== Bills =====
const BILLED = `SELECT e.id, e.student_id, s.guardian_name, s.address, s.student_no, ${NAME} name FROM enrollments e JOIN students s ON s.id=e.student_id LEFT JOIN sections x ON x.id=e.section_id JOIN grade_levels g ON g.id=e.grade_level_id`;
// One bill: everything due on or before the date, less what was paid. Returns null when nothing is due.
function makeBill(e, due, userId, auto = 0) {
  const c = account(e.id, due); const older = Math.max(0, olderBalance(e.student_id, e.id)); const amount = c.due_now + older; if (amount <= 0) return null;
  const group = {}; for (const x of c.charges) if (!x.voided_at) group[x.name] = (group[x.name] || 0) + x.amount;
  const snapshot = { name: e.name, student_no: e.student_no, guardian: e.guardian_name, address: e.address, grade: c.enrollment.grade, section: c.enrollment.section, sy: c.enrollment.sy, plan: c.enrollment.plan, charges: Object.entries(group), discounts: c.discounts.filter((d) => d.amount).map((d) => [d.name, d.amount]),
    total: c.total, discount: c.discount, net: c.net, paid: c.paid, balance: c.balance, older, items: c.schedule.filter((l) => l.date <= due && l.paid < l.amount).map((l) => ({ label: l.label, date: l.date, amount: l.amount - l.paid })) };
  return insert('bills', { bill_no: `BILL-${due.slice(0, 4)}-${String(C.nextNo('bill-' + due.slice(0, 4))).padStart(5, '0')}`, enrollment_id: e.id, issued_on: today(), due_date: due, amount_due: amount, balance: c.balance + older, snapshot: JSON.stringify(snapshot), created_by: userId ?? null, auto });
}
def('bills.generate', 'bills.generate', ({ user }, a) => {
  const y = sy(); const due = date(a.due_date, 'Pay on or before'); need(due >= today(), 'The due date cannot be in the past.'); const w = ["e.sy_id=?", "e.status IN ('pending','enrolled')"]; const p = [y.id];
  if (a.enrollment_id) { w.push('e.id=?'); p.push(Number(a.enrollment_id)); } else if (a.section_id) { w.push('e.section_id=?'); p.push(Number(a.section_id)); } else if (a.grade_level_id) { w.push('e.grade_level_id=?'); p.push(Number(a.grade_level_id)); }
  const ids = []; let skipped = 0;
  for (const e of all(`${BILLED} WHERE ${w.join(' AND ')} ORDER BY g.sort, x.name, ${BYNAME}`, ...p)) { const id = makeBill(e, due, user.id); if (id) ids.push(id); else skipped++; }
  need(ids.length, 'No bill was made because nothing is due on or before that date.'); log(user, `Generated ${ids.length} bill(s) due ${due}`); return { ids, skipped };
});

// Automatic bills: a set number of days before each date in the student's own payment schedule.
const billDays = () => Number(C.getSetting('bill_days', '7')); const autoOn = () => C.getSetting('auto_bills', '1') === '1';
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const openLines = (id) => account(id).schedule.filter((l) => l.paid < l.amount && l.date > today());
const hasBill = (id, due) => Boolean(one('SELECT 1 ok FROM bills WHERE enrollment_id=? AND due_date=?', id, due));
function autoBills() {
  const y = currentSY(); if (!y || !autoOn()) return 0; const until = plusDays(today(), billDays()); const made = {};
  for (const e of all(`${BILLED} WHERE e.sy_id=? AND e.status IN ('pending','enrolled') ORDER BY g.sort, x.name, ${BYNAME}`, y.id)) for (const due of new Set(openLines(e.id).filter((l) => l.date <= until).map((l) => l.date))) if (!hasBill(e.id, due) && makeBill(e, due, null, 1)) made[due] = (made[due] || 0) + 1;
  for (const [due, n] of Object.entries(made)) log(null, `Made ${n} bill(s) automatically, due ${due}`); return Object.values(made).reduce((t, n) => t + n, 0);
}
def('bills.auto', 'bills.generate', () => {
  const y = sy(); const next = {}; for (const e of all("SELECT id FROM enrollments WHERE sy_id=? AND status IN ('pending','enrolled')", y.id)) for (const due of new Set(openLines(e.id).map((l) => l.date))) if (!hasBill(e.id, due)) next[due] = (next[due] || 0) + 1;
  const first = Object.keys(next).sort()[0]; const days = billDays();
  return { on: autoOn(), days, next: first ? { due: first, n: next[first], make: plusDays(first, -days) } : null, unopened: all('SELECT id FROM bills WHERE auto=1 AND opened_at IS NULL AND due_date>=? ORDER BY id', today()).map((r) => r.id) };
});
def('bills.setauto', 'bills.generate', ({ user }, a) => { const days = whole(a.days, 'Days before the due date', 1, 60); C.setSetting('auto_bills', bool(a.on)); C.setSetting('bill_days', days); log(user, bool(a.on) ? `Set bills to be made automatically ${days} day(s) before the due date` : 'Turned off automatic bills'); return { made: autoBills() }; });
def('bills.list', 'bills.generate', (_, a) => { const page = Math.max(0, Number(a.page) || 0); const size = 30; return { size, total: one('SELECT COUNT(*) n FROM bills').n, rows: all(`SELECT b.id, b.enrollment_id, b.auto, b.bill_no, b.issued_on, b.due_date, b.amount_due, e.student_id, ${NAME} name, g.name grade, x.name section FROM bills b JOIN enrollments e ON e.id=b.enrollment_id JOIN students s ON s.id=e.student_id
  JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id ORDER BY b.id DESC LIMIT ${size} OFFSET ?`, page * size).map((b) => { const left = account(b.enrollment_id, b.due_date).due_now; return { ...b, left }; }) }; });
def('bills.get', 'billing.view', ({ user }, a) => (a.ids || []).slice(0, 1500).map((id) => { const b = one('SELECT b.*, e.student_id FROM bills b JOIN enrollments e ON e.id=b.enrollment_id WHERE b.id=?', Number(id) || 0); need(b, 'The bill was not found.', 404); A.assertStudent(user, b.student_id); if (!b.opened_at && has(user, 'bills.generate')) run('UPDATE bills SET opened_at=? WHERE id=?', now(), b.id); return { ...b, note: C.getSetting('bill_note'), snapshot: JSON.parse(b.snapshot) }; }));
def('bills.of', 'billing.view', ({ user }, a) => { A.assertStudent(user, a.student_id); return all('SELECT b.id,b.bill_no,b.issued_on,b.due_date,b.amount_due FROM bills b JOIN enrollments e ON e.id=b.enrollment_id WHERE e.student_id=? ORDER BY b.id DESC LIMIT 20', Number(a.student_id)); });

// ===== Reports: each one returns a title, column names and rows. "m" marks money columns, "n" number columns. =====
const REPORTS = {
  enrollment: ['reports.view', 'Enrollment by grade level', 'Number of confirmed students, boys and girls, in every section', (a, y) => ({ columns: [['Grade level'], ['Section'], ['Adviser'], ['Boys', 'n'], ['Girls', 'n'], ['Total', 'n']],
    rows: all(`SELECT g.name a, COALESCE(x.name,'No section yet') b, COALESCE(u.full_name,'') c, SUM(s.sex='M') d, SUM(s.sex='F') f, COUNT(*) h FROM enrollments e JOIN students s ON s.id=e.student_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id LEFT JOIN users u ON u.id=x.adviser_id
      WHERE e.sy_id=? AND e.status='enrolled' GROUP BY g.id, x.id ORDER BY g.sort, x.name`, y.id).map(Object.values), total: true })],
  masterlist: ['reports.view', 'List of enrolled students', 'All confirmed students with their contact person', (a, y) => ({ columns: [['Student no.'], ['LRN'], ['Name'], ['Sex'], ['Grade level'], ['Section'], ['Contact person'], ['Contact number']],
    rows: all(`SELECT s.student_no a, COALESCE(s.lrn,'') b, ${NAME} c, CASE s.sex WHEN 'M' THEN 'Boy' ELSE 'Girl' END d, g.name f, COALESCE(x.name,'') h, s.guardian_name i, s.guardian_phone j FROM enrollments e JOIN students s ON s.id=e.student_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id
      WHERE e.sy_id=? AND e.status='enrolled' ${a.grade ? 'AND g.id=?' : ''} ORDER BY g.sort, x.name, ${BYNAME}`, ...[y.id, ...(a.grade ? [Number(a.grade)] : [])]).map(Object.values) }), ['grade']],
  grades: ['grades.view', 'Grades of a section', 'Approved grades in every subject, for one grading period or the final grade', (a) => {
    need(a.section, 'There are no sections yet for this school year. Create one first.'); const x = get('sections', a.section, 'The section'); const cards = roster(x.id).map((r) => reportCard(r.enrollment_id)); const t = a.term === 'final' ? null : Number(a.term || 1); const subj = cards[0]?.lines.map((l) => l.subject) || [];
    return { subtitle: `${cards[0]?.grade || ''} - ${x.name}, ${t ? `${per()} ${t}` : 'Final grades'}`, columns: [['Name'], ...subj.map((s) => [s, 'n']), ...(t ? [] : [['General average', 'n'], ['Result']])], rows: cards.map((c) => [c.name, ...c.lines.map((l) => (t ? l.terms[t - 1] : l.final) ?? ''), ...(t ? [] : [c.average ?? '', c.result ?? 'Not complete'])]) }; }, ['section', 'term']],
  attendance: ['grades.view', 'Attendance of a section', 'Days present, late and absent for each student', (a, y) => { need(a.section, 'There are no sections yet for this school year. Create one first.'); const x = get('sections', a.section, 'The section'); const t = a.term === 'final' ? 0 : Number(a.term || 1); const yy = sy(x.sy_id); const [from, to] = t ? T.termRange(yy, t) : [yy.start_date, yy.end_date];
    return { subtitle: `${one('SELECT name FROM grade_levels WHERE id=?', x.grade_level_id).name} - ${x.name}, ${t ? `${per()} ${t}` : 'Whole school year'}`, columns: [['Name'], ['Days recorded', 'n'], ['Present', 'n'], ['Late', 'n'], ['Absent', 'n'], ['Attendance rate', 'n']], rows: roster(x.id).map((r) => { const c = T.count(r.enrollment_id, from, to); return [r.name, c.days, c.attended - c.late, c.late, c.absent, c.rate == null ? '' : c.rate.toFixed(1) + '%']; }), empty: 'This section has no students yet.' }; }, ['section', 'term']],
  honors: ['grades.view', 'Academic Excellence Award', 'General average of 90 or higher with no final grade below 80, listed by name', (a, y) => { const l = all(`SELECT e.id FROM enrollments e JOIN grade_levels g ON g.id=e.grade_level_id JOIN students s ON s.id=e.student_id WHERE e.sy_id=? AND e.status='enrolled' AND g.grading='number' ORDER BY g.sort, ${BYNAME}`, y.id).map((e) => reportCard(e.id)).filter((c) => c.honors);
    return { columns: [['Name'], ['Grade level'], ['Section'], ['General average', 'n']], rows: l.map((c) => [c.name, c.grade, c.section || '', c.average]), empty: 'No student qualifies yet. This list fills in after all grading periods are approved.' }; }],
  collections: ['reports.finance', 'Collections', 'Every payment received between two dates', (a) => { const from = date(a.from || today(), 'From'); const to = date(a.to || today(), 'To'); need(from <= to, 'The "From" date must be before the "To" date.');
    const rows = all(`SELECT p.paid_on, p.receipt_no, COALESCE(p.official_no,'') o, ${NAME} name, g.name grade, p.method, COALESCE(u.full_name,'') u, p.amount FROM payments p JOIN enrollments e ON e.id=p.enrollment_id JOIN students s ON s.id=e.student_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN users u ON u.id=p.received_by WHERE p.voided_at IS NULL AND p.paid_on BETWEEN ? AND ? ORDER BY p.paid_on, p.id`, from, to);
    const by = {}; for (const r of rows) by[r.method] = (by[r.method] || 0) + r.amount; return { from, to, summary: Object.entries(by), columns: [['Date'], ['Receipt no.'], ['Official receipt no.'], ['Student'], ['Grade level'], ['How paid'], ['Received by'], ['Amount', 'm']], rows: rows.map(Object.values), total: true, empty: 'No payments were received on these dates.' }; }, ['from', 'to']],
  balances: ['reports.finance', 'Unpaid balances', 'Students who still have a balance, and how much is already late', (a, y) => { const rows = all(`SELECT e.id, s.student_no, ${NAME} name, g.name grade, COALESCE(x.name,'') section, COALESCE(s.guardian_phone,'') phone FROM enrollments e JOIN students s ON s.id=e.student_id JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id WHERE e.sy_id=? AND e.status<>'cancelled' ${a.grade ? 'AND g.id=?' : ''} ORDER BY g.sort, x.name, ${BYNAME}`, ...[y.id, ...(a.grade ? [Number(a.grade)] : [])]);
    return { columns: [['Student no.'], ['Name'], ['Grade level'], ['Section'], ['Contact number'], ['Total fees', 'm'], ['Paid', 'm'], ['Late', 'm'], ['Remaining balance', 'm']], rows: rows.map((r) => { const c = account(r.id); return [r.student_no, r.name, r.grade, r.section, r.phone, c.net, c.paid, c.overdue, c.balance]; }).filter((r) => r[8] > 0), total: true, empty: 'Everyone is fully paid.' }; }, ['grade']],
  discounts: ['reports.finance', 'Discounts given', 'All student discounts for the school year', (a, y) => { const rows = []; for (const e of all(`SELECT DISTINCT e.id, ${NAME} name, g.name grade, g.sort FROM enrollments e JOIN students s ON s.id=e.student_id JOIN grade_levels g ON g.id=e.grade_level_id JOIN student_discounts d ON d.enrollment_id=e.id WHERE e.sy_id=? AND e.status<>'cancelled' AND d.voided_at IS NULL ORDER BY g.sort, name`, y.id)) for (const d of account(e.id).discounts) if (d.amount && !d.offset) rows.push([e.name, e.grade, d.name, d.amount]);
    return { columns: [['Name'], ['Grade level'], ['Discount'], ['Amount', 'm']], rows, total: true, empty: 'No discounts have been given yet.' }; }],
};
def('reports.menu', null, ({ user }) => (['teacher', 'parent'].includes(user.role) ? [] : Object.entries(REPORTS).filter(([, r]) => has(user, r[0])).map(([id, r]) => ({ id, title: r[1], about: r[2], filters: r[4] || [], money: r[0] === 'reports.finance' }))));
def('reports.run', null, ({ user }, a) => {
  need(Object.hasOwn(REPORTS, a.id), 'The report was not found.', 404); const r = REPORTS[a.id]; const y = sy(a.sy_id); need(has(user, r[0]), 'You do not have permission to open this report.', 403);
  if (['teacher', 'parent'].includes(user.role)) { need(['grades', 'attendance'].includes(a.id) && user.role === 'teacher' && one('SELECT 1 ok FROM sections WHERE id=? AND adviser_id=?', Number(a.section) || 0, user.id), 'You do not have permission to open this report.', 403); }
  return { title: r[1], sy: y.name, terms: y.terms, ...r[3](a, y) };
});
def('reports.sections', ['reports.view', 'grades.view'], ({ user }) => (user.role === 'parent' ? [] : all('SELECT x.id, x.name, g.name grade, x.adviser_id FROM sections x JOIN grade_levels g ON g.id=x.grade_level_id WHERE x.sy_id=? ORDER BY g.sort, x.name', sy().id).filter((x) => user.role !== 'teacher' || x.adviser_id === user.id)));

// ===== Users and permissions =====
def('users.list', 'users.manage', () => all("SELECT id,full_name,username,phone,email,role,status,note,created_at,last_login FROM users ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, full_name").map((u) => ({ ...u,
  children: u.role === 'parent' ? all(`SELECT s.id, ${NAME} name FROM students s JOIN parent_students p ON p.student_id=s.id WHERE p.user_id=? ORDER BY ${BYNAME}`, u.id) : [] })));
const admins = () => one("SELECT COUNT(*) n FROM users WHERE role='admin' AND status='active'").n;
function setChildren(userId, ids) { run('DELETE FROM parent_students WHERE user_id=?', userId); for (const id of new Set((ids || []).map(Number))) insert('parent_students', { user_id: userId, student_id: get('students', id, 'The student').id }); }
def('users.decide', 'users.manage', ({ user }, a) => {
  const u = get('users', a.id, 'The user'); need(u.status === 'pending', 'This sign-up was already handled.');
  if (a.decision === 'approve') { const role = pick(a.role, Object.keys(A.ROLES), 'Role'); if (role === 'parent') { need((a.children || []).length, 'Please choose at least one child, so the parent can see the right records.'); setChildren(u.id, a.children); }
    update('users', u.id, { status: 'active', role, decided_by: user.id, decided_at: now() }); log(user, `Approved ${u.full_name} as ${A.ROLES[role]}`); }
  else { update('users', u.id, { status: 'rejected', decided_by: user.id, decided_at: now() }); log(user, `Declined the sign-up of ${u.full_name}`); }
  return { ok: true };
});
const tempPassword = () => { const c = 'abcdefghjkmnpqrstuvwxyz23456789'; return Array.from(require('node:crypto').randomBytes(10), (b) => c[b % c.length]).join(''); };
def('users.save', 'users.manage', ({ user }, a) => {
  const role = pick(a.role, Object.keys(A.ROLES), 'Role'); const r = { full_name: text(a.full_name, 'Full name', { required: true, max: 80 }), phone: text(a.phone, 'Mobile number', { max: 30 }), email: text(a.email, 'Email', { max: 100 }), role };
  let id = a.id; let password;
  if (id) { const u = get('users', id, 'The user'); if (u.role === 'admin' && role !== 'admin') need(admins() > 1 || u.status !== 'active', 'There must always be at least one active Admin.'); update('users', id, r); if (u.role !== role) run('DELETE FROM sessions WHERE user_id=?', id); }
  else { const username = A.usernameRule(a.username); need(!one('SELECT 1 ok FROM users WHERE username=?', username), 'That username is already taken. Please choose another one.'); password = tempPassword(); id = insert('users', { ...r, username, status: 'active', must_change: 1, ...A.makePassword(password), created_at: now(), decided_by: user.id, decided_at: now() }); }
  setChildren(id, role === 'parent' ? a.children : []); log(user, `Saved user account of ${r.full_name} (${A.ROLES[role]})`); return { ok: true, password };
});
def('users.reset', 'users.manage', ({ user }, a) => { const u = get('users', a.id, 'The user'); const password = tempPassword(); update('users', u.id, { ...A.makePassword(password), must_change: 1 }); run('DELETE FROM sessions WHERE user_id=?', u.id); log(user, `Reset the password of ${u.full_name}`); return { password }; });
def('users.power', 'users.manage', ({ user }, a) => { const u = get('users', a.id, 'The user'); const on = bool(a.on); need(on || u.id !== user.id, 'You cannot turn off your own account.'); need(on || u.role !== 'admin' || admins() > 1, 'There must always be at least one active Admin.');
  if (on && u.status === 'rejected') need(u.role !== 'parent' || one('SELECT 1 ok FROM parent_students WHERE user_id=?', u.id), 'Open "Edit" and choose the child of this parent first.');
  update('users', u.id, { status: on ? 'active' : 'off' }); run('DELETE FROM sessions WHERE user_id=?', u.id); log(user, `Turned ${on ? 'on' : 'off'} the account of ${u.full_name}`); return { ok: true }; });
def('roles.get', 'users.manage', () => ({ roles: Object.keys(A.ROLES).filter((r) => r !== 'admin'), perms: Object.entries(A.PERMS).filter(([p]) => !['users.manage', 'settings.manage'].includes(p)).map(([id, label]) => ({ id, label, allowed: Object.keys(A.ROLES).filter((r) => A.canGive(r, id)) })), given: all('SELECT role, perm FROM role_permissions') }));
def('roles.save', 'users.manage', ({ user }, a) => { run('DELETE FROM role_permissions'); for (const { role, perm } of a.given || []) if (A.ROLES[role] && role !== 'admin' && A.PERMS[perm] && A.canGive(role, perm)) run('INSERT OR IGNORE INTO role_permissions (role,perm) VALUES (?,?)', role, perm); log(user, 'Changed what each role can do'); return { ok: true }; });
def('activity.list', 'users.manage', (_, a) => { const page = Math.max(0, Number(a.page) || 0); const size = 50; return { size, total: one('SELECT COUNT(*) n FROM activity').n, rows: all('SELECT at,user_name,action FROM activity ORDER BY id DESC LIMIT ? OFFSET ?', size, page * size) }; });

// ===== Settings =====
const image = (v, label) => { if (!v) return ''; need(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 3e6, `The ${label} must be a PNG or JPG picture smaller than 2 MB.`); return v; };
def('settings.get', 'settings.manage', ({ port }) => ({ ...school(), pay_before_confirm: C.getSetting('pay_before_confirm') === '1', bill_note: C.getSetting('bill_note'), announcements: all('SELECT * FROM announcements ORDER BY posted_on DESC, id DESC'), backups: C.listBackups().slice(0, 15),
  addresses: Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${port}`), practice: C.getSetting('practice') === '1', data_folder: C.DATA_DIR }));
def('settings.save', 'settings.manage', ({ user }, a) => {
  const L = { school_name: ['School name', 90, true], tagline: ['Short message', 160], about: ['About the school', 1500], address: ['Address', 200], phone: ['Phone', 80], email: ['Email', 100], office_hours: ['Office hours', 120], school_id: ['DepEd School ID', 20], principal_name: ["Principal's name", 80], enroll_steps: ['How to enroll', 1500], requirements: ['Requirements', 1000, true], bill_note: ['Note on bills', 500] };
  for (const [k, [label, max, required]] of Object.entries(L)) if (k in a) C.setSetting(k, text(a[k], label, { max, required }) || '');
  if ('logo' in a) C.setSetting('logo', image(a.logo, 'logo')); if ('photo' in a) C.setSetting('photo', image(a.photo, 'photo'));
  if ('color' in a) C.setSetting('color', pick(a.color, ['green', 'blue', 'maroon', 'purple', 'brown'], 'School color'));
  for (const k of ['enrollment_open', 'pay_before_confirm']) if (k in a) C.setSetting(k, bool(a[k])); log(user, 'Changed school settings'); return { ok: true };
});
def('updates.get', 'settings.manage', ({ local }) => ({ ...U.info(), local }));
def('updates.save', 'settings.manage', ({ user, local }, a) => {
  need(local, 'For safety, the update settings can only be changed on the main computer.', 403); const x = { auto: Boolean(bool(a.auto)) };
  if ('repo' in a) { const r = String(a.repo || '').trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/(\.git)?\/?$/, ''); need(!r || /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(r), 'Please type the GitHub address like this: name/school-management-system'); x.repo = r; x.bad = []; }
  if (a.token) { x.token = text(a.token, 'Key', { max: 300 }); need(/^[A-Za-z0-9_]+$/.test(x.token), 'The key does not look right. Please copy it again.'); } if (bool(a.remove_token)) x.token = '';
  U.save(x); log(user, 'Changed the update settings'); return { ok: true };
});
def('announcements.save', 'settings.manage', ({ user }, a) => { const r = { title: text(a.title, 'Title', { required: true, max: 100 }), body: text(a.body, 'Message', { required: true, max: 1000 }), posted_on: date(a.posted_on || today(), 'Date') }; if (a.id) update('announcements', get('announcements', a.id, 'The announcement').id, r); else insert('announcements', r); log(user, `Posted announcement: ${r.title}`); return { ok: true }; });
def('announcements.remove', 'settings.manage', (_, a) => { run('DELETE FROM announcements WHERE id=?', Number(a.id)); return { ok: true }; });
// ----- Grading periods: trimester, quarterly, semester, or the school's own -----
function readPeriods(a, base) {
  const r = { terms: whole(a.terms ?? base?.terms ?? 3, 'Number of grading periods', 1, 6), period_name: text(a.period_name ?? base?.period_name ?? 'Term', 'Name of a grading period', { required: true, max: 20 }), exam_style: pick(a.exam_style ?? base?.exam_style ?? 'three', ['three', 'one'], 'Exams') };
  need(/^[\p{L} .-]+$/u.test(r.period_name), 'The name of a grading period can only have letters, for example Quarter.'); r.period_name = r.period_name[0].toUpperCase() + r.period_name.slice(1); return r;
}
function readEnds(a, r, old) {
  const given = Array.from({ length: r.terms - 1 }, (_, i) => a['t' + (i + 1)]).map((d, i) => (d ? date(d, `Last day of ${r.period_name} ${i + 1}`) : null)); const some = given.some(Boolean); need(!some || given.every(Boolean), 'Please fill in the last day of every grading period, or leave all of them blank.');
  const fits = (l) => [r.start_date, ...l, r.end_date].every((d, i, all_) => !i || all_[i - 1] < d); if (some) { need(fits(given), 'The last days must be in order, between the first and last day of classes.'); return JSON.stringify(given); }
  const kept = old && old.terms === r.terms && old.term_ends ? JSON.parse(old.term_ends) : null; return JSON.stringify(kept && fits(kept) && a.t1 === undefined ? kept : C.usualTermEnds(r.start_date, r.end_date, r.terms));
}
// Going from more to fewer periods is only possible when the removed ones are still empty.
function checkFewer(y, terms) {
  if (terms >= y.terms) return; const used = one(`SELECT MAX(n) n FROM (SELECT MAX(q.term) n FROM assessments q JOIN classes c ON c.id=q.class_id JOIN sections x ON x.id=c.section_id WHERE x.sy_id=?1 UNION ALL SELECT MAX(m.term) FROM letter_marks m JOIN enrollments e ON e.id=m.enrollment_id WHERE e.sy_id=?1
    UNION ALL SELECT MAX(t.term) FROM term_grades t JOIN enrollments e ON e.id=t.enrollment_id WHERE e.sy_id=?1 UNION ALL SELECT MAX(k.term) FROM conduct_marks k JOIN enrollments e ON e.id=k.enrollment_id WHERE e.sy_id=?1)`, y.id).n || 0;
  need(used <= terms, `There are already records in ${y.period_name} ${used}, so you cannot have fewer than ${used} grading periods this school year.`);
}
const renameExams = (old, r) => { const a = G.examName(old.period_name); const b = G.examName(r.period_name); if (a !== b) run("UPDATE assessments SET title=? WHERE part='TE' AND title=? AND class_id IN (SELECT c.id FROM classes c JOIN sections x ON x.id=c.section_id WHERE x.sy_id=?)", b, a, old.id); };
def('periods.get', 'settings.manage', () => { const y = sy(); return { sy: y.name, terms: y.terms, period_name: y.period_name, exam_style: y.exam_style, ends: JSON.parse(y.term_ends || '[]'), systems: SYSTEMS, approved: Boolean(one('SELECT 1 ok FROM term_grades t JOIN enrollments e ON e.id=t.enrollment_id WHERE e.sy_id=?', y.id)) }; });
def('periods.save', 'settings.manage', ({ user }, a) => {
  const y = sy(); const r = readPeriods(a, y); checkFewer(y, r.terms); r.term_ends = readEnds({ t1: '', ...a }, { ...y, ...r }, y); update('school_years', y.id, r); renameExams(y, r); log(user, `Set the grading periods of ${y.name}: ${r.terms} (${r.period_name}), ${r.exam_style === 'one' ? 'one exam' : 'two summative tests and one exam'} in each`); return { ok: true };
});
def('years.save', 'settings.manage', ({ user }, a) => {
  const old = a.id ? get('school_years', a.id, 'The school year') : null; const r = { name: text(a.name, 'School year', { required: true, max: 20 }), start_date: date(a.start_date, 'First day of classes'), end_date: date(a.end_date, 'Last day of classes'), ...readPeriods(a, old || currentSY()), grading: old ? old.grading : pick(a.grading === 'school' ? 'adjusted' : a.grading, ['adjusted', 'zero'], 'How grades are computed'),
    class_days: whole(a.class_days ?? old?.class_days ?? 201, 'Class days in the school year', 1, 300), att_weight: whole(a.att_weight ?? old?.att_weight ?? 0, 'Attendance in the grade', 0, 30), late_credit: Number(pick(String(a.late_credit ?? old?.late_credit ?? 100), ['100', '50', '0'], 'A late day counts as')) };
  need(r.start_date < r.end_date, 'The first day must be before the last day.'); need(!one('SELECT 1 ok FROM school_years WHERE name=? AND id<>?', r.name, old?.id ?? 0), 'That school year already exists.');
  r.term_ends = readEnds(a, r, old); if (old) { checkFewer(old, r.terms); update('school_years', old.id, r); renameExams(old, r); }
  else { const from = currentSY(); if (a.grading === 'school' && from?.own_table) Object.assign(r, { own_table: from.own_table, use_own: 1 }); const id = insert('school_years', { ...r, is_current: 0 });
    if (from && bool(a.copy)) { const shift = Number(r.start_date.slice(0, 4)) - Number(from.start_date.slice(0, 4)); const move = (d) => { const [Y, M, D] = d.split('-').map(Number); const last = new Date(Date.UTC(Y + shift, M, 0)).getUTCDate(); return `${Y + shift}-${String(M).padStart(2, '0')}-${String(Math.min(D, last)).padStart(2, '0')}`; };
      run('INSERT INTO fees (sy_id,grade_level_id,name,category,amount,automatic,at_enrollment,from_tuition,active) SELECT ?,grade_level_id,name,category,amount,automatic,at_enrollment,from_tuition,1 FROM fees WHERE sy_id=? AND active=1', id, from.id);
      for (const p of all('SELECT * FROM plans WHERE sy_id=? AND active=1', from.id)) insert('plans', { sy_id: id, name: p.name, schedule: JSON.stringify(JSON.parse(p.schedule).map((s) => ({ ...s, date: move(s.date) }))) });
      run('INSERT INTO sections (sy_id,grade_level_id,name,room,capacity) SELECT ?,grade_level_id,name,room,capacity FROM sections WHERE sy_id=?', id, from.id); } }
  log(user, `Saved school year ${r.name}`); return { ok: true };
});
// Transmutation: turning the computed average into the term grade
def('transmute.get', 'settings.manage', () => { const y = sy(); return { sy: y.name, method: y.use_own ? 'school' : y.grading, own: y.own_table ? JSON.parse(y.own_table) : null, presets: G.PRESETS, approved: Boolean(one('SELECT 1 ok FROM term_grades t JOIN enrollments e ON e.id=t.enrollment_id WHERE e.sy_id=?', y.id)) }; });
def('transmute.save', 'settings.manage', ({ user }, a) => {
  const y = sy(); const method = pick(a.method, ['adjusted', 'zero', 'school'], 'How the grade is made');
  if (method !== 'school') update('school_years', y.id, { grading: method, use_own: 0 });
  else {
    const t = (Array.isArray(a.table) ? a.table : []).map((r, i) => { const low = Number(r?.[0]); const g = Number(r?.[1]); need(String(r?.[0] ?? '').trim() !== '' && low >= 0 && low <= 100 && Math.abs(low * 100 - Math.round(low * 100)) < 1e-6, `Line ${i + 1}: type a computed average from 0 to 100, with up to 2 decimals.`); need(String(r?.[1] ?? '').trim() !== '' && Number.isInteger(g) && g >= 0 && g <= 100, `Line ${i + 1}: the grade must be a whole number from 0 to 100.`); return [Math.round(low * 100) / 100, g]; }).sort((p, q) => q[0] - p[0]);
    need(t.length >= 2 && t.length <= 101, 'The table needs 2 to 101 lines.'); need(t.at(-1)[0] === 0, 'The table must have a line that starts at 0, so that every student gets a grade.');
    t.forEach((r, i) => { if (!i) return; need(r[0] !== t[i - 1][0], `Two lines start at ${r[0]}. Please remove one of them.`); need(r[1] <= t[i - 1][1], `A computed average of ${r[0]} gives ${r[1]}, but ${t[i - 1][0]} gives only ${t[i - 1][1]}. A higher average cannot get a lower grade.`); });
    update('school_years', y.id, { own_table: JSON.stringify(t), use_own: 1 });
  }
  log(user, `Changed the transmutation for School Year ${y.name}: ${{ adjusted: 'DepEd table', zero: 'no transmutation', school: "the school's own table" }[method]}`); return { ok: true };
});
def('years.current', 'settings.manage', ({ user }, a) => { const y = get('school_years', a.id, 'The school year'); run('UPDATE school_years SET is_current=0'); update('school_years', y.id, { is_current: 1 }); syncClasses(); log(user, `Made ${y.name} the current school year`); return { ok: true }; });
def('practice.clear', 'settings.manage', ({ user, ctx }, a) => {
  need(String(a.confirm || '').trim().toUpperCase() === 'CLEAR', 'Please type the word CLEAR to continue.'); need(C.getSetting('practice') === '1', 'There is no practice data to clear.');
  const own = user.is_sample; need(!own, 'Please log in with your own Admin account to do this.');
  for (const t of ['conduct_marks', 'conduct_status', 'attendance', 'bills', 'payments', 'student_discounts', 'charges', 'term_grades', 'submissions', 'letter_marks', 'scores', 'assessments', 'classes', 'enrollments', 'sections', 'parent_students', 'students', 'announcements', 'counters']) run(`DELETE FROM ${t}`);
  run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_sample=1)'); run('UPDATE users SET decided_by=NULL WHERE decided_by IN (SELECT id FROM users WHERE is_sample=1)'); run('DELETE FROM users WHERE is_sample=1'); run('DELETE FROM activity'); C.setSetting('practice', '0'); log(user, 'Cleared the practice data'); return { ok: true };
});

module.exports = { autoBills, api, addAutomaticFees, syncClasses, account };
