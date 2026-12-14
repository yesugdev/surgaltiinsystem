const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const compression = require('compression');
const { MongoStore } = require('connect-mongo');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const { User } = require('./models');
const helpers = require('./helpers');
const files = require('./files');
const { loadUser } = require('./middleware/auth');

const PORT = Number(process.env.PORT) || 3000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/surgaltiin_system';
const IS_PROD = process.env.NODE_ENV === 'production';

async function ensureAdmin() {
  if (await User.exists({ role: 'admin' })) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  await User.create({
    username,
    passwordHash: await bcrypt.hash(password, 10),
    fullName: 'Системийн админ',
    role: 'admin',
  });
  const shown = process.env.ADMIN_PASSWORD ? '(ADMIN_PASSWORD-д заасан)' : password;
  console.log(`\n  Анхны админ үүслээ → нэвтрэх нэр: ${username}, нууц үг: ${shown}`);
  console.log('  Нэвтэрсний дараа нууц үгээ заавал солино уу!\n');
}

async function main() {
  if (IS_PROD) {
    // Production-д аюултай анхдагч утгаар асахаас сэргийлнэ
    const missing = ['SESSION_SECRET', 'MONGODB_URI', 'ADMIN_PASSWORD'].filter((k) => !process.env[k]);
    if (missing.length) throw new Error('Production орчинд заавал тохируулах: ' + missing.join(', '));
    if (process.env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET хамгийн багадаа 32 тэмдэгт байна.');
  }

  await mongoose.connect(MONGODB_URI);
  // Нэг анги (classId) → олон анги (classIds) руу шилжүүлэх. Шилжсэн бол юу ч хийхгүй.
  await mongoose.connection.collection('users').updateMany({ classId: { $exists: true } }, [
    { $set: { classIds: { $cond: [{ $ifNull: ['$classId', false] }, { $setUnion: [{ $ifNull: ['$classIds', []] }, ['$classId']] }, { $ifNull: ['$classIds', []] }] } } },
    { $unset: 'classId' },
  ]);
  await mongoose.syncIndexes();
  await ensureAdmin();

  if (!process.env.SESSION_SECRET) {
    console.warn('SESSION_SECRET тохируулаагүй тул түр түлхүүр ашиглаж байна (сервер дахин асахад бүх хэрэглэгч гарна).');
  }

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

  // codingPts: Өрсөлдөөнт Coding-ийн 0–100 хувийг бодлогын хүндийн зэргийн оноогоор; codingDiff: зэргийн мэдээлэл
  Object.assign(app.locals, helpers, { fmtSize: files.fmtSize, viewKind: files.viewKind, previewKind: require('./pdf-convert').previewKind, codingPts: require('./coding-ranks').toPoints, codingDiff: require('./coding-ranks').difficultyOf, mathText: require('./markdown').mathText, lessonMath: require('./markdown').lessonMath, frameArt: require('../public/frame-art.js'), lessonCoinsFor: require('./lesson-coins').coinsFor });
  app.disable('x-powered-by');
  // HTML, CSS, JS хариуг gzip-ээр шахна (3D дэвсгэрийн скрипт 535KB → ~140KB)
  app.use(compression());

  // Docker/Caddy-ийн эрүүл мэндийн шалгалт
  app.get('/healthz', (req, res) => {
    const ok = mongoose.connection.readyState === 1;
    res.status(ok ? 200 : 503).json({ ok });
  });

  // Хөдөлгөөнт аватар (өөрчлөгддөггүй, ~100KB тус бүр) — хөтөч 30 хоног кэшилнэ
  app.use('/img/avatars', express.static(path.join(__dirname, '..', 'public', 'img', 'avatars'), { maxAge: '30d', immutable: true }));
  // LaTeX томьёоны загвар, фонт (KaTeX) — гадны CDN-гүй
  app.use('/vendor/katex', express.static(path.join(__dirname, '..', 'node_modules', 'katex', 'dist'), { maxAge: '30d' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  // PowerPoint-ийг хөтөч дотор зурах сан
  app.get('/vendor/pptx-preview.js', (req, res) =>
    res.sendFile(require.resolve('pptx-preview/dist/pptx-preview.umd.js'), { maxAge: '7d' })
  );
  // 📊 Профайлын графикууд (ECharts — line, bar, pie)
  app.get('/vendor/echarts.js', (req, res) => res.sendFile(require.resolve('echarts/dist/echarts.common.min.js'), { maxAge: '7d' }));
  app.get('/vendor/jszip.js', (req, res) => res.sendFile(require.resolve('jszip/dist/jszip.min.js'), { maxAge: '7d' }));
  app.use(express.urlencoded({ extended: false, limit: '10mb' }));
  app.use((req, res, next) => {
    req.body ??= {};
    next();
  });
  app.use(
    session({
      secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
      resave: false,
      saveUninitialized: false,
      store: MongoStore.create({ client: mongoose.connection.getClient(), collectionName: 'sessions' }),
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.COOKIE_SECURE === 'true',
        maxAge: 10 * 60 * 60 * 1000,
      },
    })
  );
  app.use(loadUser);

  app.use('/', require('./seo').router);
  app.use('/', require('./routes/auth'));
  app.use('/admin', require('./routes/admin'));
  app.use('/exams', require('./routes/exams'));
  app.use('/student', require('./routes/student'));
  app.use('/lessons', require('./routes/lessons'));
  app.use('/learn', require('./routes/learn'));
  app.use('/files', require('./routes/files'));
  app.use('/cp', require('./routes/cp'));
  app.use('/basics', require('./routes/basics'));
  app.use('/viz', require('./routes/viz'));
  app.use('/typing', require('./routes/typing'));
  app.use('/shop', require('./routes/shop'));
  app.use('/grades', require('./routes/grades'));
  app.use('/profile', require('./routes/profile'));
  app.use('/coding/manage', require('./routes/coding-manage'));
  app.use('/coding/contests', require('./routes/contests')); // /coding/:id-ээс өмнө
  app.use('/coding', require('./routes/coding'));

  app.use((req, res) => {
    res.status(404).render('error', { title: 'Олдсонгүй', message: 'Хуудас олдсонгүй.' });
  });
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).render('error', { title: 'Алдаа', message: 'Системийн алдаа гарлаа. Дахин оролдоно уу.' });
  });

  const server = app.listen(PORT, () => console.log(`YeSuvd ажиллаж байна: http://localhost:${PORT}`));
  // Өрсөлдөөнт Coding: илгээлтийн дараалал
  require('./judge').start().catch((e) => console.error('Judge дараалал:', e.message));
  require('./contests').migrateRankSystem()
    .then(() => require('./placement').seedPlacementContest())
    .catch((e) => console.error('Ranking систем / түвшин тогтоох contest:', e.message));
  require('./models').Lesson.updateMany({ 'tasks.type': 'quiz' }, { $set: { 'tasks.$[a].reveal': 'answers', 'tasks.$[m].reveal': 'marks' } }, {
    arrayFilters: [{ 'a.type': 'quiz', 'a.reveal': { $exists: false }, 'a.showAnswers': { $ne: false } }, { 'm.type': 'quiz', 'm.reveal': { $exists: false }, 'm.showAnswers': false }],
  }).catch((e) => console.error('Тестийн дүн харуулах тохиргоо:', e.message));
  require('./problem-number').backfillNumbers().catch((e) => console.error('Бодлогын дугаар:', e.message));
  require('./cp').seedDefaultTopics()
    .then(() => require('./cp-problems').seedDefaultProblems())
    .then(() => require('./basics').seedBasics())
    .then(() => require('./basics-problems').seedBasicsProblems())
    .catch((e) => console.error('Гүнзгий бэлтгэл / Програмчлалын суурь:', e.message));

  // docker stop / шинэчлэлийн үед эхэлсэн хүсэлтүүдийг дуусгаад унтарна
  const shutdown = (signal) => {
    console.log(`${signal} хүлээн авлаа, унтарч байна...`);
    server.close(() => mongoose.disconnect().finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Сервер асахад алдаа гарлаа:', err.message);
  process.exit(1);
});
