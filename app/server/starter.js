'use strict';
// What a new school starts with. Everything here can be changed later inside the app.
const C = require('./core');
const A = require('./access');

const LEVELS = [['Kindergarten', 'kinder'], ['Grade 1', 'letter'], ['Grade 2', 'number'], ['Grade 3', 'number'], ['Grade 4', 'number'], ['Grade 5', 'number'], ['Grade 6', 'number']];
const G = 'GMRC';
const SUBJECTS = {
  Kindergarten: ['Literacy, Language and Communication', 'Mathematics', 'Understanding the Environment', 'Social and Emotional Development', 'Values Development', 'Physical Health and Motor Development', 'Creative Development'],
  'Grade 1': ['Language', 'Reading and Literacy', 'Mathematics', 'Makabansa', G],
  'Grade 2': ['Filipino', 'English', 'Mathematics', 'Makabansa', G],
  'Grade 3': ['Filipino', 'English', 'Mathematics', 'Science', 'Makabansa', G],
  'Grade 4': ['Filipino', 'English', 'Mathematics', 'Science', 'Araling Panlipunan', 'EPP', 'MAPEH', G],
};
SUBJECTS['Grade 5'] = SUBJECTS['Grade 6'] = SUBJECTS['Grade 4'];

function starter({ name, y, terms = y >= 2026 ? 3 : 4, period_name = terms === 4 ? 'Quarter' : 'Term', exam_style = 'three' }) {
  LEVELS.forEach(([n, grading], i) => {
    const id = C.insert('grade_levels', { name: n, sort: i, grading });
    SUBJECTS[n].forEach((s, k) => {
      const hands = ['EPP', 'MAPEH'].includes(s);
      C.insert('subjects', { grade_level_id: id, name: s, sort: k + 1, ww: 20, pt: hands ? 60 : 50, ex: hands ? 20 : 30, by_domain: s === G && Number(n.slice(-1)) >= 4 && n !== 'Kindergarten' ? 1 : 0 });
    });
  });
  for (const [role, list] of Object.entries(A.DEFAULTS)) for (const perm of list) C.insert('role_permissions', { role, perm });
  const sy = C.insert('school_years', { name: `${y}-${y + 1}`, start_date: `${y}-06-08`, end_date: `${y + 1}-04-08`, terms, period_name, exam_style, grading: y >= 2027 ? 'zero' : 'adjusted', is_current: 1, term_ends: JSON.stringify(C.usualTermEnds(`${y}-06-08`, `${y + 1}-04-08`, terms)), class_days: 201 });
  const plan = (n, list) => C.insert('plans', { sy_id: sy, name: n, schedule: JSON.stringify(list.map(([label, date, percent]) => ({ label, date, percent }))) });
  plan('Full payment', [['Full payment', `${y}-06-08`, 100]]);
  plan('Three payments (every term)', [['First payment', `${y}-06-08`, 40], ['Second payment', `${y}-09-18`, 30], ['Third payment', `${y + 1}-01-08`, 30]]);
  plan('Monthly', ['June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March'].map((m, i) => [m, `${i < 7 ? y : y + 1}-${String(((i + 5) % 12) + 1).padStart(2, '0')}-08`, 10]));
  for (const [n, kind, value, applies_to] of [['Sibling discount', 'percent', 1000, 'tuition'], ['Full payment discount', 'percent', 500, 'tuition'], ["Teacher's child discount", 'percent', 5000, 'tuition']]) C.insert('discounts', { name: n, kind, value, applies_to });
  const set = {
    school_name: name, tagline: 'A caring place to learn, from Kindergarten to Grade 6.', color: 'green', enrollment_open: '1', pay_before_confirm: '0', practice: '0',
    about: '', address: '', phone: '', email: '', office_hours: '', logo: '', photo: '', school_id: '', principal_name: '',
    enroll_steps: 'Visit the school office with the requirements.\nThe Registrar records the student and gives you the list of fees.\nPay the first payment at the Cashier and keep your receipt.\nThe Registrar confirms the enrollment and tells you the section.',
    requirements: 'PSA birth certificate\nReport card from the last school year\nCertificate of good moral character\nTwo 2x2 ID pictures',
    bill_note: 'Please bring this bill when you pay at the Cashier. If you have already paid, please disregard this bill.',
  };
  for (const [k, v] of Object.entries(set)) C.setSetting(k, v);
  return sy;
}
module.exports = { starter };
