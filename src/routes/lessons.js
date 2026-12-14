const express = require('express');
const { Subject, Class, User, Lesson, Submission, GradeBonus, Exam, Attempt } = require('../models');
const { GRADE_SCALE, PASS_MIN, letterFor } = require('../grade-scale');
const { requireRole, flash } = require('../middleware/auth');
const { clean, isId, toArray, parseInputDate, fmtScore, fmtDate, classNamesOf, relevantClassIds, loadClassesLabel } = require('../helpers');
const { groupSubjects, selectFilter, countBySubject } = require('../subject-groups');
const { ownerFilter, allowedSubjects, formSubjects, visibleSubjects, canUseAI, requireAI } = require('../access');
const { buildLessonPrompt, buildLatexLessonPrompt } = require('../ai-prompt');
const md = require('../markdown');
const files = require('../files');
const pdf = require('../pdf-convert');
const QuestionParser = require('../../public/question-parser');
const LessonParser = require('../../public/lesson-parser');
const { parseQuestionsJson, toQuestionsJson } = require('../questions');

const router = express.Router();
router.use(requireRole('admin', 'teacher'));

const notFound = (res, what = 'Хичээл') => res.status(404).render('error', { title: 'Олдсонгүй', message: `${what} олдсонгүй.` });

async function loadLesson(req, res, next) {
  if (!isId(req.params.id)) return notFound(res);
  const lesson = await Lesson.findOne({ _id: req.params.id, ...ownerFilter(req.user) });
  if (!lesson) return notFound(res);
  req.lesson = lesson;
  res.locals.katex = true; // томьёоны загвар (header): онол, тестийн $томьёо$
  next();
}

function findTask(req, res, next) {
  const task = isId(req.params.tid) ? req.lesson.tasks.id(req.params.tid) : null;
  if (!task) return notFound(res, 'Даалгавар');
  req.task = task;
  next();
}

const base = (lesson) => '/lessons/' + lesson._id;

/** Хичээлд оноогдсон ангийн сурагчид + (анги сольсон ч) илгээлттэй сурагчид */
async function lessonStudents(lesson, extraIds = []) {
  const students = await User.find({
    role: 'student',
    $or: [{ classIds: { $in: lesson.classIds } }, { _id: { $in: extraIds } }],
  }).lean();
  const classes = await Class.find({ _id: { $in: students.flatMap((s) => s.classIds || []) } }).collation({ locale: 'mn' }).sort({ name: 1 }).lean();
  const classMap = new Map(classes.map((c) => [String(c._id), c.name]));
  for (const s of students) s.className = classNamesOf({ classIds: relevantClassIds(s, lesson.classIds) }, classMap) || '—';
  students.sort((a, b) => a.className.localeCompare(b.className, 'mn') || a.fullName.localeCompare(b.fullName, 'mn'));
  return students;
}

async function removeSubmissions(filter) {
  const subs = await Submission.find(filter).select('files').lean();
  await files.deleteFiles(subs.flatMap((s) => s.files.map((f) => f.fileId)));
  await Submission.deleteMany(filter);
}

// ---------------- Markdown урьдчилан харах ----------------
router.post('/preview-md', (req, res) => {
  // ?math=1 — Markdown + LaTeX засварлагчийн урьдчилан харах
  const text = String(req.body.text ?? '').slice(0, 300000);
  // ?latex=1 — LaTeX засварлагч: LaTeX → Markdown хөрвүүлээд томьёотой рендерлэнэ
  const html = req.query.latex === '1' ? md.renderStatement(md.latexSource(text)) : req.query.math === '1' ? md.renderStatement(text) : md.render(text);
  res.json({ html });
});

// ---------------- Жагсаалт ----------------
router.get('/', async (req, res) => {
  const filter = ownerFilter(req.user);
  // Шүүлтүүр: хичээлийн төрөл (?group=Газар зүй) → анги (?subject=<id>)
  const [subjects, allSubj] = await Promise.all([visibleSubjects(req.user), Lesson.find(filter).select('subject').lean()]);
  const groups = groupSubjects(subjects, countBySubject(allSubj));
  const sel = selectFilter(groups, req.query);
  if (sel.ids) filter.subject = sel.ids.length === 1 ? sel.ids[0] : { $in: sel.ids };
  const subjectFilter = sel.subject;

  const lessons = await Lesson.find(filter).select('-theory').sort({ createdAt: -1 }).lean();
  const [classes, creators, counts] = await Promise.all([
    Class.find().select('name').lean(),
    User.find({ _id: { $in: lessons.map((l) => l.createdBy).filter(Boolean) } }).select('fullName').lean(),
    Submission.aggregate([
      { $match: { lesson: { $in: lessons.map((l) => l._id) }, submittedAt: { $ne: null } } },
      { $group: { _id: '$lesson', n: { $sum: 1 }, pending: { $sum: { $cond: [{ $or: ['$needsReview', { $eq: ['$score', null] }] }, 1, 0] } } } },
    ]),
  ]);
  const classMap = new Map(classes.map((c) => [String(c._id), c.name]));
  const subjectMap = new Map(subjects.map((s) => [String(s._id), s.name]));
  const creatorMap = new Map(creators.map((u) => [String(u._id), u.fullName]));
  const countMap = new Map(counts.map((c) => [String(c._id), c]));
  for (const l of lessons) {
    l.classNames = l.classIds.map((id) => classMap.get(String(id))).filter(Boolean);
    l.subjectName = l.subject ? subjectMap.get(String(l.subject)) : null;
    l.creatorName = creatorMap.get(String(l.createdBy)) || '—';
    l.quizCount = l.tasks.filter((t) => t.type === 'quiz').length;
    l.assignmentCount = l.tasks.filter((t) => t.type === 'assignment').length;
    l.submitted = countMap.get(String(l._id))?.n || 0;
    l.pending = countMap.get(String(l._id))?.pending || 0;
  }
  res.render('lessons/list', {
    title: 'Хичээл',
    lessons,
    subjects,
    subjectFilter,
    groups,
    sel,
    total: allSubj.length,
    canCreate: subjects.some((s) => s.active),
  });
});

