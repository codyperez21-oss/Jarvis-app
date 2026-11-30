/* Talos voice for the "Tell Talos" sheet: push-to-talk in, optional spoken replies out.
   Browser-only (Web Speech API). No keys, no network calls of its own: a spoken message is
   typed into the chat box for you to review, and you press Send. Nothing is sent automatically,
   so every server-side safety gate applies exactly as it does for typed text. Hidden where
   speech is unsupported. */
(function () {
  'use strict';
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var synth = window.speechSynthesis;
  var row = document.getElementById('chatInputRow'), input = document.getElementById('chatInput');
  var sendBtn = document.getElementById('chatSend'), msgs = document.getElementById('chatMessages');
  if (!row || !input || !sendBtn || !msgs) return;

  var st = document.createElement('style');
  st.textContent =
    '.voice-btn,#chatMic{flex:0 0 auto;width:44px;min-height:44px;border-radius:8px;border:1px solid var(--border);background:var(--card-raised);color:var(--gray);display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}' +
    '.voice-btn svg,#chatMic svg{width:20px;height:20px}' +
    '.voice-btn.on{color:var(--gold);border-color:var(--gold)}' +
    '#chatMic.on{background:var(--gold);color:var(--black);border-color:var(--gold);animation:talosMic 1.1s ease-in-out infinite}' +
    '@keyframes talosMic{50%{opacity:.55}}' +
    '@media (prefers-reduced-motion:reduce){#chatMic.on{animation:none}}';
  document.head.appendChild(st);

  var speakOn = false;
  try { speakOn = localStorage.getItem('talosSpeakReplies') === '1'; } catch (e) {}

  /* ---------- speech out ---------- */
  function clean(t) {
    return String(t || '').replace(/https?:\/\/\S+/g, 'link').replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
  }
  function say(text) {
    if (!synth || !speakOn) return;
    var t = clean(text); if (!t) return;
    synth.cancel();
    var u = new SpeechSynthesisUtterance(t.slice(0, 600)); u.lang = 'en-US'; u.rate = 1.03;
    synth.speak(u);
  }
  function unlockSynth() { /* iOS/Safari only allow speech after a user gesture */
    if (!synth) return;
    try { var u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u); } catch (e) {}
  }
  if (synth) {
    var sp = document.createElement('button');
    sp.id = 'voiceSpeak'; sp.type = 'button'; sp.className = 'voice-btn';
    sp.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a9 9 0 0 1 0 12"/></svg>';
    function paint() { sp.classList.toggle('on', speakOn); sp.setAttribute('aria-pressed', speakOn); sp.setAttribute('aria-label', 'Read replies aloud: ' + (speakOn ? 'on' : 'off')); sp.title = 'Read replies aloud: ' + (speakOn ? 'on' : 'off'); }
    sp.addEventListener('click', function () {
      speakOn = !speakOn; paint();
      try { localStorage.setItem('talosSpeakReplies', speakOn ? '1' : '0'); } catch (e) {}
      if (speakOn) unlockSynth(); else synth.cancel();
    });
    paint();
    row.insertBefore(sp, sendBtn);
    /* speak only messages added after load (history restore happens before this script runs) */
    new MutationObserver(function (ms) {
      ms.forEach(function (m) { m.addedNodes.forEach(function (n) {
        if (n.nodeType === 1 && n.dataset && n.dataset.reply === '1') say(n.textContent);
      }); });
    }).observe(msgs, { childList: true });
  }

  /* ---------- speech in ---------- */
  if (!SR) return;
  var mic = document.createElement('button');
  mic.className = 'voice-btn'; mic.id = 'chatMic'; mic.type = 'button'; mic.setAttribute('aria-label', 'Speak to Talos'); mic.setAttribute('aria-pressed', 'false');
  mic.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  row.insertBefore(mic, sendBtn);

  var rec = null, listening = false, finalText = '', cancelled = false, base = '';
  function setUi(on) { listening = on; mic.classList.toggle('on', on); mic.setAttribute('aria-pressed', on); }
  function stop(cancel) { cancelled = !!cancel; if (rec) { try { rec.stop(); } catch (e) {} } }

  function start() {
    if (synth) synth.cancel();            /* never listen to our own voice */
    if (speakOn) unlockSynth();
    if (rec) { rec.onresult = rec.onerror = rec.onend = null; }   /* a late event from the old recognizer must not touch the UI */
    rec = new SR(); rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    finalText = ''; cancelled = false; base = input.value ? input.value.trim() + ' ' : '';
    rec.onresult = function (e) {
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      input.value = base + (finalText + interim).trim();
      input.dispatchEvent(new Event('input'));
    };
    rec.onerror = function (e) {
      cancelled = true;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') note('Microphone access is blocked for this site. Allow it in browser settings, then try again.');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') note('Voice input failed (' + e.error + '). You can still type.');
    };
    rec.onend = function () {
      setUi(false);
      var said = (finalText || '').trim();
      /* never auto-send: the agent can write and delete data, so a misheard phrase must be reviewable. Cody taps Send or presses Enter. */
      if (!cancelled && said) { input.value = base + said; input.dispatchEvent(new Event('input')); input.focus(); }
      else if (cancelled) { input.value = base.trim(); input.dispatchEvent(new Event('input')); }
    };
    try { rec.start(); setUi(true); } catch (e) { setUi(false); }
  }
  function note(t) { var d = document.createElement('div'); d.className = 'msg assistant'; d.textContent = t; msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight; }

  mic.addEventListener('click', function () {
    if (sendBtn.disabled && !listening) return;   /* a reply is still in flight */
    if (listening) stop(true); else start();      /* tapping again cancels: nothing is sent */
  });
  /* leaving the sheet or hiding the page stops mic and voice */
  document.addEventListener('visibilitychange', function () { if (document.hidden) { stop(true); if (synth) synth.cancel(); } });
  var sheet = document.getElementById('chatSheet');
  if (sheet) new MutationObserver(function () { if (!sheet.classList.contains('open')) { stop(true); if (synth) synth.cancel(); } }).observe(sheet, { attributes: true, attributeFilter: ['class'] });
})();
