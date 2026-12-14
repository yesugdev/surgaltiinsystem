const mongoose = require('mongoose');
const { Schema, Types } = mongoose;

// ---------- Анги / бүлэг ----------
const classSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    schoolYear: { type: String, trim: true, maxlength: 20 },
    description: { type: String, trim: true, maxlength: 2000 },
    // Өрсөлдөөнт Coding-д оролцох эсэх (админ ангиар нээнэ)
    codingEnabled: { type: Boolean, default: false },
  },
  { timestamps: true }
);
// "10А" ба "10а" нэг анги гэж үзнэ
classSchema.index({ name: 1 }, { unique: true, collation: { locale: 'mn', strength: 2 } });

// ---------- Хичээл ----------
// Шалгалт болон цаашид хичээлийн контент энэ объектод харьяалагдана
const subjectSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    code: { type: String, trim: true, maxlength: 20 },
    description: { type: String, trim: true, maxlength: 2000 },
    // Архивласан хичээлээр шинэ шалгалт үүсгэхгүй, хуучин шалгалт хэвээр үлдэнэ
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
subjectSchema.index({ name: 1 }, { unique: true, collation: { locale: 'mn', strength: 2 } });

// ---------- Хэрэглэгч (админ, багш, сурагч) ----------
const userSchema = new Schema(
  {
    // Нэвтрэх нэрийг жижиг үсгээр хадгалж, том/жижиг үсэг ялгахгүй давтагдашгүй байлгана
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    fullName: { type: String, required: true, trim: true, maxlength: 150 },
    role: { type: String, required: true, enum: ['admin', 'teacher', 'student'] },
    // Сурагч олон анги/бүлэгт зэрэг харьяалагдаж болно (жишээ: сургуулийн анги + сургалтын бүлэг)
    classIds: { type: [{ type: Types.ObjectId, ref: 'Class' }], default: [], index: true },
    // Багшийн заадаг хичээлүүд
    subjectIds: { type: [{ type: Types.ObjectId, ref: 'Subject' }], default: [], index: true },
    // Багш AI prompt, текстээр олноор оруулах боломжийг ашиглах эрх (админд үргэлж нээлттэй)
    aiEnabled: { type: Boolean, default: false },
    // Өрсөлдөөнт Coding: сонгосон аватар, өнгө; хамгийн сүүлд баярлуулсан зэрэглэл
    codingAvatar: { type: String, default: '' },
    codingColor: { type: String, default: '' },
    codingFrame: { type: String, default: '' }, // 🖼 дэлгүүрийн хүрээ
    codingTitle: { type: String, default: '' }, // 🏷 badge
    codingPhoto: { type: String, default: '' }, // 📷 өөрийн зургийн хувилбар ('' = оруулаагүй); зураг нь ProfilePhoto-д
    codingTierSeen: { type: String, default: 'newbie' },
    // 🛒 Дэлгүүрээс авсан зүйлс ('a:<avatar>' / 'c:<color>') ба зарцуулсан зоос (зоос = бодсон бодлогын оноо − зарцуулсан)
    codingOwned: { type: [String], default: [] },
    coinsSpent: { type: Number, default: 0 },
    // 🏅 Ranking оноо — зөвхөн contest-оор; түвшин тогтоох contest-д оролцсон эсэх
    ratingPoints: { type: Number, default: 0, index: true },
    placementDone: { type: Boolean, default: false },
    // Гүнзгий бэлтгэл: админ сонгосон, эсвэл Програмист зэрэглэлд хүрч нээгдсэн
    cpSelected: { type: Boolean, default: false },
    cpRankUnlocked: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
userSchema.index({ role: 1, fullName: 1 });

// ---------- Шалгалт (асуултууд дотроо) ----------
const optionSchema = new Schema({
  text: { type: String, required: true, maxlength: 2000 },
  isCorrect: { type: Boolean, default: false },
});

const questionSchema = new Schema({
  type: { type: String, required: true, enum: ['single', 'multiple', 'text'] },
  text: { type: String, required: true, maxlength: 10000 },
  points: { type: Number, required: true, min: 0.01, max: 1000, default: 1 },
  options: { type: [optionSchema], default: [] },
  // Нээлттэй асуултын зөв хариултууд. Хоосон бол багш гараар дүгнэнэ.
  acceptedAnswers: { type: [String], default: [] },
});

const examSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 5000 },
    subject: { type: Types.ObjectId, ref: 'Subject', default: null, index: true },
    createdBy: { type: Types.ObjectId, ref: 'User', index: true },
    durationMinutes: { type: Number, required: true, min: 1, max: 600, default: 40 },
    startAt: { type: Date, default: null },
    endAt: { type: Date, default: null },
    shuffleQuestions: { type: Boolean, default: false },
    showResults: { type: Boolean, default: true },
    // Сурагчид зөв хариултыг хэзээ харуулах
    showAnswers: { type: String, enum: ['never', 'after_close', 'after_submit'], default: 'never' },
    published: { type: Boolean, default: false },
    classIds: { type: [{ type: Types.ObjectId, ref: 'Class' }], default: [], index: true },
    questions: { type: [questionSchema], default: [] },
  },
  { timestamps: true }
);
examSchema.virtual('maxScore').get(function () {
  return this.questions.reduce((s, q) => s + q.points, 0);
});