// ---------------- Үүсгэх / тохиргоо ----------------
async function parseLessonForm(req) {
  const errors = [];
  const title = clean(req.body.title, 200);
  const subjects = await formSubjects(req.user, req.lesson?.subject);
  const subject = subjects.find((s) => String(s._id) === String(req.body.subject))?._id || null;
  const requested = toArray(req.body.classIds).filter(isId);
  const classIds = (await Class.find({ _id: { $in: requested } }).select('_id').lean()).map((c) => c._id);
  if (!title) errors.push('Хичээлийн сэдвийг оруулна уу.');
  if (!subject) errors.push('Хичээлийн төрлөө сонгоно уу.');
  return { errors, data: { title, subject, classIds, description: clean(req.body.description, 2000) } };
}

async function renderLessonForm(req, res, { title, lesson, errors = [], status = 200 }) {
  const [classes, subjects] = await Promise.all([
    Class.find().sort({ name: 1 }).lean(),
    formSubjects(req.user, req.lesson?.subject),
  ]);
  res.status(status).render('lessons/form', { title, lesson, classes, subjects, errors });
}

router.get('/new', async (req, res) => {
  if (!(await allowedSubjects(req.user)).length) {
    return res.status(403).render('error', {
      title: 'Хичээлийн төрөл оноогоогүй',
      message:
        req.user.role === 'admin'
          ? 'Идэвхтэй хичээлийн төрөл алга байна. Эхлээд «Хичээлийн төрөл» цэснээс нэмнэ үү.'
          : 'Танд хичээлийн төрөл оноогоогүй тул хичээл үүсгэх боломжгүй. Админд хандана уу.',
    });
  }
  await renderLessonForm(req, res, {
    title: 'Шинэ хичээл',
    lesson: { classIds: [], subject: isId(req.query.subject) ? req.query.subject : null },
  });
});

router.post('/', async (req, res) => {
  const { errors, data } = await parseLessonForm(req);
  if (errors.length) return renderLessonForm(req, res, { title: 'Шинэ хичээл', lesson: data, errors, status: 400 });
  const lesson = await Lesson.create({ ...data, createdBy: req.user._id });
  flash(req, 'success', canUseAI(req.user)
    ? 'Хичээл үүслээ. Одоо онол, даалгавраа AI-аар нэг дор эсвэл гараар оруулна уу.'
    : 'Хичээл үүслээ. Одоо онол бичиж, тест болон даалгавар нэмнэ үү.');
  res.redirect(base(lesson));
});

router.get('/:id', loadLesson, async (req, res) => {
  const lesson = req.lesson;
  const [subject, classes, counts] = await Promise.all([
    lesson.subject ? Subject.findById(lesson.subject).lean() : null,
    Class.find({ _id: { $in: lesson.classIds } }).sort({ name: 1 }).lean(),
    Submission.aggregate([
      { $match: { lesson: lesson._id, submittedAt: { $ne: null } } },
      { $group: { _id: '$taskId', n: { $sum: 1 }, pending: { $sum: { $cond: [{ $or: ['$needsReview', { $eq: ['$score', null] }] }, 1, 0] } } } },
    ]),
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), c]));
  const theoryHtml = md.renderLesson(lesson.theory, lesson);
  res.render('lessons/show', {
    title: lesson.title,
    lesson,
    subject,
    classes,
    countMap,
    theoryHtml,
    toc: md.toc(theoryHtml),
  });
});

router.get('/:id/edit', loadLesson, (req, res) => renderLessonForm(req, res, { title: 'Хичээлийн тохиргоо', lesson: req.lesson }));

router.post('/:id', loadLesson, async (req, res) => {
  const { errors, data } = await parseLessonForm(req);
  if (errors.length) {
    return renderLessonForm(req, res, { title: 'Хичээлийн тохиргоо', lesson: { ...data, _id: req.lesson._id }, errors, status: 400 });
  }
  if (req.lesson.published && !data.classIds.length) {
    flash(req, 'error', 'Нийтлэгдсэн хичээлд дор хаяж нэг анги оноосон байх ёстой.');
    return res.redirect(base(req.lesson) + '/edit');
  }
  Object.assign(req.lesson, data);
  await req.lesson.save();
  flash(req, 'success', 'Хичээлийн тохиргоо хадгалагдлаа.');
  res.redirect(base(req.lesson));
});

router.post('/:id/publish', loadLesson, async (req, res) => {
  const l = req.lesson;
  if (!l.published) {
    const missing = !l.subject
      ? 'хичээлийн төрлөө сонгоно уу'
      : !l.classIds.length
        ? 'анги сонгоно уу'
        : !l.theory.trim() && !l.tasks.length
          ? 'онол эсвэл даалгавар нэмнэ үү'
          : null;
    if (missing) {
      flash(req, 'error', `Нийтлэхийн өмнө ${missing}.`);
      return res.redirect(base(l));
    }
  }
  l.published = !l.published;
  await l.save();
  flash(req, 'success', l.published ? 'Хичээл нийтлэгдлээ. Оноогдсон ангийн сурагчдад харагдана.' : 'Хичээлийг нийтлэлээс буцаалаа.');
  res.redirect(base(l));
});

