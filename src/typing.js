// ⌨️ Шивэлтийн хурд (monkeytype маягийн): үгийн сан, оноо тооцох, 🪙 зоос олгох, rank самбар
//  - Сервер үгсийг үүсгэж сессэд хадгална; сурагчийн шивсэн үгсийг серверт харьцуулж WPM-ийг дахин тооцно
//    (хөтчөөс ирсэн WPM-д итгэхгүй).
//  - WPM = (зөв шивсэн тэмдэгт + зөв үгийн дараах зай) / 5 / минут — monkeytype-ийн томьёо.
//  - Зоос: тест бүр (нарийвчлал ≥ 90%) → өдрийн дээд хязгаартай; хувийн дээд амжилт → бонус;
//    WPM-ийн шат (20, 30, …) анх хүрэхэд нэг удаагийн шагнал; багш гараар шагнана.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { TypingResult, CoinGrant, User, Class } = require('./models');
const { classNamesOf } = require('./helpers');

const LANGS = {
  en: { key: 'en', name: 'Англи', flag: '🇬🇧', layout: 'English (US)' },
  mn: { key: 'mn', name: 'Монгол', flag: '🇲🇳', layout: 'Монгол (кирилл)' },
};
const DURATIONS = [15, 30, 60];
// Гараар оруулах хугацааны хязгаар (секунд) — models.js typingResultSchema-тай ижил
const MIN_DURATION = 15;
const MAX_DURATION = 600;

/** Хугацааг бүхэл секунд болгож хязгаарт багтаана; буруу утга → 30 */
function pickDuration(v) {
  const n = Math.round(Number(v));
  return n > 0 ? Math.min(MAX_DURATION, Math.max(MIN_DURATION, n)) : 30;
}

// Хүүхдэд ойлгомжтой, түгээмэл үгс
const WORDS = {
  en: `the be to of and a in that have it for not on with he as you do at this but his by from they we say her she or
an will my one all would there their what so up out if about who get which go me when make can like time no just him know
take people into year your good some could them see other than then now look only come its over think also back after use
two how our work first well way even new want because any these give day most us is was are has had did said cat dog sun
book school friend family water play game happy green blue red little big small fast slow tree house apple ball bird fish
moon star rain snow milk bread music read write learn teacher class home city park river world light night morning open
close run jump walk sing draw help love smile funny kind brave clever quick strong warm cold sweet sea sky road car bus
train hand eye head face door window table chair pen paper color number letter word story question answer begin finish
number simple lesson garden flower animal summer winter spring autumn birthday computer keyboard mouse screen code robot`
    .split(/\s+/).filter(Boolean),
  mn: `би чи бид тэр энэ тэд та миний чиний бидний гэр сургууль багш сурагч ном дэвтэр үзэг ширээ сандал цонх хаалга
анги хичээл ус талх сүү цай мах гурил алим жимс ногоо нар сар од тэнгэр үүл бороо цас салхи уул гол нуур мод цэцэг
өвс морь үхэр хонь ямаа тэмээ нохой муур шувуу загас аав ээж ах эгч дүү найз эмээ өвөө хүүхэд хүн нүд ам хамар чих гар
хөл толгой нүүр сайн муу том жижиг шинэ хуучин хурдан удаан өндөр намхан халуун хүйтэн цагаан хар улаан шар ногоон цэнхэр
нэг хоёр гурав дөрөв тав зургаа долоо найм ес арав өглөө өдөр орой шөнө өнөөдөр маргааш өчигдөр жил сар долоо хоног
явах ирэх идэх уух унших бичих сурах тоглох гүйх харах сонсох ярих инээх дуулах зурах туслах хайрлах мэдэх хийх өгөх
авах суух босох унтах сэрэх угаах хотод хөдөө тал говь ой зам машин автобус галт тэрэг онгоц тоглоом бөмбөг дуу
хөгжим зураг тоо үсэг үг өгүүлбэр асуулт хариулт эхлэх дуусах баяр баяртай инээмсэглэл хөгжилтэй ухаантай зоригтой
эелдэг тусламж эх орон монгол улс хот аймаг сум хавар зун намар өвөл төрсөн өдөр компьютер гар утас дэлгэц код робот`
    .split(/\s+/).filter(Boolean),
};

