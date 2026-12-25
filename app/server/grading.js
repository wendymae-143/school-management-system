'use strict';
// Grade computation, following DepEd Order No. 015, s. 2026.
// Adjusted conversion table for SY 2026-2027 (Annex D, Table 4): [lowest initial grade, term grade]
const TABLE = [[99.5, 100], [98.32, 99], [97.14, 98], [95.96, 97], [94.78, 96], [93.6, 95], [92.42, 94], [91.24, 93], [90.06, 92], [88.88, 91], [87.7, 90],
  [86.52, 89], [85.34, 88], [84.16, 87], [82.98, 86], [81.8, 85], [80.62, 84], [79.44, 83], [78.26, 82], [77.08, 81], [75.9, 80], [74.72, 79], [73.54, 78],
  [72.36, 77], [71.18, 76], [70, 75], [65.34, 74], [60.67, 73], [56.01, 72], [51.34, 71], [46.67, 70], [42.01, 69], [37.34, 68], [32.68, 67], [28.01, 66],
  [23.35, 65], [18.68, 64], [14.01, 63], [9.35, 62], [4.68, 61], [0, 60]];
const clean = (x) => Math.round(x * 1e7) / 1e7; // removes tiny computer rounding noise only
const roundHalfUp = (x) => Math.floor(clean(x) + 0.5);
// Ready-made tables a school can start from when it uses its own transmutation: [lowest computed average, grade]
const steps = (from, to, low) => Array.from({ length: from - to + 1 }, (_, i) => [Math.max(0, Math.round(low(from - i) * 100) / 100), from - i]);
const PRESETS = {
  deped2026: TABLE,
  deped2015: [...steps(100, 75, (g) => 60 + (g - 75) * 1.6), ...steps(74, 60, (g) => (g - 60) * 4)],
  base50: steps(100, 50, (g) => (g - 50.5) * 2),
  base60: steps(100, 60, (g) => (g - 60.5) * 2.5),
};
// method: 'adjusted' (DepEd table), 'zero' (no transmutation), or the school's own table as text
let kept = { text: '', table: null };
function tableOf(method) { if (method === 'zero') return null; if (!String(method).startsWith('[')) return TABLE; if (kept.text !== method) kept = { text: method, table: JSON.parse(method) }; return kept.table; }
const convert = (initial, method) => { const t = tableOf(method); return t ? t.find(([low]) => clean(initial) >= low)[1] : roundHalfUp(initial); };

const DESCRIPTORS = [[90, 'Advancing'], [80, 'Benchmarking'], [75, 'Connecting'], [65, 'Developing'], [0, 'Emerging']];
const describe = (g) => (g == null ? '' : DESCRIPTORS.find(([low]) => g >= low)[1]);
const MARKS = {
  letter: { A: 'Advancing', B: 'Benchmarking', C: 'Connecting', D: 'Developing', E: 'Emerging' },
  kinder: { CO: 'Consistent', DV: 'Developing', BG: 'Beginning' },
};
const PASSING = 75;

// The parts of a grade and their weights. GMRC splits written work and performance tasks by domain.
function parts(subject) {
  const list = subject.by_domain
    ? [['WW', 'Cognitive', 10], ['WW', 'Affective', 10], ['PT', 'Cognitive', 10], ['PT', 'Affective', 10], ['PT', 'Behavioral', 30]]
    : [['WW', null, subject.ww], ['PT', null, subject.pt]];
  return [...list.map(([part, domain, weight]) => ({ part, domain, weight })), { part: 'EX', domain: null, weight: subject.by_domain ? 30 : subject.ex }].filter((p) => p.weight > 0);
}
const EXAM = { ST1: 30, ST2: 30, TE: 40 };

// scores: Map of assessment id -> { score, excused }
// att: { score, weight } when the school counts attendance in the term grade; the other parts then share what is left.
function compute(subject, assessments, scores, method, att = null) {
  let missing = 0; let sum = 0; let used = 0; const shown = {};
  for (const p of parts(subject)) {
    const items = assessments.filter((a) => (p.part === 'EX' ? EXAM[a.part] : a.part === p.part && (!p.domain || a.domain === p.domain)));
    let got = 0; let of = 0; let examSum = 0; let examUsed = 0;
    for (const a of items) {
      const s = scores.get(a.id);
      if (!s || (s.score == null && !s.excused)) { missing++; continue; }
      if (s.excused) continue;
      if (p.part === 'EX') { examSum += (s.score / a.max_score) * 100 * EXAM[a.part]; examUsed += EXAM[a.part]; } else { got += s.score; of += a.max_score; }
    }
    const percent = p.part === 'EX' ? (examUsed ? examSum / examUsed : null) : (of ? (got / of) * 100 : null);
    if (percent == null) continue;
    sum += percent * p.weight; used += p.weight;
    (shown[p.part] ||= []).push([percent, p.weight]);
  }
  const avg = (l) => (l ? clean(l.reduce((t, [x, w]) => t + x * w, 0) / l.reduce((t, [, w]) => t + w, 0)) : null);
  let initial = used ? clean(sum / used) : null;
  const counts = Boolean(att && att.weight > 0); if (counts && att.score != null && initial != null) initial = clean((initial * (100 - att.weight) + att.score * att.weight) / 100);
  return { missing, no_attendance: counts && att.score == null, initial, grade: initial == null ? null : convert(initial, method), ww: avg(shown.WW), pt: avg(shown.PT), ex: avg(shown.EX) };
}

// The name of the exam at the end of a grading period
const examName = (period = 'Term') => (period === 'Quarter' ? 'Quarterly Exam' : `${period} Exam`);
// What the class still needs before grades can be sent to the principal
function setupGaps(subject, assessments) {
  const names = { WW: 'written work', PT: 'performance task' };
  const gaps = parts(subject).filter((p) => p.part !== 'EX' && !assessments.some((a) => a.part === p.part && (!p.domain || a.domain === p.domain)))
    .map((p) => `at least one ${names[p.part]}${p.domain ? ` (${p.domain})` : ''}`);
  if (parts(subject).some((p) => p.part === 'EX')) {
    for (const [k, n] of [...(subject.exam_style === 'one' ? [] : [['ST1', 'Summative Test 1'], ['ST2', 'Summative Test 2']]), ['TE', `the ${examName(subject.period_name)}`]]) if (!assessments.some((a) => a.part === k)) gaps.push(n);
  }
  return gaps;
}
const average = (list) => roundHalfUp(list.reduce((a, b) => a + b, 0) / list.length);

module.exports = { examName, PRESETS, tableOf, compute, convert, describe, parts, setupGaps, average, MARKS, PASSING, TABLE };