router.post('/:id/delete', loadLesson, async (req, res) => {
  await removeSubmissions({ lesson: req.lesson._id });
  await GradeBonus.deleteMany({ lesson: req.lesson._id });
  await files.deleteFiles(req.lesson.attachments.map((a) => a.fileId));
  await Lesson.deleteOne({ _id: req.lesson._id });
  flash(req, 'success', `"${req.lesson.title}" хичээл устгагдлаа.`);
  res.redirect('/lessons');
});

// ---------------- Онол ----------------
router.get('/:id/theory', loadLesson, (req, res) => {
  res.render('lessons/theory', { title: 'Онол засах', lesson: req.lesson, theoryHtml: md.render(req.lesson.theory) });
});

// Засварлагчийн горим солих (онол + даалгаврын заавар). Агуулга хэвээр — зөвхөн бичих, харуулах арга өөрчлөгдөнө.
router.post('/:id/format', loadLesson, async (req, res) => {
  const l = req.lesson;
  const to = ['markdown', 'latex'].includes(req.body.format) ? req.body.format : 'rich';
  // LaTeX-аас гарахад онол, заавруудыг Markdown + $томьёо$ болгоно (LaTeX команд харагдахгүй)
  if (l.contentFormat === 'latex' && to !== 'latex') {
    l.theory = md.latexSource(l.theory);
    for (const t of l.tasks) t.instructions = md.latexSource(t.instructions);
  }
  l.contentFormat = to;
  await l.save();
  flash(req, 'success', {
    markdown: 'Markdown + LaTeX горимд шилжлээ. $x^2$ гэж томьёо бичнэ.',
    latex: 'LaTeX горимд шилжлээ. \\textbf{…}, \\section*{…}, $x^2$ гэж бичнэ.',
    rich: '«Word шиг» засварлагчид шилжлээ.',
  }[to]);
  res.redirect(String(req.body.back || '').startsWith(base(req.lesson)) ? req.body.back : base(req.lesson) + '/theory');
});

router.post('/:id/theory', loadLesson, async (req, res) => {
  req.lesson.theory = String(req.body.theory ?? '').slice(0, 300000);
  await req.lesson.save();
  flash(req, 'success', 'Онол хадгалагдлаа.');
  res.redirect(base(req.lesson));
});

// ---------------- Хавсралт файл ----------------
router.post('/:id/attachments', loadLesson, files.uploader('files', 10), async (req, res) => {
  const back = base(req.lesson) + '#attachments';
  // Засварлагчийн «Зураг оруулах» товч хуудас ачаалахгүйгээр (fetch) дууддаг
  if ((req.get('accept') || '').includes('application/json')) {
    const err = req.uploadError || (!req.files.length ? 'Файл сонгоно уу.' : req.lesson.attachments.length + req.files.length > 30 ? 'Нэг хичээлд хамгийн ихдээ 30 хавсралт байна.' : null)
      || (req.files.some((f) => !files.typeFor(f.originalname)?.startsWith('image/')) ? 'Зөвхөн зураг (JPG, PNG, GIF, WEBP) оруулна.' : null);
    if (err) return res.status(400).json({ error: err });
    const saved = await files.saveFiles(req.files, { kind: 'lesson', lessonId: req.lesson._id, uploadedBy: req.user._id });
    req.lesson.attachments.push(...saved);
    await req.lesson.save();
    return res.json({ files: saved.map((f) => ({ url: '/files/' + f.fileId, name: f.name })) });
  }
  if (req.uploadError) {
    flash(req, 'error', req.uploadError);
    return res.redirect(back);
  }
  if (!req.files.length) {
    flash(req, 'error', 'Файл сонгоно уу.');
    return res.redirect(back);
  }
  if (req.lesson.attachments.length + req.files.length > 30) {
    flash(req, 'error', 'Нэг хичээлд хамгийн ихдээ 30 хавсралт байна.');
    return res.redirect(back);
  }
  const saved = await files.saveFiles(req.files, { kind: 'lesson', lessonId: req.lesson._id, uploadedBy: req.user._id });
  req.lesson.attachments.push(...saved);
  await req.lesson.save();
  flash(req, 'success', `${saved.length} файл хавсаргалаа.`);
  res.redirect(back);
});

router.post('/:id/attachments/:fileId/delete', loadLesson, async (req, res) => {
  const att = req.lesson.attachments.find((a) => String(a.fileId) === req.params.fileId);
  if (att) {
    req.lesson.attachments = req.lesson.attachments.filter((a) => a !== att);
    await req.lesson.save();
    await files.deleteFiles([att.fileId]);
    flash(req, 'success', `«${att.name}» устгагдлаа.`);
  }
  res.redirect(base(req.lesson) + '#attachments');
});

// ---------------- AI-аар / текстээр нэг дор оруулах ----------------
/** LaTeX prompt-ын жишээ баримтыг импортын «Жишээ харах»-д ашиглана */
function latexExample() {
  const p = buildLatexLessonPrompt({ lessonTitle: 'Квадрат тэгшитгэл' });
  return p.slice(p.indexOf('\\documentclass'), p.indexOf('\\end{document}') + '\\end{document}'.length) + '\n';
}

