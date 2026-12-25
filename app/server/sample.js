'use strict';
// Made-up students, staff, payments and grades for practice. Cleared from Settings.
const C = require('./core');
const A = require('./access');
const PASSWORD = 'practice123';

function load(adminId) {
  const { api, addAutomaticFees, syncClasses, account } = require('./api');
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; const from = (l) => l[Math.floor(rnd() * l.length)]; const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const y = C.currentSY(); const Y = Number(y.start_date.slice(0, 4)); const today = C.today();
  C.setSetting('practice', '1');
  for (const [k, v] of Object.entries({ address: '12 Sampaguita Street, Barangay Maligaya', phone: '(02) 8555 0142', email: 'office@school.example', office_hours: 'Monday to Friday, 7:00 AM to 4:00 PM', principal_name: 'Corazon M. Villareal',
    about: 'We are a small elementary school where every teacher knows every child by name. Our pupils learn to read well, count well, and treat other people well.' })) C.setSetting(k, v);
  const pw = A.makePassword(PASSWORD);
  const user = (full_name, username, role, status = 'active', note = null) => C.insert('users', { full_name, username, role, status, note, phone: '0917 555 0' + between(100, 199), ...pw, is_sample: 1, created_at: C.now() });
  const principal = user('Corazon M. Villareal', 'principal', 'principal'); const registrar = user('Lourdes P. Santiago', 'registrar', 'registrar'); const cashier = user('Rodel T. Manalo', 'cashier', 'cashier');
  const teachers = [user('Marites D. Aquino', 'teacher', 'teacher'), ...[['Jun B. Salonga', 'teacher2'], ['Rowena C. Abad', 'teacher3'], ['Fe L. Marasigan', 'teacher4'], ['Noel S. Pangilinan', 'teacher5'], ['Imelda R. Cortez', 'teacher6'], ['Arnel V. Bautista', 'teacher7']].map(([n, u]) => user(n, u, 'teacher'))];
  user('Grace O. Del Mundo', 'grace', 'teacher', 'pending', 'Applying as Grade 2 teacher'); user('Ramon S. Evangelista', 'ramon', 'parent', 'pending', 'Father of a Grade 3 pupil');
  const as = (id) => { const u = C.one('SELECT * FROM users WHERE id=?', id); u.perms = A.permsOf(u); return { user: u }; };
  const ctx = { admin: as(adminId), principal: as(principal), registrar: as(registrar), cashier: as(cashier) };

  const levels = C.all('SELECT * FROM grade_levels ORDER BY sort');
  const fee = (name, category, amount, grade_level_id = null, automatic = 1) => C.insert('fees', { sy_id: y.id, name, category, amount: amount * 100, grade_level_id, automatic });
  levels.forEach((g, i) => { fee('Tuition fee', 'Tuition', i === 0 ? 22000 : i < 4 ? 25000 : 27500, g.id); });
  fee('Miscellaneous fee', 'Miscellaneous', 4500); fee('Books', 'Books and supplies', 3800); fee('School ID and handbook', 'Miscellaneous', 350); const trip = fee('Educational trip', 'Activities', 1200, null, 0); fee('PE uniform', 'Uniform', 850, null, 0);

  const names = ['Sampaguita', 'Rosal', 'Ilang-Ilang', 'Narra', 'Mabini', 'Rizal', 'Bonifacio'];
  // The sample "teacher" login handles Grade 4, the most complete class record.
  const adviser = [1, 2, 3, 4, 0, 5, 6];
  const sections = levels.map((g, i) => C.insert('sections', { sy_id: y.id, grade_level_id: g.id, name: names[i], adviser_id: teachers[adviser[i]], room: 'Room ' + (101 + i), capacity: 35 }));
  syncClasses();
  const hours = ['7:30 - 8:20', '8:20 - 9:10', '9:30 - 10:20', '10:20 - 11:10', '1:00 - 1:50', '1:50 - 2:40', '2:40 - 3:30', '3:30 - 4:00'];
  sections.forEach((x, i) => C.all('SELECT c.id FROM classes c JOIN subjects j ON j.id=c.subject_id WHERE c.section_id=? ORDER BY j.sort', x).forEach((c, k) => C.update('classes', c.id, { teacher_id: teachers[adviser[i]], schedule: `Mon to Fri, ${hours[k]}` })));

  const boys = ['Miguel', 'Gabriel', 'Joshua', 'Angelo', 'Nathan', 'Paolo', 'Rafael', 'Andrei', 'Lorenzo', 'Marco', 'Elijah', 'Santino', 'Jericho', 'Carlo', 'Emman', 'Tomas'];
  const girls = ['Sofia', 'Althea', 'Princess', 'Bianca', 'Jasmine', 'Andrea', 'Mikaela', 'Trisha', 'Hannah', 'Katrina', 'Isabel', 'Lia', 'Denise', 'Camille', 'Rhea', 'Tala'];
  const last = ['Reyes', 'Santos', 'Cruz', 'Garcia', 'Mendoza', 'Torres', 'Flores', 'Ramos', 'Castillo', 'Navarro', 'Domingo', 'Salazar', 'Mercado', 'Aguilar', 'Pascual', 'Velasco', 'Ocampo', 'Tolentino', 'Dizon', 'Lacson', 'Magsaysay', 'Panganiban', 'Quizon', 'Soriano', 'Valdez', 'Zamora', 'Bernardo', 'Alcantara', 'Enriquez', 'Gonzaga', 'Hidalgo', 'Ignacio'];
  const plans = C.all('SELECT id FROM plans WHERE sy_id=? ORDER BY id', y.id).map((p) => p.id); const discounts = C.all('SELECT id FROM discounts ORDER BY id').map((d) => d.id); const reqs = C.getSetting('requirements').split('\n');
  let k = 0; const made = [];
  const student = (level, state) => {
    const sex = k % 2 ? 'F' : 'M'; const ln = last[(k * 5) % 32]; const fn = (sex === 'M' ? boys : girls)[((k >> 1) + (k >> 5) * 5) % 16]; const mom = from(girls); const n = k + 1;
    const r = api['enroll.create'].fn(ctx.registrar, { grade_level_id: levels[level].id, plan_id: plans[k % 5 === 0 ? 0 : k % 2 ? 2 : 1], type: state === 'pending' ? 'Transferee' : 'Old student', requirements: state === 'pending' ? reqs.slice(0, 2) : k % 7 ? reqs : reqs.slice(0, 3),
      student: { last_name: ln, first_name: fn, middle_name: from(last), sex, birthdate: `${Y - 5 - level}-${String(between(1, 12)).padStart(2, '0')}-${String(between(1, 28)).padStart(2, '0')}`, lrn: String(136700000000 + n * 137), address: `${between(1, 250)} ${from(['Mabini', 'Rizal', 'Luna', 'Bonifacio', 'Del Pilar'])} Street, Barangay ${from(['Maligaya', 'San Roque', 'Santo Niño', 'Bagong Silang'])}`,
        mother_name: `${mom} ${ln}`, guardian_name: `${mom} ${ln}`, guardian_relation: 'Mother', guardian_phone: `0918 555 0${between(100, 199)}`, medical_notes: k % 11 === 3 ? 'Allergic to peanuts' : '' } });
    if (state !== 'pending') C.update('enrollments', r.id, { created_at: (y.start_date < today ? y.start_date : today) + ' 08:00:00' });
    if (k % 9 === 4) api['charges.discount'].fn(ctx.cashier, { enrollment_id: r.id, discount_id: discounts[0] });
    if (state !== 'pending') { api['enroll.confirm'].fn(ctx.registrar, { ids: [r.id] }); if (state === 'placed') C.update('enrollments', r.id, { section_id: sections[level] }); }
    // Most families have paid what is due so far; some are one payment behind.
    const pays = (date, amount) => { if (amount > 0) api['payments.add'].fn(ctx.cashier, { enrollment_id: r.id, amount: (amount / 100).toFixed(2), method: k % 3 === 1 ? 'GCash' : 'Cash', reference: k % 3 === 1 ? '90' + between(10000000, 99999999) : '', paid_on: date, payer: `${mom} ${ln}` }); };
    if (state !== 'pending') { const due = account(r.id).schedule.filter((l) => l.date <= today); const upto = k % 6 === 2 ? due.slice(0, -1) : due; if (!due.length) pays(today, account(r.id).schedule[0].amount); for (const l of upto) pays(l.date, l.amount); if (k % 13 === 5) pays(today, Math.min(150000, account(r.id).balance)); }
    k++; made.push({ ...r, level }); return r;
  };
  for (let i = 0; i < 7; i++) for (let j = 0; j < 8; j++) student(i, 'placed');
  student(1, 'waiting'); student(4, 'waiting'); student(0, 'pending'); student(2, 'pending'); student(4, 'pending');

  const parent = user('Bianca Reyes', 'parent', 'parent'); const g4 = made.filter((m) => m.level === 4); for (const m of [g4[1], made.filter((m) => m.level === 1)[2]]) C.insert('parent_students', { user_id: parent, student_id: m.student_id });
  api['charges.add'].fn(ctx.cashier, { enrollment_id: g4[1].id, name: 'Educational trip', category: 'Activities', amount: '1200', due_date: today }); void trip;

  attendance();
  const talent = new Map(made.map((m) => [m.id, 0.70 + rnd() * 0.27]));
  const fill = (classId, term, skip = 0) => {
    const c = C.one('SELECT c.*, g.grading, j.sort FROM classes c JOIN sections x ON x.id=c.section_id JOIN grade_levels g ON g.id=x.grade_level_id JOIN subjects j ON j.id=c.subject_id WHERE c.id=?', classId); const list = C.all("SELECT id FROM enrollments WHERE section_id=? AND status='enrolled'", c.section_id);
    if (c.grading === 'number') { api['assessments.usual'].fn(ctx.admin, { class_id: classId, term }); const acts = C.all('SELECT * FROM assessments WHERE class_id=? AND term=? ORDER BY id', classId, term); for (const q of acts.slice(0, acts.length - skip)) for (const e of list) C.insert('scores', { assessment_id: q.id, enrollment_id: e.id, score: Math.max(0, Math.min(q.max_score, Math.round(q.max_score * (talent.get(e.id) + (rnd() - 0.5) * 0.16)))) }); }
    else for (const e of list) { const t = talent.get(e.id) + (rnd() - 0.5) * 0.1; C.insert('letter_marks', { class_id: classId, enrollment_id: e.id, term, mark: c.grading === 'letter' ? (t > 0.88 ? 'A' : t > 0.78 ? 'B' : 'C') : t > 0.8 ? 'CO' : 'DV' }); }
  };
  const send = (id, term) => api['grades.submit'].fn(as(C.one('SELECT teacher_id t FROM classes WHERE id=?', id).t), { class_id: id, term });
  for (const x of sections) for (const c of C.all('SELECT id FROM classes WHERE section_id=?', x)) { fill(c.id, 1); send(c.id, 1); api['grades.decide'].fn(ctx.principal, { class_id: c.id, term: 1, decision: 'approve' }); }
  const g4classes = C.all('SELECT c.id FROM classes c JOIN subjects j ON j.id=c.subject_id WHERE c.section_id=? ORDER BY j.sort', sections[4]).map((c) => c.id);
  g4classes.slice(0, 3).forEach((id) => { fill(id, 2); send(id, 2); }); api['grades.decide'].fn(ctx.principal, { class_id: g4classes[0], term: 2, decision: 'approve' }); api['grades.decide'].fn(ctx.principal, { class_id: g4classes[2], term: 2, decision: 'return', note: 'Please check the Term Exam scores. Two of them look too low.' });
  fill(g4classes[4], 2, 2);
  // Conduct: Term 1 is approved for everyone, and Grade 4 has started Term 2.
  const items = C.all('SELECT id FROM conduct_items WHERE active=1 ORDER BY sort').map((i) => i.id); const behave = (id) => { const t = talent.get(id) + (rnd() - 0.4) * 0.3; return t > 0.82 ? 'AO' : t > 0.7 ? 'SO' : 'RO'; };
  for (const x of sections) { const adv = as(C.one('SELECT adviser_id a FROM sections WHERE id=?', x).a); for (const e of C.all("SELECT id FROM enrollments WHERE section_id=? AND status='enrolled'", x)) items.forEach((i, n) => { api['conduct.save'].fn(adv, { section_id: x, term: 1, enrollment_id: e.id, item_id: i, mark: behave(e.id) }); if (x === sections[4] && n < 2) api['conduct.save'].fn(adv, { section_id: x, term: 2, enrollment_id: e.id, item_id: i, mark: behave(e.id) }); }); api['conduct.submit'].fn(adv, { section_id: x, term: 1 }); api['conduct.decide'].fn(ctx.principal, { section_id: x, term: 1, decision: 'approve' }); }
  C.insert('announcements', { title: 'Classes resume after the holidays', body: 'Classes begin again in January. Please check that your child has a complete uniform and school ID.', posted_on: today });
  C.insert('announcements', { title: 'Parents can now see report cards online', body: 'Sign up for a parent account on this page. The school office will check and approve your account.', posted_on: today });
}
// Made-up attendance for the made-up students only (recognized by their practice phone numbers).
function attendance() {
  const y = C.currentSY(); if (!y || C.getSetting('practice') !== '1') return; const today = C.today(); let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const list = C.all("SELECT e.id, e.section_id, x.adviser_id FROM enrollments e JOIN sections x ON x.id=e.section_id JOIN students s ON s.id=e.student_id JOIN users u ON u.id=x.adviser_id AND u.is_sample=1 WHERE e.sy_id=? AND e.status='enrolled' AND s.guardian_phone LIKE '0918 555 0%' AND CAST(substr(s.student_no,6) AS INTEGER) <= 200 ORDER BY e.id", y.id);
  const from = Date.parse(y.start_date + 'T00:00:00Z'); const end = y.end_date < today ? y.end_date : today; const christmas = `${y.start_date.slice(0, 4)}-12-18`; const back = `${Number(y.start_date.slice(0, 4)) + 1}-01-04`;
  for (let t = from; ; t += 864e5) { const d = new Date(t); const day = d.toISOString().slice(0, 10); if (day > end || day === today) break; if ([0, 6].includes(d.getUTCDay()) || (day > christmas && day < back)) continue;
    list.forEach((e, i) => { const often = i % 23 === 9 ? 0.26 : 0.03; const r = rnd(); const mark = r < often ? 'A' : r < often + 0.05 ? 'L' : 'P'; C.run('INSERT OR IGNORE INTO attendance (enrollment_id,day,mark,note,section_id,saved_by,saved_at) VALUES (?,?,?,?,?,?,?)', e.id, day, mark, mark === 'A' && r < often / 2 ? 'Fever' : null, e.section_id, e.adviser_id, day + ' 07:45:00'); }); }
}
// Practice data made by the first version: add attendance and give each class to its adviser.
function refresh() {
  if (C.getSetting('practice') !== '1') return;
  C.run("UPDATE classes SET teacher_id=(SELECT adviser_id FROM sections x WHERE x.id=classes.section_id) WHERE teacher_id IN (SELECT id FROM users WHERE is_sample=1 AND role='teacher') AND section_id IN (SELECT x.id FROM sections x JOIN users u ON u.id=x.adviser_id WHERE u.is_sample=1)");
  attendance();
}
module.exports = { load, refresh, PASSWORD };