// ---------- Шалгалт өгсөн оролдлого ----------
const answerSchema = new Schema(
  {
    questionId: { type: Types.ObjectId, required: true },
    selectedOptions: { type: [Types.ObjectId], default: [] },
    textAnswer: { type: String, default: null },
    isCorrect: { type: Boolean, default: null }, // null = багш дүгнэх шаардлагатай
    points: { type: Number, default: 0 },
  },
  { _id: false }
);

const attemptSchema = new Schema(
  {
    exam: { type: Types.ObjectId, ref: 'Exam', required: true },
    student: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    startedAt: { type: Date, required: true },
    deadlineAt: { type: Date, required: true },
    submittedAt: { type: Date, default: null },
    questionOrder: { type: [Types.ObjectId], default: [] },
    // Илгээхээс өмнөх түр хариултууд: { questionId: [optionId] | "текст" }
    draft: { type: Schema.Types.Mixed, default: {} },
    answers: { type: [answerSchema], default: [] },
    score: { type: Number, default: null },
    maxScore: { type: Number, default: null },
    needsReview: { type: Boolean, default: false },
  },
  { timestamps: true, minimize: false }
);
attemptSchema.index({ exam: 1, student: 1 }, { unique: true });
attemptSchema.index({ submittedAt: 1, deadlineAt: 1 });

// ---------- Хичээл (онол + даалгавар) ----------
const fileRefSchema = new Schema(
  {
    fileId: { type: Types.ObjectId, required: true }, // GridFS файл
    name: { type: String, required: true, maxlength: 255 },
    size: { type: Number, default: 0 },
    contentType: { type: String, default: 'application/octet-stream' },
  },
  { _id: false }
);

const taskSchema = new Schema({
  type: { type: String, required: true, enum: ['quiz', 'assignment'] },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  instructions: { type: String, default: '', maxlength: 50000 }, // markdown
  // Тест
  questions: { type: [questionSchema], default: [] },
  allowRetry: { type: Boolean, default: true },
  showAnswers: { type: Boolean, default: true }, // хуучин талбар (= reveal === 'answers')
  // Илгээсний дараа сурагчид: 'score' — зөвхөн нийт оноо, 'marks' — асуулт бүр зөв/буруу, 'answers' — зөв хариулттай
  reveal: { type: String, enum: ['score', 'marks', 'answers'], default: 'score' },
  // Заавартай даалгавар (файл илгээх)
  maxPoints: { type: Number, default: 10, min: 0.5, max: 1000 },
  dueAt: { type: Date, default: null },
  allowLate: { type: Boolean, default: true },
});
taskSchema.virtual('totalPoints').get(function () {
  return this.type === 'quiz' ? this.questions.reduce((s, q) => s + q.points, 0) : this.maxPoints;
});

const lessonSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 2000 },
    subject: { type: Types.ObjectId, ref: 'Subject', default: null, index: true },
    createdBy: { type: Types.ObjectId, ref: 'User', index: true },
    classIds: { type: [{ type: Types.ObjectId, ref: 'Class' }], default: [], index: true },
    published: { type: Boolean, default: false },
    theory: { type: String, default: '', maxlength: 300000 }, // markdown
    // Засварлагч: 'rich' = Word шиг; 'markdown' = Markdown + LaTeX ($томьёо$) — онол ба даалгаврын зааварт
    contentFormat: { type: String, enum: ['rich', 'markdown', 'latex'], default: 'rich' },
    attachments: { type: [fileRefSchema], default: [] },
    tasks: { type: [taskSchema], default: [] },
    // Хичээлийн дүнд тооцох шалгалтууд (багш сонгоно; сонгоогүй шалгалт дүнд орохгүй)
    gradeExams: { type: [{ type: Types.ObjectId, ref: 'Exam' }], default: [] },
    // Эцсийн дүнд шалгалтын жин (%); үлдсэн нь даалгавар. Аль нэг нь байхгүй бол нөгөө нь 100%
    examWeight: { type: Number, default: 30, min: 0, max: 100 },
  },
  { timestamps: true }
);

// Сурагчийн даалгаврын гүйцэтгэл (тест эсвэл файл илгээлт). Даалгавар бүрт нэг бичлэг.
const submissionSchema = new Schema(
  {
    lesson: { type: Types.ObjectId, ref: 'Lesson', required: true },
    taskId: { type: Types.ObjectId, required: true },
    student: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true, enum: ['quiz', 'assignment'] },
    // Тест
    answers: { type: [answerSchema], default: [] },
    attemptCount: { type: Number, default: 0 },
    // Даалгавар
    files: { type: [fileRefSchema], default: [] },
    text: { type: String, default: '', maxlength: 20000 },
    late: { type: Boolean, default: false },
    // Дүн
    submittedAt: { type: Date, default: null },
    score: { type: Number, default: null }, // null = дүгнэгдээгүй
    maxScore: { type: Number, default: null },
    needsReview: { type: Boolean, default: false },
    feedback: { type: String, default: '', maxlength: 5000 },
    gradedBy: { type: Types.ObjectId, ref: 'User', default: null },
    gradedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
submissionSchema.index({ lesson: 1, taskId: 1, student: 1 }, { unique: true });

// ---------- Системийн тохиргоо (key → value) ----------
const settingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

// ---------- Өрсөлдөөнт Coding: бодлого, тест, илгээлт ----------
const problemSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    // Бодлогын дугаар: анх нийтлэгдэх үед 1, 2, 3… (дахин ашиглахгүй)
    number: { type: Number, default: null, index: true },
    // Хүндийн зэрэг: бүтэн бодвол хялбар 25, дунд 50, хүнд 100 оноо (src/coding-ranks.js)
    difficulty: { type: String, enum: ['easy', 'medium', 'hard'], default: 'easy' },
    // Contest-ийн оноо (null = хүндийн зэргээр 25/50/100). Түвшин тогтоох contest-д 4–7 гэх мэт.
    points: { type: Number, default: null, min: 1, max: 1000 },
    // Гаралт шалгах: 'tokens' = үгээр (хоосон зай үл тооцно), 'lines' = мөр бүрийг яг таг (пирамид г.м.)
    checker: { type: String, enum: ['tokens', 'lines'], default: 'tokens' },
    // Гүнзгий бэлтгэлийн сэдэв (null = үндсэн тэмцээн). Сэдэвтэй бодлого үндсэн самбарт орохгүй, дугааргүй.
    topic: { type: Types.ObjectId, ref: 'CpTopic', default: null, index: true },
    // Contest-ийн бодлого (null = үндсэн жагсаалт). Contest эхлэхээс өмнө хэнд ч харагдахгүй.
    contest: { type: Types.ObjectId, ref: 'Contest', default: null, index: true },
    subject: { type: Types.ObjectId, ref: 'Subject', default: null, index: true },
    createdBy: { type: Types.ObjectId, ref: 'User', index: true },
    classIds: { type: [{ type: Types.ObjectId, ref: 'Class' }], default: [], index: true },
    published: { type: Boolean, default: false },
    statement: { type: String, default: '', maxlength: 200000 }, // markdown
    attachments: { type: [fileRefSchema], default: [] }, // өгүүлбэр доторх зураг
    timeLimitMs: { type: Number, default: 1000, min: 100, max: 10000 },
    memoryLimitMb: { type: Number, default: 256, min: 16, max: 1024 },
    languages: { type: [String], default: ['cpp17', 'py38', 'py3'] },
    startAt: { type: Date, default: null },
    endAt: { type: Date, default: null },
    showStandings: { type: Boolean, default: true },
    // Багшийн зөв бодолт: тестийн гаралтыг автоматаар үүсгэнэ (сурагчид харагдахгүй)
    refLanguage: { type: String, default: '' },
    refCode: { type: String, default: '', maxlength: 100000 },
    generatorCode: { type: String, default: '', maxlength: 100000 },
    testCount: { type: Number, default: 0 },
    sampleCount: { type: Number, default: 0 },
    testsSize: { type: Number, default: 0 }, // байт
  },
  { timestamps: true }
);