async function renderImport(req, res, { text = '', mode = 'append', format = '', errors = [], status = 200 } = {}) {
  const [subject, classes, hasSubs] = await Promise.all([
    req.lesson.subject ? Subject.findById(req.lesson.subject).lean() : null,
    Class.find({ _id: { $in: req.lesson.classIds } }).select('name').lean(),
    Submission.exists({ lesson: req.lesson._id }),
  ]);
  res.locals.katex = true; // урьдчилан харахад томьёо
  res.status(status).render('lessons/import', {
    title: 'Онол, даалгавар оруулах',
    lesson: req.lesson,
    text,
    mode,
    errors,
    hasSubmissions: !!hasSubs,
    // Формат: Markdown эсвэл LaTeX (холихгүй). Анхдагч — хичээлийн горимоос
    format: format || (md.lessonMath(req.lesson) ? 'latex' : 'markdown'),
    prompts: {
      markdown: buildLessonPrompt({ format: 'markdown', subjectName: subject?.name, lessonTitle: req.lesson.title, classNames: classes.map((c) => c.name).join(', ') }),
      latex: buildLessonPrompt({ format: 'latex', subjectName: subject?.name, lessonTitle: req.lesson.title, classNames: classes.map((c) => c.name).join(', ') }),
    },
    examples: { markdown: LessonParser.EXAMPLE, latex: latexExample() },
  });
}

function taskFromParsed(t) {
  if (t.type === 'quiz') {
    return {
      type: 'quiz',
      title: t.title,
      instructions: t.instructions,
      questions: t.questions.map((q) => ({ type: q.type, text: q.text, points: q.points, options: q.options, acceptedAnswers: q.acceptedAnswers })),
    };
  }
  return { type: 'assignment', title: t.title, instructions: t.instructions, maxPoints: t.maxPoints };
}

router.get('/:id/import', requireAI, loadLesson, (req, res) => renderImport(req, res));

router.post('/:id/import', requireAI, loadLesson, async (req, res) => {
  const text = String(req.body.text ?? '').slice(0, 600000);
  const mode = req.body.mode === 'replace' ? 'replace' : 'append';
  const format = req.body.format === 'latex' ? 'latex' : 'markdown';
  const parsed = LessonParser.parse(text, { format });
  const messages = parsed.errors.map((e) => (e.section ? e.section + ': ' : '') + e.message);
  const l = req.lesson;

  if (mode === 'replace' && parsed.tasks.length && (await Submission.exists({ lesson: l._id }))) {
    messages.push('Сурагчид даалгавар гүйцэтгэсэн тул даалгавруудыг солих боломжгүй. «Нэмэх» горимыг сонгоно уу.');
  }
  const totalTasks = (mode === 'replace' ? 0 : l.tasks.length) + parsed.tasks.length;
  if (totalTasks > LessonParser.MAX_TASKS) messages.push(`Нэг хичээлд хамгийн ихдээ ${LessonParser.MAX_TASKS} даалгавар байна.`);
  if (!parsed.theory && !parsed.tasks.length && !messages.length) messages.push('Оруулах агуулга олдсонгүй.');
  if (messages.length) return renderImport(req, res, { text, mode, format, errors: messages, status: 400 });

  if (parsed.theory) {
    l.theory = mode === 'replace' || !l.theory.trim() ? parsed.theory : l.theory.trimEnd() + '\n\n' + parsed.theory;
  }
  // LaTeX баримт → томьёо зурагдахаар хичээлийг «Markdown + LaTeX» горимд шилжүүлнэ
  const toMarkdown = format === 'latex' && !md.lessonMath(l);
  if (toMarkdown) l.contentFormat = 'markdown';
  const newTasks = parsed.tasks.map(taskFromParsed);
  if (mode === 'replace' && newTasks.length) l.tasks = newTasks;
  else l.tasks.push(...newTasks);
  await l.save();

  const parts = [];
  if (parsed.theory) parts.push('онол');
  const nq = newTasks.filter((t) => t.type === 'quiz').length;
  const na = newTasks.length - nq;
  if (nq) parts.push(`${nq} тест`);
  if (na) parts.push(`${na} даалгавар`);
  flash(req, 'success', `Амжилттай орлоо: ${parts.join(', ')}.${parsed.fromLatex ? ' LaTeX баримтаас хөрвүүллээ.' : ''}${toMarkdown ? ' Томьёо зурагдахаар хичээл «Markdown + LaTeX» горимд шилжлээ.' : ''}`);
  res.redirect(base(l));
});

// ---------------- Даалгавар ----------------
/**
 * Тест: асуултыг карт засварлагчаас (questionsJson) авна. AI эрхтэй хэрэглэгч текст форматаар
 * (questionsMode=text, questionsText) засаж болно.
 */
function parseTaskForm(body, type, allowText) {
  const errors = [];
  const data = {
    type,
    title: clean(body.title, 200),
    instructions: String(body.instructions ?? '').slice(0, 50000),
  };
  if (!data.title) errors.push('Даалгаврын нэрийг оруулна уу.');
  let questionsText = '';
  let questionsJson = '[]';
  if (type === 'quiz') {
    data.allowRetry = body.allowRetry === 'on';
    data.reveal = ['score', 'marks', 'answers'].includes(body.reveal) ? body.reveal : 'score';
    data.showAnswers = data.reveal === 'answers';
    if (allowText && body.questionsMode === 'text') {
      questionsText = String(body.questionsText ?? '').slice(0, 300000);
      const r = QuestionParser.parse(questionsText);
      r.errors.forEach((e) => errors.push((e.question ? `${e.question}-р асуулт: ` : '') + e.message));
      data.questions = r.questions.map((q) => ({ type: q.type, text: q.text, points: q.points, options: q.options, acceptedAnswers: q.acceptedAnswers }));
      questionsJson = toQuestionsJson(data.questions);
    } else {
      // Алдаатай үед ч багшийн бичсэнийг алдахгүйн тулд ирсэн JSON-ийг буцааж өгнө
      questionsJson = String(body.questionsJson ?? '[]').slice(0, 2000000);
      const r = parseQuestionsJson(questionsJson);
      errors.push(...r.errors);
      data.questions = r.questions;
      questionsText = QuestionParser.stringify(data.questions);
    }
  } else {
    const pts = Number(body.maxPoints);
    if (!(pts >= 0.5 && pts <= 1000)) errors.push('Дээд оноо 0.5–1000 байна.');
    if (!data.instructions.trim()) errors.push('Даалгаврын зааврыг оруулна уу.');
    data.maxPoints = pts >= 0.5 ? pts : 10;
    data.dueAt = parseInputDate(body.dueAt);
    data.allowLate = body.allowLate === 'on';
  }
  return { errors, data, questionsText, questionsJson };
}

