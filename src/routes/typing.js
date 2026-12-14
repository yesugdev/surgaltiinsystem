// ⌨️ Шивэлтийн хурд — тест (англи/монгол), rank самбар, 🪙 зоос (нэгдсэн хэтэвчтэй — src/contests.js wallet)
// Бүх сурагч оролцоно. Багш, админ rank самбар харж, сурагчдыг зоосоор шагнана.
const express = require('express');
const { User, Class, TypingResult, CoinGrant } = require('../models');
const { requireRole, flash, refreshCoins } = require('../middleware/auth');
const { isId, clean, fmtDate } = require('../helpers');
const { wallet } = require('../contests');
const { cosmeticsFor } = require('../coding-cosmetics');
const T = require('../typing');
const { lessonCoinHistory, LESSON_COIN_RULES } = require('../lesson-coins');

const router = express.Router();
router.use(requireRole());

const isStaff = (u) => u.role === 'admin' || u.role === 'teacher';
const pickLang = (v) => (Object.hasOwn(T.LANGS, v) ? v : 'en');
const pickDuration = (v) => (T.DURATIONS.includes(Number(v)) ? Number(v) : 30);
const pickPeriod = (v) => (Object.hasOwn(T.PERIODS, v) ? v : 'all');
const initials = (name) => String(name || '?').trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

// ---------------- Тест ----------------
router.get('/', async (req, res) => {
  const u = req.user;
  const lang = pickLang(req.query.lang || req.session.typingLang);
  const duration = pickDuration(req.query.duration || req.session.typingDuration);
  req.session.typingLang = lang;
  req.session.typingDuration = duration;
  const test = T.newTest(req.session, lang, duration);
  const [pbs, recent, top, w] = await Promise.all([
    T.personalBests(u._id),
    TypingResult.find({ user: u._id }).sort({ createdAt: -1 }).limit(10).lean(),
    T.leaderboard({ lang, duration, period: 'week', limit: 5 }),
    u.role === 'student' ? wallet(u) : null,
  ]);
  const myBestLang = Math.max(0, ...T.DURATIONS.map((d) => pbs[`${lang}:${d}`]?.wpm || 0));
  res.render('typing/index', {
    title: '⌨️ Шивэлтийн хурд',
    test: { id: test.id, words: test.words, lang, duration },
    LANGS: T.LANGS,
    DURATIONS: T.DURATIONS,
    RULES: T.COIN_RULES,
    pbs,
    recent,
    top,
    wallet: w,
    next: T.nextMilestone(myBestLang),
    myBestLang,
    canShop: true,
    scripts: ['/celebrate.js', '/typing.js'],
  });
});

/** Дахин эхлүүлэх: хуудас дахин ачаалахгүйгээр шинэ үгс (JSON) */
router.post('/new', (req, res) => {
  const lang = pickLang(req.body.lang);
  const duration = pickDuration(req.body.duration);
  req.session.typingLang = lang;
  req.session.typingDuration = duration;
  const test = T.newTest(req.session, lang, duration);
  res.json({ id: test.id, words: test.words, lang, duration });
});

/** Тест дууслаа: сервер дүнг дахин тооцоолж хадгална, зоос олгоно (JSON) */
router.post('/finish', async (req, res) => {
  const test = req.session.typingTest;
  const id = clean(req.body.id, 32);
  if (!test || test.id !== id) return res.status(409).json({ error: 'Тест хүчингүй болсон байна. Дахин эхлүүлнэ үү.' });
  // Нэг тестийг нэг л удаа илгээнэ
  delete req.session.typingTest;
  const elapsed = (Date.now() - test.createdAt) / 1000;
  if (elapsed < test.duration - 1) return res.status(400).json({ error: 'Хугацаа дуусаагүй байна.' });
  if (elapsed * 1000 > T.TEST_TTL_MS + test.duration * 1000) return res.status(409).json({ error: 'Тестийн хугацаа хэтэрсэн. Дахин эхлүүлнэ үү.' });

  const typed = String(req.body.typed ?? '').slice(0, 5000).split(' ').slice(0, test.words.length);
  if (!typed.join('').length) return res.status(400).json({ error: 'Юу ч шивээгүй байна.' });
  const score = T.scoreTyped(test.words, typed, test.duration);
  if (score.wpm > T.MAX_WPM || score.rawWpm > T.MAX_WPM * 1.3) return res.status(400).json({ error: 'Дүн хэт өндөр — хүчингүй гэж үзлээ.' });

  const saved = await T.saveResult(req.user, test, score);
  refreshCoins(req);
  const w = req.user.role === 'student' ? await wallet(req.user) : null;
  const pbs = await T.personalBests(req.user._id);
  const myBestLang = Math.max(0, ...T.DURATIONS.map((d) => pbs[`${test.lang}:${d}`]?.wpm || 0));
  res.json({
    ...score,
    isPb: saved.result.isPb,
    prevBest: saved.prevBest,
    awards: saved.awards,
    coins: saved.coins,
    balance: w ? w.balance : null,
    qualifies: score.accuracy >= T.COIN_RULES.minAccuracy,
    next: T.nextMilestone(myBestLang),
  });
});

// ---------------- 🏆 Rank самбар ----------------
async function classesFor(user) {
  if (user.role === 'student') return Class.find({ _id: { $in: user.classIds || [] } }).select('name').collation({ locale: 'mn' }).sort({ name: 1 }).lean();
  return Class.find({}).select('name').collation({ locale: 'mn' }).sort({ name: 1 }).lean();
}

