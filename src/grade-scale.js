// Дүнгийн үнэлгээ (ЕБС-ийн 100 онооны систем): хувь → үсгэн дүн
const GRADE_SCALE = [
  { key: 'A', min: 90, label: 'Онц' },
  { key: 'B', min: 80, label: 'Сайн' },
  { key: 'C', min: 70, label: 'Дунд' },
  { key: 'D', min: 60, label: 'Хангалттай' },
  { key: 'F', min: 0, label: 'Хангалтгүй' },
];
const PASS_MIN = 60;

/** Хувь (0–100) → { key, label, min }; хувь байхгүй бол null */
function letterFor(pct) {
  if (pct == null || !Number.isFinite(pct)) return null;
  return GRADE_SCALE.find((g) => pct >= g.min) || GRADE_SCALE[GRADE_SCALE.length - 1];
}

/** Жин: даалгавар ба шалгалт хоёулаа байвал шалгалт = examWeight%, даалгавар = үлдсэн; нэг нь л байвал тэр нь 100% */
function weightsFor(taskMax, examMax, examWeight = 30) {
  return taskMax && examMax ? { task: 100 - examWeight, exam: examWeight } : { task: taskMax ? 100 : 0, exam: examMax ? 100 : 0 };
}

/** Хичээлийн статистик: дундаж, тэнцсэн, дүнгийн тархалт, даалгавар бүрийн дундаж */
function gradeStats(tasks, rows) {
  const withPct = rows.filter((r) => r.pct != null);
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const dist = GRADE_SCALE.map((g) => ({ ...g, n: withPct.filter((r) => r.grade && r.grade.key === g.key).length }));
  const taskAvg = tasks.map((t, i) => {
    const scores = rows.map((r) => r.cells[i]).filter((c) => c.status === 'graded').map((c) => c.sub.score);
    const a = avg(scores);
    return { avg: a, pct: a != null && t.total ? (a / t.total) * 100 : null, n: scores.length };
  });
  return {
    count: rows.length,
    avgPct: avg(withPct.map((r) => r.pct)),
    passed: withPct.filter((r) => r.pct >= PASS_MIN).length,
    maxPct: withPct.length ? Math.max(...withPct.map((r) => r.pct)) : null,
    minPct: withPct.length ? Math.min(...withPct.map((r) => r.pct)) : null,
    pending: rows.reduce((n, r) => n + r.pending, 0),
    bonusCount: rows.filter((r) => r.bonus).length,
    dist,
    taskAvg,
  };
}

module.exports = { GRADE_SCALE, PASS_MIN, letterFor, weightsFor, gradeStats };