function renderTaskForm(res, { lesson, task, questionsText = '', questionsJson = '[]', questionsMode = 'visual', errors = [], locked = false, status = 200 }) {
  res.status(status).render('lessons/task-form', {
    title: task._id ? 'Даалгавар засах' : task.type === 'quiz' ? 'Тест нэмэх' : 'Даалгавар нэмэх',
    lesson,
    task,
    questionsText,
    questionsJson,
    questionsMode,
    instructionsHtml: md.render(task.instructions || ''),
    errors,
    locked,
  });
}

router.get('/:id/tasks/new', loadLesson, (req, res) => {
  const type = req.query.type === 'assignment' ? 'assignment' : 'quiz';
  const task = type === 'quiz'
    ? { type, title: '', instructions: '', allowRetry: true, reveal: 'score' }
    : { type, title: '', instructions: '', maxPoints: 10, allowLate: true };
  renderTaskForm(res, { lesson: req.lesson, task });
});

router.post('/:id/tasks', loadLesson, async (req, res) => {
  const type = req.body.type === 'assignment' ? 'assignment' : 'quiz';
  const allowText = canUseAI(req.user);
  const { errors, data, questionsText, questionsJson } = parseTaskForm(req.body, type, allowText);
  if (req.lesson.tasks.length >= LessonParser.MAX_TASKS) errors.push(`Нэг хичээлд хамгийн ихдээ ${LessonParser.MAX_TASKS} даалгавар байна.`);
  if (errors.length) {
    return renderTaskForm(res, {
      lesson: req.lesson, task: data, questionsText, questionsJson,
      questionsMode: allowText && req.body.questionsMode === 'text' ? 'text' : 'visual', errors, status: 400,
    });
  }
  req.lesson.tasks.push(data);
  await req.lesson.save();
  flash(req, 'success', `«${data.title}» нэмэгдлээ.`);
  res.redirect(base(req.lesson) + '#tasks');
});

router.get('/:id/tasks/:tid/edit', loadLesson, findTask, async (req, res) => {
  const locked = req.task.type === 'quiz' && !!(await Submission.exists({ lesson: req.lesson._id, taskId: req.task._id }));
  const isQuiz = req.task.type === 'quiz';
  renderTaskForm(res, {
    lesson: req.lesson,
    task: req.task,
    questionsText: isQuiz ? QuestionParser.stringify(req.task.questions) : '',
    questionsJson: isQuiz ? toQuestionsJson(req.task.questions) : '[]',
    locked,
  });
});

router.post('/:id/tasks/:tid', loadLesson, findTask, async (req, res) => {
  const task = req.task;
  const allowText = canUseAI(req.user);
  const locked = task.type === 'quiz' && !!(await Submission.exists({ lesson: req.lesson._id, taskId: task._id }));
  // Түгжигдсэн тестэд одоогийн асуултыг хэвээр дамжуулна
  const body = locked ? { ...req.body, questionsMode: 'visual', questionsJson: toQuestionsJson(task.questions) } : req.body;
  const { errors, data, questionsText, questionsJson } = parseTaskForm(body, task.type, allowText);
  if (errors.length) {
    return renderTaskForm(res, {
      lesson: req.lesson, task: { ...data, _id: task._id }, questionsText, questionsJson,
      questionsMode: allowText && body.questionsMode === 'text' ? 'text' : 'visual', errors, locked, status: 400,
    });
  }
  if (locked) delete data.questions; // гүйцэтгэсэн сурагчийн хариулт эвдрэхгүйн тулд асуултыг хөндөхгүй
  task.set(data);
  await req.lesson.save();
  flash(req, 'success', 'Даалгавар хадгалагдлаа.');
  res.redirect(base(req.lesson) + '#tasks');
});

router.post('/:id/tasks/:tid/delete', loadLesson, findTask, async (req, res) => {
  await removeSubmissions({ lesson: req.lesson._id, taskId: req.task._id });
  req.task.deleteOne();
  await req.lesson.save();
  flash(req, 'success', 'Даалгавар болон түүний бүх гүйцэтгэл устгагдлаа.');
  res.redirect(base(req.lesson) + '#tasks');
});

router.post('/:id/tasks/:tid/move', loadLesson, findTask, async (req, res) => {
  const arr = req.lesson.tasks.map((t) => t.toObject());
  const i = arr.findIndex((t) => t._id.equals(req.task._id));
  const j = req.body.dir === 'up' ? i - 1 : i + 1;
  if (j >= 0 && j < arr.length) {
    [arr[i], arr[j]] = [arr[j], arr[i]];
    req.lesson.tasks = arr;
    await req.lesson.save();
  }
  res.redirect(base(req.lesson) + '#tasks');
});

// ---------------- Гүйцэтгэл, дүгнэх ----------------
function submissionStatus(task, sub) {
  if (!sub || !sub.submittedAt) return 'none';
  if (sub.score == null || sub.needsReview) return 'pending';
  return 'graded';
}

const STATUS_LABELS = { none: 'Илгээгээгүй', pending: 'Дүгнэх шаардлагатай', graded: 'Дүгнэсэн' };