const problemTestSchema = new Schema({
  problem: { type: Types.ObjectId, ref: 'Problem', required: true },
  order: { type: Number, required: true },
  name: { type: String, default: '', maxlength: 200 }, // эх файлын нэр (zip-ээс)
  input: { type: String, default: '' },
  output: { type: String, default: '' },
  sample: { type: Boolean, default: false }, // сурагчид харагдах жишээ
});
problemTestSchema.index({ problem: 1, order: 1 });

const testResultSchema = new Schema(
  {
    verdict: String,
    timeMs: Number,
    memoryKb: Number,
    sample: Boolean,
    output: String, // зөвхөн жишээ тестэд (богиносгосон)
    stderr: String,
  },
  { _id: false }
);

const codeSubmissionSchema = new Schema(
  {
    problem: { type: Types.ObjectId, ref: 'Problem', required: true },
    user: { type: Types.ObjectId, ref: 'User', required: true },
    isStaff: { type: Boolean, default: false }, // багшийн туршилт — самбарт тооцохгүй
    language: { type: String, required: true },
    code: { type: String, required: true, maxlength: 65536 },
    status: { type: String, enum: ['queued', 'running', 'done', 'error'], default: 'queued', index: true },
    verdict: { type: String, default: '' }, // AC WA TLE MLE RE CE OLE
    score: { type: Number, default: 0 }, // 0–100
    passed: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    timeMs: { type: Number, default: 0 },
    memoryKb: { type: Number, default: 0 },
    compileOutput: { type: String, default: '' },
    results: { type: [testResultSchema], default: [] },
    error: { type: String, default: '' },
    judgedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
codeSubmissionSchema.index({ problem: 1, user: 1, createdAt: -1 });
codeSubmissionSchema.index({ status: 1, createdAt: 1 });

// ---------- Гүнзгий бэлтгэл (competitive programming): сэдэв = онол + бодлогууд ----------
const cpTopicSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    section: { type: String, default: 'basics' }, // src/cp.js SECTIONS
    icon: { type: String, default: '📘', maxlength: 16 },
    order: { type: Number, default: 0, index: true },
    summary: { type: String, default: '', maxlength: 500 },
    theory: { type: String, default: '', maxlength: 300000 }, // markdown
    attachments: { type: [fileRefSchema], default: [] }, // онол доторх зураг
    published: { type: Boolean, default: true },
    createdBy: { type: Types.ObjectId, ref: 'User' },
    // Анхдагч сэдэв (src/cp-content/<key>.md): seedHash = системийн оруулсан онолын hash.
    // Багш засаагүй бол (hash таарвал) шинэ хувилбараар автоматаар шинэчилнэ.
    key: { type: String, default: null, index: true },
    seedHash: { type: String, default: null },
    // 'cp' = Гүнзгий бэлтгэлийн сэдэв; 'basics' = Програмчлалын суурийн хичээл (бүх сурагч, анги бүрээр нээнэ)
    track: { type: String, enum: ['cp', 'basics'], default: 'cp', index: true },
    classIds: { type: [{ type: Types.ObjectId, ref: 'Class' }], default: [] }, // basics: нээгдсэн ангиуд
  },
  { timestamps: true }
);

