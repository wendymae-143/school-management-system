'use strict';
// Student accounts: what is owed, what is paid, and what is due by a given date. All amounts are whole centavos.
const { one, all, today } = require('./core');

function account(enrollmentId, asOf = today()) {
  const e = one(`SELECT e.*, sy.name sy, g.name grade, x.name section, p.name plan, p.schedule FROM enrollments e JOIN school_years sy ON sy.id=e.sy_id
    JOIN grade_levels g ON g.id=e.grade_level_id LEFT JOIN sections x ON x.id=e.section_id LEFT JOIN plans p ON p.id=e.plan_id WHERE e.id=?`, enrollmentId);
  const charges = all('SELECT * FROM charges WHERE enrollment_id=? ORDER BY id', enrollmentId);
  const discounts = all('SELECT * FROM student_discounts WHERE enrollment_id=? ORDER BY id', enrollmentId);
  const payments = all('SELECT p.*, u.full_name received_by_name FROM payments p LEFT JOIN users u ON u.id=p.received_by WHERE p.enrollment_id=? ORDER BY p.paid_on, p.id', enrollmentId);

  const live = charges.filter((c) => !c.voided_at);
  const sum = (l) => l.reduce((t, c) => t + c.amount, 0);
  const total = sum(live); const tuition = sum(live.filter((c) => c.category === 'Tuition'));

  // Discounts are worked out from the current charges and can never be more than what they apply to.
  let leftAll = total; let leftTuition = tuition;
  for (const d of discounts) {
    if (d.voided_at) { d.amount = 0; continue; }
    const base = d.applies_to === 'tuition' ? tuition : total;
    const room = d.applies_to === 'tuition' ? Math.min(leftTuition, leftAll) : leftAll;
    d.amount = Math.max(0, Math.min(room, d.kind === 'percent' ? Math.round((base * d.value) / 10000) : d.value));
    leftAll -= d.amount; if (d.applies_to === 'tuition') leftTuition -= d.amount;
  }
  const discount = sum(discounts); const net = total - discount;
  const paid = sum(payments.filter((p) => !p.voided_at));

  // Charges with their own due date are billed on that date; everything else follows the payment plan.
  const dated = live.filter((c) => c.due_date);
  const planTotal = Math.max(0, sum(live.filter((c) => !c.due_date)) - discount);
  let extra = Math.max(0, discount - sum(live.filter((c) => !c.due_date)));
  const lines = []; let run = 0; let pct = 0;
  // A student who enrolls late owes the earlier payments on the day of enrollment, not before it.
  const started = e.created_at.slice(0, 10);
  const schedule = e.schedule ? JSON.parse(e.schedule).map((s) => ({ ...s, date: s.date < started ? started : s.date })) : [{ label: 'Full payment', date: started, percent: 100 }];
  schedule.forEach((s, i) => {
    pct += s.percent;
    const upTo = i === schedule.length - 1 ? planTotal : Math.round((planTotal * pct) / 100);
    if (upTo - run > 0) lines.push({ label: s.label, date: s.date, amount: upTo - run });
    run = upTo;
  });
  // Payments whose dates had passed before enrollment are shown as one line, not many lines due on the same day.
  const past = lines.filter((l) => l.date === started);
  if (past.length > 1) { lines.splice(0, past.length, { label: 'Payments up to enrollment day', date: started, amount: past.reduce((t, l) => t + l.amount, 0) }); }
  for (const c of dated) { const cut = Math.min(extra, c.amount); extra -= cut; if (c.amount - cut > 0) lines.push({ label: c.name, date: c.due_date, amount: c.amount - cut }); }
  lines.sort((a, b) => a.date.localeCompare(b.date));
  let money = paid;
  for (const l of lines) { l.paid = Math.min(money, l.amount); money -= l.paid; l.status = l.paid === l.amount ? 'Paid' : l.date < asOf ? 'Overdue' : l.paid ? 'Partly paid' : 'Not yet due'; if (l.date === asOf && l.paid < l.amount) l.status = 'Due today'; }
  const owed = (test) => lines.filter(test).reduce((t, l) => t + l.amount - l.paid, 0);
  const next = lines.find((l) => l.paid < l.amount && l.date > asOf);
  delete e.schedule;
  return { enrollment: e, charges, discounts, payments, schedule: lines, total, discount, net, paid, balance: net - paid,
    due_now: owed((l) => l.date <= asOf), overdue: owed((l) => l.date < asOf), next_due: next ? { date: next.date, amount: next.amount - next.paid, label: next.label } : null };
}

// Balance left from other school years (cancelled enrollments are not counted)
function olderBalance(studentId, exceptEnrollmentId) {
  return all("SELECT id FROM enrollments WHERE student_id=? AND id<>? AND status<>'cancelled'", studentId, exceptEnrollmentId).reduce((t, e) => t + account(e.id).balance, 0);
}
module.exports = { account, olderBalance };
