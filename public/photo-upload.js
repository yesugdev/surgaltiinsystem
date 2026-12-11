// 📷 Профайлын зураг: сонгосон зургийг чирж, томруулж дугуй хэлбэрт тааруулаад 320×320 болгож илгээнэ.
// Сервер зөвхөн JPEG/PNG/WEBP, 400KB хүртэлхийг хүлээн авна (src/routes/profile.js).
(function () {
  'use strict';
  var form = document.querySelector('[data-photo-form]');
  if (!form) return;
  var q = function (s) { return form.querySelector(s); };
  var canvas = q('[data-canvas]'), ctx = canvas.getContext('2d');
  var fileInput = q('[data-file]'), zoom = q('[data-zoom]'), zoomWrap = q('[data-zoom-wrap]');
  var empty = q('[data-empty]'), output = q('[data-output]'), save = q('[data-save]'), hint = q('[data-hint]');
  var SIZE = canvas.width;
  var img = null, scale = 1, base = 1, ox = 0, oy = 0; // ox, oy: зургийн төвийн шилжилт (canvas px)

  function clamp() {
    // Дугуйг үргэлж зургаар дүүргэнэ (хоосон зай гаргахгүй)
    var w = img.width * base * scale, h = img.height * base * scale;
    var mx = Math.max(0, (w - SIZE) / 2), my = Math.max(0, (h - SIZE) / 2);
    ox = Math.min(mx, Math.max(-mx, ox));
    oy = Math.min(my, Math.max(-my, oy));
  }

  function draw() {
    if (!img) return;
    clamp();
    var w = img.width * base * scale, h = img.height * base * scale;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (SIZE - w) / 2 + ox, (SIZE - h) / 2 + oy, w, h);
  }

  function load(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { hint.textContent = '⚠️ Зураг файл сонгоно уу.'; return; }
    if (file.size > 15 * 1024 * 1024) { hint.textContent = '⚠️ Зураг 15MB-аас ихгүй байна.'; return; }
    var url = URL.createObjectURL(file);
    var im = new Image();
    im.onload = function () {
      img = im;
      base = SIZE / Math.min(im.width, im.height); // богино тал нь дугуйг дүүргэнэ
      scale = 1; ox = 0; oy = 0; zoom.value = 1;
      empty.hidden = true;
      zoomWrap.hidden = false;
      save.disabled = false;
      hint.textContent = 'Зургаа чирж байрлуулаад «Хадгалах» дарна уу.';
      draw();
      URL.revokeObjectURL(url);
    };
    im.onerror = function () { hint.textContent = '⚠️ Зураг уншигдсангүй. Өөр зураг сонгоно уу.'; URL.revokeObjectURL(url); };
    im.src = url;
  }

  fileInput.addEventListener('change', function () { load(fileInput.files[0]); });
  zoom.addEventListener('input', function () { scale = Number(zoom.value); draw(); });

  // Чирэх (хулгана, хуруу)
  var drag = null;
  canvas.addEventListener('pointerdown', function (e) {
    if (!img) return;
    drag = { x: e.clientX, y: e.clientY, ox: ox, oy: oy };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var k = SIZE / canvas.getBoundingClientRect().width; // дэлгэцийн px → canvas px
    ox = drag.ox + (e.clientX - drag.x) * k;
    oy = drag.oy + (e.clientY - drag.y) * k;
    draw();
  });
  ['pointerup', 'pointercancel'].forEach(function (t) { canvas.addEventListener(t, function () { drag = null; }); });
  canvas.addEventListener('wheel', function (e) {
    if (!img) return;
    e.preventDefault();
    scale = Math.min(3, Math.max(1, scale - e.deltaY * 0.0015));
    zoom.value = scale;
    draw();
  }, { passive: false });

  // Зургийг чирж тавих
  var stage = q('[data-stage]');
  stage.addEventListener('dragover', function (e) { e.preventDefault(); stage.classList.add('is-over'); });
  stage.addEventListener('dragleave', function () { stage.classList.remove('is-over'); });
  stage.addEventListener('drop', function (e) { e.preventDefault(); stage.classList.remove('is-over'); load(e.dataTransfer.files[0]); });

  form.addEventListener('submit', function (e) {
    if (!img) { e.preventDefault(); return; }
    // WEBP (дэмжихгүй хөтөчид JPEG), чанарыг бууруулж 400KB-д багтаана
    var data = '';
    for (var qlt = 0.9; qlt >= 0.5; qlt -= 0.1) {
      data = canvas.toDataURL('image/webp', qlt);
      if (data.indexOf('data:image/webp') !== 0) data = canvas.toDataURL('image/jpeg', qlt);
      if (data.length * 0.75 < 380 * 1024) break;
    }
    output.value = data;
    save.disabled = true;
    save.textContent = '⏳ Хадгалж байна...';
  });
})();
