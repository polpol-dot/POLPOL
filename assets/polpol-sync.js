/* ==========================================================================
   POLPOL 학습 기록 자동 동기화 (아이패드 · 아이폰 등 기기 사이)
   - 외부 Firebase SDK 없이 Realtime Database REST API + fetch 만 사용한다.
   - 화면은 localStorage 값을 먼저 그대로 보여 주고, 원격 값을 받아 책/항목 단위로 합친다.
     * 같은 항목은 updatedAt(또는 at/날짜)이 더 최신인 쪽을 채택한다.
     * 한쪽에만 있는 책/기록은 무조건 보존한다.
     * 명시적으로 지운 기록(리셋 버튼, 완료 체크 해제)은 tombstone(삭제 표시)으로 남겨
       다른 기기에서도 지워지게 하고, 빈 기기가 원격 기록을 지우는 일은 없다.
   - localStorage.setItem / removeItem 을 감싸서, 바뀐 동기화 키를 짧은 디바운스 뒤
     원격과 다시 합친 후 올린다.
   - 합친 결과가 로컬과 달라지면 window 에 'polpol-sync-updated' CustomEvent 를 보낸다.
     (detail: { keys: [...] })
   - 화면 오른쪽 아래에 작은 ☁️ 상태 배지(동기화 중… / 동기화됨 / 오프라인)를 띄우고,
     누르면 수동으로 다시 동기화한다.
   ========================================================================== */