const WORD_COUNT = 150; // 60 секундэд хамгийн хурдан хүүхэд ч хүрэлцэнэ; урт тестэд хугацаагаар нь өсгөнө
const wordCount = (duration) => Math.max(WORD_COUNT, Math.ceil((duration / 60) * WORD_COUNT));
const MAX_WPM = 220; // үүнээс дээш бол хууран мэхлэлт гэж үзнэ
const TEST_TTL_MS = 10 * 60 * 1000; // эхлүүлээгүй тестийн хүчинтэй хугацаа

// ---------- 🪙 Зоосны дүрэм ----------
const COIN_RULES = {
  minAccuracy: 90, // тест бүрийн зоос, амжилт зөвхөн үүнээс дээш нарийвчлалтай үед
  perTest: (wpm) => Math.max(1, Math.min(5, Math.floor(wpm / 10))), // 10 WPM тутамд 1, дээд тал 5
  dailyCap: 25, // тест бүрийн зоосны өдрийн дээд хязгаар
  pbBonus: 3, // хувийн дээд амжилт (≥ 10 WPM)
  // WPM-ийн шат: хэл тус бүрд анх хүрэхэд нэг удаа
  milestones: [
    { wpm: 15, coins: 10, icon: '🐢' },
    { wpm: 25, coins: 15, icon: '🐇' },
    { wpm: 35, coins: 20, icon: '🦊' },
    { wpm: 45, coins: 30, icon: '🐆' },
    { wpm: 60, coins: 40, icon: '🚀' },
    { wpm: 80, coins: 60, icon: '⚡' },
    { wpm: 100, coins: 100, icon: '👑' },
  ],
  teacherMax: 500, // багш нэг удаа олгох дээд хэмжээ
};

/** Санамсаргүй үгсийн жагсаалт (дараалсан давхардалгүй) */
function randomWords(lang, n = WORD_COUNT) {
  const list = WORDS[lang] || WORDS.en;
  const out = [];
  while (out.length < n) {
    const w = list[crypto.randomInt(list.length)];
    if (w !== out[out.length - 1]) out.push(w);
  }
  return out;
}

/** Шинэ тест үүсгэж сессэд хадгална */
function newTest(session, lang, duration) {
  const test = { id: crypto.randomBytes(8).toString('hex'), lang, duration, words: randomWords(lang, wordCount(duration)), createdAt: Date.now() };
  session.typingTest = test;
  return test;
}

/**
 * Шивсэн үгсийг зорилтот үгстэй харьцуулна (monkeytype-ийн тооцоо).
 * typed: ['the', 'cat', ...] — сүүлийн үг дутуу байж болно.
 */
function scoreTyped(target, typed, seconds) {
  let correct = 0; // зөв үгсийн тэмдэгт + зай
  let correctKeys = 0; // байрлалаараа зөв тэмдэгт (нарийвчлалд)
  let wrong = 0;
  let total = 0; // бүх шивсэн тэмдэгт (raw WPM)
  const n = Math.min(typed.length, target.length);
  for (let i = 0; i < n; i++) {
    const t = target[i];
    const w = typed[i];
    const last = i === n - 1;
    for (let j = 0; j < Math.max(t.length, w.length); j++) {
      if (j >= w.length) {
        if (!last) wrong++; // орхисон үсэг (сүүлийн дутуу үгийг тооцохгүй)
      } else if (w[j] === t[j]) correctKeys++;
      else wrong++;
    }
    total += w.length + (last ? 0 : 1);
    if (w === t) correct += t.length + (last ? 0 : 1);
    else if (last && t.startsWith(w)) correct += w.length; // хугацаа дуусахад шивж байсан зөв хэсэг
  }
  const minutes = seconds / 60;
  const wpm = Math.round((correct / 5 / minutes) * 10) / 10;
  const rawWpm = Math.round((total / 5 / minutes) * 10) / 10;
  const accuracy = correctKeys + wrong ? Math.round((correctKeys / (correctKeys + wrong)) * 1000) / 10 : 0;
  return { wpm, rawWpm, accuracy, correctChars: correctKeys, wrongChars: wrong };
}

