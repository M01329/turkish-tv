/* Türk TV — Samsung Tizen TV app
 * Loads the playlist from GitHub (falls back to the last saved copy, then the bundled one),
 * shows a remote-friendly channel guide and plays streams with Samsung's native player (AVPlay).
 * Outside a Samsung TV it falls back to <video> + hls.js so it can be previewed in a browser.
 */
(function () {
  'use strict';

  var PLAYLIST_URL = 'https://raw.githubusercontent.com/M01329/turkish-tv/main/turkish-tv.m3u';
  var BUNDLED_PLAYLIST = 'playlist.m3u';
  var HAS_AVPLAY = !!(window.webapis && window.webapis.avplay);
  var IS_TIZEN = !!window.tizen;
  var ROW_H = 96, VISIBLE_ROWS = 8;
  var GUIDE_RECT = { x: 1172, y: 132, w: 700, h: 394 };
  var FULL_RECT = { x: 0, y: 0, w: 1920, h: 1080 };

  // ---------- storage (never let it break the app) ----------
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  // ---------- keys ----------
  var K = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009,
            CH_UP: 427, CH_DOWN: 428, PREV: 10190, INFO: 457 };
  function registerKeys() {
    if (!IS_TIZEN || !tizen.tvinputdevice) return;
    var wanted = ['ChannelUp', 'ChannelDown', 'PreviousChannel', 'Info',
                  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    wanted.forEach(function (name) {
      try { tizen.tvinputdevice.registerKey(name); } catch (e) {}
    });
    try {
      K.CH_UP = tizen.tvinputdevice.getKey('ChannelUp').code;
      K.CH_DOWN = tizen.tvinputdevice.getKey('ChannelDown').code;
      K.PREV = tizen.tvinputdevice.getKey('PreviousChannel').code;
      K.INFO = tizen.tvinputdevice.getKey('Info').code;
    } catch (e) {}
  }

  // ---------- state ----------
  var S = {
    channels: [], groups: [],
    mode: 'guide', zone: 'list',
    cat: 0, row: 0,
    playing: -1, previous: -1,
    status: 'idle', digits: '', lastBack: 0
  };

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), screenEl = $('screen'), video = $('video');

  // ---------- playlist ----------
  function parseM3U(text) {
    var lines = text.split(/\r?\n/), out = [], cur = null;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l) continue;
      if (l.indexOf('#EXTINF') === 0) {
        var g = /group-title="([^"]*)"/.exec(l);
        var id = /tvg-id="([^"]*)"/.exec(l);
        var comma = l.lastIndexOf(',');
        cur = { name: comma >= 0 ? l.slice(comma + 1).trim() : 'Kanal',
                group: g ? g[1] : 'Diğer', id: id ? id[1] : '' };
      } else if (l.charAt(0) !== '#' && cur) {
        cur.url = l; out.push(cur); cur = null;
      }
    }
    return out;
  }

  function buildGroups() {
    var map = {}, groups = [];
    S.channels.forEach(function (ch, i) {
      ch.num = i + 1;
      if (!map[ch.group]) { map[ch.group] = { name: ch.group, items: [] }; groups.push(map[ch.group]); }
      map[ch.group].items.push(i);
    });
    groups.push({ name: 'Tüm kanallar', items: S.channels.map(function (_, i) { return i; }) });
    S.groups = groups;
  }

  function fetchText(url, timeout, cb) {
    var x = new XMLHttpRequest(), done = false;
    var t = setTimeout(function () { if (!done) { done = true; try { x.abort(); } catch (e) {} cb(null); } }, timeout);
    x.onreadystatechange = function () {
      if (x.readyState !== 4 || done) return;
      done = true; clearTimeout(t);
      cb((x.status === 200 || (x.status === 0 && x.responseText)) ? x.responseText : null);
    };
    try { x.open('GET', url, true); x.send(); } catch (e) { done = true; clearTimeout(t); cb(null); }
  }

  function loadPlaylist(cb) {
    fetchText(PLAYLIST_URL + '?t=' + Date.now(), 10000, function (txt) {
      if (txt && parseM3U(txt).length) { store('playlist', txt); return cb(txt); }
      var saved = load('playlist');
      if (saved) return cb(saved);
      fetchText(BUNDLED_PLAYLIST, 5000, function (b) { cb(b || ''); });
    });
  }

  // ---------- helpers ----------
  function cleanName(n) { return n.replace(/\(.*?\)/g, '').trim(); }
  function mono(name) {
    var w = cleanName(name).split(/\s+/);
    if (w[0].length <= 4) return (w[0] + (w[1] && /^\d+$/.test(w[1]) ? ' ' + w[1] : '')).toUpperCase();
    return (w[0].charAt(0) + (w[1] ? w[1].charAt(0) : w[0].charAt(1))).toUpperCase();
  }
  function hue(name) { var h = 0; for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360; return h; }
  function monoStyle(name) {
    var h = hue(name);
    return 'background:linear-gradient(135deg,hsl(' + h + ',70%,48%),hsl(' + ((h + 40) % 360) + ',75%,38%))';
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // ---------- rendering ----------
  function renderCats() {
    $('cats').innerHTML = S.groups.map(function (g, i) {
      var cls = 'cat' + (i === S.cat ? ' active' : '') + (S.zone === 'cats' && i === S.cat ? ' focus' : '');
      return '<div class="' + cls + '">' + esc(g.name) + '</div>';
    }).join('');
  }

  function renderList() {
    var items = S.groups[S.cat] ? S.groups[S.cat].items : [];
    $('list').innerHTML = items.map(function (ci, r) {
      var ch = S.channels[ci];
      var cls = 'row' + (r === S.row ? ' focus' : '') + (ci === S.playing && S.status !== 'error' ? ' playing' : '');
      var m = mono(ch.name);
      return '<li class="' + cls + '"><span class="num">' + ch.num + '</span>' +
        '<span class="mono" style="' + monoStyle(ch.name) + ';font-size:' + (m.length > 5 ? 19 : 24) + 'px">' + esc(m) + '</span>' +
        '<span class="name">' + esc(cleanName(ch.name)) + '</span>' +
        '<span class="eq"><i></i><i></i><i></i></span></li>';
    }).join('');
    var top = Math.max(0, Math.min(S.row - 3, items.length - VISIBLE_ROWS));
    $('list').style.transform = 'translateY(' + (-top * ROW_H) + 'px)';
  }

  function statusText() {
    return { loading: 'Yükleniyor…', playing: 'Yayında', error: 'Şu an yayın yok', idle: 'OK ile izle' }[S.status] || '';
  }

  function renderInfo() {
    var ci = focusedChannel();
    var ch = S.channels[ci];
    if (!ch) { $('info-name').textContent = 'Kanal listesi yükleniyor…'; return; }
    $('info-num').textContent = 'KANAL ' + ch.num;
    $('info-name').textContent = cleanName(ch.name);
    $('info-group').textContent = ch.group;
    var st = $('info-status');
    if (ci === S.playing) {
      st.textContent = statusText();
      st.className = S.status === 'playing' ? 'st-play' : (S.status === 'error' ? 'st-err' : '');
    } else { st.textContent = 'OK ile izle'; st.className = ''; }
  }

  function renderBanner() {
    var ch = S.channels[S.playing];
    if (!ch) return;
    var m = mono(ch.name);
    $('b-num').textContent = ch.num;
    var bm = $('b-mono');
    bm.textContent = m; bm.setAttribute('style', monoStyle(ch.name) + ';font-size:' + (m.length > 5 ? 24 : 32) + 'px');
    $('b-name').textContent = cleanName(ch.name);
    $('b-group').textContent = ch.group;
    $('b-status').textContent = S.status === 'playing' ? '' : statusText();
  }

  function renderStage() {
    stage.className = 'mode-' + S.mode + ' zone-' + S.zone + (bannerOn ? ' banner' : '');
    screenEl.className = S.status === 'loading' ? 'loading' : (S.status === 'error' ? 'err' : '');
    $('screen-msg').innerHTML = '<div>Bu kanal şu an açılmıyor.</div><div style="font-size:24px;color:rgba(255,255,255,.6);margin-top:14px">Başka bir kanal seçin — liste her hafta otomatik güncellenir.</div>';
  }

  function renderAll() { renderStage(); renderCats(); renderList(); renderInfo(); renderBanner(); }

  function focusedChannel() {
    var g = S.groups[S.cat];
    return g && g.items.length ? g.items[Math.min(S.row, g.items.length - 1)] : -1;
  }

  // ---------- clock ----------
  var DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  var MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  function tick() {
    var d = new Date(), t = pad(d.getHours()) + ':' + pad(d.getMinutes());
    $('time').textContent = t; $('b-time').textContent = t;
    $('date').textContent = DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
  }

  // ---------- player ----------
  var token = 0, hls = null, loadTimer = null;

  function setStatus(s, tk) {
    if (tk !== undefined && tk !== token) return;
    S.status = s;
    if (s !== 'loading') clearTimeout(loadTimer);
    renderStage(); renderList(); renderInfo(); renderBanner();
  }

  function rect() { return S.mode === 'full' ? FULL_RECT : GUIDE_RECT; }

  function applyRect() {
    if (!HAS_AVPLAY) return;
    var r = rect();
    try { webapis.avplay.setDisplayRect(r.x, r.y, r.w, r.h); } catch (e) {}
  }

  function stopPlayback() {
    token++;
    clearTimeout(loadTimer);
    if (HAS_AVPLAY) {
      try { webapis.avplay.stop(); } catch (e) {}
      try { webapis.avplay.close(); } catch (e) {}
    } else {
      if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) {}
    }
  }

  function startStream(url) {
    stopPlayback();
    var tk = ++token;
    setStatus('loading');
    loadTimer = setTimeout(function () { if (tk === token && S.status === 'loading') setStatus('error', tk); }, 20000);

    if (HAS_AVPLAY) {
      try {
        webapis.avplay.open(url);
        webapis.avplay.setListener({
          onbufferingstart: function () { setStatus('loading', tk); },
          onbufferingcomplete: function () { setStatus('playing', tk); },
          onerror: function () { setStatus('error', tk); },
          onstreamcompleted: function () { setStatus('error', tk); }
        });
        applyRect();
        try { webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (e) {}
        webapis.avplay.prepareAsync(function () {
          if (tk !== token) return;
          try { webapis.avplay.play(); setStatus('playing', tk); } catch (e) { setStatus('error', tk); }
        }, function () { setStatus('error', tk); });
      } catch (e) { setStatus('error', tk); }
      return;
    }

    // Browser fallback
    video.onplaying = function () { setStatus('playing', tk); };
    video.onwaiting = function () { setStatus('loading', tk); };
    video.onerror = function () { setStatus('error', tk); };
    if (window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ maxBufferLength: 20 });
      hls.on(window.Hls.Events.ERROR, function (ev, d) { if (d && d.fatal) setStatus('error', tk); });
      hls.loadSource(url); hls.attachMedia(video);
    } else { video.src = url; }
    var p = video.play(); if (p && p.catch) p.catch(function () {});
  }

  function playChannel(ci, keepPrev) {
    var ch = S.channels[ci];
    if (!ch) return;
    if (!keepPrev && ci !== S.playing) S.previous = S.playing;
    S.playing = ci;
    store('lastChannel', String(ci));
    startStream(ch.url);
    renderList(); renderInfo(); renderBanner();
  }

  // ---------- banner / toast / digits ----------
  var bannerOn = false, bannerTimer = null, toastTimer = null, digitTimer = null;
  function showBanner() {
    bannerOn = true; renderBanner(); renderStage();
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { bannerOn = false; renderStage(); }, 5000);
  }
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.className = 'show';
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = ''; }, 2200);
  }
  function digit(d) {
    if (S.digits.length >= 3) S.digits = '';
    S.digits += d;
    var el = $('digits'); el.textContent = S.digits; el.className = 'show';
    clearTimeout(digitTimer);
    digitTimer = setTimeout(commitDigits, 1500);
  }
  function commitDigits() {
    clearTimeout(digitTimer);
    var n = parseInt(S.digits, 10); S.digits = ''; $('digits').className = '';
    if (!n) return;
    if (n > S.channels.length) { toast('Kanal ' + n + ' yok'); return; }
    jumpTo(n - 1);
    if (S.mode === 'full') showBanner();
  }

  // ---------- navigation ----------
  function selectInGuide(ci) {
    // Keep the current category if it holds the channel, else switch to "all"
    var g = S.groups[S.cat];
    var r = g ? g.items.indexOf(ci) : -1;
    if (r < 0) { S.cat = S.groups.length - 1; r = ci; }
    S.row = r;
  }
  function jumpTo(ci) { selectInGuide(ci); playChannel(ci); renderAll(); }

  function zap(step) {
    if (!S.channels.length) return;
    var n = S.channels.length;
    var ci = ((S.playing < 0 ? 0 : S.playing) + step + n) % n;
    selectInGuide(ci);
    playChannel(ci);
    showBanner();
  }

  var previewTimer = null;
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(function () {
      var ci = focusedChannel();
      if (S.mode === 'guide' && S.zone === 'list' && ci >= 0 && ci !== S.playing) playChannel(ci);
    }, 900);
  }

  function setMode(m) {
    S.mode = m;
    if (m === 'full') showBanner(); else { bannerOn = false; }
    renderStage(); applyRect();
  }

  function exitApp() {
    stopPlayback();
    try { tizen.application.getCurrentApplication().exit(); } catch (e) { toast('Çıkış'); }
  }

  function onKey(e) {
    var k = e.keyCode;
    // Browser preview keys
    if (!IS_TIZEN) {
      if (k === 8 || k === 27) k = K.BACK;
      if (k === 33) k = K.CH_UP;
      if (k === 34) k = K.CH_DOWN;
    }
    if (k >= 96 && k <= 105) k -= 48; // numpad
    if (k >= 48 && k <= 57) { digit(String(k - 48)); e.preventDefault(); return; }
    if (k === K.ENTER && S.digits) { commitDigits(); e.preventDefault(); return; }

    if (k === K.CH_UP) { zap(1); if (S.mode === 'guide') renderAll(); e.preventDefault(); return; }
    if (k === K.CH_DOWN) { zap(-1); if (S.mode === 'guide') renderAll(); e.preventDefault(); return; }
    if (k === K.PREV) { if (S.previous >= 0) { var p = S.previous; jumpTo(p); if (S.mode === 'full') showBanner(); } e.preventDefault(); return; }

    if (S.mode === 'full') {
      if (k === K.UP) zap(1);
      else if (k === K.DOWN) zap(-1);
      else if (k === K.INFO || k === K.LEFT || k === K.RIGHT) showBanner();
      else if (k === K.ENTER || k === K.BACK) { selectInGuide(S.playing); S.zone = 'list'; setMode('guide'); renderAll(); }
      e.preventDefault();
      return;
    }

    // Guide mode
    var g = S.groups[S.cat];
    if (k === K.BACK) {
      var now = Date.now();
      if (now - S.lastBack < 2000) { exitApp(); }
      else { S.lastBack = now; toast('Çıkmak için tekrar BACK’e basın'); }
      e.preventDefault(); return;
    }

    if (S.zone === 'cats') {
      if (k === K.UP && S.cat > 0) { S.cat--; S.row = 0; }
      else if (k === K.DOWN && S.cat < S.groups.length - 1) { S.cat++; S.row = 0; }
      else if (k === K.RIGHT || k === K.ENTER) { S.zone = 'list'; schedulePreview(); }
      renderAll(); e.preventDefault(); return;
    }

    // zone list
    if (k === K.UP) { if (S.row > 0) { S.row--; schedulePreview(); } }
    else if (k === K.DOWN) { if (g && S.row < g.items.length - 1) { S.row++; schedulePreview(); } }
    else if (k === K.LEFT) { S.zone = 'cats'; clearTimeout(previewTimer); }
    else if (k === K.ENTER) {
      clearTimeout(previewTimer);
      var ci = focusedChannel();
      if (ci >= 0 && (ci !== S.playing || S.status === 'error')) playChannel(ci);
      setMode('full');
    }
    renderAll(); e.preventDefault();
  }

  // ---------- lifecycle ----------
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stopPlayback();
    else if (S.playing >= 0) playChannel(S.playing, true);
  });

  function fitToWindow() {
    if (IS_TIZEN) return;
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    stage.style.transform = 'scale(' + s + ')';
    document.body.style.background = '#000';
  }

  function loadHlsJs(cb) {
    if (HAS_AVPLAY) return cb();
    var sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
    sc.onload = sc.onerror = function () { cb(); };
    document.head.appendChild(sc);
  }

  function init() {
    if (HAS_AVPLAY) {
      var obj = document.createElement('object');
      obj.id = 'av-player'; obj.setAttribute('type', 'application/avplayer');
      screenEl.insertBefore(obj, screenEl.firstChild);
    }
    registerKeys();
    fitToWindow();
    window.addEventListener('resize', fitToWindow);
    document.addEventListener('keydown', onKey);
    tick(); setInterval(tick, 15000);
    renderAll();
    loadHlsJs(function () {
      loadPlaylist(function (txt) {
        S.channels = parseM3U(txt || '');
        buildGroups();
        if (!S.channels.length) { $('info-name').textContent = 'Kanal listesi yüklenemedi. İnterneti kontrol edin.'; return; }
        var last = parseInt(load('lastChannel'), 10);
        var start = (last >= 0 && last < S.channels.length) ? last : 0;
        S.cat = 0; S.row = 0;
        if (S.groups[0].items.indexOf(start) >= 0) S.row = S.groups[0].items.indexOf(start);
        else selectInGuide(start);
        playChannel(start, true);
        renderAll();
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
