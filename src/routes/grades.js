// 🧮 Нэгдсэн дүн: хичээлийн төрөл (жишээ нь «Мэдээлэл зүй 6») бүрээр тухайн төрлийн бүх нийтлэгдсэн
// хичээлийн даалгавар, тест + багшийн сонгосон шалгалтаас эцсийн дүн гаргана.
// Эцсийн оноо (100) = даалгаврын хувь × (100 − w)% + шалгалтын хувь × w% + нэмэлт оноо (w = 30 анхдагч).
const express = require('express');
const { Class, User, Lesson, Submission, Exam, Attempt, SubjectGrade, SubjectBonus } = require('../models');
const { requireRole, flash } = require('../middleware/auth');
const { clean, isId, toArray, fmtScore, classNamesOf, relevantClassIds } = require('../helpers');
const { ownerFilter, visibleSubjects } = require('../access');
const { groupSubjects } = require('../subject-groups');
const { GRADE_SCALE, PASS_MIN, letterFor, weightsFor, gradeStats } = require('../grade-scale');

const router = express.Router();
router.use(requireRole('admin', 'teacher'));

const notFound = (res, what = 'Хичээлийн төрөл') => res.status(404).render('error', { title: 'Олдсонгүй', message: `${what} олдсонгүй.` });
const taskTotal = (t) => (t.type === 'quiz' ? t.questions.reduce((s, q) => s + q.points, 0) : t.maxPoints || 0);
const examTotal = (e) => e.questions.reduce((s, q) => s + q.points, 0);
const round1 = (v) => Math.round(v * 10) / 10;

/** Хэрэглэгчийн харах эрхтэй хичээлийн төрөл */
async function loadSubject(req, res, next) {
  if (!isId(req.params.sid)) return notFound(res);
  const subjects = await visibleSubjects(req.user);
  const subject = subjects.find((s) => String(s._id) === req.params.sid);
  if (!subject) return notFound(res);
  req.subject = subject;
  req.config = (await SubjectGrade.findOne({ subject: subject._id }).lean()) || { examIds: [], examWeight: 30 };
  next();
}

/** Төрлийн бүх хичээл (нийтлэгдсэн нь дүнд орно) ба дүнд тооцож болох шалгалтууд */
async function subjectScope(user, subject) {
  const [lessons, exams] = await Promise.all([
    Lesson.find({ subject: subject._id, ...ownerFilter(user) }).select('title published classIds tasks.type tasks.title tasks.maxPoints tasks.questions.points createdAt').sort({ createdAt: 1 }).lean(),
    Exam.find({ subject: subject._id, ...ownerFilter(user) }).select('title published classIds startAt questions.points createdAt').sort({ startAt: 1, createdAt: 1 }).lean(),
  ]);
  return { lessons, exams };
}