router.get('/leaderboard', async (req, res) => {
  const lang = pickLang(req.query.lang);
  const duration = pickDuration(req.query.duration);
  const period = pickPeriod(req.query.period);
  const classes = await classesFor(req.user);
  const classId = isId(req.query.class) && classes.some((c) => String(c._id) === req.query.class) ? req.query.class : '';
  const rows = await T.leaderboard({ lang, duration, period, classId: classId || null });
  for (const r of rows) {
    r.look = cosmeticsFor(r.student);
    r.initials = initials(r.student.fullName);
  }
  res.render('typing/leaderboard', {
    title: '🏆 Шивэлтийн rank',
    rows,
    lang, duration, period, classId, classes,
    LANGS: T.LANGS, DURATIONS: T.DURATIONS, PERIODS: T.PERIODS, RULES: T.COIN_RULES,
    staff: isStaff(req.user),
    query: new URLSearchParams({ lang, duration, period, ...(classId ? { class: classId } : {}) }).toString(),
  });
});

// ---------------- 🪙 Миний зоос ----------------
router.get('/coins', async (req, res) => {
  if (req.user.role !== 'student') return res.redirect('/typing');
  const [w, history, lessonHistory] = await Promise.all([
    wallet(req.user),
    CoinGrant.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100).populate('by', 'fullName').lean(),
    lessonCoinHistory(req.user._id, 50),
  ]);
  res.render('typing/coins', { title: '🪙 Миний зоос', wallet: w, history, lessonHistory, LESSON_COIN_RULES, canShop: true, fmtDate });
});

// ---------------- 🎁 Багш: зоосоор шагнах ----------------
const backTo = (req) => {
  const b = String(req.body.back || '');
  return b.startsWith('/typing') && !b.startsWith('//') ? b : '/typing/leaderboard';
};

router.post('/award', async (req, res) => {
  if (!isStaff(req.user)) return res.status(403).render('error', { title: 'Хандах эрхгүй', message: 'Зөвхөн багш шагнана.' });
  const amount = Math.trunc(Number(req.body.amount));
  const reason = clean(req.body.reason, 200) || 'Шивэлтийн шагнал';
  const student = isId(req.body.user) ? await User.findOne({ _id: req.body.user, role: 'student', active: { $ne: false } }).select('fullName').lean() : null;
  if (!student) {
    flash(req, 'error', 'Сурагч олдсонгүй.');
    return res.redirect(backTo(req));
  }
  if (!amount || Math.abs(amount) > T.COIN_RULES.teacherMax) {
    flash(req, 'error', `Зоосны хэмжээ 1–${T.COIN_RULES.teacherMax} байна (хасах бол сөрөг тоо).`);
    return res.redirect(backTo(req));
  }
  await CoinGrant.create({ user: student._id, amount, source: 'teacher', kind: 'award', reason, by: req.user._id });
  flash(req, 'success', amount > 0 ? `🎁 ${student.fullName}-д ${amount} 🪙 шагнал олголоо.` : `${student.fullName}-с ${-amount} 🪙 хаслаа.`);
  res.redirect(backTo(req));
});

/** Шилдэг 3-ыг нэг товчоор шагнана — тухайн үе (өдөр/7 хоног), хэл, хугацаа, ангид нэг л удаа */
router.post('/award-top', async (req, res) => {
  if (!isStaff(req.user)) return res.status(403).render('error', { title: 'Хандах эрхгүй', message: 'Зөвхөн багш шагнана.' });
  const lang = pickLang(req.body.lang);
  const duration = pickDuration(req.body.duration);
  const period = pickPeriod(req.body.period);
  if (period === 'all') {
    flash(req, 'error', 'Шилдэгүүдийг «Өнөөдөр» эсвэл «Энэ 7 хоног»-оор шагнана.');
    return res.redirect(backTo(req));
  }
  const classId = isId(req.body.class) ? req.body.class : null;
  const amounts = [req.body.a1, req.body.a2, req.body.a3].map((x) => Math.max(0, Math.min(T.COIN_RULES.teacherMax, Math.trunc(Number(x)) || 0)));
  const rows = (await T.leaderboard({ lang, duration, period, classId, limit: 3 }));
  if (!rows.length) {
    flash(req, 'error', 'Шагнах сурагч алга.');
    return res.redirect(backTo(req));
  }
  // Үеийн түлхүүр: өдөр → огноо, 7 хоног → 7 хоногийн эхний өдөр (Даваа)
  const d = T.startOfDay();
  if (period === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const stamp = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const key = `typing:top:${period}:${stamp}:${lang}:${duration}:${classId || 'all'}`;
  if (await CoinGrant.exists({ key })) {
    flash(req, 'error', 'Энэ үеийн шилдэгүүд аль хэдийн шагнагдсан байна.');
    return res.redirect(backTo(req));
  }
  const medals = ['🥇', '🥈', '🥉'];
  const done = [];
  for (const [i, r] of rows.entries()) {
    if (!amounts[i]) continue;
    const got = await T.grantOnce({
      user: r.student._id, amount: amounts[i], source: 'teacher', kind: 'award', by: req.user._id,
      key,
      reason: `${medals[i]} ${T.PERIODS[period].gen} шивэлтийн ${i + 1}-р байр (${T.LANGS[lang].name}, ${duration}с, ${r.wpm} WPM)`,
    });
    if (got) done.push(`${medals[i]} ${r.student.fullName} +${got}`);
  }
  flash(req, done.length ? 'success' : 'error', done.length ? `🎁 Шагнал олголоо: ${done.join(', ')} 🪙` : 'Энэ үеийн шилдэгүүд аль хэдийн шагнагдсан байна.');
  res.redirect(backTo(req));
});

module.exports = router;
