// 🖼 Аватарын хүрээний SVG дүрслэл — сервер (EJS: frameArt) болон хөтөч (профайл засварын урьдчилсан харагдац) хоёуланд.
// viewBox 0 0 120 120, төв (60, 60). Аватар r≈40 хүртэл; хүрээний цагираг r 40–47; чимэглэл r 58 хүртэл.
// Хөдөлгөөн: style.css (.fa-*) — «хөдөлгөөн багасгах» үед зогсоно.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.frameArt = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var C = 60, R = 43.5;
  var seq = 0;
  var f = function (n) { return Math.round(n * 100) / 100; };
  var rad = function (deg) { return (deg - 90) * Math.PI / 180; };
  var px = function (r, deg) { return f(C + r * Math.cos(rad(deg))); };
  var py = function (r, deg) { return f(C + r * Math.sin(rad(deg))); };
  /** Цагираг дээр n зүйлийг тэнцүү тараана: fn(өнцөг, i) → svg */
  var around = function (n, fn, offset) { var s = ''; for (var i = 0; i < n; i++) s += fn((offset || 0) + i * 360 / n, i); return s; };
  /** Тойргийн нумыг (dash) зурна */
  var arc = function (r, len, color, w, cls, extra) {
    var circ = 2 * Math.PI * r;
    return '<circle class="' + (cls || '') + '" cx="60" cy="60" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="' + w + '" stroke-linecap="round" stroke-dasharray="' + f(len) + ' ' + f(circ - len) + '"' + (extra || '') + '/>';
  };
  var ring = function (r, color, w, extra) { return '<circle cx="60" cy="60" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="' + w + '"' + (extra || '') + '/>'; };
  var lin = function (id, stops, x2, y2) {
    return '<linearGradient id="' + id + '" x1="0" y1="0" x2="' + (x2 == null ? 1 : x2) + '" y2="' + (y2 == null ? 1 : y2) + '">' +
      stops.map(function (s, i) { return '<stop offset="' + f(i / (stops.length - 1)) + '" stop-color="' + s + '"/>'; }).join('') + '</linearGradient>';
  };
  var at = function (r, deg, inner, rotate) {
    return '<g transform="translate(' + px(r, deg) + ' ' + py(r, deg) + ') rotate(' + f(rotate == null ? deg : rotate) + ')">' + inner + '</g>';
  };

  var HEART = 'M0 2.6C-4.2-.4-3.2-4.2 0-2.1 3.2-4.2 4.2-.4 0 2.6Z';
  var FLAME = 'M0 0C-3.6-1.6-3.8-6.6 0-11.5 1-8 4.2-6.8 3.4-2.6 3-.9 1.6 0 0 0Z';
  var MAPLE = 'M0-5.2 1.1-2.3 3.9-3.4 3-.4 5.2.8 2.1 1.7 2.6 4.2 0 3.1-2.6 4.2-2.1 1.7-5.2.8-3-.4-3.9-3.4-1.1-2.3Z';
  var CROWN = 'M-11 5-12.5-6-6-1 0-9.5 6-1 12.5-6 11 5Z';
  var snowflake = function (s, color) {
    var arm = '<path d="M0 0V-' + s + 'M0-' + f(s * 0.55) + 'L-' + f(s * 0.3) + '-' + f(s * 0.8) + 'M0-' + f(s * 0.55) + 'L' + f(s * 0.3) + '-' + f(s * 0.8) + '"/>';
    return '<g stroke="' + color + '" stroke-width="1.1" stroke-linecap="round" fill="none">' + around(6, function (d) { return '<g transform="rotate(' + d + ')">' + arm + '</g>'; }) + '</g>';
  };
  var blossom = function (petal, center) {
    return around(5, function (d) { return '<ellipse cx="0" cy="-2.7" rx="1.9" ry="2.9" fill="' + petal + '" transform="rotate(' + d + ')"/>'; }) +
      '<circle r="1.3" fill="' + center + '"/>';
  };

  var ART = {
    'neon-blue': function (id) {
      return '<g class="fa-glow" style="--g:#22d3ee">' + ring(R, '#0b1220', 8) + ring(39.8, '#22d3ee', 1.1) + ring(47.2, '#22d3ee', 1.6) + '</g>' +
        '<g class="fa-spin" style="--d:3.2s">' + arc(R, 46, '#a5f3fc', 3, '', ' style="filter:drop-shadow(0 0 3px #22d3ee)"') + arc(R, 10, '#ffffff', 3) + '</g>' +
        '<g class="fa-spin fa-rev" style="--d:5s">' + arc(R, 26, '#38bdf8', 2, '', ' stroke-dashoffset="-136"') + '</g>' +
        around(4, function (d) { return at(51.5, d, '<path d="M0-2.4 2.4 0 0 2.4-2.4 0Z" fill="#67e8f9"/>'); }, 45);
    },
    'neon-pink': function (id) {
      return '<defs>' + lin(id + 'p', ['#f472b6', '#c084fc', '#f472b6']) + '</defs>' +
        '<g class="fa-glow" style="--g:#f472b6">' + ring(R, '#1e0b1a', 8) + ring(39.8, 'url(#' + id + 'p)', 1.2) + ring(47.2, 'url(#' + id + 'p)', 1.6) + '</g>' +
        '<g class="fa-spin" style="--d:4s">' + arc(R, 40, '#f9a8d4', 3) + '</g>' +
        '<g class="fa-spin fa-rev" style="--d:4s">' + arc(R, 40, '#d8b4fe', 3, '', ' stroke-dashoffset="-136"') + '</g>' +
        '<g class="fa-spin" style="--d:14s">' + around(3, function (d, i) { return at(53, d, '<g transform="scale(1.25)"><path class="fa-pulse" style="--delay:' + (i * 0.4) + 's" d="' + HEART + '" fill="#ec4899"/></g>', 0); }) + '</g>';
    },
    circuit: function (id) {
      return ring(R, '#052e16', 8.5) + ring(R, '#16a34a', 1, ' stroke-dasharray="7 3 2 3"') + ring(39.6, '#22c55e', 0.8) + ring(47.4, '#22c55e', 0.8) +
        around(12, function (d, i) {
          var len = i % 2 ? 5 : 8;
          return '<path d="M' + px(47.4, d) + ' ' + py(47.4, d) + 'L' + px(47.4 + len, d) + ' ' + py(47.4 + len, d) + '" stroke="#22c55e" stroke-width="1.2"/>' +
            '<circle cx="' + px(48.6 + len, d) + '" cy="' + py(48.6 + len, d) + '" r="1.6" fill="#052e16" stroke="#4ade80" stroke-width="1"/>';
        }, 15) +
        '<g class="fa-spin" style="--d:6s">' + around(3, function (d) { return '<circle cx="' + px(R, d) + '" cy="' + py(R, d) + '" r="1.9" fill="#bbf7d0" style="filter:drop-shadow(0 0 2.5px #4ade80)"/>'; }) + '</g>' +
        '<g class="fa-spin fa-rev" style="--d:9s">' + around(2, function (d) { return '<circle cx="' + px(R, d) + '" cy="' + py(R, d) + '" r="1.4" fill="#86efac"/>'; }, 90) + '</g>';
    },
    binary: function (id) {
      var bits = '1 0 1 1 0 1 0 0 1 1 0 1 0 1 1 0 0 1 0 1 1 1 0 0 1 0 1 0';
      return '<defs><path id="' + id + 'c" d="M60 60m-' + R + ' 0a' + R + ' ' + R + ' 0 1 1 ' + (2 * R) + ' 0a' + R + ' ' + R + ' 0 1 1-' + (2 * R) + ' 0"/></defs>' +
        ring(R, '#0f172a', 9) + ring(39.4, '#0ea5e9', 1) + ring(47.6, '#0ea5e9', 1.2) +
        '<g class="fa-spin" style="--d:24s"><text font-family="ui-monospace,Consolas,monospace" font-size="6.4" font-weight="700" fill="#38bdf8" dy="2.2" letter-spacing=".35">' +
        '<textPath href="#' + id + 'c" textLength="' + f(2 * Math.PI * R - 2) + '">' + bits + '</textPath></text></g>' +
        '<g class="fa-spin" style="--d:3s">' + arc(R, 22, 'rgba(186,230,253,.55)', 9) + '</g>' +
        around(8, function (d) { return '<rect x="' + f(px(51.5, d) - 1.3) + '" y="' + f(py(51.5, d) - 1.3) + '" width="2.6" height="2.6" fill="#0ea5e9" class="fa-blink" style="--delay:' + f(d / 360 * 2) + 's"/>'; }, 22.5);
    },
    algorithm: function (id) {
      var a = '', b = '', rungs = '';
      for (var d = 0; d <= 360; d += 4) {
        var s = Math.sin(d * 6 * Math.PI / 180) * 3.6;
        a += (d ? 'L' : 'M') + px(R + s, d) + ' ' + py(R + s, d);
        b += (d ? 'L' : 'M') + px(R - s, d) + ' ' + py(R - s, d);
      }
      for (var k = 0; k < 360; k += 10) {
        var t = Math.sin(k * 6 * Math.PI / 180) * 3.6;
        rungs += '<path d="M' + px(R + t, k) + ' ' + py(R + t, k) + 'L' + px(R - t, k) + ' ' + py(R - t, k) + '"/>';
      }
      return '<defs>' + lin(id + 'r', ['#6366f1', '#22d3ee', '#a3e635', '#f59e0b', '#ec4899', '#6366f1']) + '</defs>' +
        ring(R, '#1e1b4b', 9) +
        '<g class="fa-spin" style="--d:16s"><g stroke="rgba(255,255,255,.35)" stroke-width="1">' + rungs + '</g>' +
        '<path d="' + a + 'Z" fill="none" stroke="url(#' + id + 'r)" stroke-width="2.2" stroke-linejoin="round"/>' +
        '<path d="' + b + 'Z" fill="none" stroke="url(#' + id + 'r)" stroke-width="2.2" stroke-linejoin="round" opacity=".85"/></g>' +
        ring(47.8, 'url(#' + id + 'r)', 1.2) + ring(39.2, 'url(#' + id + 'r)', 1) +
        around(6, function (d, i) { return '<circle class="fa-blink" style="--delay:' + (i * 0.35) + 's" cx="' + px(53, d) + '" cy="' + py(53, d) + '" r="1.5" fill="' + ['#6366f1', '#22d3ee', '#a3e635', '#f59e0b', '#ec4899', '#a78bfa'][i] + '"/>'; }, 30);
    },
    fire: function (id) {
      return '<defs>' + lin(id + 'f', ['#fde047', '#f97316', '#dc2626'], 0, 1) + lin(id + 'b', ['#7f1d1d', '#dc2626', '#f97316', '#dc2626', '#7f1d1d']) + '</defs>' +
        '<g class="fa-flames">' + around(14, function (d, i) {
          var big = i % 2 === 0;
          return at(46, d, '<g transform="scale(' + (big ? 1.05 : 0.75) + ')"><path class="fa-flicker" style="--delay:' + f(i * 0.13) + 's" d="' + FLAME + '" fill="url(#' + id + 'f)"/></g>');
        }) + '</g>' +
        ring(R, 'url(#' + id + 'b)', 8.5, ' class="fa-glow" style="--g:#f97316"') +
        ring(39.6, '#fde047', 1.1) +
        '<g class="fa-spin" style="--d:2.4s">' + arc(R, 30, 'rgba(254,240,138,.8)', 2.4) + '</g>';
    },
    gold: function (id) {
      return '<defs>' + lin(id + 'g', ['#fef3c7', '#f59e0b', '#fde68a', '#b45309', '#fcd34d', '#fffbeb']) + lin(id + 'c', ['#fde68a', '#f59e0b', '#b45309'], 0, 1) + '</defs>' +
        ring(R + 0.2, 'url(#' + id + 'g)', 8.4) + ring(47.6, '#92400e', 1) + ring(39.4, '#fffbeb', 1) +
        around(12, function (d, i) {
          return '<circle cx="' + px(R, d) + '" cy="' + py(R, d) + '" r="1.9" fill="' + (i % 3 === 0 ? '#e11d48' : i % 3 === 1 ? '#2563eb' : '#10b981') + '" stroke="#fef3c7" stroke-width=".7"/>';
        }, 30) +
        '<g class="fa-spin" style="--d:5s">' + arc(R, 18, 'rgba(255,255,255,.75)', 5) + '</g>' +
        '<g transform="translate(60 9.5)"><g class="fa-bob"><path d="' + CROWN + '" fill="url(#' + id + 'c)" stroke="#92400e" stroke-width=".9" stroke-linejoin="round"/>' +
        '<rect x="-11" y="4" width="22" height="3.4" rx="1" fill="#b45309"/>' +
        '<circle cx="0" cy="-9.5" r="1.8" fill="#e11d48"/><circle cx="-12.5" cy="-6" r="1.4" fill="#2563eb"/><circle cx="12.5" cy="-6" r="1.4" fill="#2563eb"/>' +
        '<circle cx="0" cy="1.5" r="1.6" fill="#10b981"/></g></g>' +
        around(3, function (d, i) { return at(54, d, '<path class="fa-twinkle" style="--delay:' + (i * 0.6) + 's" d="M0-3 .8-.8 3 0 .8.8 0 3-.8.8-3 0-.8-.8Z" fill="#fff7cc"/>', 0); }, 120);
    },
    winter: function (id) {
      return '<defs>' + lin(id + 'w', ['#e0f2fe', '#38bdf8', '#f0f9ff', '#0ea5e9', '#bae6fd']) + '</defs>' +
        ring(R, 'url(#' + id + 'w)', 8.5, ' class="fa-glow" style="--g:#7dd3fc"') + ring(47.6, '#0284c7', 1.1) + ring(39.4, '#e0f2fe', 1.1) +
        ring(R, '#ffffff', 1.2, ' stroke-dasharray="1 5" stroke-linecap="round" opacity=".9"') +
        '<g class="fa-spin" style="--d:30s">' + around(6, function (d, i) {
          return at(51, d, '<g class="fa-twirl" style="--delay:' + (i * 0.5) + 's">' + snowflake(i % 2 ? 4.6 : 6, i % 2 ? '#38bdf8' : '#0284c7') + '</g>', 0);
        }) + '</g>' +
        around(5, function (d, i) { return '<circle class="fa-twinkle" style="--delay:' + (i * 0.45) + 's" cx="' + px(55.5, d) + '" cy="' + py(55.5, d) + '" r="1" fill="#fff"/>'; }, 36);
    },
    spring: function (id) {
      var leaves = around(10, function (d, i) { return at(R, d, '<ellipse cx="' + (i % 2 ? 3 : -3) + '" cy="0" rx="2.6" ry="1.2" fill="#4ade80" transform="rotate(' + (i % 2 ? 30 : -30) + ')"/>'); }, 18);
      return '<defs>' + lin(id + 'v', ['#fbcfe8', '#bbf7d0', '#f9a8d4', '#86efac', '#fbcfe8']) + '</defs>' + ring(R, 'url(#' + id + 'v)', 8.5) + ring(R, '#4d7c0f', 1.8) + leaves + ring(47.6, '#ec4899', 1) + ring(39.4, '#f9a8d4', 1) +
        around(5, function (d, i) {
          return at(47, d, '<g transform="scale(' + (i % 2 ? 1.05 : 1.35) + ')"><g class="fa-sway" style="--delay:' + (i * 0.3) + 's">' + blossom(i % 2 ? '#fbcfe8' : '#f9a8d4', '#facc15') + '</g></g>', 0);
        }) +
        '<g class="fa-fall" style="--delay:0s"><ellipse cx="96" cy="20" rx="1.6" ry="2.4" fill="#f9a8d4"/></g>' +
        '<g class="fa-fall" style="--delay:2.2s"><ellipse cx="22" cy="30" rx="1.4" ry="2.2" fill="#fbcfe8"/></g>';
    },
    summer: function (id) {
      return '<defs>' + lin(id + 's', ['#fde047', '#fb923c', '#facc15', '#f97316', '#fde047']) + '</defs>' +
        '<g class="fa-spin" style="--d:20s">' + around(16, function (d, i) {
          var long = i % 2 === 0;
          return at(47, d, '<path d="M-2.4 0 0-' + (long ? 9.5 : 6) + ' 2.4 0Z" fill="' + (long ? '#facc15' : '#fb923c') + '"/>');
        }) + '</g>' +
        ring(R, 'url(#' + id + 's)', 8.5, ' class="fa-glow" style="--g:#fb923c"') + ring(39.4, '#38bdf8', 1.4) + ring(47.4, '#f97316', 1) +
        ring(R, '#fff7ed', 1, ' stroke-dasharray="2 4" stroke-linecap="round" opacity=".8"') +
        around(3, function (d, i) { return at(R, d, '<path class="fa-twinkle" style="--delay:' + (i * 0.5) + 's" d="M0-3.2 .9-.9 3.2 0 .9.9 0 3.2-.9.9-3.2 0-.9-.9Z" fill="#fff"/>', 0); }, 60);
    },
    autumn: function (id) {
      var cols = ['#ea580c', '#dc2626', '#facc15', '#c2410c', '#f59e0b', '#b91c1c'];
      return '<defs>' + lin(id + 'a', ['#92400e', '#ea580c', '#facc15', '#c2410c', '#92400e']) + '</defs>' +
        ring(R, 'url(#' + id + 'a)', 8.5) + ring(47.4, '#78350f', 1) + ring(39.6, '#fde68a', 1) +
        ring(R, '#78350f', 1, ' stroke-dasharray="4 3" opacity=".55"') +
        around(6, function (d, i) {
          return at(49, d, '<g transform="scale(' + (i % 2 ? 1.05 : 1.35) + ')"><g class="fa-sway" style="--delay:' + (i * 0.35) + 's"><path d="' + MAPLE + '" fill="' + cols[i] + '" stroke="rgba(0,0,0,.18)" stroke-width=".4"/><path d="M0 3V6" stroke="#78350f" stroke-width=".8"/></g></g>', d + 20);
        }, 10) +
        '<g class="fa-fall" style="--delay:.6s"><path transform="translate(98 22) scale(.8)" d="' + MAPLE + '" fill="#f59e0b"/></g>' +
        '<g class="fa-fall" style="--delay:2.8s"><path transform="translate(24 26) scale(.7)" d="' + MAPLE + '" fill="#dc2626"/></g>';
    },
  };

  /** SVG мөр буцаана (key үл мэдэгдэх бол хоосон) */
  function frameArt(key) {
    var fn = ART[key];
    if (!fn) return '';
    var id = 'fa' + (++seq).toString(36) + Math.random().toString(36).slice(2, 6);
    return '<svg class="frame-art frame-art-' + key + '" viewBox="0 0 120 120" aria-hidden="true" focusable="false">' + fn(id) + '</svg>';
  }
  frameArt.keys = Object.keys(ART);
  return frameArt;
});
