'use strict';
// Daily attendance: P = present, L = late (tardy), A = absent. A late day still counts as a day attended.
const { one, all } = require('./core');
const MARKS = { P: 'Present', L: 'Late', A: 'Absent' };

const nextDay = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
const ends = (y) => { try { return JSON.parse(y.term_ends) || []; } catch { return []; } };
function termRange(y, term) { const e = ends(y); return [term === 1 || !e[term - 2] ? y.start_date : nextDay(e[term - 2]), term >= y.terms || !e[term - 1] ? y.end_date : e[term - 1]]; }

function count(enrollmentId, from, to, lateCredit = 100) {
  const r = one("SELECT COUNT(*) days, COALESCE(SUM(mark='L'),0) late, COALESCE(SUM(mark='A'),0) absent FROM attendance WHERE enrollment_id=? AND day BETWEEN ? AND ?", enrollmentId, from, to);
  const attended = r.days - r.absent;
  return { days: r.days, attended, late: r.late, absent: r.absent, rate: r.days ? (attended / r.days) * 100 : null, score: r.days ? ((attended - r.late + (r.late * lateCredit) / 100) / r.days) * 100 : null };
}
// Months of the school year as '2026-06', '2026-07', ...
function months(y) { const out = []; let [Y, M] = y.start_date.split('-').map(Number); const last = y.end_date.slice(0, 7); for (let i = 0; i < 14; i++) { const m = `${Y}-${String(M).padStart(2, '0')}`; out.push(m); if (m >= last) break; M++; if (M > 12) { M = 1; Y++; } } return out; }

// DepEd rule: absences of more than 20% of the class days in the school year.
function year(enrollmentId, y) {
  const total = count(enrollmentId, y.start_date, y.end_date); const limit = Math.floor(y.class_days * 0.2);
  return { ...total, limit, over: total.absent > limit, near: total.absent <= limit && total.absent >= limit * 0.75, months: months(y).map((m) => ({ month: m, ...count(enrollmentId, m + '-01', m + '-31') })) };
}
const events = (enrollmentId, y) => all("SELECT day, mark, note FROM attendance WHERE enrollment_id=? AND mark<>'P' AND day BETWEEN ? AND ? ORDER BY day DESC", enrollmentId, y.start_date, y.end_date);
module.exports = { MARKS, termRange, count, months, year, events, ends };
