/* Talos bot queue client (Phase 2). Cody writes to a bot, Talos stores it, Hermes relays it on a schedule and acks back.
   Asynchronous by design: minutes, not seconds. Sends only the stored session key in X-Api-Key, like the rest of the app.
   Never redirects: callers decide what to do when the session is missing or expired. */
(function () {
  'use strict';
  var BASE = 'https://affable-chachalaca.pikapod.net/webhook/';
  var BOTS = ['hermes', 'rvltn', 'chiron', 'pheme', 'endeavour', 'apollo', 'tyche', 'claude'];
  var LABEL = { hermes: 'Hermes', rvltn: 'RVLTN', chiron: 'Chiron', pheme: 'Pheme', endeavour: 'Endeavour', apollo: 'Apollo', tyche: 'Tyche', claude: 'Claude' };
  var WORD = { queued: 'Queued', relayed: 'Relayed', in_progress: 'Working', done: 'Done', failed: 'Failed', needs_cody: 'Needs you' };
  var SEEN = 'talosBotSeen', pending = null;

  function key() {
    try { return (window.TalosAuth && window.TalosAuth.key && window.TalosAuth.key()) || localStorage.getItem('talos_key') || ''; }
    catch (e) { return ''; }
  }
  function uuid() {
    try { return crypto.randomUUID().replace(/-/g, ''); }
    catch (e) { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12); }
  }
  function req(path, opts, ms) {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, ms || 20000);
    opts.signal = ctl.signal;
    return fetch(BASE + path, opts).then(function (r) {
      return r.text().then(function (raw) {
        clearTimeout(t);
        var d = {}; try { d = raw ? JSON.parse(raw) : {}; } catch (e) { d = {}; }
        return { status: r.status, data: d };
      });
    }).catch(function (err) {
      clearTimeout(t);
      return { status: 0, data: {}, err: err };
    });
  }
  function fail(code, message) { return { ok: false, error: code, message: message }; }

  /* Queue a message. Resolves (never rejects) to { ok, id, status, duplicate } or { ok:false, error, message }.
     The same to+text re-sent after a network failure reuses its client_msg_id, so a retry can't queue twice. */
  function post(to, text) {
    var k = key();
    if (!k) return Promise.resolve(fail('nokey', 'Sign in to message the bots.'));
    to = String(to || '').toLowerCase();
    if (BOTS.indexOf(to) < 0) return Promise.resolve(fail('badto', 'Unknown recipient.'));
    text = String(text || '').trim();
    if (!text) return Promise.resolve(fail('empty', 'Nothing to send.'));
    if (text.length > 1000) return Promise.resolve(fail('long', 'Messages to bots are limited to 1000 characters (this one is ' + text.length + ').'));
    if (!pending || pending.to !== to || pending.text !== text) pending = { to: to, text: text, id: uuid() };
    return req('bot-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': k },
      body: JSON.stringify({ to: to, text: text, client_msg_id: pending.id })
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) return fail('auth', 'Session expired. Sign in again.');
      if (r.status === 429) return fail('rate', (r.data && r.data.error) || 'Too many bot messages this hour.');
      if (r.status === 400) return fail('bad', (r.data && r.data.error) || 'Message rejected.');
      if (r.status !== 200 || !r.data || !r.data.ok) return fail('network', "Couldn't reach the queue. It may or may not have been saved; sending the same text again is safe.");
      pending = null;
      return { ok: true, id: r.data.id, status: r.data.status, duplicate: !!r.data.duplicate };
    });
  }

  /* Recent messages across bots, newest first: { ok, messages:[{id,to,text,status,reply,note,created_at,updated_at}] } */
  function list(to) {
    var k = key();
    if (!k) return Promise.resolve(fail('nokey', 'Sign in.'));
    var q = '?limit=50' + (to ? '&to=' + encodeURIComponent(to) : '');
    return req('bot-messages' + q, { method: 'GET', headers: { 'X-Api-Key': k } }).then(function (r) {
      if (r.status === 401 || r.status === 403) return fail('auth', 'Session expired. Sign in again.');
      if (r.status !== 200 || !r.data || !Array.isArray(r.data.messages)) return fail('network', 'Bot queue unreachable.');
      return { ok: true, messages: r.data.messages };
    });
  }

  /* Per-bot summary for the panel: latest status word and whether a reply is unread. Words and a dot only. */
  function seenMap() { try { return JSON.parse(localStorage.getItem(SEEN) || '{}') || {}; } catch (e) { return {}; } }
  function markSeen(bot, iso) { var s = seenMap(); s[bot] = iso || new Date().toISOString(); try { localStorage.setItem(SEEN, JSON.stringify(s)); } catch (e) {} }
  function summarize(messages) {
    var seen = seenMap(), out = {};
    (messages || []).slice().reverse().forEach(function (m) {            /* oldest to newest, so the last write wins */
      var b = m.to;
      out[b] = out[b] || { status: null, word: '', unread: false, count: 0 };
      out[b].status = m.status; out[b].word = WORD[m.status] || ''; out[b].count++;
      var done = m.status === 'done' || m.status === 'failed' || m.status === 'needs_cody';
      if (done && (m.reply || m.note) && (!seen[b] || m.updated_at > seen[b])) out[b].unread = true;
    });
    return out;
  }

  window.TalosBots = { BOTS: BOTS, label: function (b) { return LABEL[b] || b; }, word: function (s) { return WORD[s] || ''; },
    post: post, list: list, summarize: summarize, markSeen: markSeen, hasKey: function () { return !!key(); } };
})();