(function () {
  "use strict";
  if (window.__polpolSyncLoaded) { return; }
  window.__polpolSyncLoaded = true;

  var DB = "https://polpol-quiz-default-rtdb.asia-southeast1.firebasedatabase.app";
  var BASE = DB + "/polpol-sync";

  var SYNC_KEYS = [
    "mth_quiz_scores_v1",
    "mth_quiz_state_v1",
    "samgukji_quiz_scores_v1",
    "samgukji_quiz_state_v1",
    "history_quiz_scores_v1",
    "history_quiz_state_v1",
    "polpol_korean_books_done_v1",
    "polpol_korean_quiz_last_v1",
    "geronimo_quiz_scores_v1",
    "geronimo_quiz_state_v1",
    "dm_quiz_scores_v1",
    "dm_quiz_state_v1"
  ];
  var KEY_SET = {};
  for (var i = 0; i < SYNC_KEYS.length; i++) { KEY_SET[SYNC_KEYS[i]] = true; }
  function isSyncKey(k) { return Object.prototype.hasOwnProperty.call(KEY_SET, k); }

  var ls = null;
  try { ls = window.localStorage; } catch (e) { ls = null; }
  var proto = (window.Storage && window.Storage.prototype) || null;
  if (!ls || !proto || typeof proto.getItem !== "function" || typeof proto.setItem !== "function" || typeof proto.removeItem !== "function") {
    return;
  }
  var origGetItem = proto.getItem;
  var origSetItem = proto.setItem;
  var origRemoveItem = proto.removeItem;

  function rawGet(k) { try { return origGetItem.call(ls, k); } catch (e) { return null; } }
  function rawSet(k, v) { try { origSetItem.call(ls, k, v); return true; } catch (e) { return false; } }
  function rawRemove(k) { try { origRemoveItem.call(ls, k); } catch (e) {} }

  function parseJson(raw) {
    if (raw === null || raw === undefined) { return null; }
    try { var v = JSON.parse(raw); return (v && typeof v === "object") ? v : null; } catch (e) { return null; }
  }
  function canon(v) {
    if (v === null || v === undefined) { return "null"; }
    if (typeof v !== "object") { return JSON.stringify(v); }
    if (Array.isArray(v)) { return "[" + v.map(canon).join(",") + "]"; }
    var keys = Object.keys(v).sort();
    return "{" + keys.map(function (k) { return JSON.stringify(k) + ":" + canon(v[k]); }).join(",") + "}";
  }
  function eq(a, b) { return canon(a) === canon(b); }

  /* ---------- 구조 판별: {books:{...}}, {parts:{...}}, 또는 평면 맵 ---------- */
  function containerField(v) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if (v.books && typeof v.books === "object" && !Array.isArray(v.books)) { return "books"; }
      if (v.parts && typeof v.parts === "object" && !Array.isArray(v.parts)) { return "parts"; }
    }
    return null;
  }
  function idsOf(v) {
    if (!v || typeof v !== "object") { return []; }
    var f = containerField(v);
    var map = f ? v[f] : v;
    if (!map || typeof map !== "object" || Array.isArray(map)) { return []; }
    return Object.keys(map);
  }
  function itemTime(v) {
    if (v === null || v === undefined) { return -1; }
    if (typeof v === "number") { return isFinite(v) ? v : 0; }
    if (typeof v === "string") {
      var s = v;
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { s = s + "T00:00:00+09:00"; }
      else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(s)) { s = s.replace(" ", "T") + ":00+09:00"; }
      else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}$/.test(s)) { s = s.replace(" ", "T") + "+09:00"; }
      var t = Date.parse(s);
      return isFinite(t) ? t : 0;
    }
    if (typeof v === "object") {
      if (typeof v.updatedAt === "string") { var u = Date.parse(v.updatedAt); if (isFinite(u)) { return u; } }
      if (typeof v.at === "string") { var a = Date.parse(v.at); if (isFinite(a)) { return a; } }
      var best = 0;
      for (var k in v) {
        if (Object.prototype.hasOwnProperty.call(v, k)) {
          var ct = itemTime(v[k]);
          if (ct > best) { best = ct; }
        }
      }
      return best;
    }
    return 0;
  }

  function mergeMaps(lmap, rmap, tombs) {
    var out = {}, ids = {}, k;
    if (lmap) { for (k in lmap) { if (Object.prototype.hasOwnProperty.call(lmap, k)) { ids[k] = 1; } } }
    if (rmap) { for (k in rmap) { if (Object.prototype.hasOwnProperty.call(rmap, k)) { ids[k] = 1; } } }
    for (k in ids) {
      if (!Object.prototype.hasOwnProperty.call(ids, k)) { continue; }
      var hasL = !!(lmap && Object.prototype.hasOwnProperty.call(lmap, k));
      var hasR = !!(rmap && Object.prototype.hasOwnProperty.call(rmap, k));
      var l = hasL ? lmap[k] : undefined;
      var r = hasR ? rmap[k] : undefined;
      var pick;
      if (!hasL) { pick = r; }
      else if (!hasR) { pick = l; }
      else {
        var lt = itemTime(l), rt = itemTime(r);
        pick = (rt > lt) ? r : l;
      }
      if (pick === undefined || pick === null) { continue; }
      var tomb = (tombs && Object.prototype.hasOwnProperty.call(tombs, k)) ? Number(tombs[k]) : 0;
      if (tomb && tomb > itemTime(pick)) { continue; } /* 명시적 삭제가 더 최신이면 지운다 */
      out[k] = pick;
    }
    return out;
  }

  function mergeValue(key, local, remote, tombs) {
    if (local === undefined) { local = null; }
    if (remote === undefined) { remote = null; }
    var lf = containerField(local), rf = containerField(remote);
    if (lf || rf) {
      var field = lf || rf;
      var lmap = (local && local[field]) || {};
      var rmap = (remote && remote[field]) || {};
      var base = (local && typeof local === "object") ? local : ((remote && typeof remote === "object") ? remote : {});
      var out = {};
      for (var k in base) { if (k !== field && Object.prototype.hasOwnProperty.call(base, k)) { out[k] = base[k]; } }
      out[field] = mergeMaps(lmap, rmap, tombs);
      return out;
    }
    if (local === null && remote === null) { return null; }
    if ((local === null || (typeof local === "object" && !Array.isArray(local))) &&
        (remote === null || (typeof remote === "object" && !Array.isArray(remote)))) {
      var m = mergeMaps(local || {}, remote || {}, tombs);
      if (local === null && !Object.keys(m).length) { return null; }
      return m;
    }
    if (local === null) { return remote; }
    if (remote === null) { return local; }
    return (itemTime(remote) > itemTime(local)) ? remote : local;
  }

  /* ---------- 원격 인코딩: JSON 문자열로 저장(빈 배열·null 값이 사라지지 않게) ---------- */
  function decodeRemote(v) {
    if (v === null || v === undefined) { return null; }
    if (typeof v === "string") { try { var p = JSON.parse(v); return (p && typeof p === "object") ? p : null; } catch (e) { return null; } }
    if (typeof v === "object") { return v; }
    return null;
  }
  function decodeTomb(v) {
    var o = decodeRemote(v);
    var out = {};
    if (o && typeof o === "object") {
      for (var k in o) {
        if (Object.prototype.hasOwnProperty.call(o, k)) {
          var n = Number(o[k]);
          if (isFinite(n) && n > 0) { out[k] = n; }
        }
      }
    }
    return out;
  }

  var shadow = {};      /* 마지막으로 알고 있는 로컬 값(파싱) */
  var pendingTomb = {}; /* key -> { id: 삭제시각(ms) } */
  for (var si = 0; si < SYNC_KEYS.length; si++) { shadow[SYNC_KEYS[si]] = parseJson(rawGet(SYNC_KEYS[si])); }

  function noteDeletions(key, before, after) {
    var a = idsOf(before);
    if (!a.length) { return false; }
    var b = idsOf(after);
    var bset = {};
    for (var i = 0; i < b.length; i++) { bset[b[i]] = true; }
    var now = Date.now(), changed = false;
    for (var j = 0; j < a.length; j++) {
      if (!bset[a[j]]) {
        pendingTomb[key] = pendingTomb[key] || {};
        pendingTomb[key][a[j]] = now;
        changed = true;
      }
    }
    return changed;
  }

  var timers = {};
  function schedule(key) {
    if (timers[key]) { clearTimeout(timers[key]); }
    timers[key] = setTimeout(function () { timers[key] = null; runSync(); }, 300);
  }
  function onLocalSet(key, raw) {
    var before = shadow[key] || null;
    var after = parseJson(raw);
    shadow[key] = after;
    noteDeletions(key, before, after);
    schedule(key);
  }
  function onLocalRemove(key) {
    var before = shadow[key] || null;
    noteDeletions(key, before, null);
    shadow[key] = null;
    schedule(key);
  }

  proto.setItem = function (k, v) {
    origSetItem.call(this, k, v);
    try {
      if (this === ls && isSyncKey(k)) { onLocalSet(k, String(v)); }
    } catch (e) {}
  };
  proto.removeItem = function (k) {
    origRemoveItem.call(this, k);
    try {
      if (this === ls && isSyncKey(k)) { onLocalRemove(k); }
    } catch (e) {}
  };

  /* ---------- 상태 배지 ---------- */
  var badge = null;
  var lastSyncAt = "";
  function ensureBadge() {
    if (badge || !document || !document.body) { return; }
    if (document.getElementById("polpol-sync-badge")) { badge = document.getElementById("polpol-sync-badge"); return; }
    try {
      var st = document.createElement("style");
      st.id = "polpol-sync-style";
      st.textContent = "#polpol-sync-badge{position:fixed; right:10px; bottom:calc(84px + env(safe-area-inset-bottom)); z-index:58; display:inline-flex; align-items:center; gap:4px; max-width:calc(100vw - 20px); padding:4px 9px; border-radius:99px; font:800 10.5px/1.3 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard',sans-serif; letter-spacing:-.01em; color:#e9f3ee; background:rgba(20,32,28,.78); border:1px solid rgba(255,255,255,.18); box-shadow:0 4px 12px rgba(0,0,0,.18); cursor:pointer; -webkit-tap-highlight-color:transparent; user-select:none; opacity:.94;} #polpol-sync-badge[data-state='syncing']{color:#ffe6b0;} #polpol-sync-badge[data-state='offline']{color:#ffd0c2;} #polpol-sync-badge:active{transform:scale(.97);} @media print{#polpol-sync-badge{display:none;}}";
      (document.head || document.documentElement).appendChild(st);
      badge = document.createElement("button");
      badge.type = "button";
      badge.id = "polpol-sync-badge";
      badge.setAttribute("aria-live", "polite");
      badge.setAttribute("title", "탭하면 지금 동기화");
      badge.addEventListener("click", function () { runSync(true); });
      document.body.appendChild(badge);
    } catch (e) { badge = null; }
  }
  function setStatus(state) {
    ensureBadge();
    if (!badge) { return; }
    badge.setAttribute("data-state", state);
    if (state === "syncing") { badge.textContent = "☁️ 동기화 중…"; }
    else if (state === "synced") { badge.textContent = "☁️ 동기화됨"; }
    else { badge.textContent = "☁️ 오프라인"; }
    var tip = "탭하면 지금 동기화";
    if (state === "synced" && lastSyncAt) { tip += " · 마지막 " + lastSyncAt; }
    if (state === "offline") { tip = "인터넷에 연결되면 자동으로 다시 맞춰요 · 탭해서 재시도"; }
    badge.setAttribute("title", tip);
  }

  function fetchJson(url, opts) {
    return new Promise(function (resolve, reject) {
      var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
      var timer = null;
      var o = opts || {};
      if (ctrl) {
        o.signal = ctrl.signal;
        timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 8000);
      }
      o.cache = "no-store";
      fetch(url, o).then(function (r) {
        if (timer) { clearTimeout(timer); }
        if (!r.ok) { throw new Error("http " + r.status); }
        return r.text();
      }).then(function (t) {
        try { resolve(t ? JSON.parse(t) : null); } catch (e) { reject(e); }
      }, function (e) {
        if (timer) { clearTimeout(timer); }
        reject(e);
      });
    });
  }

  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function stampNow() {
    var d = new Date();
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }
  function dispatchUpdated(keys) {
    try {
      window.dispatchEvent(new CustomEvent("polpol-sync-updated", { detail: { keys: keys } }));
    } catch (e) {
      try {
        var ev = document.createEvent("CustomEvent");
        ev.initCustomEvent("polpol-sync-updated", false, false, { keys: keys });
        window.dispatchEvent(ev);
      } catch (e2) {}
    }
  }

  var inFlight = false, again = false;

  function runSync(manual) {
    ensureBadge();
    if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) {
      setStatus("offline");
      return Promise.resolve(false);
    }
    if (inFlight) { again = true; return Promise.resolve(false); }
    inFlight = true;
    setStatus("syncing");
    var localChanged = [];
    var sentPend = {};

    return fetchJson(BASE + ".json", { method: "GET" }).then(function (remoteRoot) {
      var rKeys = (remoteRoot && remoteRoot.keys) || {};
      var rTomb = (remoteRoot && remoteRoot.tomb) || {};
      var patchKeys = {}, patchTomb = {};
      var needPatch = false;

      for (var i = 0; i < SYNC_KEYS.length; i++) {
        var key = SYNC_KEYS[i];
        var local = parseJson(rawGet(key));
        var remote = decodeRemote(rKeys[key]);
        var tombs = decodeTomb(rTomb[key]);
        var pend = pendingTomb[key] || {};
        var pendCopy = {};
        var tombDirty = false;
        for (var id in pend) {
          if (!Object.prototype.hasOwnProperty.call(pend, id)) { continue; }
          pendCopy[id] = pend[id];
          if (!tombs[id] || pend[id] > tombs[id]) { tombs[id] = pend[id]; tombDirty = true; }
        }
        var merged = mergeValue(key, local, remote, tombs);
        var localDiff = !eq(merged, local);
        var remoteDiff = !eq(merged, remote);
        if (localDiff) {
          if (merged === null) { rawRemove(key); } else { rawSet(key, JSON.stringify(merged)); }
          shadow[key] = merged;
          localChanged.push(key);
        }
        if (remoteDiff || tombDirty) {
          needPatch = true;
          patchKeys[key] = (merged === null) ? null : JSON.stringify(merged);
          if (tombDirty) {
            patchTomb[key] = JSON.stringify(tombs);
            sentPend[key] = pendCopy;
          }
        }
      }

      if (localChanged.length) { dispatchUpdated(localChanged); }
      if (!needPatch) { return null; }
      /* Firebase REST update 는 '경로' 를 키로 준 멀티패스 PATCH 로 보내야
         다른 키(형제)를 덮어쓰지 않는다. ({keys:{...}} 로 보내면 keys 통째로 교체됨) */
      var patch = {};
      for (var pk in patchKeys) {
        if (Object.prototype.hasOwnProperty.call(patchKeys, pk)) { patch["keys/" + pk] = patchKeys[pk]; }
      }
      for (var tk in patchTomb) {
        if (Object.prototype.hasOwnProperty.call(patchTomb, tk)) { patch["tomb/" + tk] = patchTomb[tk]; }
      }
      return fetchJson(BASE + ".json", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      }).then(function () {
        for (var k in sentPend) {
          if (!Object.prototype.hasOwnProperty.call(sentPend, k)) { continue; }
          var p = pendingTomb[k] || {};
          var s = sentPend[k];
          for (var pid in s) {
            if (Object.prototype.hasOwnProperty.call(s, pid) && p[pid] === s[pid]) { delete p[pid]; }
          }
        }
      });
    }).then(function () {
      inFlight = false;
      lastSyncAt = stampNow();
      setStatus("synced");
      if (again) { again = false; setTimeout(function () { runSync(); }, 500); }
      return true;
    }, function () {
      inFlight = false;
      setStatus("offline");
      if (again) { again = false; setTimeout(function () { runSync(); }, 3000); }
      return false;
    });
  }

  window.addEventListener("online", function () { runSync(); });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureBadge);
  } else {
    ensureBadge();
  }
  runSync();

  /* 테스트용 손잡이(읽기 전용 정보 + 수동 동기화) */
  window.POLPOLSync = { sync: function () { return runSync(true); }, keys: SYNC_KEYS.slice(), db: BASE };
})();