/** Нэгдсэн дүнгийн хүснэгт; classId өгвөл зөвхөн тэр ангийн сурагчид */
async function buildReport(user, subject, config, classId) {
  const { lessons: allLessons, exams: allExams } = await subjectScope(user, subject);
  const lessons = allLessons.filter((l) => l.published && l.tasks.length);
  const chosen = new Set((config.examIds || []).map(String));
  const exams = allExams.filter((e) => chosen.has(String(e._id)));

  // Сурагчид: хичээл, шалгалтын ангиуд (сонгосон ангиар шүүнэ)
  const scopeClassIds = [...new Set([...lessons, ...exams].flatMap((x) => x.classIds.map(String)))];
  const classes = await Class.find({ _id: { $in: scopeClassIds } }).collation({ locale: 'mn' }).sort({ name: 1 }).lean();
  const classMap = new Map(classes.map((c) => [String(c._id), c.name]));
  const wanted = classId && classMap.has(classId) ? [classId] : scopeClassIds;
  const students = wanted.length ? await User.find({ role: 'student', classIds: { $in: wanted } }).select('fullName username classIds active').lean() : [];
  for (const s of students) s.className = classNamesOf({ classIds: relevantClassIds(s, wanted) }, classMap) || '—';
  students.sort((a, b) => a.className.localeCompare(b.className, 'mn') || a.fullName.localeCompare(b.fullName, 'mn'));
  const ids = students.map((s) => s._id);

  const [subs, attempts, bonuses] = await Promise.all([
    lessons.length && ids.length ? Submission.find({ lesson: { $in: lessons.map((l) => l._id) }, student: { $in: ids } }).select('_id lesson taskId student score needsReview submittedAt').lean() : [],
    exams.length && ids.length ? Attempt.find({ exam: { $in: exams.map((e) => e._id) }, student: { $in: ids }, submittedAt: { $ne: null } }).select('exam student score needsReview submittedAt').lean() : [],
    SubjectBonus.find({ subject: subject._id, student: { $in: ids } }).lean(),
  ]);

  // Багана: хичээл бүр (даалгавар, тестийн нийлбэр) + сонгосон шалгалт бүр
  const columns = [
    ...lessons.map((l) => ({ _id: l._id, title: l.title, type: 'lesson', total: l.tasks.reduce((s, t) => s + taskTotal(t), 0), taskCount: l.tasks.length, classIds: l.classIds.map(String) })),
    ...exams.map((e) => ({ _id: e._id, title: e.title, type: 'exam', total: examTotal(e), classIds: e.classIds.map(String) })),
  ];
  // Дүгнэх хуудасны холбоос: даалгавар → /grade?s=, тест (гараар шалгах) → /submissions/
  const taskType = new Map(lessons.flatMap((l) => l.tasks.map((t) => [String(t._id), t.type])));
  const gradeUrl = (s) => `/lessons/${s.lesson}/tasks/${s.taskId}` + (taskType.get(String(s.taskId)) === 'quiz' ? '/submissions/' + s._id : '/grade?s=' + s._id);
  const lessonAgg = new Map(); // student:lesson → { score, done, pending, pendingUrl }
  for (const s of subs) {
    const k = String(s.student) + ':' + String(s.lesson);
    const a = lessonAgg.get(k) || { score: 0, done: 0, pending: 0 };
    if (s.submittedAt) a.done++;
    if (s.submittedAt && (s.score == null || s.needsReview)) {
      a.pending++;
      if (!a.pendingUrl) a.pendingUrl = gradeUrl(s);
    }
    if (s.score != null) a.score += s.score;
    lessonAgg.set(k, a);
  }
  const attemptMap = new Map(attempts.map((a) => [String(a.student) + ':' + String(a.exam), a]));
  const bonusMap = new Map(bonuses.map((b) => [String(b.student), b]));
  const ew = Number.isFinite(config.examWeight) ? config.examWeight : 30;

  const rows = students.map((st) => {
    const mine = new Set((st.classIds || []).map(String));
    let taskSum = 0, taskMax = 0, examSum = 0, examMax = 0, pending = 0;
    const cells = columns.map((c) => {
      // Сурагчийн ангид оноогдоогүй хичээл/шалгалт дүнд орохгүй
      if (!c.classIds.some((id) => mine.has(id))) return { task: c, status: 'na', sub: null };
      if (c.type === 'lesson') {
        const a = lessonAgg.get(String(st._id) + ':' + String(c._id));
        taskMax += c.total;
        if (a) { taskSum += a.score; pending += a.pending; }
        const status = !a || !a.done ? 'none' : a.pending ? 'pending' : 'graded';
        return { task: c, status, sub: a ? { score: a.score, done: a.done, pending: a.pending } : null, url: a?.pendingUrl || '/lessons/' + c._id + '/grades' };
      }
      const at = attemptMap.get(String(st._id) + ':' + String(c._id));
      examMax += c.total;
      if (at && at.score != null) examSum += at.score;
      const status = !at ? 'none' : at.score == null || at.needsReview ? 'pending' : 'graded';
      if (status === 'pending') pending++;
      return { task: c, status, sub: at || null, url: at ? '/exams/' + c._id + '/attempts/' + at._id : null };
    });
    const weights = weightsFor(taskMax, examMax, ew);
    const taskPct = taskMax ? Math.min(100, (taskSum / taskMax) * 100) : null;
    const examPct = examMax ? Math.min(100, (examSum / examMax) * 100) : null;
    const base = taskMax || examMax ? ((taskPct || 0) * weights.task + (examPct || 0) * weights.exam) / 100 : null;
    const b = bonusMap.get(String(st._id));
    const bonus = b ? b.points : 0;
    const pct = base == null ? null : Math.max(0, Math.min(100, base + bonus));
    const firstPending = cells.find((c) => c.status === 'pending');
    return { student: st, cells, pendingUrl: firstPending ? firstPending.url : null, taskSum, taskMax, examSum, examMax, taskPct, examPct, weights, base, pending, bonus, bonusNote: b?.note || '', pct, grade: letterFor(pct) };
  });

  // Ангийн баганын дундаж: оноогдоогүй (na) нүдийг тооцохгүй
  const stats = gradeStats(columns, rows.map((r) => ({ ...r, cells: r.cells.map((c) => (c.status === 'na' ? { ...c, status: 'skip' } : c)) })));
  return {
    columns, rows, stats, classes, examWeight: ew,
    weights: weightsFor(columns.some((c) => c.type === 'lesson'), columns.some((c) => c.type === 'exam'), ew),
    allLessons, allExams, drafts: allLessons.filter((l) => !l.published || !l.tasks.length),
  };
}

