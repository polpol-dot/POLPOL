/* 「으노은호의 어린이 신문」 문장별 클릭 낭독 (공용)
 * - 기사 본문의 문장(.story .s)을 누르면 그 문장 하나만 원어민 영어 음성(en-US 우선)으로 읽어 줍니다.
 * - 노란 핵심 단어(.kw)를 누르면 기존 단어 발음·뜻 팝업만 열리고 문장 낭독은 하지 않습니다.
 * - 같은 문장을 다시 누르면 정지하고, 다른 문장이나 기사 듣기를 누르면 새 낭독으로 전환합니다.
 * - 속도는 각 기사의 1.0x / 0.8x 버튼 상태를 따릅니다.
 * - 새 호에는 <script defer src="assets/kid-news/sentence-tts.js"></script> 한 줄만 연결하면 됩니다.
 *   (하이라이트·커서 CSS 와 상단 안내 칩도 이 스크립트가 자동으로 넣습니다.)
 */
(function () {
  "use strict";
  if (window.__kidNewsSentenceTTSLoaded) return;
  window.__kidNewsSentenceTTSLoaded = true;

  var synth = window.speechSynthesis || null;
  if (!synth || typeof window.SpeechSynthesisUtterance !== "function") return;

  /* ---------------- injected style ---------------- */
  function injectStyle() {
    if (document.getElementById("kid-sentence-tts-css")) return;
    var css = [
      "/* sentence-by-sentence reading (assets/kid-news/sentence-tts.js) */",
      ".s{ cursor:pointer; -webkit-tap-highlight-color:transparent; transition:background .18s ease, box-shadow .18s ease; }",
      ".s:focus-visible{ outline:2px solid #1f6fc5; outline-offset:2px; }",
      "@media (hover:hover){ .s:not(.is-reading):hover{ background:#eef5fc; } }",
      ".s:not(.is-reading):active{ background:#dcebfa; }",
      ".s.is-reading{ background:#d9ecff; box-shadow:0 0 0 2px #d9ecff; text-decoration:underline; text-decoration-color:#1f6fc5; text-decoration-thickness:2px; text-underline-offset:3px; -webkit-box-decoration-break:clone; box-decoration-break:clone; }",
      "@media print{",
      "  .s{ cursor:auto !important; transition:none !important; }",
      "  .s.is-reading{ background:transparent !important; box-shadow:none !important; text-decoration:none !important; }",
      "}"
    ].join("\n");
    var st = document.createElement("style");
    st.id = "kid-sentence-tts-css";
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------------- hint chip ---------------- */
  function injectTip() {
    var tips = document.querySelector(".tips");
    if (!tips || tips.querySelector(".tip-sent")) return;
    var tip = document.createElement("span");
    tip.className = "tip tip-sent";
    var dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = "#c8102e";
    dot.setAttribute("aria-hidden", "true");
    tip.appendChild(dot);
    tip.appendChild(document.createTextNode("문장을 누르면 그 문장만 읽어줘요"));
    tips.appendChild(tip);
  }

  /* ---------------- voice (same preference order as the article player) ---------------- */
  var voices = [];
  function refreshVoices() {
    try { voices = synth.getVoices() || []; } catch (e) { voices = []; }
  }
  refreshVoices();
  try {
    if (typeof synth.addEventListener === "function") {
      synth.addEventListener("voiceschanged", refreshVoices);
    } else {
      synth.onvoiceschanged = refreshVoices;
    }
  } catch (e) {}

  function pickVoice() {
    if (!voices.length) refreshVoices();
    var us = voices.filter(function (v) { return /^en[-_]US/i.test(v.lang); });
    var preferred = us.filter(function (v) {
      return /samantha|ava|allison|alex|google us english|aria|jenny|zira|natural/i.test(v.name);
    });
    if (preferred.length) return preferred[0];
    if (us.length) return us[0];
    var anyEn = voices.filter(function (v) { return /^en/i.test(v.lang); });
    return anyEn[0] || null;
  }

  function makeUtterance(text, rate) {
    var u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = rate || 1;
    u.pitch = 1.02;
    u.volume = 1;
    var v = pickVoice();
    if (v) { u.voice = v; }
    return u;
  }

  function rateFor(sent) {
    var sec = sent.closest ? sent.closest(".story") : null;
    var on = sec ? sec.querySelector('.listen .speed button.on[data-rate]') : null;
    var rate = on ? parseFloat(on.getAttribute("data-rate")) : 1;
    return (rate > 0) ? rate : 1;
  }

  function sentenceText(el) {
    return (el.textContent || "").replace(/\s+/g, " ").trim();
  }

  /* ---------------- single-sentence reading ---------------- */
  var single = { el: null, utter: null, active: false };
  var internalClick = false;

  function clearHighlight() {
    var lit = document.querySelectorAll(".s.is-reading");
    Array.prototype.forEach.call(lit, function (el) { el.classList.remove("is-reading"); });
  }

  function stopSingle(cancel) {
    var had = !!single.utter;
    var cur = single.el;
    single.active = false;
    single.el = null;
    single.utter = null;
    if (cur) cur.classList.remove("is-reading");
    else clearHighlight();
    if (cancel || had) {
      try { synth.cancel(); } catch (e) {}
    }
  }

  function speakSentence(el) {
    if (!el || !el.closest || !el.closest(".story")) return;
    var text = sentenceText(el);
    if (!text) return;

    // cut off whatever was playing: previous sentence, word popup, or article
    stopSingle(true);
    try { synth.cancel(); } catch (e) {}

    var rate = rateFor(el);
    var u = makeUtterance(text, rate);
    single.el = el;
    single.utter = u;
    single.active = true;
    el.classList.add("is-reading");

    var started = false;

    function isCurrent() {
      return single.active && single.el === el;
    }
    function finish() {
      if (!isCurrent()) return;
      single.active = false;
      single.el = null;
      single.utter = null;
      el.classList.remove("is-reading");
    }

    u.onstart = function () { if (isCurrent()) started = true; };
    u.onend = finish;
    u.onerror = function () { finish(); };

    try { synth.speak(u); } catch (e) { finish(); return; }

    // watchdog (same idea as the article player): Safari sometimes drops the first speak() after cancel()
    setTimeout(function () {
      if (!isCurrent() || started) return;
      var busy = false;
      try { busy = synth.speaking || synth.pending; } catch (e) { busy = false; }
      if (busy) return;
      var retryU = makeUtterance(text, rate);
      retryU.onstart = function () { if (isCurrent()) started = true; };
      retryU.onend = finish;
      retryU.onerror = function () { finish(); };
      single.utter = retryU;
      try { synth.speak(retryU); } catch (e) { finish(); }
    }, 420);
  }

  // Stop a running whole-article narration through its own stop button so the
  // article player's state (label, stop button, counter) is left consistent.
  function stopArticlePlayback() {
    var bars = document.querySelectorAll(".listen.playing");
    if (!bars.length) return;
    internalClick = true;
    try {
      Array.prototype.forEach.call(bars, function (bar) {
        var stop = bar.querySelector('[data-act="stop"]');
        if (stop && !stop.disabled) stop.click();
      });
    } finally {
      internalClick = false;
    }
  }

  function hasTextSelection() {
    try {
      var sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed) return false;
      return String(sel).trim().length > 0;
    } catch (e) {
      return false;
    }
  }

  function activateSentence(el) {
    if (single.active && single.el === el) {
      // tapping the sentence that is being read stops it
      stopSingle(true);
      return;
    }
    stopArticlePlayback();
    speakSentence(el);
  }

  /* ---------------- click wiring (capture phase: runs before the page's own handlers) ---------------- */
  document.addEventListener("click", function (ev) {
    if (internalClick) return;
    var t = ev.target;
    if (!t || !t.closest) return;

    // 1) yellow key word: only the word popup (page's own handler) — never read the sentence
    if (t.closest(".kw, .kw-item")) {
      if (single.active) stopSingle(true);
      return;
    }

    // 2) listen bar (기사 듣기 / 정지 / 1.0x·0.8x / 한글 번역)
    var listen = t.closest(".listen");
    if (listen) {
      if (!single.active) return;
      var rateBtn = t.closest("button[data-rate]");
      var curSec = single.el ? single.el.closest(".story") : null;
      if (rateBtn && curSec && listen.getAttribute("data-story") === curSec.id) {
        // speed changed while one sentence is being read: restart it at the new speed
        var curEl = single.el;
        stopSingle(true);
        setTimeout(function () {
          if (!single.active && document.body.contains(curEl)) speakSentence(curEl);
        }, 45);
      } else {
        stopSingle(true);
      }
      return;
    }

    // 3) a sentence in an article
    var sent = t.closest(".story .s");
    if (sent) {
      if (hasTextSelection()) return;
      activateSentence(sent);
      return;
    }

    // 4) any other click on the page stops a single-sentence reading
    if (single.active) stopSingle(true);
  }, true);

  /* ---------------- keyboard ---------------- */
  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Enter" && ev.key !== " " && ev.key !== "Spacebar") return;
    var t = ev.target;
    if (!t || !t.closest) return;
    if (t.closest(".kw, .kw-item")) {
      if (single.active) stopSingle(true);
      return;
    }
    if (t.classList && t.classList.contains("s") && t.closest(".story")) {
      ev.preventDefault();
      if (hasTextSelection()) return;
      activateSentence(t);
    }
  }, true);

  /* keep it quiet when the tab is hidden */
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && single.active) stopSingle(true);
  });
  window.addEventListener("pagehide", function () {
    if (single.active) stopSingle(true);
  });

  /* ---------------- init ---------------- */
  function init() {
    var sents = document.querySelectorAll(".story .s");
    if (!sents.length) return;
    injectStyle();
    injectTip();
    Array.prototype.forEach.call(sents, function (el) {
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0");
      if (!el.hasAttribute("role")) el.setAttribute("role", "button");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