router.get('/:id/tasks/:tid', loadLesson, findTask, async (req, res) => {
  const subs = await Submission.find({ lesson: req.lesson._id, taskId: req.task._id }).select('-answers').lean();
  const byStudent = new Map(subs.map((s) => [String(s.student), s]));
  const students = await lessonStudents(req.lesson, subs.map((s) => s.student));
  const rows = students.map((st) => {
    const sub = byStudent.get(String(st._id)) || null;
    return { student: st, sub, status: submissionStatus(req.task, sub) };
  });
  const filter = ['none', 'pending', 'graded'].includes(req.query.status) ? req.query.status : '';
  const stats = {
    total: rows.length,
    submitted: rows.filter((r) => r.status !== 'none').length,
    pending: rows.filter((r) => r.status === 'pending').length,
  };
  res.render('lessons/task-submissions', {
    title: req.task.title,
    lesson: req.lesson,
    task: req.task,
    rows: filter ? rows.filter((r) => r.status === filter) : rows,
    stats,
    filter,
    STATUS_LABELS,
  });
});

// Шалгах горим: нэг даалгаврын бүх сурагчийн ажлыг нэг хуудсанд дараалан шалгана
router.get('/:id/tasks/:tid/grade', loadLesson, findTask, async (req, res) => {
  const { lesson, task } = req;
  if (task.type !== 'assignment') return res.redirect(`${base(lesson)}/tasks/${task._id}`);
  const subs = await Submission.find({ lesson: lesson._id, taskId: task._id }).select('-answers').lean();
  const byStudent = new Map(subs.map((s) => [String(s.student), s]));
  const students = await lessonStudents(lesson, subs.map((s) => s.student));
  const rows = students.map((st) => {
    const sub = byStudent.get(String(st._id));
    return {
      name: st.fullName,
      username: st.username,
      className: st.className,
      sub: sub?.submittedAt
        ? {
            id: String(sub._id),
            submittedAt: fmtDate(sub.submittedAt),
            late: !!sub.late,
            attemptCount: sub.attemptCount || 1,
            text: sub.text || '',
            feedback: sub.feedback || '',
            score: sub.score,
            files: sub.files.map((f) => ({
              fileId: String(f.fileId),
              name: f.name,
              size: files.fmtSize(f.size),
              kind: pdf.previewKind(f.contentType),
            })),
          }
        : null,
    };
  });
  res.render('lessons/grade', {
    title: 'Шалгах · ' + task.title,
    lesson,
    task,
    rows,
    initial: isId(req.query.s) ? req.query.s : '',
    instructionsHtml: md.renderLesson(task.instructions, lesson),
  });
});

async function loadSubmission(req, res, next) {
  const sub = isId(req.params.sid)
    ? await Submission.findOne({ _id: req.params.sid, lesson: req.lesson._id, taskId: req.task._id })
    : null;
  if (!sub) return notFound(res, 'Гүйцэтгэл');
  req.sub = sub;
  next();
}

router.get('/:id/tasks/:tid/submissions/:sid', loadLesson, findTask, loadSubmission, async (req, res) => {
  const student = await User.findById(req.sub.student).lean();
  const cls = await loadClassesLabel(student);
  // Дараагийн дүгнээгүй гүйцэтгэл рүү шилжих товчинд
  const next = await Submission.findOne({
    lesson: req.lesson._id,
    taskId: req.task._id,
    _id: { $ne: req.sub._id },
    submittedAt: { $ne: null },
    $or: [{ score: null }, { needsReview: true }],
  }).select('_id').lean();
  res.render('lessons/submission', {
    title: 'Гүйцэтгэл · ' + (student?.fullName || ''),
    lesson: req.lesson,
    task: req.task,
    sub: req.sub,
    student,
    cls,
    nextId: next?._id || null,
    answerMap: new Map(req.sub.answers.map((a) => [String(a.questionId), a])),
    instructionsHtml: md.renderLesson(req.task.instructions, req.lesson),
  });
});

router.post('/:id/tasks/:tid/submissions/:sid/grade', loadLesson, findTask, loadSubmission, async (req, res) => {
  const { task, sub } = req;
  const back = `${base(req.lesson)}/tasks/${task._id}/submissions/${sub._id}`;
  // Шалгах горим хуудас ачаалахгүйгээр (fetch) хадгалдаг — тэр үед JSON буцаана
  const wantsJson = (req.get('accept') || '').includes('application/json');
  if (task.type === 'assignment') {
    const pts = Number(req.body.score);
    if (req.body.score === '' || !(pts >= 0 && pts <= task.maxPoints)) {
      const msg = `Оноо 0–${fmtScore(task.maxPoints)} хооронд байна.`;
      if (wantsJson) return res.status(400).json({ error: msg });
      flash(req, 'error', msg);
      return res.redirect(back);
    }
    sub.score = pts;
    sub.maxScore = task.maxPoints;
  } else {
    const qMap = new Map(task.questions.map((q) => [String(q._id), q]));
    for (const ans of sub.answers) {
      const q = qMap.get(String(ans.questionId));
      const raw = req.body['points_' + ans.questionId];
      if (!q || raw === undefined || raw === '') continue;
      ans.points = Math.min(Math.max(Number(raw) || 0, 0), q.points);
      ans.isCorrect = ans.points >= q.points;
    }
    sub.score = sub.answers.reduce((s, a) => s + a.points, 0);
  }
  sub.needsReview = false;
  sub.feedback = clean(req.body.feedback, 5000);
  sub.gradedBy = req.user._id;
  sub.gradedAt = new Date();
  await sub.save();
  if (wantsJson) return res.json({ ok: true, score: sub.score, maxScore: sub.maxScore, feedback: sub.feedback });
  flash(req, 'success', 'Дүн хадгалагдлаа.');
  res.redirect(req.body.next && isId(req.body.next) ? `${base(req.lesson)}/tasks/${task._id}/submissions/${req.body.next}` : back);
});

