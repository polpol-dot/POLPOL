/* 「으노은호의 어린이 신문」 발행 달력 팝업 (공용)
 * - 상단 툴바의 #kid-cal-btn 버튼에 연결됩니다.
 * - assets/kid-news/archive.json?t=<now> 를 읽어 발행 목록을 받아오고,
 *   실패(오프라인/파일 열기 등)하면 페이지에 내장된 #kid-news-archive JSON을 씁니다.
 * - 새 호가 나오면 archive.json에 한 줄만 추가하면 모든 호의 달력에 자동 반영됩니다.
 */
(function () {
  "use strict";
  if (window.__kidNewsCalendarLoaded) return;
  window.__kidNewsCalendarLoaded = true;

  var scriptEl = document.currentScript || (function () {
    var all = document.getElementsByTagName("script");
    for (var i = all.length - 1; i >= 0; i--) {
      if (/assets\/kid-news\/calendar\.js/.test(all[i].src)) return all[i];
    }
    return null;
  })();

  var ASSET_BASE = scriptEl
    ? scriptEl.src.replace(/calendar\.js(?:\?[^#]*)?$/, "")
    : document.baseURI.replace(/[^\/]*$/, "") + "assets/kid-news/";
  if (!/\/$/.test(ASSET_BASE)) ASSET_BASE += "/";
  var ROOT = ASSET_BASE.replace(/assets\/kid-news\/$/, "");
  if (!/\/$/.test(ROOT)) ROOT += "/";
  var MANIFEST_URL = ASSET_BASE + "archive.json";

  var WEEK_KR = ["일", "월", "화", "수", "목", "금", "토"];

  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function parseYMD(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d.getTime()) ? null : d;
  }
  function monthKeyOf(dateStr) {
    var d = parseYMD(dateStr);
    return d ? d.getFullYear() * 12 + d.getMonth() : 0;
  }
  function fmtKorDate(dateStr) {
    var d = parseYMD(dateStr);
    if (!d) return dateStr || "";
    return (d.getMonth() + 1) + "월 " + d.getDate() + "일 (" + WEEK_KR[d.getDay()] + ")";
  }
  function pageDate() {
    var m = /kid-chosun-(\d{4}-\d{2}-\d{2})\.html(?:$|[?#])/.exec(location.pathname);
    if (m) return m[1];
    return (document.body && document.body.getAttribute("data-kid-date")) || "";
  }

  var CURRENT = pageDate();

  /* ---------------- archive data ---------------- */
  function readEmbedded() {
    var el = document.getElementById("kid-news-archive");
    if (!el) return null;
    try { return JSON.parse(el.textContent || el.innerText || "null"); } catch (e) { return null; }
  }
  function normalize(raw) {
    var list = [];
    if (Array.isArray(raw)) list = raw;
    else if (raw && Array.isArray(raw.editions)) list = raw.editions;
    var out = [];
    list.forEach(function (e) {
      var date = typeof e === "string" ? e : (e && e.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return;
      out.push({
        date: date,
        file: (e && e.file) || ("kid-chosun-" + date + ".html"),
        title: (e && e.title) || "",
        headline: (e && e.headline) || ""
      });
    });
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var seen = {}, ded = [];
    out.forEach(function (e) { if (!seen[e.date]) { seen[e.date] = 1; ded.push(e); } });
    var lat = (raw && !Array.isArray(raw) && /^\d{4}-\d{2}-\d{2}$/.test(raw.latest || "")) ? raw.latest : "";
    if (!lat || !seen[lat]) lat = ded.length ? ded[ded.length - 1].date : "";
    return { latest: lat, editions: ded };
  }
  function mergeArchives(primary, fallback) {
    var pm = {}, merged = [];
    function add(list) {
      (list || []).forEach(function (e) {
        if (pm[e.date]) return;
        pm[e.date] = 1; merged.push(e);
      });
    }
    add(primary.editions);
    add(fallback.editions);
    merged.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var latest = primary.latest || fallback.latest || (merged.length ? merged[merged.length - 1].date : "");
    var known = merged.some(function (e) { return e.date === latest; });
    if (!known && merged.length) latest = merged[merged.length - 1].date;
    return { latest: latest, editions: merged };
  }

  var embedded = normalize(readEmbedded());
  var archive = embedded;
  var editions = [], byDate = {}, latest = "";

  function rebuildIndex() {
    byDate = {};
    editions = archive.editions.slice();
    editions.forEach(function (e) { byDate[e.date] = e; });
    if (CURRENT && !byDate[CURRENT]) {
      byDate[CURRENT] = { date: CURRENT, file: "kid-chosun-" + CURRENT + ".html", title: "", headline: "" };
    }
    latest = archive.latest || (editions.length ? editions[editions.length - 1].date : CURRENT);
    if (latest && !byDate[latest]) latest = editions.length ? editions[editions.length - 1].date : "";
  }
  rebuildIndex();

  /* ---------------- styles ---------------- */
  var CSS = [
    "body.kncal-lock{ overflow:hidden; }",
    ".kncal-btn{ white-space:nowrap; }",
    ".kncal-ico{ flex:0 0 auto; display:block; }",
    ".kncal-overlay{",
    "  position:fixed; inset:0; z-index:120;",
    "  display:flex; align-items:center; justify-content:center;",
    "  padding:16px max(12px, env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));",
    "  background:rgba(12,24,40,.56);",
    "  -webkit-backdrop-filter:blur(3px); backdrop-filter:blur(3px);",
    "  opacity:0; transition:opacity .18s ease;",
    "}",
    ".kncal-overlay[hidden]{ display:none !important; }",
    ".kncal-overlay.open{ opacity:1; }",
    ".kncal-card{",
    "  width:min(372px, 100%); max-height:calc(100vh - 32px); max-height:calc(100dvh - 32px); overflow:auto;",
    "  background:#fffdf8; color:#1b232e;",
    "  border:1px solid #d9d0bc; border-radius:20px;",
    "  box-shadow:0 24px 60px rgba(8,18,32,.38), 0 1px 0 rgba(255,255,255,.7) inset;",
    "  padding:14px 15px 15px;",
    "  font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif;",
    "  transform:translateY(10px) scale(.98); transition:transform .2s ease;",
    "  -webkit-tap-highlight-color:transparent;",
    "}",
    ".kncal-overlay.open .kncal-card{ transform:none; }",
    ".kncal-top{ display:flex; align-items:center; justify-content:space-between; gap:10px; }",
    ".kncal-kicker{",
    "  font-size:11px; font-weight:800; letter-spacing:.01em; color:#8a7a5c;",
    "  border-bottom:2px solid #c8102e; padding-bottom:3px;",
    "  font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif;",
    "}",
    ".kncal-close{",
    "  width:32px; height:32px; border-radius:50%; border:0; background:#f1ede2; color:#544e42;",
    "  font-size:14px; font-weight:900; line-height:1; cursor:pointer; flex:0 0 auto;",
    "  -webkit-tap-highlight-color:transparent;",
    "}",
    ".kncal-close:active{ transform:scale(.96); }",
    ".kncal-nav{ display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:10px; }",
    ".kncal-title{",
    "  font-family:'Noto Serif KR', 'Noto Serif', Georgia, serif; font-weight:900; font-size:21px;",
    "  letter-spacing:-.01em; color:#122c4a; line-height:1.2;",
    "}",
    ".kncal-arrow{",
    "  width:38px; height:38px; border-radius:50%; border:1px solid #d5cbb4; background:#fff; color:#122c4a;",
    "  font-size:22px; line-height:1; font-weight:700; cursor:pointer; padding:0 0 2px;",
    "  display:inline-flex; align-items:center; justify-content:center;",
    "  -webkit-tap-highlight-color:transparent;",
    "}",
    ".kncal-arrow:disabled{ opacity:.28; cursor:default; }",
    ".kncal-arrow:not(:disabled):active{ transform:scale(.95); background:#f4efe2; }",
    ".kncal-week{",
    "  display:grid; grid-template-columns:repeat(7, 1fr); gap:4px;",
    "  margin-top:10px; padding-bottom:6px; border-bottom:1px solid #e4dcc9;",
    "}",
    ".kncal-week span{ text-align:center; font-size:11px; font-weight:800; color:#7b7568; letter-spacing:.04em; }",
    ".kncal-week .sun{ color:#c8102e; }",
    ".kncal-week .sat{ color:#2a5d9f; }",
    ".kncal-grid{ display:grid; grid-template-columns:repeat(7, 1fr); gap:4px; margin-top:8px; }",
    ".kncal-day{",
    "  position:relative; height:44px; border-radius:12px; border:1px solid transparent; background:transparent;",
    "  display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px;",
    "  font-family:inherit; font-size:14.5px; font-weight:800; color:#1b232e; padding:0; cursor:pointer;",
    "  -webkit-tap-highlight-color:transparent;",
    "}",
    ".kncal-day .kncal-num{ line-height:1; }",
    ".kncal-day .kncal-dot{ width:5px; height:5px; border-radius:50%; background:#c8102e; opacity:0; }",
    ".kncal-day.is-pub{ background:#fff; border-color:#bfd0e4; color:#122c4a; box-shadow:0 1px 0 rgba(18,44,74,.06); }",
    ".kncal-day.is-pub .kncal-dot{ opacity:1; }",
    ".kncal-day.is-pub:active{ transform:scale(.95); background:#e9f0f8; }",
    ".kncal-day.is-disabled{ color:#c3bcad; font-weight:600; cursor:default; }",
    ".kncal-day.is-today:not(.is-current){ box-shadow:0 0 0 2px #e6bd4b inset; }",
    ".kncal-day.is-current{ background:#c8102e; border-color:#c8102e; color:#fff; box-shadow:0 5px 14px rgba(200,16,46,.32); }",
    ".kncal-day.is-current .kncal-dot{ background:#fff; }",
    ".kncal-day:focus-visible, .kncal-arrow:focus-visible, .kncal-close:focus-visible, .kncal-latest:focus-visible{ outline:2px solid #2a5d9f; outline-offset:2px; }",
    ".kncal-empty{ height:44px; }",
    ".kncal-issue{",
    "  margin-top:11px; padding:9px 11px; border:1px dashed #d8cdb2; border-radius:11px; background:#faf5e8;",
    "  font-size:12px; line-height:1.55; color:#4c4638;",
    "}",
    ".kncal-issue:empty{ display:none; }",
    ".kncal-issue b{ display:block; font-size:11px; font-weight:800; color:#122c4a; letter-spacing:.01em; margin-bottom:2px; }",
    ".kncal-issue .kncal-issue-t{ display:block; font-weight:600; color:#3a362d; word-break:keep-all; }",
    ".kncal-issue .kncal-pill{ display:inline-block; margin-left:5px; padding:1px 6px; border-radius:999px; background:#122c4a; color:#fff; font-size:9.5px; font-weight:800; vertical-align:1px; }",
    ".kncal-hint{ margin-top:9px; text-align:center; font-size:11.5px; color:#7b7568; line-height:1.45; }",
    ".kncal-latest{",
    "  display:flex; align-items:center; justify-content:center; gap:6px; margin-top:10px; height:42px; border-radius:11px;",
    "  background:#122c4a; color:#fff; text-decoration:none; font-size:13px; font-weight:800; letter-spacing:.01em;",
    "  -webkit-tap-highlight-color:transparent;",
    "}",
    ".kncal-latest[hidden]{ display:none !important; }",
    ".kncal-latest:active{ transform:scale(.985); }",
    "@media (max-width:400px){",
    "  .kncal-card{ padding:13px 12px 13px; }",
    "  .kncal-day, .kncal-empty{ height:42px; }",
    "}",
    "@media (prefers-reduced-motion: reduce){",
    "  .kncal-overlay, .kncal-card{ transition:none; }",
    "  .kncal-card{ transform:none; }",
    "}",
    "@media print{",
    "  .kncal-btn, .kncal-overlay{ display:none !important; }",
    "}"
  ].join("\n");

  function injectStyles() {
    if (document.getElementById("kncal-style")) return;
    var st = document.createElement("style");
    st.id = "kncal-style";
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------------- modal DOM ---------------- */
  var calBtn, overlay, card, closeBtn, titleEl, prevBtn, nextBtn, gridEl, issueEl, latestLink;
  var state = { viewYear: 0, viewMonth: 0 };
  var lastFocus = null;

  function buildModal() {
    overlay = document.createElement("div");
    overlay.className = "kncal-overlay";
    overlay.id = "kncal-overlay";
    overlay.hidden = true;
    overlay.innerHTML = [
      '<div class="kncal-card" id="kncal-modal" role="dialog" aria-modal="true" aria-labelledby="kncal-title" aria-describedby="kncal-hint">',
      '  <div class="kncal-top">',
      '    <span class="kncal-kicker">으노은호의 어린이 신문 · 발행 달력</span>',
      '    <button type="button" class="kncal-close" id="kncal-close" aria-label="달력 닫기">✕</button>',
      '  </div>',
      '  <div class="kncal-nav">',
      '    <button type="button" class="kncal-arrow" id="kncal-prev" aria-label="이전 달">‹</button>',
      '    <div class="kncal-title" id="kncal-title">2026년 12월</div>',
      '    <button type="button" class="kncal-arrow" id="kncal-next" aria-label="다음 달">›</button>',
      '  </div>',
      '  <div class="kncal-week" aria-hidden="true">',
      '    <span class="sun">일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="sat">토</span>',
      '  </div>',
      '  <div class="kncal-grid" id="kncal-grid" role="group" aria-labelledby="kncal-title"></div>',
      '  <div class="kncal-issue" id="kncal-issue"></div>',
      '  <div class="kncal-hint" id="kncal-hint">발행된 날짜를 누르면 그날 신문으로 이동해요</div>',
      '  <a class="kncal-latest" id="kncal-latest" href="#" hidden>최신 호 보기</a>',
      '</div>'
    ].join("\n");
    document.body.appendChild(overlay);
    card = document.getElementById("kncal-modal");
    closeBtn = document.getElementById("kncal-close");
    titleEl = document.getElementById("kncal-title");
    prevBtn = document.getElementById("kncal-prev");
    nextBtn = document.getElementById("kncal-next");
    gridEl = document.getElementById("kncal-grid");
    issueEl = document.getElementById("kncal-issue");
    latestLink = document.getElementById("kncal-latest");
  }

  /* ---------------- rendering ---------------- */
  function renderIssue() {
    while (issueEl.firstChild) issueEl.removeChild(issueEl.firstChild);
    var ed = byDate[CURRENT];
    var head = document.createElement("b");
    var label = (ed ? "지금 보는 신문 · " : "오늘의 신문 · ") + fmtKorDate(ed ? CURRENT : latest);
    head.appendChild(document.createTextNode(label));
    if (ed && CURRENT === latest) {
      var pill = document.createElement("span");
      pill.className = "kncal-pill";
      pill.textContent = "최신 호";
      head.appendChild(pill);
    }
    issueEl.appendChild(head);
    if (ed && ed.title) {
      var t = document.createElement("span");
      t.className = "kncal-issue-t";
      t.textContent = ed.title;
      issueEl.appendChild(t);
    }
  }

  function refreshLatestLink() {
    var target = byDate[latest];
    if (target && latest && latest !== CURRENT) {
      latestLink.href = ROOT + target.file;
      latestLink.textContent = "최신 호 보기 · " + fmtKorDate(latest) + " →";
      latestLink.hidden = false;
    } else if (target && !CURRENT) {
      latestLink.href = ROOT + target.file;
      latestLink.textContent = "최신 호 보기 · " + fmtKorDate(latest) + " →";
      latestLink.hidden = false;
    } else {
      latestLink.hidden = true;
      latestLink.removeAttribute("href");
    }
  }

  function renderMonth() {
    var y = state.viewYear, m = state.viewMonth;
    titleEl.textContent = y + "년 " + (m + 1) + "월";

    var minKey = Infinity, maxKey = -Infinity;
    Object.keys(byDate).forEach(function (k) {
      var key = monthKeyOf(k);
      if (key < minKey) minKey = key;
      if (key > maxKey) maxKey = key;
    });
    if (minKey === Infinity) { minKey = y * 12 + m; maxKey = minKey; }
    var here = y * 12 + m;
    prevBtn.disabled = here <= minKey;
    nextBtn.disabled = here >= maxKey;

    while (gridEl.firstChild) gridEl.removeChild(gridEl.firstChild);
    var firstDay = new Date(y, m, 1).getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    for (var i = 0; i < firstDay; i++) {
      var blank = document.createElement("span");
      blank.className = "kncal-empty";
      blank.setAttribute("aria-hidden", "true");
      gridEl.appendChild(blank);
    }
    var today = ymd(new Date());
    for (var d = 1; d <= daysInMonth; d++) {
      var ds = y + "-" + pad2(m + 1) + "-" + pad2(d);
      var ed = byDate[ds];
      var isCur = (ds === CURRENT);
      var wd = WEEK_KR[new Date(y, m, d).getDay()];
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "kncal-day";
      btn.setAttribute("data-date", ds);
      var num = document.createElement("span");
      num.className = "kncal-num";
      num.textContent = String(d);
      btn.appendChild(num);
      var dot = document.createElement("span");
      dot.className = "kncal-dot";
      dot.setAttribute("aria-hidden", "true");
      btn.appendChild(dot);
      var label = (m + 1) + "월 " + d + "일 " + wd + "요일";
      if (isCur) {
        btn.classList.add("is-pub", "is-current");
        btn.setAttribute("aria-current", "date");
        label += ", 지금 보는 신문";
      } else if (ed) {
        btn.classList.add("is-pub");
        label += ", 발행된 신문";
      } else {
        btn.classList.add("is-disabled");
        btn.disabled = true;
        label += ", 발행된 신문 없음";
      }
      if (ds === today) btn.classList.add("is-today");
      btn.setAttribute("aria-label", label);
      gridEl.appendChild(btn);
    }
    renderIssue();
    refreshLatestLink();
  }

  /* ---------------- open / close ---------------- */
  var isOpen = false;

  function openModal() {
    if (isOpen) return;
    isOpen = true;
    var anchor = parseYMD(CURRENT) || parseYMD(latest) || new Date();
    state.viewYear = anchor.getFullYear();
    state.viewMonth = anchor.getMonth();
    // close the word popup if it is showing so the two never stack
    var wp = document.getElementById("pop");
    if (wp && wp.classList.contains("show")) {
      wp.classList.remove("show");
      wp.setAttribute("aria-hidden", "true");
    }
    renderMonth();
    overlay.hidden = false;
    // force a frame so the opening transition plays
    void overlay.offsetWidth;
    overlay.classList.add("open");
    document.body.classList.add("kncal-lock");
    if (calBtn) calBtn.setAttribute("aria-expanded", "true");
    lastFocus = document.activeElement;
    document.addEventListener("keydown", onKeydown, true);
    setTimeout(function () { if (closeBtn) { try { closeBtn.focus(); } catch (e) {} } }, 40);
  }

  function closeModal() {
    if (!isOpen) return;
    isOpen = false;
    overlay.classList.remove("open");
    document.body.classList.remove("kncal-lock");
    if (calBtn) calBtn.setAttribute("aria-expanded", "false");
    document.removeEventListener("keydown", onKeydown, true);
    setTimeout(function () { if (!isOpen) overlay.hidden = true; }, 190);
    var back = lastFocus && document.contains(lastFocus) ? lastFocus : calBtn;
    if (back && back.focus) { try { back.focus(); } catch (e) {} }
    lastFocus = null;
  }

  function shiftMonth(delta) {
    var d = new Date(state.viewYear, state.viewMonth + delta, 1);
    state.viewYear = d.getFullYear();
    state.viewMonth = d.getMonth();
    renderMonth();
  }

  function goTo(ds) {
    if (!ds) return;
    if (ds === CURRENT) { closeModal(); return; }
    var ed = byDate[ds];
    if (!ed) return;
    window.location.href = ROOT + ed.file;
  }

  function onKeydown(ev) {
    if (!isOpen) return;
    var key = ev.key;
    if (key === "Escape" || key === "Esc") {
      ev.preventDefault();
      ev.stopPropagation();
      closeModal();
      return;
    }
    if (key === "Tab") {
      var nodes = card.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])');
      var list = Array.prototype.filter.call(nodes, function (el) { return el.offsetParent !== null; });
      if (!list.length) return;
      var first = list[0], last = list[list.length - 1];
      if (ev.shiftKey && (document.activeElement === first || !card.contains(document.activeElement))) {
        ev.preventDefault(); last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault(); first.focus();
      }
    }
  }

  function bind() {
    calBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      if (isOpen) closeModal(); else openModal();
    });
    closeBtn.addEventListener("click", function (ev) { ev.preventDefault(); closeModal(); });
    overlay.addEventListener("click", function (ev) { if (ev.target === overlay) closeModal(); });
    prevBtn.addEventListener("click", function () { if (!prevBtn.disabled) shiftMonth(-1); });
    nextBtn.addEventListener("click", function () { if (!nextBtn.disabled) shiftMonth(1); });
    gridEl.addEventListener("click", function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest("button.kncal-day") : null;
      if (!b || b.disabled) return;
      goTo(b.getAttribute("data-date"));
    });
  }

  /* ---------------- manifest ---------------- */
  function loadManifest() {
    if (!window.fetch || !window.JSON) return;
    var url = MANIFEST_URL + "?t=" + Date.now();
    fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function (data) {
      var fetched = normalize(data);
      if (!fetched.editions.length) return;
      archive = mergeArchives(fetched, embedded);
      rebuildIndex();
      if (isOpen) renderMonth();
    }).catch(function () {
      /* offline or file:// — the embedded #kid-news-archive list stays in use */
    });
  }

  function boot() {
    calBtn = document.getElementById("kid-cal-btn") || document.querySelector(".kncal-btn");
    if (!calBtn) return;
    injectStyles();
    buildModal();
    bind();
    loadManifest();
  }

  window.KidNewsCalendar = { open: openModal, close: closeModal };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
