/* Talos chat client shared by the phone sheet (index.html) and the desktop command bar (desktop.html).
   Same endpoint, same X-Api-Key session value, same 150 s timeout, same history rules and the same
   localStorage keys, so both surfaces share one conversation on a browser profile.
   It never redirects: callers decide what to do when the session is missing or expired. */
(function () {
  'use strict';
  var CHAT_URL = 'https://affable-chachalaca.pikapod.net/webhook/jarvis-agent-step';
  var HK = 'jarvisConversationHistory', AK = 'jarvisConversationLastActivity';
  var KEEP = 40, SEND_TURNS = 16, TIMEOUT_MS = 150000, STALE_MS = 6 * 3600 * 1000;
  var MSG = {
    noreply: "Talos didn't send a reply. That action may not have happened. Check before you retry so nothing gets entered twice.",
    timeout: 'Talos took more than 2.5 minutes and I stopped waiting. It may still have finished. Check before you retry so nothing gets entered twice.',
    auth: 'Session expired. Sign in again.',
    nokey: 'Sign in to talk to Talos.'
  };

  function key() {
    try { return (window.TalosAuth && window.TalosAuth.key && window.TalosAuth.key()) || localStorage.getItem('talos_key') || ''; }
    catch (e) { return ''; }
  }
  function history() {
    var h = [];
    try {
      var s = localStorage.getItem(HK);
      if (s) h = JSON.parse(s);
      var last = Number(localStorage.getItem(AK) || 0);
      if (last && Date.now() - last > STALE_MS) { h = []; localStorage.removeItem(HK); }
    } catch (e) { h = []; }
    return Array.isArray(h) ? h : [];
  }
  function save(h) {
    try {
      if (h.length > KEEP) h = h.slice(-KEEP);
      localStorage.setItem(HK, JSON.stringify(h));
      localStorage.setItem(AK, String(Date.now()));
    } catch (e) {}
    return h;
  }
  function reset() { try { localStorage.removeItem(HK); } catch (e) {} }

  /* Plain language only: drop fenced code blocks and lines that are raw JSON. If nothing is left, keep the original. */
  function cleanReply(t) {
    var raw = String(t == null ? '' : t);
    var s = raw.replace(/```[\s\S]*?```/g, '')
      .split('\n').filter(function (l) { return !/^\s*(\{.*\}|\[\s*[\{"].*\])\s*,?\s*$/.test(l); }).join('\n')
      .replace(/\n{3,}/g, '\n\n').trim();
    return s || raw;
  }

  /* Resolves (never rejects) to { reply, data, error, message }.
     error: null | 'nokey' | 'auth' | 'timeout' | 'network' | 'noreply' */
  function send(text) {
    var k = key();
    if (!k) return Promise.resolve({ reply: '', data: {}, error: 'nokey', message: MSG.nokey });
    var h = history();
    if (h.length && h[h.length - 1].role === 'user') h.push({ role: 'assistant', content: '(No reply was received for my previous message.)' });
    h.push({ role: 'user', content: text });
    h = save(h);

    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, TIMEOUT_MS);
    var recent = h.slice(-SEND_TURNS);
    while (recent.length && recent[0].role !== 'user') recent.shift();

    return fetch(CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': k },
      body: JSON.stringify({ messages: recent }),
      signal: ctl.signal
    }).then(function (r) {
      return r.text().then(function (raw) {
        clearTimeout(timer);
        var data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch (e) { data = {}; }
        if (r.status === 401 || r.status === 403) return { reply: '', data: {}, error: 'auth', message: MSG.auth };
        if (!data.reply) return { reply: '', data: data, error: 'noreply', message: MSG.noreply };
        var h2 = history(); h2.push({ role: 'assistant', content: data.reply }); save(h2);
        return { reply: data.reply, data: data, error: null, message: '' };
      });
    }).catch(function (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') return { reply: '', data: {}, error: 'timeout', message: MSG.timeout };
      return { reply: '', data: {}, error: 'network', message: "Couldn't reach Talos: " + (err && err.message || 'network error') };
    });
  }

  window.TalosChat = { send: send, history: history, reset: reset, cleanReply: cleanReply, hasKey: function () { return !!key(); } };
})();