// Сурагчийг дахин гүйцэтгэх боломжтой болгох
router.post('/:id/tasks/:tid/submissions/:sid/delete', loadLesson, findTask, loadSubmission, async (req, res) => {
  await removeSubmissions({ _id: req.sub._id });
  flash(req, 'success', 'Гүйцэтгэлийг устгалаа. Сурагч дахин гүйцэтгэх боломжтой.');
  res.redirect(`${base(req.lesson)}/tasks/${req.task._id}`);
});

// ---------------- Дүнгийн хүснэгт ----------------
/**
 * Хичээлийн дүн: даалгавар бүрийн оноо + багшийн нэмэлт оноо → эцсийн оноо, хувь, үсгэн дүн.
 * Илгээгээгүй = 0; илгээсэн ч дүгнээгүй ажлыг (pending) тоолж анхааруулна.
 */
async function buildGradebook(lesson) {
  const examIds = lesson.gradeExams || [];
  const [subs, bonuses, exams, attempts] = await Promise.all([
    Submission.find({ lesson: lesson._id }).select('student taskId score maxScore needsReview submittedAt late').lean(),
    GradeBonus.find({ lesson: lesson._id }).lean(),
    examIds.length ? Exam.find({ _id: { $in: examIds } }).select('title questions.points startAt endAt').lean() : [],
    examIds.length ? Attempt.find({ exam: { $in: examIds }, submittedAt: { $ne: null } }).select('exam student score maxScore needsReview submittedAt').lean() : [],
  ]);
  // Хичээлд оноогдсон ангийн сурагчид (+ илгээлттэй); шалгалтын оролдлогыг зөвхөн эдгээр сурагчдад тооцно
  const students = await lessonStudents(lesson, subs.map((s) => s.student));
  const map = new Map(subs.map((s) => [String(s.student) + ':' + String(s.taskId), s]));
  for (const a of attempts) map.set(String(a.student) + ':' + String(a.exam), a);
  const bonusMap = new Map(bonuses.map((b) => [String(b.student), b]));
  const examOrder = new Map(examIds.map((id, i) => [String(id), i]));
  exams.sort((x, y) => examOrder.get(String(x._id)) - examOrder.get(String(y._id)));
  const tasks = [
    ...lesson.tasks.map((t) => ({ _id: t._id, title: t.title, type: t.type, total: t.type === 'quiz' ? t.questions.reduce((s, q) => s + q.points, 0) : t.maxPoints })),
    ...exams.map((e) => ({ _id: e._id, title: e.title, type: 'exam', total: e.questions.reduce((s, q) => s + q.points, 0) })),
  ];
  const maxTotal = tasks.reduce((s, t) => s + t.total, 0);
  const taskMax = tasks.filter((t) => t.type !== 'exam').reduce((s, t) => s + t.total, 0);
  const examMax = maxTotal - taskMax;
  // Жин: даалгавар ба шалгалт хоёулаа байвал шалгалт = examWeight%, даалгавар = үлдсэн; нэг нь л байвал тэр нь 100%
  const ew = Number.isFinite(lesson.examWeight) ? lesson.examWeight : 30;
  const weights = taskMax && examMax ? { task: 100 - ew, exam: ew } : { task: taskMax ? 100 : 0, exam: examMax ? 100 : 0 };
  const rows = students.map((st) => {
    let taskSum = 0;
    let examSum = 0;
    let done = 0;
    let pending = 0;
    const cells = tasks.map((t) => {
      const sub = map.get(String(st._id) + ':' + String(t._id)) || null;
      const status = submissionStatus(t, sub);
      if (sub?.submittedAt) done++;
      if (status === 'pending') pending++;
      if (sub?.score != null) {
        if (t.type === 'exam') examSum += sub.score;
        else taskSum += sub.score;
      }
      return { task: t, sub, status };
    });
    const taskPct = taskMax ? Math.min(100, (taskSum / taskMax) * 100) : null;
    const examPct = examMax ? Math.min(100, (examSum / examMax) * 100) : null;
    // Жигнэсэн суурь оноо (100 онооны системээр)
    const base = maxTotal ? ((taskPct || 0) * weights.task + (examPct || 0) * weights.exam) / 100 : null;
    const b = bonusMap.get(String(st._id));
    const bonus = b ? b.points : 0;
    // Нэмэлт оноо 100 онооны системээр нэмэгдэнэ; 0–100 хооронд
    const pct = base == null ? null : Math.max(0, Math.min(100, base + bonus));
    return { student: st, cells, taskSum, examSum, sum: taskSum + examSum, taskPct, examPct, base, done, pending, bonus, bonusNote: b?.note || '', pct, grade: letterFor(pct) };
  });
  return { tasks, rows, maxTotal, taskMax, examMax, weights, examWeight: ew, stats: gradeStats(tasks, rows) };
}

