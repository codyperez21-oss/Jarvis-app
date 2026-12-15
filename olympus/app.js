/* OLYMPUS — command center. Runs on the same live endpoints and the same session as Talos.
   Rules it keeps: never show success before the server confirms it; never put secrets or client data in the repo;
   every send is approval-gated by a tap. */
(function () {
  'use strict';
  var BASE = 'https://affable-chachalaca.pikapod.net/webhook/';
  var KEY_LS = 'talos_key';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? esc(u) : ''; }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function initials(n) { var p = String(n || '?').trim().split(/\s+/); return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase(); }
  var TZ = 'America/New_York';
  function fmtTime(iso) { if (!iso) return ''; var d = new Date(iso); if (isNaN(d)) return String(iso); return d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }); }
  function fmtDay(iso) { var d = new Date(iso); if (isNaN(d)) return ''; return d.toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }); }
  function fmtWhen(iso) { if (!iso) return ''; return fmtDay(iso) + ' ' + fmtTime(iso); }
  function ago(iso) { var s = (Date.now() - Date.parse(iso)) / 1000; if (!isFinite(s)) return ''; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + 'm ago'; if (s < 86400) return Math.round(s / 3600) + 'h ago'; return Math.round(s / 86400) + 'd ago'; }
  function inline(s) { return esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>'); }
  function md(src) {
    var lines = String(src || '').replace(/\r/g, '').split('\n'), out = '', list = false, para = [];
    function flush() { if (para.length) { out += '<p>' + para.map(inline).join('<br>') + '</p>'; para = []; } }
    function close() { if (list) { out += '</ul>'; list = false; } }
    lines.forEach(function (raw) {
      var l = raw.replace(/\s+$/, '');
      if (!l.trim()) { flush(); close(); return; }
      var hd = l.match(/^#{1,4}\s+(.*)$/); if (hd) { flush(); close(); out += '<h4>' + inline(hd[1]) + '</h4>'; return; }
      var b = l.match(/^\s*[-*]\s+(.*)$/); if (b) { flush(); if (!list) { out += '<ul>'; list = true; } out += '<li>' + inline(b[1]) + '</li>'; return; }
      close(); para.push(l);
    });
    flush(); close(); return out;
  }

  /* ---------------- session ---------------- */
  function getKey() { try { return localStorage.getItem(KEY_LS) || ''; } catch (e) { return ''; } }
  function setKey(k) { try { localStorage.setItem(KEY_LS, k); return true; } catch (e) { return false; } }
  function clearKey() { try { localStorage.removeItem(KEY_LS); } catch (e) {} }
  var inflight = 0;
  function pulse(state, txt) { var p = $('#pulse'); if (!p) return; p.className = 'pulse ' + state; $('#pulseTxt').textContent = txt; }
  function api(path, opts, ms) {
    opts = opts || {};
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, ms || 25000);
    var o = { method: opts.method || 'GET', headers: { 'X-Api-Key': getKey() }, signal: ctl.signal };
    if (opts.body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
    inflight++; pulse('busy', 'Working');
    return fetch(BASE + path, o).then(function (r) {
      return r.text().then(function (raw) {
        clearTimeout(t); inflight = Math.max(0, inflight - 1);
        var d = {}; try { d = raw ? JSON.parse(raw) : {}; } catch (e) { d = {}; }
        if (r.status === 401 || r.status === 403) { pulse('bad', 'Locked'); showGate('Session expired. Speak the passcode again.'); throw new Error('Session expired'); }
        if (!r.ok) { pulse('bad', 'Error ' + r.status); var er = new Error((d && (d.error || d.message)) || ('Server returned ' + r.status)); er.data = d; throw er; }
        if (!inflight) pulse('ok', 'Live');
        return d;
      });
    }).catch(function (e) {
      clearTimeout(t); if (e && (e.name === 'AbortError' || e instanceof TypeError)) inflight = Math.max(0, inflight - 1);
      if (e && e.name === 'AbortError') { pulse('bad', 'Timed out'); throw new Error('The server took too long to answer.'); }
      if (e instanceof TypeError) { pulse('bad', 'Offline'); throw new Error('Could not reach the server. Check your connection.'); }
      throw e;
    });
  }

  /* ---------------- toasts, sheet ---------------- */
  function toast(msg, kind) {
    var el = document.createElement('div'); el.className = 'toast ' + (kind || ''); el.textContent = msg;
    $('#toasts').appendChild(el); setTimeout(function () { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(function () { el.remove(); }, 450); }, kind === 'bad' ? 7000 : 4200);
  }
  var lastFocus = null;
  function openSheet(title, html) { lastFocus = document.activeElement; $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; var c = $('#sheet [data-close].icon-btn'); if (c) c.focus(); }
  function closeSheet() { $('#sheet').hidden = true; if (lastFocus && lastFocus.focus) try { lastFocus.focus(); } catch (e) {} }

  /* ---------------- gate ---------------- */
  function buildTicks() { var g = $('.g-ticks'); if (!g || g.childNodes.length) return; var s = ''; for (var i = 0; i < 48; i++) { var a = i * 7.5 * Math.PI / 180, r1 = 49, r2 = i % 4 ? 51 : 54; s += '<line x1="' + (60 + Math.cos(a) * r1).toFixed(2) + '" y1="' + (60 + Math.sin(a) * r1).toFixed(2) + '" x2="' + (60 + Math.cos(a) * r2).toFixed(2) + '" y2="' + (60 + Math.sin(a) * r2).toFixed(2) + '"/>'; } g.innerHTML = s; }
  function showGate(msg) { clearKey(); $('#app').hidden = true; $('#gate').hidden = false; buildTicks(); $('#gateMsg').textContent = msg || ''; setTimeout(function () { $('#gatePw').focus(); }, 50); }
  function openApp() { $('#gate').hidden = true; $('#app').hidden = false; route(); }
  function initGate() {
    $('#gateForm').addEventListener('submit', function (e) {
      e.preventDefault(); var go = $('#gateGo'), pw = $('#gatePw'), msg = $('#gateMsg'); msg.textContent = ''; go.disabled = true; go.textContent = 'Opening…';
      var c = new AbortController(), t = setTimeout(function () { c.abort(); }, 15000);
      fetch(BASE + 'auth-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: pw.value }), signal: c.signal })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { s: r.status, d: d }; }); })
        .then(function (x) {
          if (x.s === 200 && x.d.ok && x.d.key) { if (!setKey(x.d.key)) { msg.textContent = 'This browser blocked storage, so the unlock could not be saved.'; return; } openApp(); }
          else if (x.s === 429) { msg.textContent = 'Too many attempts. Try again in about ' + Math.max(1, Math.ceil((x.d.retry_after || 60) / 60)) + ' min.'; }
          else if (x.s === 503) { msg.textContent = 'Login is not set up yet.'; }
          else { msg.textContent = 'The gates stay shut. Wrong passcode.'; }
        }).catch(function () { msg.textContent = 'Could not reach the server. Check your connection and try again.'; })
        .then(function () { clearTimeout(t); go.disabled = false; go.textContent = 'Enter'; pw.value = ''; });
    });
  }

  /* ---------------- sky ---------------- */
  function initSky() {
    var cv = $('#sky'), cx = cv.getContext('2d'), W, H, stars = [], mx = 0, my = 0, reduce = window.matchMedia('(prefers-reduced-motion:reduce)').matches, last = 0;
    function size() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var n = W < 700 ? 62 : 120; stars = []; for (var i = 0; i < n; i++) stars.push({ x: Math.random() * W, y: Math.random() * H, z: .3 + Math.random() * .9, vx: (Math.random() - .5) * .06, vy: (Math.random() - .5) * .04, p: Math.random() * 6.28 });
      draw(0);
    }
    function draw(ts) {
      cx.clearRect(0, 0, W, H);
      var i, j, a, b, dx, dy, d, tw;
      for (i = 0; i < stars.length; i++) {
        a = stars[i]; if (!reduce) { a.x += a.vx; a.y += a.vy; if (a.x < -10) a.x = W + 10; if (a.x > W + 10) a.x = -10; if (a.y < -10) a.y = H + 10; if (a.y > H + 10) a.y = -10; }
        a.sx = a.x + mx * a.z * 14; a.sy = a.y + my * a.z * 10;
      }
      cx.lineWidth = .6;
      for (i = 0; i < stars.length; i++) for (j = i + 1; j < stars.length; j++) {
        a = stars[i]; b = stars[j]; dx = a.sx - b.sx; dy = a.sy - b.sy; if (dx > 130 || dx < -130 || dy > 130 || dy < -130) continue; d = dx * dx + dy * dy;
        if (d < 16900) { cx.strokeStyle = 'rgba(217,180,91,' + (0.16 * (1 - d / 16900)).toFixed(3) + ')'; cx.beginPath(); cx.moveTo(a.sx, a.sy); cx.lineTo(b.sx, b.sy); cx.stroke(); }
      }
      for (i = 0; i < stars.length; i++) {
        a = stars[i]; tw = .55 + .45 * Math.sin(ts / 1100 + a.p); cx.fillStyle = (i % 9 === 0 ? 'rgba(98,230,255,' : 'rgba(246,227,166,') + (tw * .75 * a.z).toFixed(3) + ')';
        cx.beginPath(); cx.arc(a.sx, a.sy, a.z * 1.15, 0, 6.283); cx.fill();
      }
    }
    function loop(ts) { if (document.hidden) { requestAnimationFrame(loop); return; } if (ts - last > 33) { last = ts; draw(ts); } requestAnimationFrame(loop); }
    window.addEventListener('resize', size);
    window.addEventListener('pointermove', function (e) { mx = e.clientX / W - .5; my = e.clientY / H - .5; }, { passive: true });
    size(); if (!reduce) requestAnimationFrame(loop);
  }

  /* ---------------- navigation ---------------- */
  var ICON = {
    today: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
    decrees: '<path d="M4 20h16M6 20V9M10 20V9M14 20V9M18 20V9M3 9l9-5 9 5z"/>',
    clients: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.4 2.7-6 6-6s6 2.6 6 6"/><circle cx="17.5" cy="9" r="2.4"/><path d="M16.5 14.2c2.6.2 4.5 2.2 4.5 5"/>',
    outreach: '<path d="M3 12l18-8-7 17-3-7z"/><path d="M11 14l10-10"/>',
    oracle: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    hermes: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>'
  };
  var VIEWS = [
    { id: 'today', name: 'Today', god: 'Helios', sub: 'Your day, in order' },
    { id: 'decrees', name: 'Decrees', god: 'Themis', sub: 'Everything awaiting your word' },
    { id: 'clients', name: 'Clients', god: 'Mnemosyne', sub: 'Who you serve' },
    { id: 'outreach', name: 'Outreach', god: 'Peitho', sub: 'Replete Rx pipeline' },
    { id: 'oracle', name: 'Oracle', god: 'Pythia', sub: 'Reports and bot status' },
    { id: 'hermes', name: 'Hermes', god: 'Messenger', sub: 'Talk to your pantheon' }
  ];
  var cur = 'today', needsCount = 0, tokenSeq = 0;
  function svg(id) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[id] + '</svg>'; }
  function buildNav() {
    $('#railNav').innerHTML = VIEWS.map(function (v) { return '<button type="button" class="nav-it" data-go="' + v.id + '">' + svg(v.id) + '<span class="nl"><b>' + v.name + '</b><small>' + v.god + '</small></span>' + (v.id === 'decrees' ? '<span class="badge zero" data-badge></span>' : '') + '</button>'; }).join('');
    $('#tabbar').innerHTML = VIEWS.map(function (v) { return '<button type="button" class="tab" data-go="' + v.id + '">' + svg(v.id) + '<span>' + v.name + '</span>' + (v.id === 'decrees' ? '<span class="badge zero" data-badge></span>' : '') + '</button>'; }).join('');
  }
  function setBadge(n) { needsCount = n; $$('[data-badge]').forEach(function (b) { b.textContent = n > 0 ? (n > 99 ? '99+' : n) : ''; b.classList.toggle('zero', n <= 0); }); document.title = (n > 0 ? '(' + n + ') ' : '') + 'Olympus'; }
  function go(id) { if (location.hash !== '#' + id) location.hash = id; else route(); }
  function route() {
    var id = (location.hash || '').replace('#', '').split('/')[0]; if (!VIEWS.some(function (v) { return v.id === id; })) id = 'today';
    cur = id; var v = VIEWS.filter(function (x) { return x.id === id; })[0];
    $$('[data-go]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-go') === id); });
    $('#crumbGod').textContent = v.god; $('#crumbTitle').textContent = v.name;
    var tok = ++tokenSeq; var view = $('#view'); view.innerHTML = '<div class="skel"></div><div class="skel" style="margin-top:18px"></div>';
    stopPoll();
    Promise.resolve().then(function () { return RENDER[id](tok); }).catch(function (e) { if (tok === tokenSeq) view.innerHTML = '<div class="err"><b>Could not load ' + esc(v.name) + '.</b><br>' + esc(e.message) + '<div class="acts"><button class="btn sm" type="button" data-refresh>Try again</button></div></div>'; });
    window.scrollTo(0, 0);
  }
  function live(tok) { return tok === tokenSeq; }
  function refresh() { route(); }
  function refreshQuiet(tok) { return RENDER[cur](tok || tokenSeq); }

  /* ---------------- shared ui bits ---------------- */
  function setBusy(btn, txt) { btn.disabled = true; btn.dataset.l = btn.textContent; btn.textContent = txt || 'Working…'; }
  function unBusy(btn) { btn.disabled = false; if (btn.dataset.l) btn.textContent = btn.dataset.l; }
  function noteIn(card, msg, kind) { var n = $('.note.live', card); if (!n) { n = document.createElement('div'); n.className = 'note live'; card.appendChild(n); } n.className = 'note live ' + (kind || ''); n.textContent = msg; }
  function sendOutcome(d) {
    if (!d || d.ok === false) return { ok: false, msg: 'Not sent: ' + ((d && d.error) || 'unknown error') };
    if (d.send_state === 'sent') return { ok: true, msg: 'Sent to the gateway. Delivery shows in Decrees.' };
    if (d.send_state === 'queued') return { ok: true, msg: 'Queued: sends at ' + (d.send_after ? fmtTime(d.send_after) + ' ET' : 'the next send window') + '.' };
    if (d.send_state === 'failed') return { ok: false, msg: 'Not sent: ' + (d.send_error || 'gateway error') + '. Open Decrees to retry.' };
    return { ok: true, msg: 'Approved. Sending within a minute. Check Decrees for the result.' };
  }
  function tilesHtml(obj, prev) {
    var ks = Object.keys(obj || {}); if (!ks.length) return '';
    return '<div class="tiles">' + ks.map(function (k) { var c = obj[k], p = (prev || {})[k], dl = delta(c, p); return '<div class="tile"><div class="v">' + esc(fmtVal(c)) + '</div><div class="l">' + esc(k) + '</div>' + (dl ? '<div class="d ' + dl.c + '">' + esc(dl.t) + '</div>' : '') + '</div>'; }).join('') + '</div>';
  }
  function fmtVal(v, unit) { if (v == null || v === '') return '—'; var n = typeof v === 'number' ? v : (String(v).trim() !== '' && isFinite(Number(v)) ? Number(v) : null); if (n == null) return String(v); return unit === 'usd' ? '$' + Math.round(n).toLocaleString('en-US') : (Math.round(n * 100) / 100).toLocaleString('en-US'); }
  function delta(c, p, unit) { var a = Number(c), b = Number(p); if (!isFinite(a) || c === '' || c == null) return null; if (p == null || p === '' || !isFinite(b)) return { c: 'na', t: 'no prior week' }; var d = a - b; if (d === 0) return { c: 'na', t: 'no change' }; var amt = unit === 'usd' ? '$' + Math.round(Math.abs(d)).toLocaleString('en-US') : +Math.abs(d).toFixed(2); return { c: d > 0 ? 'up' : 'dn', t: (d > 0 ? '▲ +' : '▼ -') + amt + ' vs last week' }; }
  function spark(points) {
    var p = (points || []).filter(function (x) { return x && x.value != null && isFinite(Number(x.value)); }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }), v = p.map(function (x) { return Number(x.value); });
    if (v.length < 2) return ''; var mn = Math.min.apply(null, v), mx = Math.max.apply(null, v), rg = (mx - mn) || 1;
    var pts = v.map(function (y, i) { return (2 + i / (v.length - 1) * 196).toFixed(1) + ',' + (32 - (y - mn) / rg * 26).toFixed(1); }).join(' ');
    return '<svg class="spark" viewBox="0 0 200 36" preserveAspectRatio="none"><polyline points="' + pts + '" fill="none" stroke="currentColor" stroke-width="1.8" vector-effect="non-scaling-stroke"/></svg>';
  }
  function empty(title, body) { return '<div class="empty"><b>' + esc(title) + '</b>' + esc(body || '') + '</div>'; }
  function counter(el, to) { var from = 0, t0 = performance.now(), dur = 700; if (window.matchMedia('(prefers-reduced-motion:reduce)').matches) { el.textContent = to; return; } (function f(t) { var k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(f); })(t0); }

  /* ================= TODAY ================= */
  var TEXT_TYPES = { recovery_reachout: 'recovery_done', session_confirmation: 'session_confirmation_done', day_after_checkin: 'day_after_checkin_done', holiday_text: 'holiday_text_done', custom_text: 'custom_text_done' };
  var DONE_ACT = { clinic: 'clinic_done', recovery_reachout: 'recovery_done', session_confirmation: 'session_confirmation_done', day_after_checkin: 'day_after_checkin_done', holiday_text: 'holiday_text_done', custom_text: 'custom_text_done' };
  function snoozeFor(t) { return ({ clinic: 'clinic_snooze', client: 'client_snooze', recovery_reachout: 'client_snooze', session: 'session_snooze', session_confirmation: 'session_confirmation_snooze', day_after_checkin: 'day_after_checkin_snooze', holiday_text: 'holiday_text_snooze', custom_text: 'custom_text_snooze' })[t] || 'renewal_snooze'; }
  var FOCUS = [];
  function sunHtml() {
    var now = new Date(), parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: false }).formatToParts(now), hh = 0, mm = 0;
    parts.forEach(function (p) { if (p.type === 'hour') hh = +p.value % 24; if (p.type === 'minute') mm = +p.value; });
    var frac = Math.max(0, Math.min(1, ((hh + mm / 60) - 5) / 18)), C = 2 * Math.PI * 74, label = now.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
    return '<div class="sun"><svg viewBox="0 0 176 176" aria-hidden="true"><defs><linearGradient id="sunGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e3a6"/><stop offset="1" stop-color="#d9b45b"/></linearGradient><radialGradient id="coreGrad"><stop offset="0" stop-color="rgba(217,180,91,.30)"/><stop offset="1" stop-color="rgba(217,180,91,0)"/></radialGradient></defs>' +
      '<circle cx="88" cy="88" r="84" class="s-ring"/><circle cx="88" cy="88" r="62" class="s-ring2"/><circle cx="88" cy="88" r="58" class="s-core"/><circle cx="88" cy="88" r="74" class="s-trk"/>' +
      '<circle cx="88" cy="88" r="74" class="s-arc" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + C.toFixed(1) + '" data-frac="' + frac.toFixed(3) + '" data-c="' + C.toFixed(1) + '"/></svg><div class="time"><b>' + esc(label.replace(' ', '')) + '</b><small>Miami</small></div></div>';
  }
  function greet() { var h = +new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(new Date()) % 24; return h < 5 ? 'The night watch' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }
  function focusCard(it, i) {
    var t = it.actionType, canText = TEXT_TYPES[t] && it.phone && it.draftMessage, canDone = !!DONE_ACT[t];
    var body = '<div class="task" data-focus="' + esc(it.id) + '"><div class="task-top"><span class="pill gold">' + esc(it.category || 'Focus') + '</span>' + (it.tag ? '<span class="pill">' + esc(it.tag) + '</span>' : '') + '</div><h4>' + esc(it.title) + '</h4>' + (it.sub ? '<div class="sub">' + esc(it.sub) + '</div>' : '');
    if (it.isProfileReview) { body += '<div class="acts"><a class="btn sm" href="../index.html">Review in Talos</a></div></div>'; return body; }
    if (it.draftMessage) body += '<textarea class="field" style="margin-top:12px" rows="3" maxlength="1600" data-draft ' + (it.phone ? '' : 'readonly') + '>' + esc(it.draftMessage) + '</textarea>' + (it.phone ? '' : '<div class="sub" style="margin-top:6px">No phone on file. Copy it and send it yourself, then tap Done.</div>');
    body += '<div class="acts">' + (canText ? '<button type="button" class="btn gold" data-send="' + esc(it.id) + '">Send text</button>' : '') + (canDone ? '<button type="button" class="btn" data-fdone="' + esc(it.id) + '">Done</button>' : '') + '<button type="button" class="btn quiet" data-fsnooze="' + esc(it.id) + '">Snooze</button></div></div>';
    return body;
  }
  function renderConf(c) {
    var opts = []; try { opts = typeof c.options === 'string' ? JSON.parse(c.options) : (c.options || []); } catch (e) { opts = []; }
    var inp = null; try { inp = typeof c.input_fields === 'string' ? JSON.parse(c.input_fields) : c.input_fields; } catch (e) { inp = null; }
    var simple = !(inp && inp.length) && c.flow_type !== 'session_completion' && opts.length && c.flow_type !== 'session_reschedule';
    return '<div class="task" data-conf="' + esc(c.id) + '"><div class="task-top"><span class="pill cyan">Confirm</span></div><h4>' + esc(c.title) + '</h4>' +
      (simple ? '<div class="acts">' + opts.map(function (o, i) { return '<button type="button" class="btn ' + (i === 0 ? 'gold' : 'quiet') + ' sm" data-conf-act="' + esc(o) + '" data-id="' + esc(c.id) + '">' + esc(o) + '</button>'; }).join('') + '</div>' : '<div class="acts"><a class="btn sm" href="../index.html">Answer in Talos</a></div>') + '</div>';
  }
  function viewToday(tok) {
    return Promise.all([api('dashboard-data').then(function (v) { return { ok: v }; }, function (e) { return { err: e }; }), api('pending-confirmations').then(function (v) { return { ok: v }; }, function (e) { return { err: e }; }), api('needs-overview').then(function (v) { return { ok: v }; }, function (e) { return { err: e }; })]).then(function (r) {
      if (!live(tok)) return;
      var dash = r[0].ok, conf = (r[1].ok && r[1].ok.confirmations) || [], needs = r[2].ok;
      if (!dash && r[0].err) throw r[0].err;
      if (needs) setBadge(countNeeds(needs));
      FOCUS = dash.focusItems || [];
      var tl = dash.timeline || [], nearing = dash.packagesNearingList || [];
      var plate = FOCUS.length + conf.length + nearing.length, dt = new Date().toLocaleDateString('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' });
      var nxt = needs && needs.next_scheduled && needs.next_scheduled.label ? '<span class="pill">Next scheduled · ' + esc(needs.next_scheduled.label) + ' ' + esc(fmtWhen(needs.next_scheduled.at)) + '</span>' : '';
      var h = '<div class="card hero hot flat">' + sunHtml() + '<div><div class="date">' + esc(dt) + '</div><h3>' + esc(greet()) + ', Cody.</h3><p class="lede">' + (needsCount > 0 ? needsCount + ' decree' + (needsCount === 1 ? '' : 's') + ' wait for your word.' : 'No decrees are waiting.') + ' ' + (tl.length ? 'You have ' + tl.length + ' on the schedule today.' : 'Your schedule is clear today.') + '</p>' +
        '<div class="stats"><div class="stat"><b data-count="' + tl.length + '">0</b><span>On schedule</span></div><div class="stat"><b data-count="' + plate + '">0</b><span>On your plate</span></div><div class="stat"><b data-count="' + needsCount + '">0</b><span>Decrees</span></div></div>' + (nxt ? '<div class="row" style="margin-top:14px">' + nxt + '</div>' : '') + '</div></div>';
      var brief = dash.morningBrief ? '<div class="card" style="margin-top:18px"><div class="kicker">The Oracle’s brief</div><div class="md" style="margin-top:8px">' + md(dash.morningBrief) + '</div></div>' : '';
      var q = dash.quote && dash.quote.quote ? '<div class="card flat" style="margin-top:18px"><div class="quote">“' + esc(dash.quote.quote) + '”' + (dash.quote.attribution ? '<cite>— ' + esc(dash.quote.attribution) + '</cite>' : '') + '</div></div>' : '';
      var tlH = '<div class="card"><div class="kicker">Helios’ course</div><h3 class="h-card">Today’s schedule</h3>' + (tl.length ? '<div class="tl">' + tl.map(function (it) { return '<div class="tl-it"><div class="tl-t">' + esc(fmtClock(it.time)) + '</div><div class="tl-dot ' + esc(it.type || '') + '"></div><div><div class="tl-n">' + esc(it.name) + '</div><div class="tl-ty">' + esc(it.type || '') + '</div></div>' + (it.location ? '<a class="tl-loc" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(it.location) + '">Directions</a>' : '') + '</div>'; }).join('') + '</div>' : empty('A clear sky', nextUp(dash))) + '</div>';
      var plateH = '<div class="card"><div class="kicker">On your plate</div><h3 class="h-card">' + plate + ' thing' + (plate === 1 ? '' : 's') + ' to handle</h3>' + (plate ? conf.map(renderConf).join('') + FOCUS.map(focusCard).join('') + nearing.map(function (p) { return '<div class="task"><div class="task-top"><span class="pill warn">Renewal</span></div><h4>' + esc(p.clientName) + ' — ' + esc(p.sessionsRemaining) + ' session' + (+p.sessionsRemaining === 1 ? '' : 's') + ' left</h4><div class="sub">' + esc(p.sessionsPurchased) + '-session package</div></div>'; }).join('') : empty('Nothing pending', 'Your plate is clear.')) + '</div>';
      $('#view').innerHTML = h + '<div class="grid split" style="margin-top:18px"><div>' + tlH + brief + '</div><div>' + plateH + q + '</div></div>';
      $$('[data-count]').forEach(function (el) { counter(el, +el.getAttribute('data-count')); });
      var arc = $('.s-arc'); if (arc) { var C = +arc.getAttribute('data-c'), f = +arc.getAttribute('data-frac'); requestAnimationFrame(function () { setTimeout(function () { arc.style.strokeDashoffset = (C * (1 - f)).toFixed(1); }, 60); }); }
    });
  }
  function fmtClock(t) { if (!t) return ''; var m = String(t).match(/^(\d{1,2}):(\d{2})/); if (m) { var h = +m[1]; return ((h + 11) % 12 + 1) + ':' + m[2] + ' ' + (h >= 12 ? 'PM' : 'AM'); } return fmtTime(t) || String(t); }
  function nextUp(d) { var n = (d.weekSessionsList || []).filter(function (x) { return x.status === 'upcoming'; })[0]; return n ? 'Next: ' + (n.dateLabel || '') + ' ' + (n.timeLabel || '') + ' ' + (n.clientName || '') : 'Nothing booked yet today.'; }

  function sendFocusText(btn) {
    var card = btn.closest('[data-focus]'), id = btn.getAttribute('data-send'), it = FOCUS.filter(function (x) { return String(x.id) === id; })[0], ta = $('[data-draft]', card);
    if (!it) return; var text = ((ta && ta.value) || it.draftMessage || '').trim(); if (!text) return noteIn(card, 'The message is empty.', 'bad');
    $$('.btn', card).forEach(function (b) { b.disabled = true; }); btn.textContent = 'Sending…'; if (ta) ta.readOnly = true; var filed = false;
    api('rvltn-text-compose', { method: 'POST', body: { id: it.id, action: TEXT_TYPES[it.actionType], text: it.draftMessage } }).then(function (r) {
      if (!r || r.ok !== true) { var m = { no_phone: 'No phone on file for this client', no_client: 'Cannot tie this card to a client', not_found: 'This card is already handled', already_done: 'Already handled', bad_text: 'The message is empty or too long', not_a_text_card: 'Not a text card' }; throw new Error(m[r && r.error] || (r && r.error) || 'Unknown error'); }
      filed = true; return api('rvltn-text-decide', { method: 'POST', body: { draftId: r.draft_id, action: 'edit', text: text } }).then(function (d) { return { d: d, already: r.already }; });
    }).then(function (x) {
      var o = x.already ? { ok: true, msg: 'Already filed. Check Decrees.' } : sendOutcome(x.d);
      if (o.ok) { btn.textContent = 'Done ✓'; noteIn(card, o.msg, 'ok'); toast(o.msg, 'ok'); card.style.opacity = '.55'; setTimeout(function () { if (cur === 'today') refreshQuiet(tokenSeq); }, 2600); }
      else { btn.textContent = 'Not sent'; noteIn(card, o.msg, 'bad'); toast(o.msg, 'bad'); }
    }).catch(function (e) {
      $$('.btn', card).forEach(function (b) { b.disabled = false; }); btn.textContent = 'Send text'; if (ta) ta.readOnly = false;
      noteIn(card, (filed ? 'Filed in Decrees but not sent: ' : 'Not sent: ') + e.message, 'bad');
    });
  }
  function focusAct(btn, action, id, label) {
    var card = btn.closest('[data-focus]'); $$('.btn', card).forEach(function (b) { b.disabled = true; });
    api('dashboard-action', { method: 'POST', body: { action: action, id: id } }).then(function (d) { if (d && d.ok === false) throw new Error(d.error || 'not saved'); card.style.opacity = '.3'; toast(label, 'ok'); setTimeout(function () { if (cur === 'today') refreshQuiet(tokenSeq); }, 700); })
      .catch(function (e) { $$('.btn', card).forEach(function (b) { b.disabled = false; }); noteIn(card, 'Could not complete that: ' + e.message, 'bad'); });
  }

  /* ================= DECREES ================= */
  var RV = {}, DEC_TAB = 'all', DEC = null, EXPANDED = {};
  function countNeeds(n) {
    var out = (n.rvltn_outbox || []).filter(function (o) { return o.send_state === 'failed' || (o.delivery_state === 'Failed' && !o.ack_status); }).length;
    return (n.items || []).length + (n.batches || []).length + (n.social_batches || []).length + (n.rvltn_texts || []).length + (n.rvltn_appts || []).length + out;
  }
  function viewDecrees(tok) {
    return api('needs-overview').then(function (n) {
      if (!live(tok)) return; DEC = n; setBadge(countNeeds(n)); drawDecrees();
    });
  }
  function decreeSections() {
    var n = DEC || {}, out = (n.rvltn_outbox || []);
    return {
      texts: (n.rvltn_texts || []).map(function (t) { return { k: 't:' + t.draft_id, h: renderText(t) }; }).concat(out.map(function (o) { return { k: 'o:' + o.draft_id, h: renderOutbox(o) }; })),
      calendar: (n.rvltn_appts || []).map(function (a) { return { k: 'a:' + a.proposal_id, h: renderAppt(a) }; }),
      outreach: (n.batches || []).map(function (b) { return { k: 'b:' + b.batch_id, h: renderBatch(b) }; }),
      reports: (n.items || []).map(function (i) { return { k: 'i:' + i.id, h: renderItem(i) }; }).concat((n.social_batches || []).map(function (b) { return { k: 's:' + b.batch_id, h: renderSocial(b) }; }))
    };
  }
  function drawDecrees() {
    var s = decreeSections(), tabs = [['all', 'All'], ['texts', 'Texts'], ['calendar', 'Calendar'], ['outreach', 'Outreach'], ['reports', 'Reports']];
    var list = DEC_TAB === 'all' ? s.texts.concat(s.calendar, s.outreach, s.reports) : s[DEC_TAB], total = s.texts.length + s.calendar.length + s.outreach.length + s.reports.length;
    var recent = (DEC.rvltn_recent || []).slice(0, 6), hist = (DEC.history || []).slice(0, 8);
    var h = '<div class="seg" role="tablist">' + tabs.map(function (t) { var c = t[0] === 'all' ? total : s[t[0]].length; return '<button type="button" role="tab" class="' + (DEC_TAB === t[0] ? 'on' : '') + '" data-dtab="' + t[0] + '">' + t[1] + (c ? ' · ' + c : '') + '</button>'; }).join('') + '</div>';
    h += list.length ? '<div class="qrow">' + list.map(function (x) { return x.h; }).join('') + '</div>' : empty('The scrolls are empty', 'Nothing is waiting on your word.');
    if (recent.length || hist.length) {
      h += '<div class="sec" style="margin-top:34px">Recently decided</div><div class="list">' + recent.map(function (r) { var st = r.send_state === 'failed' ? 'bad' : r.delivery_state === 'Delivered' ? 'ok' : r.send_state === 'sent' ? 'cyan' : ''; return '<div class="li"><div class="avatar">' + esc(initials(r.client_name)) + '</div><div><div class="ln">Text to ' + esc(r.client_name) + '</div><div class="ls">' + esc(r.decided_at ? ago(r.decided_at) : '') + '</div></div><span class="sp"></span><span class="pill ' + st + '">' + esc(r.delivery_state || r.send_state || r.decision || '') + '</span></div>'; }).join('') +
        hist.map(function (r) { return '<div class="li"><div class="avatar">' + esc(initials(r.source)) + '</div><div style="min-width:0"><div class="ln" style="font-weight:500">' + esc(String(r.text || '').slice(0, 90)) + '</div><div class="ls">' + esc(r.source || '') + ' · ' + esc(r.decided_at ? ago(r.decided_at) : '') + '</div></div><span class="sp"></span><span class="pill">' + esc(r.decision || '') + '</span></div>'; }).join('') + '</div>';
    }
    $('#view').innerHTML = h;
  }
  function bizPill(b) { var m = { rvltn: 'RVLTN', replete: 'Replete Rx', youtube: 'YouTube', trading: 'Trading', nido: 'Nido', social: 'Social' }; return b && m[b] ? '<span class="pill">' + m[b] + '</span>' : ''; }
  function st(id) { return RV[id] = RV[id] || {}; }
  function renderText(t) {
    var s = st(t.draft_id), ed = s.editing, id = esc(t.draft_id), group = t.recipient_mode === 'group';
    return '<article class="card hot" data-card="' + id + '"><div class="q-meta"><span class="pill gold">Text approval</span>' + bizPill('rvltn') + (group ? '<span class="pill warn">Group</span>' : '') + (t.stale ? '<span class="pill warn">Changed since you looked</span>' : '') + '<span class="sp"></span><span class="sub">' + esc(t.created_at ? ago(t.created_at) : '') + '</span></div>' +
      '<h3 class="q-title">' + (group ? 'Group text' : 'Text to ' + esc(t.client_name)) + '</h3>' + (t.inbound_preview ? '<div class="sub">They wrote: ' + esc(t.inbound_preview) + '</div>' : '') +
      (ed ? '<textarea class="field" style="margin-top:12px" rows="5" maxlength="1600" data-rt-edit="' + id + '">' + esc(s.text != null ? s.text : t.draft_text) + '</textarea>' : '<div class="draft">' + esc(t.draft_text) + '</div>') +
      '<input class="field" style="margin-top:12px" maxlength="500" placeholder="Note for Hermes (required for Redraft)" data-rt-note="' + id + '" value="' + esc(s.note || '') + '">' +
      '<div class="acts">' + (ed ? '<button class="btn gold" type="button" data-rt="save" data-id="' + id + '">Approve edited</button><button class="btn quiet" type="button" data-rt="cancel" data-id="' + id + '">Cancel</button>' : '<button class="btn gold" type="button" data-rt="approve" data-id="' + id + '">' + (group ? 'Approve group text' : 'Approve and send') + '</button><button class="btn" type="button" data-rt="edit" data-id="' + id + '">Edit</button><button class="btn quiet" type="button" data-rt="hold" data-id="' + id + '">Hold</button><button class="btn quiet" type="button" data-rt="redraft" data-id="' + id + '">Redraft</button>') + '</div></article>';
  }
  function rtAct(btn) {
    var op = btn.getAttribute('data-rt'), id = btn.getAttribute('data-id'), t = (DEC.rvltn_texts || []).filter(function (x) { return x.draft_id === id; })[0], s = st(id), card = btn.closest('[data-card]'); if (!t) return;
    var noteEl = $('[data-rt-note]', card), note = (noteEl && noteEl.value || '').trim(); s.note = note;
    if (op === 'edit') { s.editing = true; s.text = t.draft_text; return drawDecrees(); }
    if (op === 'cancel') { delete RV[id]; return drawDecrees(); }
    var body, label;
    if (op === 'save') { var ta = $('[data-rt-edit]', card), tx = (ta && ta.value || '').trim(); if (!tx) return noteIn(card, 'The edited text cannot be empty.', 'bad'); s.text = tx; body = { draftId: id, action: 'edit', text: tx, note: note || null, seen: t.draft_hash, confirm: (t.stale || s.confirm) ? true : undefined }; label = 'Approved text to ' + t.client_name; }
    else if (op === 'approve') { body = { draftId: id, action: 'approve', note: note || null, seen: t.draft_hash, confirm: (t.stale || s.confirm) ? true : undefined }; label = 'Approved'; }
    else { if (op === 'redraft' && !note) return noteIn(card, 'Type what Hermes should change in the note box first.', 'warn'); body = { draftId: id, action: 'hold', note: op === 'redraft' ? 'REDRAFT: ' + note : (note || null), seen: t.draft_hash }; label = op === 'redraft' ? 'Redraft requested' : 'Held'; }
    $$('.btn', card).forEach(function (b) { b.disabled = true; }); btn.textContent = 'Working…';
    api('rvltn-text-decide', { method: 'POST', body: body }).then(function (d) {
      if (d && d.ok === false) { if (d.stale) s.confirm = true; throw new Error(d.stale ? 'This text changed since you opened it. Read it again, then tap once more to confirm.' : (d.error || 'not saved')); }
      delete RV[id]; var o = (op === 'approve' || op === 'save') ? sendOutcome(d) : { ok: true, msg: label + '.' }; toast(o.msg, o.ok ? 'ok' : 'bad'); return viewDecrees(tokenSeq);
    }).catch(function (e) { $$('.btn', card).forEach(function (b) { b.disabled = false; }); drawDecrees(); var c2 = $('[data-card="' + id + '"]'); if (c2) noteIn(c2, e.message, 'bad'); });
  }
  function renderOutbox(o) {
    var id = esc(o.draft_id), failed = o.send_state === 'failed', unk = /^unknown_outcome/.test(o.send_error || ''), queued = o.send_state === 'queued', due = queued && o.send_after && Date.parse(o.send_after) > Date.now() + 90000, delivFail = o.delivery_state === 'Failed' && !o.ack_status;
    var pill = failed ? '<span class="pill bad">Not sent</span>' : delivFail ? '<span class="pill bad">Delivery failed</span>' : o.send_state === 'sending' ? '<span class="pill cyan">Sending</span>' : queued ? '<span class="pill warn">' + (due ? 'Queued until ' + esc(fmtTime(o.send_after)) : 'Sending within a minute') + '</span>' : '<span class="pill ok">' + esc(o.delivery_state || 'Sent') + '</span>';
    var note = failed ? (unk ? 'The gateway never confirmed whether this went out. Check Messages before retrying, or it may send twice.' : 'Send failed: ' + (o.send_error || 'gateway error')) : delivFail ? 'The carrier reported a delivery failure.' : due ? 'Held for quiet hours (9 PM to 8 AM).' : '';
    var armed = RV[o.draft_id] && RV[o.draft_id].armed, acts = '';
    if (due) acts = '<button class="btn gold" type="button" data-ro="sendnow" data-id="' + id + '">Send now</button>';
    else if (failed) acts = '<button class="btn gold" type="button" data-ro="retry" data-id="' + id + '">' + (unk ? (armed ? 'Tap again to confirm retry' : 'Retry (check Messages first)') : 'Retry') + '</button>';
    else if (delivFail) acts = '<button class="btn" type="button" data-ro="ack" data-id="' + id + '">Dismiss warning</button>';
    return '<article class="card" data-card="' + id + '"><div class="q-meta">' + bizPill('rvltn') + pill + '</div><h3 class="q-title">Text to ' + esc(o.client_name) + '</h3><div class="draft">' + esc(o.text || '') + '</div>' + (note ? '<div class="note ' + (failed || delivFail ? 'bad' : '') + '">' + esc(note) + '</div>' : '') + (acts ? '<div class="acts">' + acts + '</div>' : '') + '</article>';
  }
  function roAct(btn) {
    var op = btn.getAttribute('data-ro'), id = btn.getAttribute('data-id'), o = (DEC.rvltn_outbox || []).filter(function (x) { return x.draft_id === id; })[0], card = btn.closest('[data-card]'); if (!o) return;
    var unk = /^unknown_outcome/.test(o.send_error || ''), s = st(id);
    if (op === 'retry' && unk) { if (!s.armed) { s.armed = Date.now(); return drawDecrees(); } if (Date.now() - s.armed < 800) return; }
    var path = op === 'ack' ? 'rvltn-delivery-ack' : 'rvltn-text-decide', body = op === 'ack' ? { draftId: id } : { draftId: id, action: op === 'retry' ? 'retry' : 'send_now', confirm: op === 'retry' && unk ? true : undefined };
    $$('.btn', card).forEach(function (b) { b.disabled = true; }); btn.textContent = 'Working…';
    api(path, { method: 'POST', body: body }).then(function (d) { if (d && d.ok === false) throw new Error(d.error || 'not saved'); delete RV[id]; var o2 = op === 'ack' ? { ok: true, msg: 'Dismissed.' } : sendOutcome(d); toast(o2.msg, o2.ok ? 'ok' : 'bad'); return viewDecrees(tokenSeq); })
      .catch(function (e) { drawDecrees(); var c2 = $('[data-card="' + id + '"]'); if (c2) noteIn(c2, e.message, 'bad'); });
  }
  function renderAppt(a) {
    var id = esc(a.proposal_id), s = st(a.proposal_id), ty = s.type != null ? s.type : (a.session_type || ''), past = Date.parse(a.start_at) < Date.now();
    return '<article class="card hot" data-card="' + id + '"><div class="q-meta"><span class="pill gold">Appointment</span>' + bizPill('rvltn') + (past ? '<span class="pill bad">Time already passed</span>' : '') + '</div><h3 class="q-title">Appointment for ' + esc(a.client_name) + '</h3>' + (a.source_snippet ? '<div class="sub">Their text: ' + esc(a.source_snippet) + '</div>' : '') +
      '<div class="draft">When: ' + esc(fmtWhen(a.start_at)) + '\nEnds: ' + esc(a.end_at ? fmtTime(a.end_at) : 'default 60 minutes') + '\nWhere: ' + esc(a.location || (a.default_location ? a.default_location + ' (address on file)' : 'No location')) + '</div>' +
      (a.write_error ? '<div class="note bad">Last attempt could not reach the calendar. Nothing was added.</div>' : '') +
      '<label class="sub" style="display:block;margin-top:12px">Type<select class="field" data-ra-type="' + id + '"><option value="">Choose…</option><option value="training"' + (ty === 'training' ? ' selected' : '') + '>Training</option><option value="recovery"' + (ty === 'recovery' ? ' selected' : '') + '>Recovery</option></select></label>' +
      '<input class="field" style="margin-top:10px" maxlength="500" placeholder="Note for Hermes (required for Redraft)" data-ra-note="' + id + '">' +
      '<div class="acts"><button class="btn gold" type="button" data-ra="approve" data-id="' + id + '">Add to calendar</button><button class="btn quiet" type="button" data-ra="hold" data-id="' + id + '">Hold</button><button class="btn quiet" type="button" data-ra="redraft" data-id="' + id + '">Redraft</button><a class="btn quiet" href="../needs.html">Edit time in Talos</a></div><div class="sub" style="margin-top:10px">It goes on your calendar only after you approve here.</div></article>';
  }
  function raAct(btn) {
    var op = btn.getAttribute('data-ra'), id = btn.getAttribute('data-id'), a = (DEC.rvltn_appts || []).filter(function (x) { return x.proposal_id === id; })[0], card = btn.closest('[data-card]'); if (!a) return;
    var type = $('[data-ra-type]', card).value, note = ($('[data-ra-note]', card).value || '').trim(); st(id).type = type; var body, label;
    if (op === 'approve') { if (!type) return noteIn(card, 'Choose training or recovery first.', 'warn'); body = type === a.session_type ? { proposalId: id, action: 'approve', note: note || null, seen: a.start_key } : { proposalId: id, action: 'edit', start: a.start_at, end: a.end_at || null, location: a.location || null, type: type, note: note || null, seen: a.start_key }; label = 'Added appointment for ' + a.client_name; }
    else { if (op === 'redraft' && !note) return noteIn(card, 'Type what Hermes should change in the note box first.', 'warn'); body = { proposalId: id, action: 'hold', note: op === 'redraft' ? 'REDRAFT: ' + note : (note || null), seen: a.start_key }; label = op === 'redraft' ? 'Redraft requested' : 'Held'; }
    $$('.btn', card).forEach(function (b) { b.disabled = true; }); btn.textContent = 'Working…';
    api('rvltn-appt-decide', { method: 'POST', body: body }).then(function (d) { if (d && d.ok === false) throw new Error(d.error || 'not saved'); delete RV[id]; toast(label + '.', 'ok'); return viewDecrees(tokenSeq); }).catch(function (e) { drawDecrees(); var c2 = $('[data-card="' + id + '"]'); if (c2) noteIn(c2, e.message, 'bad'); });
  }
  function renderBatch(b) {
    var k = 'b:' + b.batch_id, open = !!EXPANDED[k], n = b.count || (b.items || []).length, noun = b.kind === 'followup' ? 'follow-up emails' : b.kind === 'outreach' ? 'intro emails' : 'emails', id = esc(b.batch_id);
    var items = (b.items || []).map(function (x) { return '<div class="draft"><b>' + esc(x.practice_name) + '</b> <span class="sub">' + esc([x.city, x.external_id].filter(Boolean).join(' · ')) + '</span>\n' + esc(x.draft_text) + '</div>'; }).join('');
    var peek = (b.items || []).slice(0, 4).map(function (x) { return '• ' + esc(x.practice_name) + (x.first_line ? ' — ' + esc(x.first_line) : ''); }).join('<br>');
    return '<article class="card hot" data-card="' + id + '"><div class="q-meta"><span class="pill gold">Outreach batch</span>' + bizPill('replete') + '<span class="pill warn">Emails send after you approve</span></div><h3 class="q-title">Approve ' + n + ' ' + noun + '</h3><div class="sub">' + esc(b.label || b.batch_id) + ((b.regions || []).filter(Boolean).length ? ' · ' + esc(b.regions.filter(Boolean).join(', ')) : '') + '</div>' +
      (open ? items : '<div class="draft">' + peek + (n > 4 ? '<br>+ ' + (n - 4) + ' more' : '') + '</div>') +
      '<div class="acts"><button class="btn gold" type="button" data-batch="approve" data-id="' + id + '"' + (open ? '' : ' disabled') + '>' + (open ? 'Approve ' + n : 'Read the emails to approve') + '</button><button class="btn" type="button" data-expand="' + esc(k) + '">' + (open ? 'Collapse' : 'Review all ' + n) + '</button><button class="btn quiet" type="button" data-batch="skip" data-id="' + id + '">Skip batch</button></div></article>';
  }
  function batchAct(btn) {
    var op = btn.getAttribute('data-batch'), id = btn.getAttribute('data-id'), b = (DEC.batches || []).filter(function (x) { return x.batch_id === id; })[0], card = btn.closest('[data-card]'); if (!b) return;
    var ids = (b.items || []).map(function (x) { return x.draft_event_id; }); $$('.btn', card).forEach(function (x) { x.disabled = true; }); btn.textContent = 'Working…';
    api('pipeline-batch-decide', { method: 'POST', body: { batchId: id, action: op, draftEventIds: ids } }).then(function (d) { if (d && d.ok === false) throw new Error(d.error || 'not saved'); toast((op === 'approve' ? 'Approved ' : 'Skipped ') + ids.length + ' emails.', 'ok'); return viewDecrees(tokenSeq); }).catch(function (e) { drawDecrees(); var c2 = $('[data-card="' + id + '"]'); if (c2) noteIn(c2, e.message, 'bad'); });
  }
  function renderItem(i) {
    var id = esc(i.id), opts = (i.options || []).filter(function (o) { return o && o.id != null; }), s = st('i:' + i.id), kind = i.kind, ask = s.comment !== undefined, acts;
    function B(dec, label, cls) { return '<button class="btn ' + (cls || '') + '" type="button" data-item="' + esc(dec) + '" data-id="' + id + '">' + esc(label) + '</button>'; }
    if (kind === 'approve') acts = B('approve', 'Approve', 'gold') + B('changes', 'Request changes') + B('dismiss', 'Skip', 'quiet');
    else if (kind === 'decide') acts = opts.map(function (o, n) { return B('option:' + o.id, o.label || o.id, n === 0 ? 'gold' : ''); }).join('') + B('other', 'Other…') + B('dismiss', 'Skip', 'quiet');
    else acts = B('dismiss', 'Got it', 'gold');
    return '<article class="card' + (kind === 'fyi' ? ' flat' : '') + '" data-card="i-' + id + '"><div class="q-meta"><span class="pill gold">' + esc(i.source || 'bot') + '</span>' + bizPill(i.business) + '<span class="pill">' + (kind === 'fyi' ? 'FYI' : kind === 'decide' ? 'Your call' : 'Approval') + '</span>' + (i.due_at ? '<span class="pill warn">Due ' + esc(fmtDay(i.due_at)) + '</span>' : '') + '</div><h3 class="q-title" style="font:600 16px var(--f-ui);letter-spacing:0">' + esc(i.text) + '</h3>' +
      (ask ? '<textarea class="field" style="margin-top:12px" rows="3" maxlength="1000" placeholder="' + (s.kind === 'other' ? 'Your answer' : 'What should change?') + '" data-icom="' + id + '">' + esc(s.comment) + '</textarea>' : '') +
      '<div class="acts">' + (ask ? B(s.kind || 'changes', 'Send', 'gold') + '<button class="btn quiet" type="button" data-item="cancel" data-id="' + id + '">Cancel</button>' : acts) + '</div></article>';
  }
  function itemAct(btn) {
    var dec = btn.getAttribute('data-item'), id = btn.getAttribute('data-id'), i = (DEC.items || []).filter(function (x) { return String(x.id) === id; })[0], card = btn.closest('[data-card]'); if (!i) return; var s = st('i:' + i.id), comment = null;
    if (dec === 'cancel') { delete RV['i:' + i.id]; return drawDecrees(); }
    if (dec === 'changes' || dec === 'other') {
      var ta = $('[data-icom]', card);
      if (!ta) { s.comment = ''; s.kind = dec; drawDecrees(); var t2 = $('[data-icom="' + id + '"]'); if (t2) t2.focus(); return; }
      comment = ta.value.trim(); if (!comment) return noteIn(card, dec === 'other' ? 'Type your answer.' : 'Say what should change.', 'warn');
    }
    $$('.btn', card).forEach(function (x) { x.disabled = true; }); btn.textContent = 'Working…';
    api('weekly-decide', { method: 'POST', body: { source: i.source, weekOf: i.week_of, itemId: i.id, decision: dec, comment: comment } }).then(function (d) { if (d && d.ok === false) throw new Error(d.error || 'not saved'); delete RV['i:' + i.id]; toast('Recorded.', 'ok'); return viewDecrees(tokenSeq); }).catch(function (e) { drawDecrees(); var c2 = $('[data-card="i-' + id + '"]'); if (c2) noteIn(c2, e.message, 'bad'); });
  }
  function renderSocial(b) { return '<article class="card flat"><div class="q-meta"><span class="pill gold">Social batch</span>' + bizPill('social') + '</div><h3 class="q-title">' + esc((b.items || []).length || b.count || '') + ' social action' + (((b.items || []).length || b.count) === 1 ? '' : 's') + ' from Pheme</h3><div class="sub">Item-by-item review (skip, edit, approve) still lives in Talos.</div><div class="acts"><a class="btn" href="../needs.html">Review in Talos</a></div></article>'; }

  /* ================= CLIENTS ================= */
  var CL = null, CL_Q = '', CL_F = 'active';
  function normClients(raw) {
    return (raw.clients || []).map(function (c) {
      var pk = c.packages || [], active = pk.filter(function (p) { return p.renewal_status === 'active'; })[0], done = 0, last = null;
      pk.forEach(function (p) { (p.sessions || []).forEach(function (s) { if (s.status === 'Completed') { done++; if (!last || s.date > last) last = s.date; } }); });
      var done2 = active ? (active.sessions || []).filter(function (s) { return s.status === 'Completed'; }).length : 0;
      return { id: c.id, name: c.name || 'Unnamed', active: c.status === 'active', type: c.client_type || (active && active.session_type) || '', phone: c.phone, email: c.email, address: c.address, mode: c.billing_mode, purchased: active ? num(active.sessions_purchased) : 0, used: done2, total: done, last: last, summary: c.current_status_summary, notes: c.notes || [], evals: (c.evaluations || []).length };
    }).sort(function (a, b) { return (b.active - a.active) || a.name.localeCompare(b.name); });
  }
  function loadClients() { if (CL) return Promise.resolve(CL); return api('clients-data', {}, 40000).then(function (r) { CL = normClients(r); return CL; }); }
  function viewClients(tok) { return loadClients().then(function () { if (!live(tok)) return; drawClients(); }); }
  function drawClients() {
    var q = CL_Q.toLowerCase(), list = CL.filter(function (c) { return (CL_F === 'all' || (CL_F === 'active') === c.active) && (!q || c.name.toLowerCase().indexOf(q) >= 0); });
    var act = CL.filter(function (c) { return c.active; }).length;
    var h = '<div class="tiles" style="margin-bottom:20px"><div class="tile"><div class="v">' + act + '</div><div class="l">Active clients</div></div><div class="tile"><div class="v">' + (CL.length - act) + '</div><div class="l">Inactive</div></div><div class="tile"><div class="v">' + CL.filter(function (c) { return c.active && c.purchased && c.purchased - c.used <= 1; }).length + '</div><div class="l">Near renewal</div></div></div>';
    h += '<div class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/></svg><input class="field" id="clQ" type="search" placeholder="Search clients" value="' + esc(CL_Q) + '" aria-label="Search clients"></div><div class="who">' + [['active', 'Active'], ['inactive', 'Inactive'], ['all', 'All']].map(function (f) { return '<button type="button" data-clf="' + f[0] + '" class="' + (CL_F === f[0] ? 'on' : '') + '">' + f[1] + '</button>'; }).join('') + '</div>';
    h += '<div class="list" id="clList">' + clientRows(list) + '</div>'; $('#view').innerHTML = h;
    var inp = $('#clQ'); inp.addEventListener('input', function () { CL_Q = inp.value; var qq = CL_Q.toLowerCase(); $('#clList').innerHTML = clientRows(CL.filter(function (c) { return (CL_F === 'all' || (CL_F === 'active') === c.active) && (!qq || c.name.toLowerCase().indexOf(qq) >= 0); })); });
  }
  function clientRows(list) {
    if (!list.length) return empty('No one found', 'Try a different name or filter.');
    return list.slice(0, 120).map(function (c) { var pct = c.purchased ? Math.min(100, Math.round(c.used / c.purchased * 100)) : 0; return '<button type="button" class="li" data-client="' + esc(c.id) + '"><div class="avatar">' + esc(initials(c.name)) + '</div><div style="min-width:0;flex:1"><div class="ln">' + esc(c.name) + '</div><div class="ls">' + esc(c.type || 'No type set') + (c.last ? ' · last session ' + esc(c.last) : '') + '</div>' + (c.purchased ? '<div class="bar" title="' + c.used + ' of ' + c.purchased + ' sessions used"><i style="width:' + pct + '%"></i></div>' : '') + '</div>' + (c.purchased ? '<span class="pill ' + (c.purchased - c.used <= 1 ? 'warn' : '') + '">' + c.used + '/' + c.purchased + '</span>' : '') + '</button>'; }).join('') + (list.length > 120 ? '<div class="sub" style="padding:10px;text-align:center">Showing 120 of ' + list.length + '. Search to narrow.</div>' : '');
  }
  function clientSheet(id) {
    var c = CL && CL.filter(function (x) { return String(x.id) === String(id); })[0]; if (!c) return;
    var notes = (c.notes || []).slice(-5).reverse().map(function (n) { var t = typeof n === 'string' ? n : (n.note || n.text || n.content || ''), d = typeof n === 'string' ? '' : (n.date || n.created_at || ''); return t ? '<div class="draft"><span class="sub">' + esc(d ? String(d).slice(0, 10) : '') + '</span>\n' + esc(t) + '</div>' : ''; }).join('');
    openSheet(c.name, '<div class="row"><span class="pill ' + (c.active ? 'ok' : '') + '">' + (c.active ? 'Active' : 'Inactive') + '</span>' + (c.type ? '<span class="pill">' + esc(c.type) + '</span>' : '') + (c.mode ? '<span class="pill">' + esc(String(c.mode).replace('_', ' ')) + '</span>' : '') + '</div>' +
      (c.summary ? '<div class="sec">Where things stand</div><div class="md">' + md(c.summary) + '</div>' : '') + (c.purchased ? '<div class="sec">Package</div><div class="bar"><i style="width:' + Math.min(100, Math.round(c.used / c.purchased * 100)) + '%"></i></div><div class="sub" style="margin-top:6px">' + c.used + ' of ' + c.purchased + ' sessions used · ' + (c.purchased - c.used) + ' remaining</div>' : '') +
      '<div class="sec">Reach</div><div class="row">' + (c.phone ? '<a class="btn sm" href="tel:' + esc(c.phone) + '">Call</a><a class="btn sm" href="sms:' + esc(c.phone) + '">Text yourself</a>' : '<span class="sub">No phone on file</span>') + (c.email ? '<a class="btn sm" href="mailto:' + esc(c.email) + '">Email</a>' : '') + (c.address ? '<a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(c.address) + '">Directions</a>' : '') + '</div>' +
      '<div class="acts"><button class="btn gold" type="button" data-askfor="' + esc(c.name) + '">Have Talos draft a text</button></div>' + (notes ? '<div class="sec">Latest notes</div>' + notes : '') + '<div class="sub" style="margin-top:14px">Full history, evaluations and edits live in Talos for now.</div><div class="acts"><a class="btn sm quiet" href="../clients.html">Open in Talos</a></div>');
  }

  /* ================= OUTREACH ================= */
  var PL = null, PL_Q = '', PL_F = 'all';
  function viewOutreach(tok) {
    return Promise.all([api('pipeline-overview', {}, 40000), api('needs-overview').catch(function () { return null; })]).then(function (r) {
      if (!live(tok)) return; PL = r[0]; if (r[1]) { DEC = r[1]; setBadge(countNeeds(r[1])); } drawOutreach();
    });
  }
  function drawOutreach() {
    var c = PL.counts || {}, leads = PL.leads || [], waiting = DEC ? (DEC.batches || []).length : 0, tot = Math.max(1, num(c.contacted) + num(c.won) + num(c.cold) + num(c.lost) + num(c.bounced)), ing = PL.ingest || {};
    var rows = [['Contacted', c.contacted, ''], ['Won', c.won, 'ok'], ['Cold', c.cold, ''], ['Lost', c.lost, ''], ['Bounced', c.bounced, '']];
    var h = '<div class="grid split"><div class="card"><div class="kicker">Peitho · Replete Rx</div><h3 class="h-card">The pipeline</h3><div class="funnel" style="margin-top:14px">' + rows.map(function (r) { return '<div class="fn"><span>' + r[0] + '</span><div class="bar" style="margin:0"><i style="width:' + Math.max(2, Math.round(num(r[1]) / tot * 100)) + '%"></i></div><b>' + num(r[1]) + '</b></div>'; }).join('') + '</div></div>' +
      '<div class="card"><div class="kicker">Standing</div><h3 class="h-card">' + leads.length + ' practices tracked</h3><div class="row" style="margin-top:8px"><span class="pill ' + (waiting ? 'gold' : 'ok') + '">' + (waiting ? waiting + ' batch' + (waiting === 1 ? '' : 'es') + ' awaiting approval' : 'No batches waiting') + '</span><span class="pill ' + (ing.enabled === 'true' || ing.enabled === true ? 'ok' : 'warn') + '">Ingest ' + (ing.enabled === 'true' || ing.enabled === true ? 'on' : 'off') + '</span></div><div class="sub" style="margin-top:10px">Last ingest ' + esc(ing.last_ingest_at ? ago(ing.last_ingest_at) : 'unknown') + '</div>' + (waiting ? '<div class="acts"><button class="btn gold" type="button" data-go="decrees">Open Decrees</button></div>' : '') + '</div></div>';
    h += '<div class="sec" style="margin-top:30px">Practices</div><div class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/></svg><input class="field" id="plQ" type="search" placeholder="Search by practice, city or director" value="' + esc(PL_Q) + '" aria-label="Search practices"></div><div class="who">' + [['all', 'All'], ['decision', 'Needs a decision'], ['won', 'Won'], ['contacted', 'Contacted']].map(function (f) { return '<button type="button" data-plf="' + f[0] + '" class="' + (PL_F === f[0] ? 'on' : '') + '">' + f[1] + '</button>'; }).join('') + '</div><div class="list" id="plList">' + leadRows() + '</div>';
    $('#view').innerHTML = h; var inp = $('#plQ'); inp.addEventListener('input', function () { PL_Q = inp.value; $('#plList').innerHTML = leadRows(); });
  }
  function leadFiltered() { var q = PL_Q.toLowerCase(); return (PL.leads || []).filter(function (l) { if (PL_F === 'decision' && !(l.needs_decision || l.pending_decision)) return false; if (PL_F === 'won' && String(l.status).toLowerCase() !== 'won') return false; if (PL_F === 'contacted' && String(l.status).toLowerCase() !== 'contacted') return false; return !q || [l.practice_name, l.city, l.medical_director, l.territory].join(' ').toLowerCase().indexOf(q) >= 0; }); }
  function leadRows() {
    var l = leadFiltered(); if (!l.length) return empty('No practices match', 'Adjust the search or filter.');
    return l.slice(0, 60).map(function (x, i) { return '<button type="button" class="li" data-lead="' + esc(x.id) + '"><div class="avatar">' + esc(initials(x.practice_name)) + '</div><div style="min-width:0;flex:1"><div class="ln">' + esc(x.practice_name) + '</div><div class="ls">' + esc([x.city, x.practice_type, x.medical_director].filter(Boolean).join(' · ')) + '</div></div>' + ((x.needs_decision || x.pending_decision) ? '<span class="pill gold">Decision</span>' : '') + '<span class="pill ' + (String(x.status).toLowerCase() === 'won' ? 'ok' : '') + '">' + esc(x.status || '') + '</span></button>'; }).join('') + (l.length > 60 ? '<div class="sub" style="padding:10px;text-align:center">Showing 60 of ' + l.length + '. Search to narrow.</div>' : '');
  }
  function leadSheet(id) {
    var x = (PL.leads || []).filter(function (l) { return String(l.id) === String(id); })[0]; if (!x) return;
    openSheet(x.practice_name, '<div class="row"><span class="pill ' + (String(x.status).toLowerCase() === 'won' ? 'ok' : 'gold') + '">' + esc(x.status || '') + '</span>' + (x.territory ? '<span class="pill">' + esc(x.territory) + '</span>' : '') + (x.practice_type ? '<span class="pill">' + esc(x.practice_type) + '</span>' : '') + '</div><div class="sec">Details</div><div class="list">' +
      [['Director', x.medical_director], ['City', x.city], ['Phone', x.phone], ['Email', x.public_email], ['Last touch', x.last_touch_date], ['Last event', x.last_event]].filter(function (r) { return r[1]; }).map(function (r) { return '<div class="li" style="cursor:default"><span class="sub" style="width:92px">' + r[0] + '</span><span style="overflow-wrap:anywhere">' + esc(r[1]) + '</span></div>'; }).join('') + '</div>' + (x.notes ? '<div class="sec">Notes</div><div class="draft">' + esc(x.notes) + '</div>' : '') +
      '<div class="acts">' + (x.website && safeUrl(x.website) ? '<a class="btn sm" target="_blank" rel="noopener noreferrer" href="' + safeUrl(x.website) + '">Website</a>' : '') + (x.phone ? '<a class="btn sm" href="tel:' + esc(x.phone) + '">Call</a>' : '') + '</div>');
  }

  /* ================= ORACLE ================= */
  var WK = null, WK_WEEK = '', BOTROSTER = [['hermes', 'Hermes', 'Coordinator'], ['rvltn', 'RVLTN', 'Client texts'], ['apollo', 'Apollo', 'Replete outreach'], ['pheme', 'Pheme', 'Social'], ['endeavour', 'Endeavour', 'YouTube'], ['chiron', 'Chiron', 'Training status'], ['tyche', 'Tyche', 'Trading'], ['demeter', 'Demeter', 'Outreach']];
  function viewOracle(tok) {
    return Promise.all([api('weekly-review' + (WK_WEEK ? '?week=' + encodeURIComponent(WK_WEEK) : '')), api('numbers-by-business').catch(function () { return { businesses: [] }; }), api('bot-messages?limit=50').catch(function () { return { messages: [] }; })]).then(function (r) {
      if (!live(tok)) return; WK = r[0]; WK_WEEK = WK.week_of || WK_WEEK; drawOracle(r[1].businesses || [], r[2].messages || []);
    });
  }
  function drawOracle(biz, msgs) {
    var reports = WK.reports || [], by = {}; reports.forEach(function (r) { by[r.source] = r; });
    var lastMsg = {}; msgs.slice().reverse().forEach(function (m) { lastMsg[m.to] = m; });
    var hm = by.hermes, weeks = WK.weeks || [], i = weeks.indexOf(WK.week_of);
    var h = '<div class="row" style="margin-bottom:18px"><button class="icon-btn" type="button" data-wk="older" ' + (i >= weeks.length - 1 ? 'disabled' : '') + ' aria-label="Older week"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button><select class="field" id="wkSel" style="width:auto;min-width:220px" aria-label="Week">' + weeks.map(function (w) { return '<option value="' + esc(w) + '"' + (w === WK.week_of ? ' selected' : '') + '>Week of ' + esc(fmtDayLong(w)) + (w === WK.current_week ? ' (this week)' : '') + '</option>'; }).join('') + '</select><button class="icon-btn" type="button" data-wk="newer" ' + (i <= 0 ? 'disabled' : '') + ' aria-label="Newer week"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button></div>';
    h += '<div class="grid split"><div>' + (hm ? '<div class="card hot"><div class="kicker">Hermes · weekly summary</div><h3 class="h-card">' + esc(hm.title || 'This week') + '</h3><div class="md">' + md(hm.summary) + '</div>' + tilesHtml(hm.metrics, hm.prev_metrics) + '</div>' : '<div class="card"><div class="kicker">Hermes · weekly summary</div>' + empty('Not in yet', WK.deadline_passed ? 'The summary has not arrived.' : 'Due 12:00 PM ET.') + '</div>') +
      reports.filter(function (r) { return r.source !== 'hermes'; }).map(function (r) { return reportCard(r); }).join('') + '</div>' +
      '<div><div class="card"><div class="kicker">The pantheon</div><h3 class="h-card">Bot check-ins</h3><div class="sub">Whether each bot filed its weekly report, plus your last message to it. Not a live heartbeat.</div><div class="list" style="margin-top:12px">' + BOTROSTER.map(function (b) { var rep = by[b[0]], lm = lastMsg[b[0]], pillS = rep ? '<span class="pill ok">Report in</span>' : (WK.deadline_passed ? '<span class="pill warn">Not in yet</span>' : '<span class="pill">Due 12 PM</span>'); return '<div class="li" style="cursor:default"><div class="avatar">' + esc(b[1][0]) + '</div><div style="min-width:0;flex:1"><div class="ln">' + esc(b[1]) + '</div><div class="ls">' + esc(b[2]) + (lm ? ' · you wrote ' + esc(ago(lm.created_at)) + ' (' + esc(lm.status) + ')' : '') + '</div></div>' + pillS + '</div>'; }).join('') + '</div></div></div></div>';
    h += '<div class="sec" style="margin-top:34px">The numbers</div><div class="grid g2">' + biz.map(function (b) { var ns = b.numbers || []; if (!ns.length && (b.id === 'trading' || b.id === 'nido')) return ''; return '<div class="card"><div class="kicker">' + esc(b.id) + '</div><h3 class="h-card">' + esc(b.name) + '</h3>' + (ns.length ? '<div class="tiles" style="margin-top:12px">' + ns.slice(0, 6).map(function (n) { var d = delta(n.value, n.prev, n.unit); return '<div class="tile"><div class="v">' + esc(fmtVal(n.value, n.unit)) + '</div><div class="l">' + esc(n.label) + '</div>' + (d ? '<div class="d ' + d.c + '">' + esc(d.t) + '</div>' : '') + spark(n.points) + '</div>'; }).join('') + '</div>' : '<div class="sub">No numbers yet.</div>') + '</div>'; }).join('') + '</div>';
    $('#view').innerHTML = h;
  }
  function fmtDayLong(iso) { return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
  function reportCard(r) {
    var items = (r.action_items || []), links = (r.links || []).filter(function (l) { return safeUrl(l.url); });
    return '<details class="card" style="margin-top:18px"><summary style="cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><div><div class="kicker">' + esc(r.source) + '</div><h3 class="h-card">' + esc(r.title || r.source) + '</h3></div><span class="pill gold">Read ▾</span></summary>' + tilesHtml(r.metrics, r.prev_metrics) + '<div class="md" style="margin-top:12px">' + md(r.summary) + '</div>' + (items.length ? '<div class="sec">Action items</div>' + items.map(function (a) { return '<div class="li" style="cursor:default"><div style="flex:1;min-width:0">' + esc(a.text) + '</div><span class="pill ' + (a.status === 'done' ? 'ok' : a.status === 'failed' ? 'bad' : a.decision ? '' : 'warn') + '">' + esc(a.status || a.decision || 'Waiting') + '</span></div>'; }).join('') : '') + (links.length ? '<div class="acts">' + links.map(function (l) { return '<a class="btn sm quiet" target="_blank" rel="noopener noreferrer" href="' + safeUrl(l.url) + '">' + esc(l.label || 'Link') + '</a>'; }).join('') + '</div>' : '') + '</details>';
  }

  /* ================= HERMES / CHAT ================= */
  var BOTS = [['hermes', 'Hermes'], ['rvltn', 'RVLTN'], ['apollo', 'Apollo'], ['pheme', 'Pheme'], ['endeavour', 'Endeavour'], ['chiron', 'Chiron'], ['tyche', 'Tyche'], ['talos', 'Talos (live)']];
  var WORD = { queued: 'Queued', relayed: 'Relayed', in_progress: 'Working', done: 'Done', failed: 'Failed', needs_cody: 'Needs you' };
  var CH = { to: 'hermes', msgs: [], pending: null, busy: false, prefill: '' }, pollT = null;
  function stopPoll() { if (pollT) { clearTimeout(pollT); pollT = null; } }
  function talosHist() { try { var h = JSON.parse(localStorage.getItem('olympusTalosHistory') || '[]'); return Array.isArray(h) ? h : []; } catch (e) { return []; } }
  function talosSave(h) { try { localStorage.setItem('olympusTalosHistory', JSON.stringify(h.slice(-40))); } catch (e) {} }
  function viewHermes(tok) {
    return (CH.to === 'talos' ? Promise.resolve() : api('bot-messages?limit=50&to=' + encodeURIComponent(CH.to)).then(function (r) { CH.msgs = (r.messages || []).slice().reverse(); })).then(function () { if (!live(tok)) return; drawChat(); schedulePoll(tok); });
  }
  function schedulePoll(tok) { stopPoll(); if (CH.to === 'talos' || cur !== 'hermes') return; var open = CH.msgs.some(function (m) { return m.status === 'queued' || m.status === 'relayed' || m.status === 'in_progress'; }); pollT = setTimeout(function () { if (!live(tok) || cur !== 'hermes') return; api('bot-messages?limit=50&to=' + encodeURIComponent(CH.to)).then(function (r) { CH.msgs = (r.messages || []).slice().reverse(); var keep = ($('#chIn') || {}).value; if (live(tok)) { drawLog(); schedulePoll(tok); } }).catch(function () { schedulePoll(tok); }); }, open ? 8000 : 30000); }
  function logHtml() {
    if (CH.to === 'talos') { var h = talosHist(); if (!h.length) return empty('Speak to Talos', 'It can look things up and draft texts for you. Nothing sends without your tap.'); return h.map(function (m) { return '<div class="msg ' + (m.role === 'user' ? 'me' : 'them') + '">' + (m.role === 'user' ? esc(m.content) : md(m.content)) + '</div>'; }).join('') + (CH.busy ? '<div class="msg them"><span class="typing"><i></i><i></i><i></i></span></div>' : ''); }
    if (!CH.msgs.length) return empty('No messages yet', 'Messages to ' + (BOTS.filter(function (b) { return b[0] === CH.to; })[0] || [0, CH.to])[1] + ' are queued and relayed on a schedule. Replies take minutes, not seconds.');
    return CH.msgs.map(function (m) { return '<div class="msg me">' + esc(m.text) + '<small>' + esc(WORD[m.status] || m.status) + ' · ' + esc(ago(m.created_at)) + '</small></div>' + ((m.reply || m.note) ? '<div class="msg them">' + md(m.reply || m.note) + '<small>' + esc(m.to) + ' · ' + esc(ago(m.updated_at)) + '</small></div>' : ''); }).join('');
  }
  function drawLog() { var l = $('#chLog'); if (!l) return; var atEnd = l.scrollHeight - l.scrollTop - l.clientHeight < 80; l.innerHTML = logHtml(); if (atEnd) l.scrollTop = l.scrollHeight; }
  function drawChat() {
    $('#view').innerHTML = '<div class="card chat flat"><div class="who">' + BOTS.map(function (b) { return '<button type="button" data-who="' + b[0] + '" class="' + (CH.to === b[0] ? 'on' : '') + '">' + b[1] + '</button>'; }).join('') + '</div><div class="chat-log" id="chLog">' + logHtml() + '</div><form class="composer" id="chForm"><textarea class="field" id="chIn" rows="1" maxlength="1000" placeholder="' + (CH.to === 'talos' ? 'Ask Talos, or have it draft a text…' : 'Write to ' + (BOTS.filter(function (b) { return b[0] === CH.to; })[0] || [0, CH.to])[1] + '…') + '" aria-label="Message">' + esc(CH.prefill) + '</textarea><button class="btn gold" id="chGo" type="submit"' + (CH.busy ? ' disabled' : '') + '>Send</button></form><div id="chNote"></div></div>';
    CH.prefill = ''; var l = $('#chLog'); l.scrollTop = l.scrollHeight; var ta = $('#chIn'); ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chForm').requestSubmit(); } }); ta.addEventListener('input', function () { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; });
    $('#chForm').addEventListener('submit', function (e) { e.preventDefault(); chatSend(); }); if (!matchMedia('(max-width:900px)').matches) ta.focus();
  }
  function chNote(msg, kind) { var n = $('#chNote'); if (n) n.innerHTML = msg ? '<div class="note ' + (kind || '') + '">' + esc(msg) + '</div>' : ''; }
  function chatSend() {
    var ta = $('#chIn'), text = ta.value.trim(); if (!text || CH.busy) return;
    if (CH.to === 'talos') {
      var h = talosHist(); if (h.length && h[h.length - 1].role === 'user') h.push({ role: 'assistant', content: '(No reply was received for my previous message.)' }); h.push({ role: 'user', content: text }); talosSave(h); CH.busy = true; ta.value = ''; drawChat();
      var recent = h.slice(-16); while (recent.length && recent[0].role !== 'user') recent.shift();
      api('jarvis-agent-step', { method: 'POST', body: { messages: recent } }, 150000).then(function (d) {
        if (!d || !d.reply) throw new Error("Talos didn't send a reply. That action may not have happened. Check before you retry so nothing gets entered twice.");
        var h2 = talosHist(); h2.push({ role: 'assistant', content: cleanReply(d.reply) }); talosSave(h2);
      }).catch(function (e) { chNote(e.message, 'bad'); }).then(function () { CH.busy = false; if (cur === 'hermes' && CH.to === 'talos') { var keep = $('#chNote') ? $('#chNote').innerHTML : ''; drawChat(); if (keep) $('#chNote').innerHTML = keep; } });
      return;
    }
    if (text.length > 1000) return chNote('Messages are limited to 1000 characters.', 'warn');
    if (!CH.pending || CH.pending.to !== CH.to || CH.pending.text !== text) CH.pending = { to: CH.to, text: text, id: (window.crypto && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, '') : 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12) };
    CH.busy = true; $('#chGo').disabled = true; chNote('');
    api('bot-message', { method: 'POST', body: { to: CH.to, text: text, client_msg_id: CH.pending.id } }).then(function (d) { if (!d || !d.ok) throw new Error((d && d.error) || 'Message rejected.'); CH.pending = null; ta.value = ''; return api('bot-messages?limit=50&to=' + encodeURIComponent(CH.to)); })
      .then(function (r) { CH.msgs = (r.messages || []).slice().reverse(); CH.busy = false; drawChat(); schedulePoll(tokenSeq); toast('Queued. It is relayed on a schedule.', 'ok'); })
      .catch(function (e) { CH.busy = false; var g = $('#chGo'); if (g) g.disabled = false; chNote(e.message + ' Sending the same text again is safe.', 'bad'); });
  }
  function cleanReply(t) { var raw = String(t == null ? '' : t), s = raw.replace(/```[\s\S]*?```/g, '').split('\n').filter(function (l) { return !/^\s*(\{.*\}|\[\s*[\{"].*\])\s*,?\s*$/.test(l); }).join('\n').replace(/\n{3,}/g, '\n\n').trim(); return s || raw; }

  /* ---------------- palette ---------------- */
  var palSel = 0, palItems = [];
  function openPalette() { $('#palette').hidden = false; $('#palIn').value = ''; buildPal(''); $('#palIn').focus(); if (!CL) loadClients().then(function () { if (!$('#palette').hidden) buildPal($('#palIn').value); }).catch(function () {}); }
  function closePalette() { $('#palette').hidden = true; }
  function buildPal(q) {
    q = q.trim().toLowerCase(); var items = [];
    VIEWS.forEach(function (v) { if (!q || (v.name + ' ' + v.god + ' ' + v.sub).toLowerCase().indexOf(q) >= 0) items.push({ t: 'Go to ' + v.name, s: v.god, run: function () { go(v.id); } }); });
    if (q && CL) CL.filter(function (c) { return c.name.toLowerCase().indexOf(q) >= 0; }).slice(0, 6).forEach(function (c) { items.push({ t: c.name, s: 'Client', run: function () { go('clients'); setTimeout(function () { clientSheet(c.id); }, 400); } }); });
    if (!q || 'refresh reload'.indexOf(q) >= 0) items.push({ t: 'Refresh this view', s: 'Action', run: refresh });
    if (!q || 'lock seal sign out'.indexOf(q) >= 0) items.push({ t: 'Seal the gates (sign out)', s: 'Action', run: function () { showGate(''); } });
    if (q.length > 1) { items.push({ t: 'Ask Talos: “' + q + '”', s: 'Chat', run: function () { CH.to = 'talos'; CH.prefill = q; go('hermes'); } }); items.push({ t: 'Message Hermes: “' + q + '”', s: 'Chat', run: function () { CH.to = 'hermes'; CH.prefill = q; go('hermes'); } }); }
    palItems = items; palSel = 0; drawPal();
  }
  function drawPal() { $('#palList').innerHTML = palItems.map(function (x, i) { return '<button type="button" class="pal-it' + (i === palSel ? ' on' : '') + '" data-pi="' + i + '" role="option">' + esc(x.t) + '<small>' + esc(x.s) + '</small></button>'; }).join('') || '<div class="sub" style="padding:16px">Nothing matches.</div>'; }
  function runPal(i) { var it = palItems[i]; if (!it) return; closePalette(); it.run(); }

  /* ---------------- events ---------------- */
  var RENDER = { today: viewToday, decrees: viewDecrees, clients: viewClients, outreach: viewOutreach, oracle: viewOracle, hermes: viewHermes };
  function initEvents() {
    document.addEventListener('click', function (e) {
      var t = e.target.closest('button,a,[data-close]'); if (!t) return;
      if (t.hasAttribute('data-close')) { closeSheet(); closePalette(); return; }
      var d = t.dataset;
      if (d.go) { if (!$('#palette').hidden) closePalette(); if (!$('#sheet').hidden) closeSheet(); return go(d.go); }
      if (t.id === 'btnRefresh' || t.hasAttribute('data-refresh')) { CL = null; return refresh(); }
      if (t.id === 'btnPalette' || t.id === 'btnPalette2') return openPalette();
      if (t.id === 'btnLock') return showGate('');
      if (d.send) return sendFocusText(t);
      if (d.fdone) { var it = FOCUS.filter(function (x) { return String(x.id) === d.fdone; })[0]; return it && focusAct(t, DONE_ACT[it.actionType], it.id, 'Marked done.'); }
      if (d.fsnooze) { var it2 = FOCUS.filter(function (x) { return String(x.id) === d.fsnooze; })[0]; return it2 && focusAct(t, snoozeFor(it2.actionType), it2.id, 'Snoozed.'); }
      if (d.confAct) { var card = t.closest('[data-conf]'); $$('.btn', card).forEach(function (b) { b.disabled = true; }); return api('v2-resolve-confirmation', { method: 'POST', body: { confirmationId: d.id, action: d.confAct } }).then(function (r) { if (r && r.ok === false) throw new Error(r.error || 'not saved'); card.style.opacity = '.3'; toast('Recorded.', 'ok'); setTimeout(function () { if (cur === 'today') refreshQuiet(tokenSeq); }, 600); }).catch(function (er) { $$('.btn', card).forEach(function (b) { b.disabled = false; }); noteIn(card, 'Could not complete that: ' + er.message, 'bad'); }); }
      if (d.dtab) { DEC_TAB = d.dtab; return drawDecrees(); }
      if (d.rt) return rtAct(t); if (d.ro) return roAct(t); if (d.ra) return raAct(t); if (d.batch) return batchAct(t); if (d.item) return itemAct(t);
      if (d.expand) { EXPANDED[d.expand] = !EXPANDED[d.expand]; return drawDecrees(); }
      if (d.client) return clientSheet(d.client); if (d.askfor) { closeSheet(); CH.to = 'talos'; CH.prefill = 'Draft a text to ' + d.askfor + ': '; return go('hermes'); }
      if (d.clf) { CL_F = d.clf; return drawClients(); } if (d.plf) { PL_F = d.plf; return drawOutreach(); } if (d.lead) return leadSheet(d.lead);
      if (d.wk) { var weeks = WK.weeks || [], i = weeks.indexOf(WK.week_of); WK_WEEK = weeks[d.wk === 'older' ? i + 1 : i - 1] || WK_WEEK; return route(); }
      if (d.who) { CH.to = d.who; CH.msgs = []; return route(); }
      if (d.pi) return runPal(+d.pi);
    });
    document.addEventListener('change', function (e) { if (e.target.id === 'wkSel') { WK_WEEK = e.target.value; route(); } });
    window.addEventListener('hashchange', route);
    window.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if ($('#app').hidden) return; return $('#palette').hidden ? openPalette() : closePalette(); }
      if (e.key === 'Escape') { if (!$('#palette').hidden) closePalette(); else if (!$('#sheet').hidden) closeSheet(); return; }
      if (!$('#palette').hidden) { if (e.key === 'ArrowDown') { e.preventDefault(); palSel = Math.min(palItems.length - 1, palSel + 1); drawPal(); } else if (e.key === 'ArrowUp') { e.preventDefault(); palSel = Math.max(0, palSel - 1); drawPal(); } else if (e.key === 'Enter') { e.preventDefault(); runPal(palSel); } return; }
      var tag = (e.target.tagName || '').toLowerCase(); if (tag === 'input' || tag === 'textarea' || tag === 'select' || $('#app').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      var n = +e.key; if (n >= 1 && n <= 6) go(VIEWS[n - 1].id); else if (e.key === '/') { e.preventDefault(); openPalette(); }
    });
    $('#palIn').addEventListener('input', function (e) { buildPal(e.target.value); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !$('#app').hidden && (cur === 'today' || cur === 'decrees')) refreshQuiet(tokenSeq).catch(function () {}); });
    setInterval(function () { if (!document.hidden && !$('#app').hidden && cur === 'today') { var el = $('.sun .time b'); if (el) el.textContent = new Date().toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace(' ', ''); } }, 20000);
  }

  /* ---------------- boot ---------------- */
  initSky(); buildNav(); initGate(); initEvents();
  if (getKey()) openApp(); else showGate('');
})();