/** Өнөөдрийн (серверийн цагаар) эхлэл */
function startOfDay(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Нэг удаагийн шагнал: key давхцвал (аль хэдийн авсан) 0 буцаана */
async function grantOnce(doc) {
  try {
    await CoinGrant.create(doc);
    return doc.amount;
  } catch (e) {
    if (e.code === 11000) return 0;
    throw e;
  }
}

/** Тестийн дүнг хадгалж, зоос олгоно. Буцаах: { result, coins: [{label, amount}], milestone } */
async function saveResult(user, test, score) {
  const uid = user._id;
  const prevBest = await TypingResult.findOne({ user: uid, lang: test.lang, duration: test.duration }).sort({ wpm: -1 }).select('wpm').lean();
  const qualifies = score.accuracy >= COIN_RULES.minAccuracy && score.wpm > 0;
  const isPb = qualifies && score.wpm >= 10 && (!prevBest || score.wpm > prevBest.wpm);
  const result = await TypingResult.create({ user: uid, lang: test.lang, duration: test.duration, ...score, isPb });

  const awards = [];
  if (user.role === 'student' && qualifies) {
    const lang = LANGS[test.lang].name;
    // 1) Тест бүрийн зоос — өдрийн хязгаартай
    const todayRows = await CoinGrant.aggregate([
      { $match: { user: uid, source: 'typing', kind: 'test', createdAt: { $gte: startOfDay() } } },
      { $group: { _id: null, sum: { $sum: '$amount' } } },
    ]);
    const left = COIN_RULES.dailyCap - (todayRows[0]?.sum || 0);
    const per = Math.min(left, COIN_RULES.perTest(score.wpm));
    if (per > 0) {
      await CoinGrant.create({ user: uid, amount: per, source: 'typing', kind: 'test', reason: `Тест (${lang}, ${test.duration}с, ${score.wpm} WPM)`, typingResult: result._id });
      awards.push({ label: 'Тест дуусгасан', amount: per });
    } else awards.push({ label: `Өнөөдрийн тестийн зоос дүүрсэн (${COIN_RULES.dailyCap} 🪙)`, amount: 0 });

    // 2) Хувийн дээд амжилт — зөвхөн үндсэн хугацаанд (гараар оруулсан олон хугацаагаар бонус цуглуулахаас сэргийлнэ)
    if (isPb && prevBest && DURATIONS.includes(test.duration)) {
      await CoinGrant.create({ user: uid, amount: COIN_RULES.pbBonus, source: 'typing', kind: 'pb', reason: `Шинэ амжилт (${lang}, ${test.duration}с, ${score.wpm} WPM)`, typingResult: result._id });
      awards.push({ label: '🔥 Хувийн шинэ амжилт', amount: COIN_RULES.pbBonus });
    }

    // 3) WPM-ийн шат (хэл тус бүрд нэг удаа)
    for (const m of COIN_RULES.milestones) {
      if (score.wpm < m.wpm) break;
      const got = await grantOnce({ user: uid, amount: m.coins, source: 'typing', kind: 'milestone', key: `typing:milestone:${test.lang}:${m.wpm}`, reason: `${m.icon} ${lang} ${m.wpm} WPM-д анх хүрлээ`, typingResult: result._id });
      if (got) awards.push({ label: `${m.icon} ${m.wpm} WPM шат (${lang})`, amount: got, milestone: true });
    }
  }
  const coins = awards.reduce((s, a) => s + a.amount, 0);
  if (coins) await TypingResult.updateOne({ _id: result._id }, { $set: { coins } });
  return { result: { ...result.toObject(), coins }, awards, coins, prevBest: prevBest?.wpm ?? null };
}

/** Хэрэглэгчийн хэл+хугацаа тус бүрийн хамгийн сайн дүн */
async function personalBests(userId) {
  const rows = await TypingResult.aggregate([
    { $match: { user: new mongoose.Types.ObjectId(String(userId)) } },
    { $sort: { wpm: -1, accuracy: -1 } },
    { $group: { _id: { lang: '$lang', duration: '$duration' }, wpm: { $first: '$wpm' }, accuracy: { $first: '$accuracy' }, at: { $first: '$createdAt' }, tests: { $sum: 1 } } },
  ]);
  const map = {};
  for (const r of rows) map[`${r._id.lang}:${r._id.duration}`] = r;
  return map;
}

/** Тухайн хэлний хамгийн сайн WPM (бүх хугацаагаар) — WPM шатанд */
function bestWpm(pbs, lang) {
  return Math.max(0, ...Object.entries(pbs).filter(([k]) => k.startsWith(lang + ':')).map(([, b]) => b.wpm));
}

const PERIODS = {
  all: { name: 'Бүх цаг', gen: 'Бүх цагийн', since: () => null },
  week: { name: 'Энэ 7 хоног', gen: 'Энэ 7 хоногийн', since: () => new Date(Date.now() - 7 * 24 * 3600 * 1000) },
  day: { name: 'Өнөөдөр', gen: 'Өнөөдрийн', since: () => startOfDay() },
};

/**
 * Rank самбар: сурагч бүрийн хамгийн сайн WPM (нарийвчлал ≥ 90%) — хэл, хугацаа, үе, ангиар.
 * Тэнцвэл нарийвчлал, дараа нь эрт хүрсэн нь дээгүүр.
 */
async function leaderboard({ lang = 'en', duration = 30, period = 'all', classId = null, limit = 100 } = {}) {
  const since = (PERIODS[period] || PERIODS.all).since();
  const studentFilter = { role: 'student', active: { $ne: false } };
  if (classId) studentFilter.classIds = new mongoose.Types.ObjectId(String(classId));
  const studentIds = await User.distinct('_id', studentFilter);
  const match = { lang, duration, user: { $in: studentIds }, accuracy: { $gte: COIN_RULES.minAccuracy } };
  if (since) match.createdAt = { $gte: since };
  const best = await TypingResult.aggregate([
    { $match: match },
    { $sort: { wpm: -1, accuracy: -1, createdAt: 1 } },
    { $group: { _id: '$user', wpm: { $first: '$wpm' }, accuracy: { $first: '$accuracy' }, rawWpm: { $first: '$rawWpm' }, at: { $first: '$createdAt' }, tests: { $sum: 1 } } },
    { $sort: { wpm: -1, accuracy: -1, at: 1 } },
    { $limit: limit },
  ]);
  const users = await User.find({ _id: { $in: best.map((b) => b._id) } }).select('fullName classIds codingAvatar codingPhoto codingColor codingFrame codingTitle codingOwned').lean();
  const umap = new Map(users.map((u) => [String(u._id), u]));
  const classes = await Class.find({ _id: { $in: users.flatMap((u) => u.classIds || []) } }).select('name').lean();
  const cmap = new Map(classes.map((c) => [String(c._id), c.name]));
  return best
    .filter((b) => umap.has(String(b._id)))
    .map((b, i) => {
      const u = umap.get(String(b._id));
      return { rank: i + 1, ...b, student: { ...u, className: classNamesOf(u, cmap) } };
    });
}

/** Тухайн WPM-ээс дараагийн шат */
function nextMilestone(wpm) {
  return COIN_RULES.milestones.find((m) => m.wpm > (wpm || 0)) || null;
}

module.exports = {
  LANGS, DURATIONS, MIN_DURATION, MAX_DURATION, pickDuration, bestWpm, WORDS, COIN_RULES, PERIODS, MAX_WPM, TEST_TTL_MS,
  randomWords, newTest, scoreTyped, saveResult, personalBests, leaderboard, nextMilestone, grantOnce, startOfDay,
};
