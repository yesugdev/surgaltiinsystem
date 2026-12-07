// ⌨️ Шивэлтийн тест (monkeytype маягийн) — хөтөч дээрх хэсэг.
// Дүнг сервер өөрөө дахин тооцоолно; энд зөвхөн харуулах, шууд WPM.
(function () {
  'use strict';
  var app = document.getElementById('typing-app');
  if (!app) return;

  var $ = function (sel) { return app.querySelector(sel); };
  var box = $('[data-words-box]');
  var wrap = $('[data-wrap]');
  var caret = $('[data-caret]');
  var input = $('[data-input]');
  var timerEl = $('[data-timer]');
  var liveEl = $('[data-live]');
  var hint = $('[data-hint]');
  var resultEl = $('[data-result]');
  var layoutWarn = $('[data-layout-warn]');
  var balanceEls = document.querySelectorAll('[data-balance]');

  // ---------- ⌨️ Үсгийн байрлал (зөвхөн монгол тестэд) ----------
  var kb = $('[data-kb]');
  var kbToggle = $('[data-kb-toggle]');
  var KB_KEY = 'typing:kb';
  function showKb(on) {
    kb.hidden = !on;
    kbToggle.classList.toggle('on', on);
    kbToggle.setAttribute('aria-checked', String(on));
  }
  /** Дараагийн дарах товчийг тодруулна: үг дууссан бол зай */
  function markNextKey() {
    if (!kb) return;
    var ch = (state.words[state.idx] || '').charAt(input.value.length) || ' ';
    kb.querySelectorAll('.ty-key').forEach(function (k) { k.classList.toggle('is-next', !state.finished && k.dataset.ch === ch); });
  }
  if (kb) {
    var kbOn = false;
    try { kbOn = localStorage.getItem(KB_KEY) === '1'; } catch (e) { /* хадгалах боломжгүй */ }
    showKb(kbOn);
    kbToggle.addEventListener('mousedown', function (e) { e.preventDefault(); }); // шивэх талбараас фокус алдагдахгүй
    kbToggle.addEventListener('click', function () {
      showKb(kb.hidden);
      try { localStorage.setItem(KB_KEY, kb.hidden ? '0' : '1'); } catch (e) { /* хадгалах боломжгүй */ }
      focus();
    });
    input.addEventListener('keydown', function (e) {
      var k = e.code && kb.querySelector('[data-code="' + e.code + '"]');
      if (!k) return;
      k.classList.add('is-down');
      setTimeout(function () { k.classList.remove('is-down'); }, 120);
    });
  }

  var state;

  function reset(test) {
    state = {
      id: test.id, lang: test.lang, duration: Number(test.duration), words: test.words,
      typed: [], // дууссан үгс
      idx: 0, started: false, finished: false, startAt: 0, timer: null,
    };
    input.value = '';
    input.disabled = false;
    resultEl.hidden = true;
    wrap.hidden = false;
    layoutWarn.hidden = true;
    timerEl.textContent = state.duration;
    liveEl.textContent = 'WPM — · нарийвчлал —';
    app.classList.remove('is-running', 'is-done');
    render();
    focus();
  }

  // ---------- Зурах ----------
  function render() {
    var frag = document.createDocumentFragment();
    state.words.forEach(function (w, i) {
      var el = document.createElement('span');
      el.className = 'ty-word';
      fillWord(el, w, i < state.idx ? state.typed[i] : i === state.idx ? input.value : null, i);
      frag.appendChild(el);
    });
    box.textContent = '';
    box.appendChild(frag);
    box.style.marginTop = '0px';
    placeCaret();
  }

  function fillWord(el, target, typed, i) {
    el.textContent = '';
    el.classList.toggle('is-current', i === state.idx);
    el.classList.toggle('is-error', typed != null && i < state.idx && typed !== target);
    var n = Math.max(target.length, typed ? typed.length : 0);
    for (var j = 0; j < n; j++) {
      var s = document.createElement('span');
      s.className = 'ty-l';
      if (j >= target.length) { s.textContent = typed[j]; s.classList.add('is-extra'); }
      else {
        s.textContent = target[j];
        if (typed != null && j < typed.length) s.classList.add(typed[j] === target[j] ? 'is-ok' : 'is-bad');
        else if (typed != null && i < state.idx) s.classList.add('is-missed');
      }
      el.appendChild(s);
    }
  }

  function updateCurrent() {
    var el = box.children[state.idx];
    if (el) fillWord(el, state.words[state.idx], input.value, state.idx);
    placeCaret();
  }

  // Байрлалыг offsetTop/Left-ээр (үгсийн хайрцагт харьцангуй) тооцно — гүйлгэх хөдөлгөөний (transition)
  // дунд getBoundingClientRect хуучин байрлал буцааж, хязгааргүй гүйлгэдэг байсныг засав.
  function placeCaret() {
    markNextKey();
    var el = box.children[state.idx];
    if (!el) return;
    var letters = el.children;
    var pos = input.value.length;
    var ref = pos < letters.length ? letters[pos] : letters[letters.length - 1] || el;
    var x = ref.offsetLeft + (pos < letters.length ? 0 : ref.offsetWidth);
    var lineH = parseFloat(getComputedStyle(box).lineHeight) || ref.offsetHeight || 40;
    // 3 мөр харагдана: одоогийн үг 2-р мөрөнд байхаар гүйлгэнэ (эхний мөрөнд бол гүйлгэхгүй)
    var line = Math.round(el.offsetTop / lineH);
    var shift = -Math.max(0, line - 1) * lineH;
    if (box.style.marginTop !== shift + 'px') box.style.marginTop = shift + 'px';
    var top = ref.offsetTop + shift;
    caret.style.transform = 'translate(' + x + 'px,' + top + 'px)';
    caret.style.height = ref.offsetHeight + 'px';
  }

  // ---------- Тооцоо (серверийнхтэй ижил) ----------
  function score(seconds) {
    var typed = state.typed.concat([input.value]);
    var correct = 0, keys = 0, wrong = 0, total = 0;
    var n = Math.min(typed.length, state.words.length);
    for (var i = 0; i < n; i++) {
      var t = state.words[i], w = typed[i], last = i === n - 1;
      for (var j = 0; j < Math.max(t.length, w.length); j++) {
        if (j >= w.length) { if (!last) wrong++; }
        else if (w[j] === t[j]) keys++;
        else wrong++;
      }
      total += w.length + (last ? 0 : 1);
      if (w === t) correct += t.length + (last ? 0 : 1);
      else if (last && t.indexOf(w) === 0) correct += w.length;
    }
    var min = Math.max(seconds, 1) / 60;
    return { wpm: Math.round(correct / 5 / min), acc: keys + wrong ? Math.round(keys / (keys + wrong) * 100) : 100, raw: Math.round(total / 5 / min) };
  }

  // ---------- Цаг ----------
  function start() {
    state.started = true;
    state.startAt = performance.now();
    app.classList.add('is-running');
    hint.hidden = true;
    state.timer = setInterval(tick, 200);
  }

  function tick() {
    var el = (performance.now() - state.startAt) / 1000;
    var left = Math.max(0, Math.ceil(state.duration - el));
    timerEl.textContent = left;
    var s = score(el);
    if (el >= 2) liveEl.textContent = s.wpm + ' WPM · ' + s.acc + '%';
    if (el >= state.duration) finish();
  }

  function finish() {
    if (state.finished) return;
    state.finished = true;
    clearInterval(state.timer);
    input.disabled = true;
    app.classList.remove('is-running');
    app.classList.add('is-done');
    var typed = state.typed.concat(input.value ? [input.value] : []).join(' ');
    post('/typing/finish', { id: state.id, typed: typed }).then(showResult).catch(function (e) {
      showResult({ error: e.message || 'Сүлжээний алдаа' });
    });
  }

  function showResult(r) {
    wrap.hidden = true;
    resultEl.hidden = false;
    var note = $('[data-r-note]');
    var awards = $('[data-r-awards]');
    awards.textContent = '';
    if (r.error) {
      $('[data-r-wpm]').textContent = '—';
      $('[data-r-acc]').textContent = '—';
      $('[data-r-raw]').textContent = '—';
      $('[data-r-chars]').textContent = '—';
      $('[data-r-pb]').hidden = true;
      note.textContent = '⚠️ ' + r.error;
      return;
    }
    $('[data-r-wpm]').textContent = r.wpm;
    $('[data-r-acc]').textContent = r.accuracy;
    $('[data-r-raw]').textContent = r.rawWpm;
    $('[data-r-chars]').textContent = r.correctChars + '/' + r.wrongChars;
    $('[data-r-pb]').hidden = !r.isPb;
    (r.awards || []).forEach(function (a) {
      var li = document.createElement('li');
      li.className = a.milestone ? 'is-milestone' : '';
      li.textContent = a.label + (a.amount ? '  +' + a.amount + ' 🪙' : '');
      awards.appendChild(li);
    });
    var msg = [];
    if (!r.qualifies) msg.push('Нарийвчлал 90%-иас доош байсан тул зоос, rank тооцогдсонгүй — удаан ч гэсэн алдаагүй шивээрэй!');
    if (r.next) msg.push('Дараагийн шат: ' + r.next.icon + ' ' + r.next.wpm + ' WPM → +' + r.next.coins + ' 🪙');
    note.textContent = msg.join(' ');
    if (r.balance != null) balanceEls.forEach(function (el) { el.textContent = r.balance; });
    if ((r.isPb || (r.awards || []).some(function (a) { return a.milestone; })) && window.Celebrate) window.Celebrate.confetti(160);
  }

  function post(url, data) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      credentials: 'same-origin',
      body: new URLSearchParams(data).toString(),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(j.error || 'Алдаа (' + res.status + ')');
        return j;
      });
    });
  }

  function restart() {
    clearInterval(state && state.timer);
    post('/typing/new', { lang: state.lang, duration: state.duration }).then(reset).catch(function () { location.reload(); });
  }

  // ---------- Оролт ----------
  var LATIN = /[a-z]/i, CYR = /[а-яөүё]/i;
  function checkLayout(ch) {
    if (!ch) return;
    var wrongLayout = state.lang === 'mn' ? LATIN.test(ch) : CYR.test(ch);
    layoutWarn.hidden = !wrongLayout;
  }

  input.addEventListener('input', function () {
    if (state.finished) return;
    var v = input.value;
    if (!state.started) {
      if (!v.trim()) { input.value = ''; return; }
      start();
    }
    checkLayout(v.slice(-1));
    if (v.indexOf(' ') !== -1) {
      var parts = v.split(' ');
      var word = parts[0];
      if (!word) { input.value = parts.slice(1).join(' '); return updateCurrent(); } // үгийн эхэнд зай → үл тооно
      state.typed[state.idx] = word;
      var prev = box.children[state.idx];
      state.idx++;
      input.value = parts.slice(1).join(' ').replace(/ /g, '');
      if (prev) fillWord(prev, state.words[state.idx - 1], word, state.idx - 1);
      if (state.idx >= state.words.length) return finish();
    }
    if (input.value.length > state.words[state.idx].length + 10) input.value = input.value.slice(0, state.words[state.idx].length + 10);
    updateCurrent();
  });

  input.addEventListener('keydown', function (e) {
    if (e.key === 'Tab') { e.preventDefault(); tabArmed = true; return; }
    if (e.key === 'Enter' && tabArmed) { e.preventDefault(); tabArmed = false; return restart(); }
    tabArmed = false;
    // Хоосон үед Backspace → өмнөх АЛДААТАЙ үг рүү буцна (зөв үг рүү буцахгүй — monkeytype шиг)
    if (e.key === 'Backspace' && input.value === '' && state.idx > 0 && !state.finished) {
      var p = state.idx - 1;
      if (state.typed[p] !== state.words[p]) {
        e.preventDefault();
        var cur = box.children[state.idx];
        state.idx = p;
        input.value = state.typed[p];
        state.typed.length = p;
        if (cur) fillWord(cur, state.words[p + 1], null, p + 1);
        updateCurrent();
      }
    }
  });
  var tabArmed = false;

  function focus() { if (!state.finished) input.focus({ preventScroll: true }); }
  wrap.addEventListener('click', focus);
  input.addEventListener('focus', function () { app.classList.add('is-focused'); hint.hidden = state.started; });
  input.addEventListener('blur', function () { app.classList.remove('is-focused'); if (!state.started) hint.hidden = false; });
  app.querySelectorAll('[data-restart]').forEach(function (b) { b.addEventListener('click', restart); });
  document.addEventListener('keydown', function (e) {
    if (e.target.closest && e.target.closest('.ty-config')) { tabArmed = false; return; } // хугацаа оруулж байна
    if (e.key === 'Tab' && document.activeElement !== input && state.finished) { e.preventDefault(); tabArmed = true; }
    else if (e.key === 'Enter' && tabArmed && document.activeElement !== input) { e.preventDefault(); tabArmed = false; restart(); }
  });
  window.addEventListener('resize', function () { if (!state.finished) placeCaret(); });

  reset({ id: app.dataset.id, lang: app.dataset.lang, duration: app.dataset.duration, words: JSON.parse(app.dataset.words) });
})();