/** Дүнд тооцож болох шалгалтууд: хичээлийн ангитай давхцсан, ижил төрлийн (эсвэл төрөлгүй), багшийн харах эрхтэй */
async function candidateExams(user, lesson) {
  const filter = { ...ownerFilter(user), classIds: { $in: lesson.classIds } };
  if (lesson.subject) filter.subject = { $in: [lesson.subject, null] };
  const list = await Exam.find(filter).select('title subject classIds startAt endAt published questions.points').sort({ startAt: -1, createdAt: -1 }).limit(200).lean();
  const chosen = new Set((lesson.gradeExams || []).map(String));
  // Сонгосон ч одоо шүүлтүүрт орохгүй болсон (анги өөрчилсөн г.м.) шалгалтыг харуулсаар байна — арилгаж болохоор
  const missing = [...chosen].filter((id) => !list.some((e) => String(e._id) === id));
  if (missing.length) list.push(...(await Exam.find({ _id: { $in: missing } }).select('title subject classIds startAt endAt published questions.points').lean()));
  const counts = await Attempt.aggregate([{ $match: { exam: { $in: list.map((e) => e._id) }, submittedAt: { $ne: null } } }, { $group: { _id: '$exam', n: { $sum: 1 } } }]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.n]));
  return list.map((e) => ({ ...e, maxScore: e.questions.reduce((s, q) => s + q.points, 0), attempts: countMap.get(String(e._id)) || 0, counted: chosen.has(String(e._id)) }));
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

router.get('/:id/grades', loadLesson, async (req, res) => {
  const [gb, examOptions] = await Promise.all([buildGradebook(req.lesson), candidateExams(req.user, req.lesson)]);
  res.render('lessons/grades', { title: 'Дүн · ' + req.lesson.title, lesson: req.lesson, ...gb, examOptions, GRADE_SCALE, PASS_MIN });
});

// Дүнд тооцох шалгалтуудыг сонгох (exam = сонгосон id-ууд; сонгоогүй нь дүнд орохгүй)
router.post('/:id/grades/exams', loadLesson, async (req, res) => {
  const allowed = new Set((await candidateExams(req.user, req.lesson)).map((e) => String(e._id)));
  const picked = [...new Set(toArray(req.body.exam).map(String))].filter((id) => isId(id) && allowed.has(id));
  const w = Math.round(Number(String(req.body.examWeight ?? '').replace(',', '.')));
  req.lesson.gradeExams = picked;
  if (Number.isFinite(w) && w >= 0 && w <= 100) req.lesson.examWeight = w;
  await req.lesson.save();
  flash(req, 'success', picked.length ? `Дүнд ${picked.length} шалгалт ${req.lesson.examWeight}%-ийн жингээр тооцогдоно.` : 'Дүнд шалгалт тооцохгүй.');
  res.redirect(base(req.lesson) + '/grades');
});

// Багшийн нэмэлт оноо: b_<сурагчийн id> = оноо (хоосон/0 = арилгах), n_<id> = тайлбар
router.post('/:id/grades/bonus', loadLesson, async (req, res) => {
  const lesson = req.lesson;
  const students = await lessonStudents(lesson, (await Submission.find({ lesson: lesson._id }).distinct('student')));
  const limit = 100; // нэмэлт оноо 100 онооны системээр
  let changed = 0;
  let bad = 0;
  const ops = [];
  for (const st of students) {
    const key = 'b_' + st._id;
    if (!(key in req.body)) continue;
    const raw = String(req.body[key] ?? '').trim().replace(',', '.');
    const note = clean(req.body['n_' + st._id], 200);
    const filter = { lesson: lesson._id, student: st._id };
    if (raw === '' || Number(raw) === 0) {
      ops.push({ deleteOne: { filter } });
      continue;
    }
    const pts = Math.round(Number(raw) * 100) / 100;
    if (!Number.isFinite(pts) || Math.abs(pts) > limit) { bad++; continue; }
    ops.push({ updateOne: { filter, update: { $set: { points: pts, note, by: req.user._id } }, upsert: true } });
  }
  if (ops.length) {
    const r = await GradeBonus.bulkWrite(ops, { ordered: false });
    changed = (r.upsertedCount || 0) + (r.modifiedCount || 0) + (r.deletedCount || 0);
  }
  if (bad) flash(req, 'error', `${bad} сурагчийн нэмэлт оноо буруу байна (±${limit} хүртэл тоо оруулна). Бусад нь хадгалагдлаа.`);
  else flash(req, 'success', changed ? `Нэмэлт оноо хадгалагдлаа (${changed} өөрчлөлт).` : 'Өөрчлөлт алга.');
  res.redirect(base(lesson) + '/grades');
});

router.get('/:id/grades.csv', loadLesson, async (req, res) => {
  const { tasks, rows, weights } = await buildGradebook(req.lesson);
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [['Анги', 'Сурагч', 'Нэвтрэх нэр', ...tasks.map((t) => `${t.type === 'exam' ? 'Шалгалт: ' : ''}${t.title} (${fmtScore(t.total)})`), `Даалгавар % (жин ${weights.task}%)`, `Шалгалт % (жин ${weights.exam}%)`, 'Нэмэлт оноо', 'Тайлбар', 'Эцсийн оноо (100)', 'Дүн']];
  for (const r of rows) {
    lines.push([
      r.student.className,
      r.student.fullName,
      r.student.username,
      ...r.cells.map((c) => (c.sub?.score != null ? fmtScore(c.sub.score) : c.status === 'pending' ? 'шалгаагүй' : '')),
      r.taskPct == null ? '' : fmtScore(Math.round(r.taskPct * 10) / 10),
      r.examPct == null ? '' : fmtScore(Math.round(r.examPct * 10) / 10),
      r.bonus ? fmtScore(r.bonus) : '',
      r.bonusNote,
      r.pct == null ? '' : fmtScore(Math.round(r.pct * 10) / 10),
      r.grade ? r.grade.key : '',
    ]);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="lesson-${req.lesson._id}-grades.csv"`);
  res.send('﻿' + lines.map((l) => l.map(esc).join(',')).join('\r\n'));
});

module.exports = router;