// Програмчлалын суурь: сурагч хичээлийг үзсэн тэмдэглэл
const lessonViewSchema = new Schema({
  user: { type: Types.ObjectId, ref: 'User', required: true },
  topic: { type: Types.ObjectId, ref: 'CpTopic', required: true },
  viewedAt: { type: Date, default: Date.now },
});
lessonViewSchema.index({ user: 1, topic: 1 }, { unique: true });
lessonViewSchema.index({ topic: 1 });

// 🏁 Contest — зөвхөн админ үүсгэж, эхлүүлж, дүнг баталгаажуулна. Ranking оноо зөвхөн эндээс.
const contestSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    kind: { type: String, enum: ['regular', 'placement'], default: 'regular' }, // placement = түвшин тогтоох
    description: { type: String, default: '', maxlength: 5000 },
    classIds: { type: [{ type: Types.ObjectId, ref: 'Class' }], default: [] }, // оролцох ангиуд
    startAt: { type: Date, default: null },
    endAt: { type: Date, default: null },
    durationMin: { type: Number, default: 90, min: 5, max: 600 },
    excluded: { type: [{ type: Types.ObjectId, ref: 'User' }], default: [] }, // хуурсан гэж хассан сурагчид
    finalizedAt: { type: Date, default: null }, // дүн баталгаажиж ranking оноо олгосон
    createdBy: { type: Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

const contestResultSchema = new Schema(
  {
    contest: { type: Types.ObjectId, ref: 'Contest', required: true, index: true },
    user: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    score: { type: Number, default: 0 },
    maxScore: { type: Number, default: 0 },
    place: { type: Number, default: null },
    placement: { type: Boolean, default: false }, // энэ contest-оор түвшин тогтоосон
    ratingBefore: { type: Number, default: 0 },
    ratingAfter: { type: Number, default: 0 },
  },
  { timestamps: true }
);
contestResultSchema.index({ contest: 1, user: 1 }, { unique: true });

// Гүнзгий бэлтгэлийн сурагчийн хувийн тэмдэглэл (зөвхөн эзэн нь харна)
const cpNoteSchema = new Schema(
  {
    user: { type: Types.ObjectId, ref: 'User', required: true },
    topic: { type: Types.ObjectId, ref: 'CpTopic', default: null }, // null = ерөнхий тэмдэглэл
    title: { type: String, default: '', trim: true, maxlength: 200 },
    body: { type: String, default: '', maxlength: 50000 }, // markdown
  },
  { timestamps: true }
);
cpNoteSchema.index({ user: 1, updatedAt: -1 });

// ---------- ⌨️ Шивэлтийн хурд (monkeytype маягийн тест) ----------
// Нэг дууссан тест. WPM, нарийвчлалыг сервер өөрөө (сессэд хадгалсан үгсээр) дахин тооцоолно.
const typingResultSchema = new Schema(
  {
    user: { type: Types.ObjectId, ref: 'User', required: true },
    lang: { type: String, required: true, enum: ['en', 'mn'] },
    duration: { type: Number, required: true, min: 15, max: 600 }, // секунд (15/30/60 эсвэл гараар оруулсан)
    wpm: { type: Number, required: true, min: 0 },
    rawWpm: { type: Number, default: 0 },
    accuracy: { type: Number, default: 0 }, // 0–100
    correctChars: { type: Number, default: 0 },
    wrongChars: { type: Number, default: 0 },
    isPb: { type: Boolean, default: false }, // тухайн хэл+хугацааны хувийн дээд амжилт
    coins: { type: Number, default: 0 }, // энэ тестээс авсан бүх зоос (урамшуулал орно)
  },
  { timestamps: true }
);
typingResultSchema.index({ lang: 1, duration: 1, wpm: -1 });
typingResultSchema.index({ user: 1, createdAt: -1 });

// ---------- 🪙 Зоосны бүртгэл (бодлогоос бусад эх үүсвэр) ----------
// Wallet: олсон = бүтэн бодсон бодлогын оноо + энэ бүртгэлийн нийлбэр; үлдэгдэл = олсон − coinsSpent.
// key: нэг удаагийн шагналыг давхардуулахгүй (жишээ: 'typing:milestone:en:40'); хоосон бол хязгааргүй.
const coinGrantSchema = new Schema(
  {
    user: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    amount: { type: Number, required: true }, // сөрөг бол хасалт (багш засвар хийх)
    source: { type: String, required: true, enum: ['typing', 'teacher'] },
    kind: { type: String, default: '', enum: ['', 'test', 'pb', 'milestone', 'award'] },
    reason: { type: String, default: '', trim: true, maxlength: 200 },
    key: { type: String, default: undefined },
    by: { type: Types.ObjectId, ref: 'User', default: null }, // шагнасан багш
    typingResult: { type: Types.ObjectId, ref: 'TypingResult', default: null },
  },
  { timestamps: true }
);
coinGrantSchema.index({ user: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });
coinGrantSchema.index({ user: 1, createdAt: -1 });

// ---------- 📷 Сурагчийн өөрийн зураг (дэлгүүрээс «Өөрийн зураг» авсан бол) ----------
// Хөтөч дээр 320×320 болгож багасгаад илгээнэ — жижиг тул шууд баримтад хадгална.
const profilePhotoSchema = new Schema(
  {
    user: { type: Types.ObjectId, ref: 'User', required: true, unique: true },
    data: { type: Buffer, required: true },
    contentType: { type: String, required: true, enum: ['image/jpeg', 'image/png', 'image/webp'] },
  },
  { timestamps: true }
);

// Хичээлийн дүнд багшийн өгсөн нэмэлт оноо (сурагч бүрт нэг). Сөрөг байж болно (хасалт).
const gradeBonusSchema = new Schema(
  {
    lesson: { type: Types.ObjectId, ref: 'Lesson', required: true },
    student: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    points: { type: Number, required: true },
    note: { type: String, default: '', trim: true, maxlength: 200 },
    by: { type: Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
gradeBonusSchema.index({ lesson: 1, student: 1 }, { unique: true });

// Хичээлийн төрлийн (жишээ нь «Мэдээлэл зүй 6») нэгдсэн дүнгийн тохиргоо: тооцох шалгалт, жин
const subjectGradeSchema = new Schema(
  {
    subject: { type: Types.ObjectId, ref: 'Subject', required: true, unique: true },
    examIds: { type: [{ type: Types.ObjectId, ref: 'Exam' }], default: [] },
    examWeight: { type: Number, default: 30, min: 0, max: 100 },
  },
  { timestamps: true }
);
// Нэгдсэн дүнд багшийн нэмэлт оноо (100 онооны системээр)
const subjectBonusSchema = new Schema(
  {
    subject: { type: Types.ObjectId, ref: 'Subject', required: true },
    student: { type: Types.ObjectId, ref: 'User', required: true, index: true },
    points: { type: Number, required: true },
    note: { type: String, default: '', trim: true, maxlength: 200 },
    by: { type: Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
subjectBonusSchema.index({ subject: 1, student: 1 }, { unique: true });

module.exports = {
  SubjectGrade: mongoose.model('SubjectGrade', subjectGradeSchema),
  SubjectBonus: mongoose.model('SubjectBonus', subjectBonusSchema),
  GradeBonus: mongoose.model('GradeBonus', gradeBonusSchema),
  ProfilePhoto: mongoose.model('ProfilePhoto', profilePhotoSchema),
  TypingResult: mongoose.model('TypingResult', typingResultSchema),
  CoinGrant: mongoose.model('CoinGrant', coinGrantSchema),
  CpTopic: mongoose.model('CpTopic', cpTopicSchema),
  CpNote: mongoose.model('CpNote', cpNoteSchema),
  Contest: mongoose.model('Contest', contestSchema),
  ContestResult: mongoose.model('ContestResult', contestResultSchema),
  LessonView: mongoose.model('LessonView', lessonViewSchema),
  Problem: mongoose.model('Problem', problemSchema),
  ProblemTest: mongoose.model('ProblemTest', problemTestSchema),
  CodeSubmission: mongoose.model('CodeSubmission', codeSubmissionSchema),
  Setting: mongoose.model('Setting', settingSchema),
  Lesson: mongoose.model('Lesson', lessonSchema),
  Submission: mongoose.model('Submission', submissionSchema),
  Subject: mongoose.model('Subject', subjectSchema),
  Class: mongoose.model('Class', classSchema),
  User: mongoose.model('User', userSchema),
  Exam: mongoose.model('Exam', examSchema),
  Attempt: mongoose.model('Attempt', attemptSchema),
};