// ---------------- Хичээлийн төрлүүдийн жагсаалт ----------------
router.get('/', async (req, res) => {
  const subjects = await visibleSubjects(req.user);
  const counts = await Lesson.aggregate([
    { $match: { subject: { $in: subjects.map((s) => s._id) }, published: true, ...ownerFilter(req.user) } },
    { $group: { _id: '$subject', n: { $sum: 1 } } },
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.n]));
  res.render('grades/index', { title: 'Нэгдсэн дүн', groups: groupSubjects(subjects, countMap) });
});

// ---------------- Нэгдсэн дүн ----------------
router.get('/:sid', loadSubject, async (req, res) => {
  const classId = isId(req.query.class) ? String(req.query.class) : '';
  const report = await buildReport(req.user, req.subject, req.config, classId);
  const counts = await Attempt.aggregate([{ $match: { exam: { $in: report.allExams.map((e) => e._id) }, submittedAt: { $ne: null } } }, { $group: { _id: '$exam', n: { $sum: 1 } } }]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.n]));
  const chosen = new Set((req.config.examIds || []).map(String));
  const examOptions = report.allExams.map((e) => ({ ...e, maxScore: examTotal(e), attempts: countMap.get(String(e._id)) || 0, counted: chosen.has(String(e._id)) }));
  res.render('grades/show', { wide: true, title: 'Нэгдсэн дүн · ' + req.subject.name, subject: req.subject, classId, examOptions, ...report, GRADE_SCALE, PASS_MIN });
});

const back = (req) => '/grades/' + req.subject._id + (isId(req.body.class) ? '?class=' + req.body.class : '');

// Дүнд тооцох шалгалт ба жин
router.post('/:sid/exams', loadSubject, async (req, res) => {
  const { exams } = await subjectScope(req.user, req.subject);
  const visible = new Set(exams.map((e) => String(e._id)));
  const picked = toArray(req.body.exam).map(String).filter((id) => visible.has(id));
  // Өөр багшийн сонгосон (энэ хэрэглэгчид харагдахгүй) шалгалтыг хэвээр үлдээнэ
  const keep = (req.config.examIds || []).map(String).filter((id) => !visible.has(id));
  const w = Math.round(Number(String(req.body.examWeight ?? '').replace(',', '.')));
  const update = { examIds: [...new Set([...keep, ...picked])] };
  if (Number.isFinite(w) && w >= 0 && w <= 100) update.examWeight = w;
  await SubjectGrade.updateOne({ subject: req.subject._id }, { $set: update }, { upsert: true });
  flash(req, 'success', picked.length ? `Дүнд ${picked.length} шалгалт ${update.examWeight ?? req.config.examWeight}%-ийн жингээр тооцогдоно.` : 'Дүнд шалгалт тооцохгүй.');
  res.redirect(back(req));
});

