// 🛒 Дэлгүүр ба 🎨 чимэглэл — бүх сурагчид нээлттэй.
// Зоосыг бодлого, даалгавар/шалгалт, шивэлт, багшийн шагналаас цуглуулна (src/contests.js wallet).
const express = require('express');
const { User } = require('../models');
const { requireRole, flash, refreshCoins } = require('../middleware/auth');
const { clean } = require('../helpers');
const { tierFor, DIFFICULTIES } = require('../coding-ranks');
const { AVATARS, COLORS, FRAMES, TITLES, KINDS, avatarImg, priceOf, itemKey, owns, inSeason, cosmeticsFor } = require('../coding-cosmetics');
const { wallet } = require('../contests');

const router = express.Router();
router.use(requireRole('student'));

/** Нэрийн эхний үсгүүд (аватарт): «Бат Болд» → «ББ» */
const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

// ---------------- 🛒 Дэлгүүр ----------------
router.get('/', async (req, res) => {
  const u = req.user;
  const item = (kind) => (x) => ({ ...x, kind, price: priceOf(x), owned: owns(u, kind, x), available: inSeason(x) });
  res.render('coding/shop', {
    title: 'Дэлгүүр',
    wallet: await wallet(u),
    look: cosmeticsFor(u),
    initials: initials(u.fullName),
    avatars: AVATARS.map(item('avatar')),
    colors: COLORS.map(item('color')),
    frames: FRAMES.map(item('frame')),
    titles: TITLES.map(item('title')),
    avatarImg,
    DIFFICULTIES,
    me: u,
  });
});

router.post('/buy', async (req, res) => {
  const u = req.user;
  const kind = Object.hasOwn(KINDS, req.body.kind) ? req.body.kind : 'avatar';
  const k = KINDS[kind];
  const x = k.find(clean(req.body.key, 30));
  if (!x) return res.status(404).render('error', { title: 'Олдсонгүй', message: 'Бараа олдсонгүй.' });
  if (owns(u, kind, x)) {
    flash(req, 'success', 'Танд аль хэдийн байгаа.');
    return res.redirect('/shop');
  }
  if (!inSeason(x)) {
    flash(req, 'error', `${x.name} хүрээг зөвхөн ${x.seasonName || 'тухайн'} улиралд худалдаж авна.`);
    return res.redirect('/shop');
  }
  const price = priceOf(x);
  const w = await wallet(u);
  if (w.balance < price) {
    flash(req, 'error', `Зоос хүрэлцэхгүй байна: ${price} 🪙 хэрэгтэй, танд ${w.balance} 🪙 байна. Даалгавар, шивэлтийн тест, бодлогоор зоос цуглуулаарай!`);
    return res.redirect('/shop');
  }
  // Зэрэг хоёр удаа дарахад давхар зарцуулахгүй: зарцуулсан зоос өөрчлөгдөөгүй үед л.
  // Хуучин хэрэглэгчид coinsSpent талбаргүй байж болно — 0 бол «байхгүй»-г ч зөвшөөрнө
  const r = await User.updateOne(
    { _id: u._id, coinsSpent: u.coinsSpent ? u.coinsSpent : { $in: [0, null] }, codingOwned: { $ne: itemKey(kind, x.key) } },
    { $inc: { coinsSpent: price }, $push: { codingOwned: itemKey(kind, x.key) }, $set: { [k.field]: x.key } }
  );
  refreshCoins(req);
  if (x.photo && r.modifiedCount) {
    flash(req, 'success', '🎉 «Өөрийн зураг» нээгдлээ! Одоо профайл дээрээ зургаа оруулаарай.');
    return res.redirect('/profile#photo');
  }
  const label = { avatar: x.icon + ' аватар', color: x.name + ' өнгө', frame: x.icon + ' ' + x.name + ' хүрээ', title: x.icon + ' ' + x.name + ' badge' }[kind];
  flash(req, r.modifiedCount ? 'success' : 'error', r.modifiedCount ? `🎉 Худалдаж авлаа! ${label} танд тохируулагдлаа.` : 'Дахин оролдоно уу.');
  res.redirect('/shop');
});

// ---------------- 🎨 Миний чимэглэл (эзэмшдэг зүйлсээс сонгох) ----------------
router.get('/style', async (req, res) => {
  const u = req.user;
  const mine = (kind) => KINDS[kind].list.filter((x) => owns(u, kind, x));
  const all = Object.keys(KINDS).reduce((n, k) => n + KINDS[k].list.length, 0);
  const have = Object.keys(KINDS).reduce((n, k) => n + mine(k).length, 0);
  res.render('coding/profile', {
    title: 'Миний чимэглэл',
    tier: tierFor(u.ratingPoints),
    showTier: !!u.codingPlayer,
    look: cosmeticsFor(u),
    initials: initials(u.fullName),
    avatars: mine('avatar'),
    colors: mine('color'),
    frames: mine('frame'),
    titles: mine('title'),
    lockedCount: all - have,
    avatarImg,
    selectedAvatar: u.codingAvatar,
    selectedColor: u.codingColor || 'tier',
    selectedFrame: u.codingFrame || '',
    selectedTitle: u.codingTitle || '',
    wallet: await wallet(u),
  });
});

router.post('/style', async (req, res) => {
  const u = req.user;
  // Худалдаж аваагүй зүйлийг сонгож болохгүй (хөтчөөс хуурсан ч). '' = байхгүй (нэрийн үсэг / хүрээгүй / badge-гүй)
  const update = {};
  let locked = false;
  for (const [kind, k] of Object.entries(KINDS)) {
    if (!(k.field in req.body) && !(kind in req.body)) continue;
    const raw = clean(req.body[kind], 30);
    if (raw === '' && kind !== 'color') { update[k.field] = ''; continue; }
    const item = k.find(raw);
    if (!item) continue;
    if (!owns(u, kind, item)) { locked = true; continue; }
    update[k.field] = kind === 'color' && item.key === 'tier' ? '' : item.key;
  }
  await User.updateOne({ _id: u._id }, { $set: update });
  flash(req, locked ? 'error' : 'success', locked ? 'Эхлээд дэлгүүрээс худалдаж аваарай!' : 'Чимэглэл хадгалагдлаа.');
  res.redirect('/shop/style');
});

module.exports = router;
