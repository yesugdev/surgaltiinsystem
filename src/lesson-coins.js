// 🪙 Хичээлийн зоос: дүгнэгдсэн даалгавар, тест (хичээлийн), шалгалт бүрээс дүнгийн хувиар.
// Бодлогын зоос шиг БҮРТГЭЛГҮЙ — одоогийн дүнгээс шууд тооцоолно, тиймээс:
//  - багш дүнг засвал зоос ч дагаж өөрчлөгдөнө, давхар олгогдохгүй;
//  - шалгагдаж буй (needsReview), дүн нь нуугдсан шалгалт зоос өгөхгүй (дүн гартал).
const mongoose = require('mongoose');
const { Submission, Attempt, Lesson, Exam } = require('./models');

const LESSON_COIN_RULES = {
  // [доод хувь, зоос] — эхний тохирохыг авна
  bands: [
    [100, 10],
    [80, 7],
    [50, 4],
    [0.01, 1], // оролдсонд
  ],
  examMultiplier: 2, // шалгалт 2 дахин
  lateFactor: 0.5, // хоцорч илгээсэн даалгавар хагас
};

/** Нэг дүнгийн зоос. kind: 'task' | 'exam' */
function coinsFor(score, maxScore, kind = 'task', late = false) {
  if (score == null || !(maxScore > 0)) return 0;
  const pct = (score / maxScore) * 100;
  const band = LESSON_COIN_RULES.bands.find(([min]) => pct >= min - 1e-9);
  if (!band) return 0;
  let c = band[1] * (kind === 'exam' ? LESSON_COIN_RULES.examMultiplier : 1);
  if (late) c = Math.ceil(c * LESSON_COIN_RULES.lateFactor);
  return c;
}

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const GRADED = { submittedAt: { $ne: null }, score: { $ne: null }, maxScore: { $gt: 0 }, needsReview: { $ne: true } };

/** Дүнтэй даалгавар, шалгалтууд (шалгалт: дүнг сурагчид харуулдаг нь) */
async function gradedItems(userId) {
  const uid = oid(userId);
  const [subs, atts] = await Promise.all([
    Submission.find({ student: uid, ...GRADED }).select('lesson taskId score maxScore late submittedAt gradedAt').lean(),
    Attempt.find({ student: uid, ...GRADED }).select('exam score maxScore submittedAt').lean(),
  ]);
  const exams = await Exam.find({ _id: { $in: atts.map((a) => a.exam) } }).select('title showResults').lean();
  const emap = new Map(exams.map((e) => [String(e._id), e]));
  return {
    subs: subs.map((s) => ({ ...s, coins: coinsFor(s.score, s.maxScore, 'task', s.late) })),
    atts: atts
      .filter((a) => emap.has(String(a.exam)) && emap.get(String(a.exam)).showResults !== false)
      .map((a) => ({ ...a, examDoc: emap.get(String(a.exam)), coins: coinsFor(a.score, a.maxScore, 'exam') })),
  };
}

/** Нийт хичээлийн зоос */
async function lessonCoins(userId) {
  const { subs, atts } = await gradedItems(userId);
  return [...subs, ...atts].reduce((s, x) => s + x.coins, 0);
}

/** Зоосны түүхэд: сүүлийн дүнгүүд (гарчигтай) */
async function lessonCoinHistory(userId, limit = 50) {
  const { subs, atts } = await gradedItems(userId);
  const lessons = await Lesson.find({ _id: { $in: subs.map((s) => s.lesson) } }).select('title tasks._id tasks.title tasks.type').lean();
  const lmap = new Map(lessons.map((l) => [String(l._id), l]));
  const rows = [
    ...subs.map((s) => {
      const l = lmap.get(String(s.lesson));
      const t = l && l.tasks.find((x) => String(x._id) === String(s.taskId));
      return {
        kind: 'task',
        icon: t && t.type === 'quiz' ? '📝' : '📎',
        title: t ? t.title : 'Даалгавар',
        sub: l ? l.title : '',
        score: s.score, maxScore: s.maxScore, late: s.late, coins: s.coins,
        date: s.gradedAt || s.submittedAt,
        url: l && t ? `/learn/${l._id}/tasks/${t._id}` : null,
      };
    }),
    ...atts.map((a) => ({
      kind: 'exam', icon: '🧾', title: a.examDoc.title, sub: 'Шалгалт',
      score: a.score, maxScore: a.maxScore, coins: a.coins, date: a.submittedAt, url: `/student/attempts/${a._id}/result`,
    })),
  ];
  rows.sort((x, y) => new Date(y.date) - new Date(x.date));
  return rows.slice(0, limit);
}

module.exports = { LESSON_COIN_RULES, coinsFor, lessonCoins, lessonCoinHistory };
