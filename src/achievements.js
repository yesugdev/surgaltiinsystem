// 🏅 Профайлын «Амжилт» хэсэг: Өрсөлдөөнт Coding (чимэглэл, rank, оноо, зоос) + ⌨️ шивэлт (хурд, шат, rank)
const mongoose = require('mongoose');
const { User, Class, CodeSubmission, Contest, ContestResult, TypingResult } = require('./models');
const { tierFor } = require('./coding-ranks');
const { KINDS, priceOf, owns, cosmeticsFor, avatarImg } = require('./coding-cosmetics');
const { wallet } = require('./contests');
const T = require('./typing');

// Профайлд хэрэгтэй хэрэглэгчийн талбарууд (багш өөр сурагчийн профайл нээхэд)
const ACHIEVEMENT_FIELDS = 'codingAvatar codingPhoto codingColor codingFrame codingTitle codingOwned coinsSpent ratingPoints placementDone';

/** Дэлгүүрээс (зоосоор) авсан чимэглэлүүд — үнэгүйг тооцохгүй */
function collectionOf(s) {
  const pick = (kind) => KINDS[kind].list.filter((x) => priceOf(x) > 0 && owns(s, kind, x));
  const c = { titles: pick('title'), frames: pick('frame'), avatars: pick('avatar'), colors: pick('color') };
  const all = [...c.titles, ...c.frames, ...c.avatars, ...c.colors];
  return { ...c, count: all.length, value: all.reduce((sum, x) => sum + priceOf(x), 0) };
}

/** Coding rank самбартай ижил: Coding нээгдсэн ангийн, ranking оноотой (эсвэл түвшин тогтоосон) сурагчдын дунд */
async function codingRank(student, enabled) {
  const ranked = student.ratingPoints > 0 || !!student.placementDone;
  const base = { role: 'student', active: { $ne: false }, classIds: { $in: enabled }, $or: [{ ratingPoints: { $gt: 0 } }, { placementDone: true }] };
  const [players, above] = await Promise.all([
    User.countDocuments(base),
    ranked ? User.countDocuments({ ...base, ratingPoints: { $gt: student.ratingPoints || 0 } }) : 0,
  ]);
  return { rank: ranked ? above + 1 : null, players };
}

/** Шивэлтийн rank: тухайн хэл+хугацааны бүх цагийн шилдэг WPM-ээр (нарийвчлал ≥ 90%) */
async function typingRank(uid, lang, duration, myBest) {
  if (!myBest) return null;
  const students = await User.distinct('_id', { role: 'student', active: { $ne: false } });
  const rows = await TypingResult.aggregate([
    { $match: { lang, duration, user: { $in: students }, accuracy: { $gte: T.COIN_RULES.minAccuracy } } },
    { $group: { _id: '$user', wpm: { $max: '$wpm' } } },
    { $group: { _id: null, players: { $sum: 1 }, above: { $sum: { $cond: [{ $gt: ['$wpm', myBest] }, 1, 0] } } } },
  ]);
  return rows[0] ? { rank: rows[0].above + 1, players: rows[0].players } : null;
}

async function buildAchievements(student) {
  if (student.role !== 'student') return null;
  const uid = new mongoose.Types.ObjectId(String(student._id));
  const enabled = await Class.distinct('_id', { codingEnabled: true });
  const isPlayer = (student.classIds || []).some((id) => enabled.some((e) => String(e) === String(id)));

  // ---- ⌨️ Шивэлт
  const [pbs, typingStats] = await Promise.all([
    T.personalBests(uid),
    TypingResult.aggregate([
      { $match: { user: uid } },
      { $group: { _id: null, tests: { $sum: 1 }, coins: { $sum: '$coins' }, last: { $max: '$createdAt' } } },
    ]),
  ]);
  const langs = [];
  for (const l of Object.values(T.LANGS)) {
    // Хэл бүрийн хамгийн сайн дүн (үндсэн хугацаагаар), түүний хугацаагаар rank тооцно; WPM шатанд гараар оруулсан хугацаа ч орно
    let best = null;
    for (const d of T.DURATIONS) {
      const b = pbs[`${l.key}:${d}`];
      if (b && (!best || b.wpm > best.wpm)) best = { ...b, duration: d };
    }
    const top = T.bestWpm(pbs, l.key);
    const reached = T.COIN_RULES.milestones.filter((m) => top >= m.wpm);
    langs.push({
      ...l,
      best,
      byDuration: T.DURATIONS.map((d) => ({ duration: d, ...(pbs[`${l.key}:${d}`] || {}) })),
      milestones: T.COIN_RULES.milestones.map((m) => ({ ...m, done: reached.includes(m) })),
      next: T.nextMilestone(top),
      rank: best ? await typingRank(uid, l.key, best.duration, best.wpm) : null,
    });
  }
  const typing = { langs, tests: typingStats[0]?.tests || 0, coins: typingStats[0]?.coins || 0, last: typingStats[0]?.last || null };

  // ---- 💻 Өрсөлдөөнт Coding (оролцдог, эсвэл өмнө нь оролцож байсан бол)
  let coding = null;
  const [solvedIds, results] = await Promise.all([
    CodeSubmission.distinct('problem', { user: uid, isStaff: false, status: 'done', score: 100 }),
    ContestResult.find({ user: uid }).sort({ createdAt: -1 }).lean(),
  ]);
  const contestDocs = await Contest.find({ _id: { $in: results.map((r) => r.contest) } }).select('title kind').lean();
  const cmap = new Map(contestDocs.map((c) => [String(c._id), c]));
  const history = results.map((r) => ({ ...r, contest: cmap.get(String(r.contest)) || null })).filter((r) => r.contest).slice(0, 10);
  const collection = collectionOf(student);
  if (isPlayer || solvedIds.length || results.length || collection.count) {
    coding = {
      isPlayer,
      tier: tierFor(student.ratingPoints),
      ...(await codingRank(student, enabled)),
      ratingPoints: student.ratingPoints || 0,
      placementDone: !!student.placementDone,
      solved: solvedIds.length,
      contests: results.length,
      bestPlace: results.reduce((b, r) => (r.place && (!b || r.place < b) ? r.place : b), null),
      collection,
      history,
    };
  }

  return {
    look: cosmeticsFor(student),
    avatarImg,
    wallet: await wallet(student),
    coding,
    typing,
  };
}

module.exports = { buildAchievements, ACHIEVEMENT_FIELDS };
