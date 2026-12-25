'use strict';
// Student accounts: what is owed, what is paid, and what is due by a given date. All amounts are whole centavos.
const { one, all, today, getSetting } = require('./core');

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
  // Fees that are part of the tuition: the family pays them separately, and the same amount is taken off the tuition.
  const offsets = [];
  for (const c of live.filter((x) => x.from_tuition && x.category !== 'Tuition')) {
    const amount = Math.min(c.amount, leftTuition); if (amount <= 0) continue;
    offsets.push({ offset: true, charge_id: c.id, name: `${c.name}, taken off tuition`, kind: 'amount', amount, created_at: c.created_at }); leftAll -= amount; leftTuition -= amount;
  }
  const realTotal = leftAll;
  for (const d of discounts) {
    if (d.voided_at) { d.amount = 0; continue; }
    const base = d.applies_to === 'tuition' ? tuition : realTotal;
    const room = d.applies_to === 'tuition' ? Math.min(leftTuition, leftAll) : leftAll;
    d.amount = Math.max(0, Math.min(room, d.kind === 'percent' ? Math.round((base * d.value) / 10000) : d.value));
    leftAll -= d.amount; if (d.applies_to === 'tuition') leftTuition -= d.amount;
  }
  const given = sum(discounts); discounts.unshift(...offsets);
  const discount = sum(discounts); const net = total - discount;
  const paid = sum(payments.filter((p) => !p.voided_at));

  // Charges with their own due date are billed on that date; everything else follows the payment plan.
  const dated = live.filter((c) => c.due_date);
  const planTotal = Math.max(0, sum(live.filter((c) => !c.due_date)) - discount);
  let extra = Math.max(0, discount - sum(live.filter((c) => !c.due_date)));
  // A student who enrolls late has missed some dates of the payment plan. The school chooses what happens then.
  const started = e.created_at.slice(0, 10);
  let plan = e.schedule ? JSON.parse(e.schedule) : [{ label: 'Full payment', date: started, percent: 100 }];
  const missed = plan.filter((s) => s.date < started); const ahead = plan.filter((s) => s.date >= started); const rule = getSetting('late_rule', 'catchup');
  if (missed.length) {
    if (rule === 'left' && ahead.length) plan = ahead;
    else if (rule === 'day' && ahead.length) plan = ahead[0].date === started ? ahead : [{ label: 'Enrollment day', date: started, percent: ahead.reduce((t, s) => t + s.percent, 0) / ahead.length }, ...ahead];
    else plan = [{ label: missed.length > 1 ? 'Payments up to enrollment day' : missed[0].label, date: started, percent: missed.reduce((t, s) => t + s.percent, 0) }, ...ahead];
  }
  const whole = plan.reduce((t, s) => t + s.percent, 0); const lines = []; let run = 0; let pct = 0;
  plan.forEach((s, i) => {
    pct += s.percent;
    const upTo = i === plan.length - 1 ? planTotal : Math.round((planTotal * pct) / whole);
    if (upTo - run > 0) lines.push({ label: s.label, date: s.date, amount: upTo - run });
    run = upTo;
  });
  for (const c of dated) { const cut = Math.min(extra, c.amount); extra -= cut; if (c.amount - cut > 0) lines.push({ label: c.name, date: c.due_date, amount: c.amount - cut, charge_id: c.id }); }
  // On the same day, separate fees such as registration come before the payment plan.
  lines.sort((x, y) => x.date.localeCompare(y.date) || Boolean(y.charge_id) - Boolean(x.charge_id));

  // Match payments to what they paid: first the ones made for something specific, then the rest from the earliest due date.
  for (const l of lines) l.paid = 0;
  const good = payments.filter((p) => !p.voided_at); const left = new Map(good.map((p) => [p, p.amount])); for (const p of payments) p.covers = [];
  const put = (p, list) => { for (const l of list) { const x = Math.min(left.get(p), l.amount - l.paid); if (x <= 0) continue; l.paid += x; left.set(p, left.get(p) - x); p.covers.push({ label: l.label, amount: x, separate: Boolean(l.charge_id) }); } };
  for (const p of good) if (p.purpose) put(p, lines.filter((l) => (p.purpose === 'plan' ? !l.charge_id : p.purpose === 'c' + l.charge_id)));
  for (const p of good) put(p, lines);
  for (const l of lines) { l.status = l.paid === l.amount ? 'Paid' : l.date < asOf ? 'Overdue' : l.date === asOf ? 'Due today' : l.paid ? 'Partly paid' : 'Not yet due'; }
  const owed = (test) => lines.filter(test).reduce((t, l) => t + l.amount - l.paid, 0);
  const next = lines.find((l) => l.paid < l.amount && l.date > asOf);
  delete e.schedule;
  return { enrollment: e, charges, discounts, payments, schedule: lines, total, discount, given, net, paid, balance: net - paid,
    due_now: owed((l) => l.date <= asOf), overdue: owed((l) => l.date < asOf), next_due: next ? { date: next.date, amount: next.amount - next.paid, label: next.label } : null };
}

// Balance left from other school years (cancelled enrollments are not counted)
function olderBalance(studentId, exceptEnrollmentId) {
  return all("SELECT id FROM enrollments WHERE student_id=? AND id<>? AND status<>'cancelled'", studentId, exceptEnrollmentId).reduce((t, e) => t + account(e.id).balance, 0);
}
// Short words for receipts: "Registration Fee; School fees"
const coversText = (p) => [...new Set((p.covers || []).map((c) => (c.separate ? c.label : 'School fees')))].join('; ');
module.exports = { coversText, account, olderBalance };