// Нэмэлт оноо: b_<id> = оноо (хоосон/0 = арилгах), n_<id> = тайлбар
router.post('/:sid/bonus', loadSubject, async (req, res) => {
  const classId = isId(req.body.class) ? String(req.body.class) : '';
  const { rows } = await buildReport(req.user, req.subject, req.config, classId);
  const ops = [];
  let bad = 0;
  for (const r of rows) {
    const sid = String(r.student._id);
    if (!('b_' + sid in req.body)) continue;
    const raw = String(req.body['b_' + sid] ?? '').trim().replace(',', '.');
    const filter = { subject: req.subject._id, student: r.student._id };
    if (raw === '' || Number(raw) === 0) { ops.push({ deleteOne: { filter } }); continue; }
    const pts = Math.round(Number(raw) * 100) / 100;
    if (!Number.isFinite(pts) || Math.abs(pts) > 100) { bad++; continue; }
    ops.push({ updateOne: { filter, update: { $set: { points: pts, note: clean(req.body['n_' + sid], 200), by: req.user._id } }, upsert: true } });
  }
  let changed = 0;
  if (ops.length) {
    const r = await SubjectBonus.bulkWrite(ops, { ordered: false });
    changed = (r.upsertedCount || 0) + (r.modifiedCount || 0) + (r.deletedCount || 0);
  }
  if (bad) flash(req, 'error', `${bad} сурагчийн нэмэлт оноо буруу байна (±100 хүртэл). Бусад нь хадгалагдлаа.`);
  else flash(req, 'success', changed ? `Нэмэлт оноо хадгалагдлаа (${changed} өөрчлөлт).` : 'Өөрчлөлт алга.');
  res.redirect(back(req));
});

router.get('/:sid/export.csv', loadSubject, async (req, res) => {
  const classId = isId(req.query.class) ? String(req.query.class) : '';
  const { columns, rows, classes } = await buildReport(req.user, req.subject, req.config, classId);
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const pct = (v) => (v == null ? '' : fmtScore(round1(v)));
  const lines = [['Анги', 'Сурагч', 'Нэвтрэх нэр', ...columns.map((c) => `${c.type === 'exam' ? 'Шалгалт: ' : 'Хичээл: '}${c.title} (${fmtScore(c.total)})`), 'Даалгавар %', 'Шалгалт %', 'Нэмэлт оноо', 'Тайлбар', 'Эцсийн оноо (100)', 'Дүн']];
  for (const r of rows) {
    lines.push([
      r.student.className, r.student.fullName, r.student.username,
      ...r.cells.map((c) => (c.status === 'na' ? '×' : c.sub?.score != null ? fmtScore(c.sub.score) : c.status === 'pending' ? 'шалгаагүй' : '')),
      pct(r.taskPct), pct(r.examPct), r.bonus ? fmtScore(r.bonus) : '', r.bonusNote, pct(r.pct), r.grade ? r.grade.key : '',
    ]);
  }
  const cls = classes.find((c) => String(c._id) === classId);
  const name = (req.subject.name + (cls ? ' ' + cls.name : '')).replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'grades';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="grades.csv"; filename*=UTF-8''${encodeURIComponent(name + ' дүн.csv')}`);
  res.send('﻿' + lines.map((l) => l.map(esc).join(',')).join('\r\n'));
});

module.exports = router;
module.exports.buildReport = buildReport;
