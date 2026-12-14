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

module.exports = { GRADE_SCALE, PASS_MIN, letterFor };
