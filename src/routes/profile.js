// 📊 Сурагчийн профайл.
//  - Сурагч өөрийнхөө бүрэн профайлыг (дүн, шалгалт + амжилт) харна.
//  - Бусад сурагч бие биеийн «нийтийн» профайлыг харна: чимэглэл, Coding, шивэлтийн амжилт — дүн, шалгалтгүй.
//  - Багш/админ ангийнхаа сурагчдын бүрэн профайлыг харна.
//  - 📷 Өөрийн зураг: дэлгүүрээс авсан сурагч зургаа оруулж/сольж/устгана; багш зохисгүй зургийг устгана.
const express = require('express');
const { User, Class, ProfilePhoto } = require('../models');
const { requireRole, flash } = require('../middleware/auth');
const { isId } = require('../helpers');
const { buildProfile, classOverview, canView, staffClassIds } = require('../profile');
const { buildAchievements, ACHIEVEMENT_FIELDS } = require('../achievements');
const { findAvatar, owns } = require('../coding-cosmetics');

const router = express.Router();
router.use(requireRole());

const notFound = (res) => res.status(404).render('error', { title: 'Олдсонгүй', message: 'Сурагч олдсонгүй.' });
const PHOTO = findAvatar('photo');
const ownsPhoto = (u) => u.role === 'student' && owns(u, 'avatar', PHOTO);
const STUDENT_FIELDS = 'fullName username role classIds active createdAt ' + ACHIEVEMENT_FIELDS;

async function renderProfile(req, res, student) {
  const own = String(req.user._id) === String(student._id);
  const [data, ach] = await Promise.all([buildProfile(student, req.user), buildAchievements(student)]);
  res.render('profile/show', {
    title: req.user.role === 'student' ? 'Миний профайл' : student.fullName,
    student,
    own,
    isStaff: req.user.role !== 'student',
    canPhoto: own && ownsPhoto(student),
    ...data,
    ach,
  });
}

/** Бусдад харагдах профайл: зөвхөн амжилт, чимэглэл (дүн, шалгалтгүй) */
async function renderPublic(req, res, student) {
  const [ach, cls] = await Promise.all([
    buildAchievements(student),
    Class.find({ _id: { $in: student.classIds || [] } }).select('name').collation({ locale: 'mn' }).sort({ name: 1 }).lean(),
  ]);
  const own = String(req.user._id) === String(student._id);
  res.render('profile/public', {
    title: student.fullName,
    student,
    classNames: cls.map((c) => c.name),
    own,
    preview: own || req.user.role !== 'student', // өөрөө эсвэл багш «бусдад ингэж харагдана»-г үзэж байна
    isStaff: req.user.role !== 'student',
    canContests: !!res.locals.canCoding,
    ach,
  });
}

// Сурагч — өөрийн профайл; багш/админ — ангиар сурагчдын жагсаалт
router.get('/', async (req, res) => {
  if (req.user.role === 'student') return renderProfile(req, res, req.user);

  const allowed = await staffClassIds(req.user);
  const classes = await Class.find(allowed ? { _id: { $in: allowed } } : {})
    .select('name schoolYear')
    .collation({ locale: 'mn', numericOrdering: true })
    .sort({ name: 1 })
    .lean();
  const classId = isId(req.query.class) && classes.some((c) => String(c._id) === req.query.class) ? req.query.class : classes[0] ? String(classes[0]._id) : null;
  const overview = classId ? await classOverview(classId, req.user) : null;
  res.render('profile/index', { title: 'Сурагчдын явц', classes, classId, overview });
});

// ---------------- 📷 Өөрийн зураг ----------------
// Зургийг харуулна (нэвтэрсэн хэрэглэгчдэд). ?v=<хувилбар> тул удаан кэшилнэ.
router.get('/photo/:id', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).end();
  const p = await ProfilePhoto.findOne({ user: req.params.id }).lean();
  if (!p) return res.status(404).end();
  res.set({
    'Content-Type': p.contentType,
    'Cache-Control': req.query.v ? 'private, max-age=2592000, immutable' : 'private, no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(p.data.buffer ? Buffer.from(p.data.buffer) : p.data);
});

const MAX_PHOTO_BYTES = 400 * 1024;
/** Файлын эхний байтаар төрлийг шалгана (хөтчийн хэлсэнд итгэхгүй) */
function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

router.post('/photo', async (req, res) => {
  const u = req.user;
  if (!ownsPhoto(u)) {
    flash(req, 'error', 'Эхлээд дэлгүүрээс «📷 Өөрийн зураг»-ийг 500 🪙-оор аваарай.');
    return res.redirect('/profile');
  }
  // Хөтөч зургийг 320×320 болгож тайраад data URL болгон илгээнэ (public/photo-upload.js)
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.photo || ''));
  const buf = m ? Buffer.from(m[2], 'base64') : null;
  const type = buf && sniffImage(buf);
  if (!type) {
    flash(req, 'error', 'Зураг уншигдсангүй. JPG, PNG эсвэл WEBP зураг сонгоно уу.');
    return res.redirect('/profile#photo');
  }
  if (buf.length > MAX_PHOTO_BYTES) {
    flash(req, 'error', 'Зураг хэт том байна. Өөр зураг сонгоно уу.');
    return res.redirect('/profile#photo');
  }
  await ProfilePhoto.updateOne({ user: u._id }, { $set: { data: buf, contentType: type } }, { upsert: true });
  await User.updateOne({ _id: u._id }, { $set: { codingPhoto: Date.now().toString(36), codingAvatar: 'photo' } });
  flash(req, 'success', '📷 Зураг шинэчлэгдлээ! Бүх газар таны шинэ зураг харагдана.');
  res.redirect('/profile#photo');
});

/** Зургаа устгах (сурагч өөрөө) эсвэл зохисгүй зургийг багш/админ устгах */
router.post('/photo/:id/delete', async (req, res) => {
  if (!isId(req.params.id)) return notFound(res);
  const self = String(req.user._id) === req.params.id;
  const student = await User.findById(req.params.id).select(STUDENT_FIELDS).lean();
  if (!student || !(self || (req.user.role !== 'student' && (await canView(req.user, student))))) return notFound(res);
  await ProfilePhoto.deleteOne({ user: student._id });
  await User.updateOne({ _id: student._id }, { $set: { codingPhoto: '' } });
  flash(req, 'success', self ? 'Зураг устгагдлаа.' : `${student.fullName}-ийн зургийг устгалаа.`);
  res.redirect(self ? '/profile#photo' : '/profile/' + student._id);
});

// ---------------- 👤 Сурагчийн профайл ----------------
router.get('/:id', async (req, res) => {
  if (!isId(req.params.id)) return notFound(res);
  const self = String(req.user._id) === req.params.id;
  const student = await User.findOne({ _id: req.params.id, role: 'student' }).select(STUDENT_FIELDS).lean();
  if (!student) return notFound(res);
  // «Бусдад ингэж харагдана» — өөрөө эсвэл багш урьдчилан харах
  if (req.query.view === 'public' && (self || req.user.role !== 'student')) return renderPublic(req, res, student);
  if (req.user.role === 'student') {
    if (self) return res.redirect('/profile');
    // Бусад сурагч: идэвхтэй сурагчийн нийтийн профайл
    return student.active === false ? notFound(res) : renderPublic(req, res, student);
  }
  if (!(await canView(req.user, student))) return renderPublic(req, res, student);
  return renderProfile(req, res, student);
});

module.exports = router;
