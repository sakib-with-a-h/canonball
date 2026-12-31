/* CANONBALL — Multiverse Simulator UI.
 * Every universe, title, character and event comes from data/multiverse.json (edited in the
 * Data Studio at /editor/). This file only knows how to draw and play with whatever is in there.
 */
(function () {
  "use strict";

  const E = CB.engine;
  const D = CB.data;
  const KEY = "canonball_multiverse_v2";
  const LEGACY_KEYS = ["canonball_continuum_v1", "chronos_crt_state_v3", "chronos_crt_state_v2", "chronos_crt_state", "canonball_user_v4", "canonball_admin_draft_v1"];
  const LANE_H = 112; // distance between a timeline and the branch next to it
  const BAND_PAD = 92; // room above/below each universe group
  const GROUP_GAP = 36;
  const CURVE = 250; // roughly how long a branch takes to peel away from its parent
  const RED_OFF = 40; // the red lines either side of every main timeline
  const SLOT = 92; // px per event inside a year
  const EMPTY = 24; // px for a year with nothing in it
  const PRUNE_MS = 9000;
  const MAX_SPONTANEOUS = 10;
  const PALETTE = ["#ffb347", "#5ef2d6", "#ff7ab8", "#9be39b", "#66a3ff", "#e58bff", "#ffd166", "#7fd1ff", "#ff8c42", "#c9b28a", "#b0ff6b", "#ff9e9e"];
  const STATUS_TEXT = { canon: "CANON", altered: "ALTERED", failed: "FAILED", new: "NEW EVENT", absent: "NEVER HAPPENS", restored: "RESTORED" };
  const KIND_LABEL = { film: "Film", series: "Series", animated: "Animated", special: "Special" };
  const WANDERERS = ["A Wandering Variant", "An Unregistered Traveller", "A Nexus Stray", "A Masked Variant", "Someone from Nowhen", "A Lost Minuteman"];

  const $ = (id) => document.getElementById(id);

  // ------------------------------------------------------------ data
  let DOC = null; // normalized multiverse document
  let IX = null; // index (lookups + engine worlds)
  let AX = null; // the year axis
  let CANON = []; // one read-only timeline per data universe
  let CANON_BY = new Map();
  let LAY = { rows: [], groups: [], yOf: new Map() };
  let dataMeta = { mtime: null, live: false };

  // ------------------------------------------------------------ state
  let S = null;
  let sel = null; // { type: "timeline"|"event"|"char"|"title", tl, id }
  let view = { x: 0, y: 0, scale: 0.6 };
  const fx = { fresh: new Set(), collapsing: new Set(), pruning: new Set(), freshNodesFor: new Set() };
  const simCache = new Map();
  const anaCache = new Map();
  let replay = null;
  let freeWillTimer = 0;
  let booted = false;

  function defaultState() {
    return {
      v: 2,
      seq: 1,
      timelines: [],
      customChars: [],
      settings: { tva: true, redLine: 12, freeWill: false },
      log: [],
      focusTl: null,
      seenIntro: false,
      chronOpen: false,
      hidden: {},
      collapsed: {},
      rosterUni: ""
    };
  }

  function setDoc(doc) {
    DOC = doc;
    IX = D.index(doc);
    CANON = [];
    const add = (u) => {
      const w = IX.worldOf(u.id);
      const branch = IX.isBranch(u);
      CANON.push({
        id: "u:" + u.id,
        universe: u.id,
        canon: true,
        name: u.name,
        parentId: branch ? "u:" + u.parent : null,
        divergeYear: branch && u.divergeYear != null ? u.divergeYear : w.startYear,
        own: [],
        inherited: [],
        color: u.color,
        status: "active",
        anchored: true
      });
    };
    doc.universes.forEach(add);
    CANON_BY = new Map(CANON.map((t) => [t.id, t]));
    simCache.clear();
    anaCache.clear();
    buildAxis();
  }

  // ------------------------------------------------------------ the year axis
  // Years with events get room for every event; long empty stretches (like 5000 BC → 965 AD) are squeezed.
  function buildAxis() {
    let lo = Infinity;
    let hi = -Infinity;
    const perYear = new Map();
    const slot = new Map();
    for (const u of DOC.universes) {
      const w = IX.worldOf(u.id);
      if (!w) continue;
      lo = Math.min(lo, w.startYear);
      hi = Math.max(hi, w.nowYear);
      const byYear = new Map();
      for (const ev of w.events) {
        if (!byYear.has(ev.year)) byYear.set(ev.year, []);
        byYear.get(ev.year).push(ev);
      }
      for (const [y, list] of byYear) {
        perYear.set(y, Math.max(perYear.get(y) || 0, list.length));
        list.forEach((ev, i) => slot.set(u.id + "|" + ev.id, { i, n: list.length }));
      }
    }
    if (!Number.isFinite(lo)) {
      lo = 2000;
      hi = 2030;
    }
    const n = hi - lo + 2; // one extra cell so "the end of the last year" exists
    const width = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const c = perYear.get(lo + k) || 0;
      width[k] = c ? Math.max(EMPTY * 2, c * SLOT) : EMPTY;
    }
    const gaps = [];
    let k = 0;
    while (k < n - 1) {
      if (perYear.get(lo + k)) {
        k++;
        continue;
      }
      let j = k;
      while (j < n - 1 && !perYear.get(lo + j)) j++;
      const L = j - k;
      if (L > 8) {
        const total = Math.min(L * EMPTY, 120 + 24 * Math.log10(L));
        for (let m = k; m < j; m++) width[m] = total / L;
        if (L > 40) gaps.push({ from: lo + k, to: lo + j - 1 });
      }
      k = j;
    }
    const start = new Float64Array(n + 1);
    start[0] = 320;
    for (let i = 0; i < n; i++) start[i + 1] = start[i] + width[i];
    AX = { lo, hi, n, width, start, perYear, slot, gaps };
  }

  /** Left edge of a year's column. Interventions happen here, before that year's events. */
  function X(year) {
    const y = clamp(Math.floor(year), AX.lo, AX.hi + 1);
    return AX.start[y - AX.lo];
  }
  const XE = (year) => X(year + 1);

  function evX(uid, ev) {
    const s = AX.slot.get(uid + "|" + ev.id) || { i: 0, n: 1 };
    const y = clamp(ev.year, AX.lo, AX.hi);
    const w = AX.width[y - AX.lo];
    return X(y) + w / 2 + (s.i - (s.n - 1) / 2) * SLOT;
  }

  function yearAtWorldX(wx) {
    const st = AX.start;
    if (wx <= st[0]) return AX.lo;
    let a = 0;
    let b = AX.n - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (st[m] <= wx) a = m;
      else b = m - 1;
    }
    return clamp(AX.lo + a, AX.lo, AX.hi);
  }

  const inGap = (y) => AX.gaps.some((g) => y > g.from && y < g.to);

  function fmtYear(y) {
    return y < 0 ? `${-y} BC` : String(y);
  }

  function yearLabel(ev) {
    if (ev.outsideTime) return "OUTSIDE TIME";
    return (ev.yearApprox ? "c. " : "") + fmtYear(ev.year);
  }

  // ------------------------------------------------------------ persistence
  function loadState() {
    for (const k of LEGACY_KEYS) {
      try { localStorage.removeItem(k); } catch (_) { /* ignore */ }
    }
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) { raw = null; }
    return normalizeState(raw);
  }

  function cleanDef(d) {
    if (!d || typeof d !== "object" || typeof d.name !== "string") return null;
    return {
      name: d.name.slice(0, 80),
      archetype: DOC.archetypes[d.archetype] ? d.archetype : Object.keys(DOC.archetypes)[0],
      color: /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : "#cccccc",
      from: typeof d.from === "string" ? d.from.slice(0, 200) : ""
    };
  }

  /** Re-check saved branches against the current data (the data file may have been edited). */
  function normalizeState(raw) {
    const s = defaultState();
    if (!raw || typeof raw !== "object" || raw.v !== 2) return s;
    s.seq = Number.isFinite(raw.seq) ? raw.seq : 1;
    if (Array.isArray(raw.customChars)) {
      s.customChars = raw.customChars
        .filter((c) => c && typeof c.id === "string" && typeof c.name === "string")
        .map((c) => ({ id: c.id, name: c.name.slice(0, 60), archetype: DOC.archetypes[c.archetype] ? c.archetype : Object.keys(DOC.archetypes)[0], color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#5ef2d6", bio: String(c.bio || "").slice(0, 300), custom: true }));
    }
    const customIds = new Set(s.customChars.map((c) => c.id));
    if (Array.isArray(raw.timelines)) {
      let tls = raw.timelines
        .filter((t) => t && typeof t.id === "string" && /^t\d+$/.test(t.id) && Number.isFinite(t.divergeYear))
        .map((t) => ({
          id: t.id,
          name: String(t.name || "Branch").slice(0, 80),
          universe: typeof t.universe === "string" ? t.universe : "",
          parentId: typeof t.parentId === "string" ? t.parentId : null,
          divergeYear: Math.round(t.divergeYear),
          own: Array.isArray(t.own) ? t.own : [],
          inherited: Array.isArray(t.inherited) ? t.inherited : [],
          color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : PALETTE[0],
          status: t.status === "pruned" ? "pruned" : "active",
          anchored: !!t.anchored,
          spontaneous: !!t.spontaneous,
          createdAt: t.createdAt || Date.now(),
          prunedAt: t.prunedAt || null,
          pruneAt: Number.isFinite(t.pruneAt) ? t.pruneAt : null
        }));
      const ids = new Set(tls.map((t) => t.id));
      // parents must exist; break cycles
      for (const t of tls) {
        if (!t.parentId || (!ids.has(t.parentId) && !CANON_BY.has(t.parentId))) t.parentId = IX.u.has(t.universe) ? "u:" + t.universe : null;
      }
      for (const t of tls) {
        const seen = new Set();
        let p = t;
        while (p && p.parentId && !CANON_BY.has(p.parentId)) {
          if (seen.has(p.id)) {
            t.parentId = IX.u.has(t.universe) ? "u:" + t.universe : null;
            break;
          }
          seen.add(p.id);
          p = tls.find((x) => x.id === p.parentId);
        }
      }
      tls = tls.filter((t) => t.parentId);
      // universe is always the parent's universe; resolve top-down
      const resolved = new Map();
      const uniOf = (t, guard = 0) => {
        if (resolved.has(t.id)) return resolved.get(t.id);
        let u = null;
        if (CANON_BY.has(t.parentId)) u = CANON_BY.get(t.parentId).universe;
        else {
          const p = tls.find((x) => x.id === t.parentId);
          u = p && guard < 200 ? uniOf(p, guard + 1) : null;
        }
        resolved.set(t.id, u);
        return u;
      };
      for (const t of tls) t.universe = uniOf(t);
      tls = tls.filter((t) => t.universe && IX.u.has(t.universe));
      const alive = new Set(tls.map((t) => t.id));
      for (const t of tls) if (!alive.has(t.parentId) && !CANON_BY.has(t.parentId)) t.parentId = "u:" + t.universe;
      for (const t of tls) {
        const w = IX.worldOf(t.universe);
        const worldChars = new Set(w.characters.map((c) => c.id));
        const okIv = (iv) => {
          if (!iv || typeof iv.charId !== "string" || !["remove", "insert", "travel"].includes(iv.type) || !Number.isFinite(iv.year)) return false;
          if (iv.year < w.startYear || iv.year > w.nowYear) return false;
          iv.def = cleanDef(iv.def);
          if (iv.type === "remove") return worldChars.has(iv.charId) || customIds.has(iv.charId) || IX.c.has(iv.charId) || /^w\d+$/.test(iv.charId);
          if (iv.type === "travel") return !!iv.def || worldChars.has(iv.charId);
          return !!iv.def || customIds.has(iv.charId);
        };
        t.own = t.own.filter(okIv).map((iv) => ({ ...iv }));
        t.inherited = t.inherited.filter(okIv).map((iv) => ({ ...iv }));
        t.divergeYear = clamp(t.divergeYear, w.startYear, w.nowYear);
      }
      s.timelines = tls.filter((t) => t.own.length);
      const kept = new Set(s.timelines.map((t) => t.id));
      for (const t of s.timelines) if (!kept.has(t.parentId) && !CANON_BY.has(t.parentId)) t.parentId = "u:" + t.universe;
    }
    if (raw.settings) {
      s.settings.tva = raw.settings.tva !== false;
      s.settings.redLine = Math.max(1, Math.min(40, Number(raw.settings.redLine) || 12));
      s.settings.freeWill = !!raw.settings.freeWill && !s.settings.tva;
    }
    if (Array.isArray(raw.log)) s.log = raw.log.filter((l) => l && typeof l.text === "string").slice(0, 200).map((l) => ({ t: Number(l.t) || Date.now(), text: l.text.slice(0, 600), kind: String(l.kind || "info").replace(/[^a-z]/g, ""), tl: typeof l.tl === "string" ? l.tl : null }));
    const allIds = new Set([...CANON.map((t) => t.id), ...s.timelines.map((t) => t.id)]);
    s.focusTl = allIds.has(raw.focusTl) ? raw.focusTl : null;
    s.seenIntro = !!raw.seenIntro;
    s.chronOpen = false; // the log always starts folded away
    if (raw.hidden && typeof raw.hidden === "object") for (const k of Object.keys(raw.hidden)) if (CANON_BY.has(k) && raw.hidden[k]) s.hidden[k] = true;
    if (raw.collapsed && typeof raw.collapsed === "object") for (const k of Object.keys(raw.collapsed)) if (allIds.has(k) && raw.collapsed[k]) s.collapsed[k] = true;
    s.rosterUni = typeof raw.rosterUni === "string" && (raw.rosterUni === "" || IX.u.has(raw.rosterUni)) ? raw.rosterUni : "";
    return s;
  }

  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(S));
      } catch (_) {
        toast("Couldn't save to this browser's storage. Your changes last until you reload.", "error");
      }
    }, 120);
  }

  // ------------------------------------------------------------ timeline helpers
  const allTls = () => [...CANON, ...S.timelines];
  const tlById = (id) => CANON_BY.get(id) || S.timelines.find((t) => t.id === id) || null;
  const firstRoot = () => CANON.find((t) => !t.parentId) || CANON[0];
  const focusTl = () => tlById(S.focusTl) || firstRoot();
  const canonOf = (uid) => CANON_BY.get("u:" + uid);
  const ivsOf = (tl) => [...tl.inherited, ...tl.own];
  const worldOf = (tl) => IX.worldOf(tl.universe);
  const uniOf = (tl) => IX.u.get(tl.universe);
  const kids = (tl) => allTls().filter((t) => t.parentId === tl.id);
  const laneY = (tl) => (tl ? LAY.yOf.get(tl.id) : undefined);

  function descendants(tl) {
    const out = [];
    const stack = [tl];
    while (stack.length) {
      const t = stack.pop();
      for (const k of kids(t)) {
        out.push(k);
        stack.push(k);
      }
    }
    return out;
  }

  function ancestors(tl) {
    const out = [];
    let p = tl;
    let guard = 0;
    while (p && p.parentId && guard++ < 200) {
      p = tlById(p.parentId);
      if (p) out.push(p);
    }
    return out;
  }

  const rootTl = (tl) => {
    const a = ancestors(tl);
    return a.length ? a[a.length - 1] : tl;
  };
  const depth = (tl) => ancestors(tl).length;

  function charDef(id, inlineDef) {
    return IX.c.get(id) || S.customChars.find((c) => c.id === id) || (inlineDef ? { ...inlineDef, id, custom: true } : null);
  }

  function defOf(c) {
    return { name: c.name, archetype: c.archetype, color: c.color, from: c.universe ? IX.u.get(c.universe)?.name || "" : "" };
  }

  const inWorld = (w, id) => w.characters.some((c) => c.id === id);

  function getSim(tl) {
    const key = JSON.stringify(ivsOf(tl)) + "|" + S.customChars.map((c) => c.id + c.archetype + c.name).join(",");
    const hit = simCache.get(tl.id);
    if (hit && hit.key === key) return hit.sim;
    const sim = E.simulate(worldOf(tl), ivsOf(tl), S.customChars);
    simCache.set(tl.id, { key, sim });
    anaCache.delete(tl.id);
    return sim;
  }

  function analysis(tl) {
    const sim = getSim(tl);
    const base = getSim(canonOf(tl.universe));
    const parent = tl.parentId ? tlById(tl.parentId) : null;
    const pSim = parent ? getSim(parent) : null;
    const hit = anaCache.get(tl.id);
    if (hit && hit.sim === sim && hit.base === base && hit.pSim === pSim) return hit.a;
    const w = worldOf(tl);
    const a = {
      sim,
      vsCanon: tl.canon ? { eventChanges: [], charChanges: [], variants: [], severity: 0 } : E.diff(w, base, sim, S.customChars),
      vsParent: parent && !tl.canon ? E.diff(w, pSim, sim, S.customChars) : null
    };
    anaCache.set(tl.id, { sim, base, pSim, a });
    return a;
  }

  const severity = (tl) => (tl.canon ? 0 : analysis(tl).vsCanon.severity);
  const isNexus = (tl) => !tl.canon && tl.status === "active" && severity(tl) >= S.settings.redLine;
  const activeTimelines = () => allTls().filter((t) => t.status === "active");

  function ivText(iv) {
    const c = charDef(iv.charId, iv.def);
    const n = c ? c.name : iv.charId;
    if (iv.type === "remove") return `${n} removed in ${fmtYear(iv.year)}`;
    if (iv.type === "travel") return `${n} travels ${fmtYear(iv.departYear)} → ${fmtYear(iv.year)}`;
    return `${n} dropped into ${fmtYear(iv.year)}${iv.def?.from ? ` (from ${iv.def.from})` : ""}`;
  }

  function autoName(iv) {
    const c = charDef(iv.charId, iv.def);
    const n = c ? c.name : "?";
    if (iv.type === "remove") return `No ${n} (${fmtYear(iv.year)})`;
    if (iv.type === "travel") return `${n} returns to ${fmtYear(iv.year)}`;
    return `${n} arrives ${fmtYear(iv.year)}`;
  }

  /** Resolve which timeline actually exists at `year` (a branch doesn't exist before it splits off). */
  function hostAt(sourceId, year) {
    let p = tlById(sourceId) || firstRoot();
    let guard = 0;
    while (p.parentId && year < p.divergeYear && guard++ < 200) p = tlById(p.parentId) || firstRoot();
    return p;
  }

  /** Endgame rule: a change at `year` on `sourceId` spawns a new branch; the source is untouched. */
  function forkAt(sourceId, year, iv, opts = {}) {
    const p = hostAt(sourceId, year);
    const n = S.seq++;
    const own = { ...iv, id: "iv" + n };
    const c = charDef(iv.charId, iv.def);
    if (c && !own.def) own.def = defOf(c);
    const tl = {
      id: "t" + n,
      name: opts.name || autoName(own),
      universe: p.universe,
      parentId: p.id,
      divergeYear: year,
      own: [own],
      inherited: ivsOf(p).filter((i) => i.year <= year),
      color: PALETTE[(n - 1) % PALETTE.length],
      status: "active",
      anchored: false,
      spontaneous: !!opts.spontaneous,
      createdAt: Date.now(),
      pruneAt: null
    };
    S.timelines.push(tl);
    ensureVisible(tl);
    fx.fresh.add(tl.id);
    fx.freshNodesFor.add(tl.id);
    return tl;
  }

  function ensureVisible(tl) {
    const r = rootTl(tl);
    if (S.hidden[r.id]) delete S.hidden[r.id];
    for (const a of ancestors(tl)) if (S.collapsed[a.id]) delete S.collapsed[a.id];
  }

  // ------------------------------------------------------------ layout: one row per timeline, grouped by root universe
  /** Each universe is a glowing main line; its branches peel off alternately above and below it. */
  function computeLayout() {
    const rows = [];
    const groups = [];
    const yOf = new Map();
    const all = allTls();
    const kidsOf = (tl) =>
      all
        .filter((t) => t.parentId === tl.id)
        .sort((a, b) => (a.canon === b.canon ? 0 : a.canon ? -1 : 1) || a.divergeYear - b.divergeYear || String(a.createdAt || 0).localeCompare(String(b.createdAt || 0)));
    const subtree = (tl, depth, out, guard = 0) => {
      if (guard > 60) return out;
      out.push({ tl, depth });
      if (!S.collapsed[tl.id]) for (const k of kidsOf(tl)) subtree(k, depth + 1, out, guard + 1);
      return out;
    };
    let cursor = 0;
    for (const root of CANON.filter((t) => !t.parentId)) {
      if (S.hidden[root.id]) continue;
      const above = [];
      const below = [];
      if (!S.collapsed[root.id]) kidsOf(root).forEach((k, i) => subtree(k, 1, i % 2 ? above : below));
      const rootY = cursor + BAND_PAD + above.length * LANE_H;
      const g = { root, rootY, y0: rootY - above.length * LANE_H, y1: rootY + below.length * LANE_H, ids: [root.id] };
      rows.push({ tl: root, y: rootY, depth: 0, side: 0 });
      yOf.set(root.id, rootY);
      above.forEach((r, i) => {
        const y = rootY - (i + 1) * LANE_H;
        rows.push({ ...r, y, side: -1 });
        yOf.set(r.tl.id, y);
        g.ids.push(r.tl.id);
      });
      below.forEach((r, i) => {
        const y = rootY + (i + 1) * LANE_H;
        rows.push({ ...r, y, side: 1 });
        yOf.set(r.tl.id, y);
        g.ids.push(r.tl.id);
      });
      groups.push(g);
      cursor = g.y1 + BAND_PAD + GROUP_GAP;
    }
    LAY = { rows, groups, yOf };
  }

  // ------------------------------------------------------------ boot
  async function init() {
    bindStatic();
    try {
      setDoc(await D.fetchDoc("data/multiverse.json"));
    } catch (ex) {
      return showBootError(ex);
    }
    S = loadState();
    $("bootScreen").hidden = true;
    booted = true;
    $("optTva").checked = S.settings.tva;
    $("optRedLine").value = S.settings.redLine;
    $("optFreeWill").checked = S.settings.freeWill;
    $("chronicle").classList.toggle("collapsed", !S.chronOpen);
    bind();
    renderAll();
    requestAnimationFrame(() => {
      homeView(false);
      if (!S.seenIntro) openHelp(true);
    });
    watchViewportSize();
    setInterval(wardenTick, 250);
    watchData();
  }

  function showBootError(ex) {
    const file = location.protocol === "file:";
    $("bootScreen").hidden = false;
    $("bootScreen").innerHTML = `<div class="boot-card">
      <div class="boot-title">⚠ THE MULTIVERSE DIDN'T LOAD</div>
      <p>${esc(ex && ex.message ? ex.message : String(ex))}</p>
      ${file ? `<p>You opened the page straight from disk. Browsers won't let a page read data files that way. Start the local server instead:</p>` : `<p>Make sure <code>data/multiverse.json</code> exists and is valid. The Data Studio can fix or recreate it.</p>`}
      <pre>python server.py</pre>
      <p>Then open <b>http://127.0.0.1:8765/</b>. The Data Studio is at <b>/editor/</b>.</p>
      <div class="btn-row"><button class="primary" onclick="location.reload()">Try again</button><a class="btn" href="editor/">Open Data Studio</a></div>
    </div>`;
  }

  /** Pick up saves from the Data Studio: instantly via BroadcastChannel, or by polling the server. */
  function watchData() {
    try {
      const ch = new BroadcastChannel(D.CHANNEL);
      ch.onmessage = (e) => {
        if (e.data && e.data.type === "saved") reloadData(true);
      };
    } catch (_) { /* old browser */ }
    const poll = async () => {
      try {
        const r = await fetch("api/meta", { cache: "no-store" });
        if (!r.ok) return; // plain static server: no live updates
        const m = await r.json();
        dataMeta.live = true;
        if (dataMeta.mtime == null) dataMeta.mtime = m.mtime;
        else if (m.mtime !== dataMeta.mtime) {
          dataMeta.mtime = m.mtime;
          await reloadData(true);
        }
        renderDataInfo();
        setTimeout(poll, 3000);
      } catch (_) {
        setTimeout(poll, 8000);
      }
    };
    poll();
  }

  let reloading = false;
  async function reloadData(fromEditor) {
    if (reloading) return;
    reloading = true;
    try {
      const doc = await D.fetchDoc("data/multiverse.json");
      setDoc(doc);
      const before = S.timelines.length;
      S = normalizeState(JSON.parse(JSON.stringify(S)));
      if (sel && !selectionValid()) sel = null;
      save();
      renderAll();
      const lost = before - S.timelines.length;
      toast(`${fromEditor ? "Data Studio changes loaded" : "Data reloaded"}: ${DOC.universes.length} universes, ${DOC.titles.length} titles, ${DOC.characters.length} characters.${lost > 0 ? ` ${lost} branch(es) no longer matched the data and were dropped.` : ""}`, "good");
    } catch (ex) {
      toast(`Couldn't reload the data: ${ex.message}`, "error");
    } finally {
      reloading = false;
    }
  }

  function selectionValid() {
    if (!sel) return true;
    if (sel.type === "timeline") return !!tlById(sel.tl);
    if (sel.type === "event") return !!tlById(sel.tl) && IX.e.has(sel.id);
    if (sel.type === "char") return !!charDef(sel.id);
    if (sel.type === "title") return IX.t.has(sel.id);
    return false;
  }

  // ------------------------------------------------------------ render: all
  function renderAll() {
    if (!booted) return;
    computeLayout();
    renderHud();
    renderMap();
    renderRoster();
    renderLibrary();
    renderHoles();
    renderTimelineList();
    renderInspector();
    renderChronicle();
    renderDataInfo();
  }

  function renderHud() {
    const act = S.timelines.filter((t) => t.status === "active");
    const nexus = act.filter(isNexus).length;
    const pruned = S.timelines.length - act.length;
    $("hudCurrent").innerHTML = `CURRENT: <b>${CANON.length + act.length}</b> (TMLNS)<br>MONITORING: <b class="${S.settings.tva ? "on" : "off"}">(${S.settings.tva ? "ON" : "OFF"})</b>${!S.settings.tva && S.settings.freeWill ? " · FREE WILL" : ""}`;
    $("hudCounts").innerHTML = `<span>WARN: <b class="${nexus ? "warn" : ""}">${nexus}</b></span><span>STABLE: <b>${act.length - nexus}</b></span><span>PASSIVE: <b>${CANON.length}</b></span><span>PRUNED: <b>${pruned}</b></span>`;
    $("redLineVal").textContent = S.settings.redLine;
    $("optFreeWill").disabled = S.settings.tva;
    renderTicker();
  }

  /** Short monitor code for a universe: 616, 838, 1610… or a short word. */
  function uniCode(u) {
    const m = String(u.designation || "").match(/^Earth-(\d+)/i);
    if (m) return m[1];
    const words = u.name.split(/[\s(:'’]+/).filter((w) => w && !/^(the|a|an|of|your|my|what|if…?|friendly|neighborhood|marvel'?s?)$/i.test(w));
    return (words[0] || u.id).toUpperCase().slice(0, 10);
  }

  /** [label, css class] for the ticker and the band headings. */
  function rootStatus(root) {
    const mine = descendants(root).filter((t) => !t.canon && t.status === "active");
    if (mine.some(isNexus)) return ["UNSTABLE", "s-unstable", "#ff4747"];
    if (mine.length) return ["UNDER REVIEW", "s-review", "#ff9d3c"];
    return ["STABLE", "s-stable", "#52d68f"];
  }

  let tickerSig = "";
  function renderTicker() {
    const roots = CANON.filter((t) => !t.parentId);
    const items = roots
      .map((t) => {
        const u = uniOf(t);
        const [label, cls] = rootStatus(t);
        return `<span data-tick="${esc(t.id)}" title="${esc(u.name)}">${esc(uniCode(u))}:<b class="${cls}">[${label}]</b></span>`;
      })
      .join("");
    if (items === tickerSig) return;
    tickerSig = items;
    const track = $("tickerTrack");
    track.innerHTML = items + items;
    track.style.setProperty("--tick-dur", Math.max(30, roots.length * 4.5) + "s");
  }

  function renderDataInfo() {
    const el = $("dataInfo");
    if (!el || !DOC) return;
    el.innerHTML = `<b>${esc(DOC.meta.title)}</b><br>${DOC.universes.length} universes · ${DOC.titles.length} titles · ${DOC.characters.length} characters · ${DOC.events.length} events<br>
      <span class="${dataMeta.live ? "live" : "dim"}">${dataMeta.live ? "● Live: saves from the Data Studio appear here automatically" : "○ Static server: reload the page to see data changes"}</span>${DOC.meta.updated ? `<br><span class="dim">Data last updated ${esc(DOC.meta.updated)}</span>` : ""}`;
    $("disclaimer").textContent = DOC.meta.disclaimer || "";
  }

  // ------------------------------------------------------------ render: map
  // ---- living strands: every timeline wanders a little, like a monitor trace, and branches peel off it
  function hashStr(v) {
    let h = 2166136261;
    for (const ch of String(v)) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const WAVE = new Map();
  function waveOf(tl) {
    let f = WAVE.get(tl.id);
    if (!f) {
      const h = hashStr(tl.id);
      const p1 = (h % 6283) / 1000;
      const p2 = ((h >>> 13) % 6283) / 1000;
      const a = tl.parentId ? 15 : 18; // the main line stays inside its red lines
      f = (x) => a * (0.6 * Math.sin(x / 340 + p1) + 0.4 * Math.sin(x / 120 + p2));
      WAVE.set(tl.id, f);
    }
    return f;
  }

  const curveOf = (tl) => CURVE * (0.8 + (hashStr(tl.id + "~") % 45) / 100);

  /** World y of a timeline at world x: its own wandering lane, blended out of its parent near the split. */
  function yAt(tl, x, depth = 0) {
    const base = laneY(tl);
    if (base == null) return 0;
    const own = base + waveOf(tl)(x);
    if (!tl.parentId || depth > 40) return own;
    const ex = X(tl.divergeYear) - 6;
    if (x >= ex) return own;
    const parent = tlById(tl.parentId);
    const py = parent && laneY(parent) != null ? yAt(parent, x, depth + 1) : own;
    const sx = ex - curveOf(tl);
    if (x <= sx) return py;
    let t = (x - sx) / (ex - sx);
    t = t * t * (3 - 2 * t);
    return py + (own - py) * t;
  }

  const r1 = (v) => Math.round(v * 10) / 10;
  /** Smooth SVG path through y = fn(x), as cubic Hermite segments. */
  function strandPath(fn, x0, x1, step = 110) {
    if (!(x1 > x0)) return `M ${r1(x0)} ${r1(fn(x0))}`;
    const n = Math.max(1, Math.ceil((x1 - x0) / step));
    const h = (x1 - x0) / n;
    const slope = (x) => fn(x + 0.5) - fn(x - 0.5);
    let px = x0;
    let py = fn(x0);
    let pd = slope(x0);
    let d = `M ${r1(px)} ${r1(py)}`;
    for (let i = 1; i <= n; i++) {
      const x = x0 + h * i;
      const y = fn(x);
      const dd = slope(x);
      d += ` C ${r1(px + h / 3)} ${r1(py + (pd * h) / 3)} ${r1(x - h / 3)} ${r1(y - (dd * h) / 3)} ${r1(x)} ${r1(y)}`;
      px = x;
      py = y;
      pd = dd;
    }
    return d;
  }

  function tlGeometry(tl) {
    const y = laneY(tl);
    const w = worldOf(tl);
    const endX = XE(w.nowYear) + 30;
    const f = (x) => yAt(tl, x);
    if (!tl.parentId) {
      const sx = X(w.startYear) - 30;
      return { y, py: y, startX: sx, laneStartX: sx, endX, f, d: strandPath(f, sx, endX) };
    }
    const parent = tlById(tl.parentId);
    const py = laneY(parent) ?? y;
    const ex = X(tl.divergeYear) - 6;
    const sx = ex - curveOf(tl);
    // a tendril: leaves the parent along its wobble, then sweeps out to its own lane
    return { y, py, startX: sx, laneStartX: ex, endX, f, d: strandPath(f, sx, ex, 36) + strandPath(f, ex, endX).replace(/^M[^C]*/, " ") };
  }

  /** Unrealised offshoots and pruned fragments drifting around a universe's main line (decoration only). */
  function debrisFor(g) {
    const root = g.root;
    const w = worldOf(root);
    const x0 = X(w.startYear) + 60;
    const x1 = XE(w.nowYear) - 60;
    const rnd = rng(hashStr(root.id + "#debris"));
    let stubs = "";
    let ghosts = "";
    for (const id of g.ids) {
      const tl = tlById(id);
      if (!tl || tl.status === "pruned") continue;
      const tw = worldOf(tl);
      const a = tl.parentId ? X(tl.divergeYear) + 40 : x0;
      const b = XE(tw.nowYear) - 60;
      for (let x = a + rnd() * 160; x < b - 120; x += (tl.parentId ? 320 : 150) + rnd() * 330) {
        const L = 90 + rnd() * 260;
        const H = (22 + rnd() * 70) * (rnd() < 0.5 ? -1 : 1);
        const y0 = yAt(tl, x);
        const seg = `M ${r1(x)} ${r1(y0)} C ${r1(x + L * 0.4)} ${r1(y0)}, ${r1(x + L * 0.55)} ${r1(y0 + H)}, ${r1(x + L)} ${r1(y0 + H * 1.12)} `;
        if (rnd() < 0.68) stubs += seg;
        else ghosts += seg;
      }
    }
    let dust = "";
    const top = g.y0 - 70;
    const span = g.y1 - g.y0 + 140;
    for (let i = 0, n = Math.floor((x1 - x0) / 170); i < n; i++) {
      const x = x0 + rnd() * (x1 - x0);
      const y = top + rnd() * span;
      const len = 7 + rnd() * 20;
      const a = -0.75 + rnd() * 0.5 + (rnd() < 0.25 ? 1.2 : 0);
      dust += `M ${r1(x)} ${r1(y)} l ${r1(Math.cos(a) * len)} ${r1(Math.sin(a) * len)} `;
    }
    return `<path class="stubs" d="${stubs}"/><path class="stubs ghost" d="${ghosts}"/><path class="dust" d="${dust}"/>`;
  }

  function nodeClass(r, canonR) {
    if (r.status === "absent") return "absent";
    if (canonR && canonR.status === "absent") return r.status === "failed" ? "failed" : "new";
    if (r.status === "canon") return canonR && canonR.status !== "canon" ? "restored" : "canon";
    return r.status;
  }

  const NODE_STYLE = {
    canon: { stroke: null, fill: "#0d0907", glyph: "" },
    restored: { stroke: "#6dffb0", fill: "#0e1a12", glyph: "" },
    altered: { stroke: "#ffd166", fill: "#2a2008", glyph: "↯" },
    failed: { stroke: "#ff4d4d", fill: "#2a0b0b", glyph: "✕" },
    new: { stroke: "#5ef2d6", fill: "#0a2420", glyph: "✦" },
    absent: { stroke: "#7a7a7a", fill: "#0b0704", glyph: "∅" }
  };

  function wrap(text, max = 18) {
    const words = String(text).split(" ");
    const lines = [""];
    for (const w of words) {
      const cur = lines[lines.length - 1];
      if (!cur || (cur + " " + w).length <= max) lines[lines.length - 1] = cur ? cur + " " + w : w;
      else lines.push(w);
    }
    if (lines.length > 2) {
      lines[1] = lines.slice(1).join(" ");
      lines.length = 2;
    }
    if (lines[1] && lines[1].length > max) lines[1] = lines[1].slice(0, max - 1) + "…";
    if (lines[0].length > max + 4) lines[0] = lines[0].slice(0, max + 3) + "…";
    return lines;
  }

  function lanesForRender() {
    // pruned ghosts first so live strands draw on top; main lines last
    const rows = LAY.rows.map((r) => r.tl);
    return [...rows.filter((t) => t.status === "pruned"), ...rows.filter((t) => t.status !== "pruned" && t.parentId), ...rows.filter((t) => !t.parentId)];
  }

  function laneColor(tl, nexus) {
    if (tl.status === "pruned") return "#6d6258";
    if (!tl.parentId) return uniOf(tl).kind === "sacred" ? "#eef5ff" : "#f6ead8";
    if (nexus && !tl.anchored) return "#ff4747";
    if (!tl.canon && tl.anchored) return "#52d68f";
    if (!tl.canon) return "#ffd08a";
    return "#ff9d3c";
  }

  /** The comic-book starburst that marks a Nexus event. */
  function burstSvg(x, y) {
    const pts = [];
    const n = 13;
    for (let i = 0; i < n * 2; i++) {
      const a = (Math.PI * i) / n - Math.PI / 2;
      const r = i % 2 ? 25 + ((i * 7) % 5) : 44 + ((i * 13) % 9);
      pts.push(`${(Math.cos(a) * r * 1.4).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`);
    }
    return `<g transform="translate(${x} ${y})"><g class="nexus-burst"><polygon points="${pts.join(" ")}" fill="#ffe066" stroke="#2a2a55" stroke-width="2" stroke-linejoin="round"/><text y="7" text-anchor="middle" font-size="21" font-weight="900" font-style="italic" fill="#1f3f95" transform="rotate(-8)" style="font-family:Georgia,'Times New Roman',serif" letter-spacing="1">NEXUS</text></g></g>`;
  }

  function renderMap() {
    const tls = lanesForRender();
    if (!LAY.rows.length) {
      $("layerGrid").innerHTML = "";
      $("layerLines").innerHTML = "";
      $("layerNodes").innerHTML = "";
      $("layerLife").innerHTML = "";
      $("mapEmpty").hidden = false;
      applyTransform();
      return;
    }
    $("mapEmpty").hidden = true;
    const b = contentBounds();
    const top = b.y0 - 60;
    const bottom = b.y1 + 60;
    const left = X(AX.lo) - 330;
    const right = XE(AX.hi) + 200;

    // grid: faint decades, compressed gaps, one soft band per universe, and the red lines
    const grid = [];
    for (let y = Math.ceil(AX.lo / 10) * 10; y <= AX.hi; y += 10) {
      if (inGap(y)) continue;
      const major = y % 100 === 0;
      if (!major && y < 1800) continue;
      grid.push(`<line class="grid-year${major ? " major" : ""}" x1="${X(y)}" y1="${top}" x2="${X(y)}" y2="${bottom}"/>`);
    }
    for (const gp of AX.gaps) {
      const gx = (X(gp.from) + XE(gp.to)) / 2;
      grid.push(`<line class="gap-line" x1="${gx}" y1="${top}" x2="${gx}" y2="${bottom}"/>`);
      grid.push(`<text class="gap-label halo" x="${gx}" y="${top + 16}" text-anchor="middle">≈ ${(gp.to - gp.from + 1).toLocaleString()} YEARS</text>`);
    }
    for (const g of LAY.groups) {
      const u = IX.u.get(g.root.universe);
      const w = worldOf(g.root);
      const [label, , scol] = rootStatus(g.root);
      grid.push(`<rect class="band" x="${left}" y="${g.y0 - BAND_PAD + 16}" width="${right - left}" height="${g.y1 - g.y0 + 2 * BAND_PAD - 32}" rx="24"/>`);
      grid.push(`<text class="band-label halo" x="${left + 28}" y="${g.y0 - BAND_PAD + 50}" fill="${u.color}">${esc(uniCode(u))} · ${esc(u.name.toUpperCase())} <tspan class="band-status" fill="${scol}">[${label}]</tspan></text>`);
      const x1 = X(w.startYear) - 30;
      const x2 = XE(w.nowYear) + 30;
      for (const dy of [-RED_OFF, RED_OFF]) {
        grid.push(`<line class="redline-glow" x1="${x1}" y1="${g.rootY + dy}" x2="${x2}" y2="${g.rootY + dy}"/><line class="redline" x1="${x1}" y1="${g.rootY + dy}" x2="${x2}" y2="${g.rootY + dy}"/>`);
      }
      grid.push(`<text class="redline-label" x="${x1 + 4}" y="${g.rootY - RED_OFF - 5}">RED LINE</text>`);
      grid.push(debrisFor(g));
    }
    $("layerGrid").innerHTML = grid.join("");

    const lines = [];
    const nodes = [];
    for (const tl of tls) {
      const g = tlGeometry(tl);
      const w = worldOf(tl);
      const u = uniOf(tl);
      const isRoot = !tl.parentId;
      const nexus = isNexus(tl);
      const selTl = sel && sel.tl === tl.id && sel.type === "timeline";
      const color = laneColor(tl, nexus);
      const glow = isRoot ? (u.kind === "sacred" ? "#6fa8ff" : u.color) : color;
      const cls = ["tl-group", tl.canon ? "canon" : "user", tl.status === "pruned" ? "pruned" : "", nexus && !tl.anchored ? "nexus" : "", selTl ? "sel" : "", fx.fresh.has(tl.id) ? "grow" : "", fx.collapsing.has(tl.id) ? "collapse" : "", fx.pruning.has(tl.id) ? "pruning" : ""].filter(Boolean).join(" ");
      const pl = fx.fresh.has(tl.id) || fx.collapsing.has(tl.id) ? ' pathLength="1"' : "";
      lines.push(`<g class="${cls}" data-tl="${esc(tl.id)}">`);
      if (isRoot) lines.push(`<path class="tl-glow wide" d="${g.d}" stroke="${glow}" stroke-width="28"/>`);
      lines.push(`<path class="tl-glow" d="${g.d}" stroke="${glow}" stroke-width="${isRoot ? 10 : 7}"${pl}/>`);
      lines.push(`<path class="tl-path" d="${g.d}" stroke="${color}" stroke-width="${isRoot ? 3.2 : 2.2}"${pl}/>`);
      lines.push(`<path class="tl-hit" d="${g.d}" data-tl="${esc(tl.id)}"/>`);
      const tagX = g.laneStartX - 14;
      const sev = severity(tl);
      let sub;
      if (tl.canon) sub = u.kind === "sacred" ? "SACRED TIMELINE" : u.kind === "branch" ? `BRANCH · ${fmtYear(tl.divergeYear)}` : (u.designation || "REALITY").toUpperCase();
      else sub = tl.status === "pruned" ? "PRUNED" : tl.anchored ? `ANCHORED · Δ${sev}` : nexus ? `NEXUS · Δ${sev}` : `UNDER REVIEW · Δ${sev}`;
      lines.push(`<g class="tl-tag" data-tl="${esc(tl.id)}">`);
      const tagY = g.f(g.laneStartX);
      lines.push(`<text class="lbl-tl halo" x="${tagX}" y="${tagY + 4}" text-anchor="end" fill="${isRoot ? u.color : color}">${esc(tl.name)}</text>`);
      lines.push(`<text class="tl-tag-sub halo" x="${tagX}" y="${tagY + 17}" text-anchor="end" fill="${nexus ? "#ff4747" : "rgba(233,217,191,.5)"}">${esc(sub)}${S.collapsed[tl.id] && kids(tl).length ? ` · +${descendants(tl).length} HIDDEN` : ""}</text>`);
      lines.push(`</g>`);
      lines.push(`<text class="lane-end halo" x="${g.endX + 8}" y="${g.f(g.endX) + 4}" fill="${color}">${esc(fmtYear(w.nowYear))} ▸</text>`);
      if (nexus && tl.status === "active" && !tl.anchored) {
        const bx = X(tl.divergeYear) - curveOf(tl) * 0.5;
        const by = g.f(bx);
        lines.push(burstSvg(bx, by));
        if (tl.pruneAt) lines.push(`<text class="countdown halo" x="${bx}" y="${by + 58}" text-anchor="middle" data-cd="${esc(tl.id)}">NEXUS · PRUNING IN ${Math.max(0, Math.ceil((tl.pruneAt - Date.now()) / 1000))}s</text>`);
      }
      // intervention markers + time-jump arcs
      if (!tl.canon) {
        tl.own.forEach((iv, i) => {
          const mx = g.startX;
          const my = g.f(mx) - i * 22;
          const c = charDef(iv.charId, iv.def);
          const col = iv.type === "remove" ? "#ff4747" : iv.type === "travel" ? "#ffd25e" : "#ff9d3c";
          if (iv.type === "travel") {
            const src = tlById(iv.fromTimeline);
            if (src && laneY(src) != null && iv.departYear != null) {
              const sx = X(iv.departYear);
              const sy = yAt(src, sx);
              const cy = Math.min(sy, my) - 90 - Math.min(400, Math.abs(sx - mx) * 0.04);
              lines.push(`<path class="jump-arc" d="M ${sx} ${sy} Q ${(sx + mx) / 2} ${cy} ${mx} ${my}" stroke="${col}"><title>${esc(ivText(iv))}</title></path>`);
            }
          }
          lines.push(`<g class="iv-mark" data-tl="${esc(tl.id)}" transform="translate(${mx}, ${my})"><title>${esc(ivText(iv))}</title>`);
          lines.push(`<circle r="15" fill="url(#portalGrad)" opacity=".55"/>`);
          lines.push(`<circle class="spin" r="11" fill="none" stroke="${col}" stroke-width="1.6" stroke-dasharray="4 3"/>`);
          lines.push(`<circle r="7" fill="#0b0704" stroke="${col}" stroke-width="1.5"/>`);
          lines.push(`<text y="3.5" text-anchor="middle" font-size="9" fill="${col}">${iv.type === "remove" ? "✕" : iv.type === "travel" ? "⟲" : "+"}</text>`);
          lines.push(`<text class="lbl halo" y="-20" text-anchor="middle" font-size="9" fill="${col}">${esc(c ? c.name : "?")}</text>`);
          lines.push(`</g>`);
        });
      }
      lines.push(`</g>`);

      // event markers: small rings on the line; detail lives in the tooltip and the inspector
      const sim = getSim(tl);
      const canonSim = getSim(canonOf(tl.universe));
      const parentSim = tl.parentId && !tl.canon ? getSim(tlById(tl.parentId)) : null;
      const animate = fx.freshNodesFor.has(tl.id);
      let k = 0;
      for (const ev of w.events) {
        if (tl.canon) {
          if (!w.own.has(ev.id)) continue;
        } else if (ev.year < tl.divergeYear) continue;
        const r = sim.events.get(ev.id);
        if (!r) continue;
        const cr = canonSim.events.get(ev.id);
        if (r.status === "absent") {
          const parentHad = parentSim ? parentSim.events.get(ev.id)?.status !== "absent" : false;
          if (!parentHad && !tl.canon) continue;
        }
        const nc = tl.canon ? (r.status === "canon" ? "canon" : r.status === "absent" ? "absent" : r.status) : nodeClass(r, cr);
        const st = NODE_STYLE[nc] || NODE_STYLE.canon;
        const stroke = st.stroke || (tl.status === "pruned" ? "#6d6258" : isRoot ? u.color : color);
        const x = evX(tl.universe, ev);
        const y = g.f(x);
        const isSel = sel && sel.type === "event" && sel.tl === tl.id && sel.id === ev.id;
        const above = k % 2 === 1;
        const label = r.title.length > 26 ? r.title.slice(0, 25) + "…" : r.title;
        const deaths = (r.kills || []).filter((id) => sim.natives.get(id)?.cause?.eventId === ev.id);
        const film = ev.titleRef ? IX.t.get(ev.titleRef) : null;
        nodes.push(`<g class="node ${nc}${isSel ? " sel" : ""}${animate ? " pop-in" : ""}" data-tl="${esc(tl.id)}" data-ev="${esc(ev.id)}" transform="translate(${x}, ${y})" tabindex="0" role="button" aria-label="${esc(r.title + ", " + yearLabel(ev) + ", " + STATUS_TEXT[nc])}">`);
        nodes.push(`<g class="pop" style="animation-delay:${animate ? 0.5 + k * 0.05 : 0}s">`);
        nodes.push(`<circle r="20" fill="transparent"/>`);
        nodes.push(`<circle class="sel-halo" r="15" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="6"/>`);
        nodes.push(`<circle class="ring" r="${isRoot ? 7 : 6}" fill="${st.fill}" stroke="${stroke}" stroke-width="2.2"${nc === "absent" || ev.outsideTime ? ' stroke-dasharray="2.5 2.5"' : ""}/>`);
        if (st.glyph) nodes.push(`<text y="3.5" text-anchor="middle" font-size="8.5" fill="${stroke}">${st.glyph}</text>`);
        if (deaths.length) nodes.push(`<text x="9" y="-7" font-size="10" fill="#ff8c8c" class="halo">†</text>`);
        const fill = nc === "canon" ? (tl.status === "pruned" ? "#888" : "#e9d9bf") : stroke;
        nodes.push(`<text class="lbl halo" y="${above ? -15 : 22}" text-anchor="middle" fill="${fill}">${esc(label)}</text>`);
        nodes.push(`<text class="lbl lbl-year halo" y="${above ? -27 : 34}" text-anchor="middle">${esc(yearLabel(ev))}${film ? " · " + esc(film.badge || "") : ""}</text>`);
        nodes.push(`</g></g>`);
        k++;
      }
    }
    $("layerLines").innerHTML = lines.join("");
    $("layerNodes").innerHTML = nodes.join("");
    renderLifelines();
    applyTransform();
    fx.fresh.clear();
    fx.freshNodesFor.clear();
  }

  function renderLifelines() {
    const out = [];
    if (sel && sel.type === "char") {
      const c = charDef(sel.id);
      for (const row of LAY.rows) {
        const tl = row.tl;
        if (tl.status === "pruned") continue;
        const w = worldOf(tl);
        const sim = getSim(tl);
        if (!sim.instances.some((i) => i.charId === sel.id)) continue;
        const g = tlGeometry(tl);
        const segStart = tl.parentId ? tl.divergeYear : w.startYear;
        for (const l of E.lifelines(sim, sel.id, w.nowYear)) {
          const a = Math.max(l.start, segStart);
          const b = l.end;
          if (b < a) continue;
          const x1 = tl.parentId && a === segStart ? g.laneStartX : X(a);
          const x2 = Math.max(x1 + 6, l.fate === "alive" && b === w.nowYear ? g.endX : X(b));
          out.push(`<path class="life${l.kind !== "native" ? " variant" : ""}" d="${strandPath(g.f, x1, x2, 80)}" stroke="${c ? c.color : "#fff"}" stroke-width="14"><title>${esc((c ? c.name : "") + ` ${fmtYear(l.start)}–${l.fate === "alive" ? "present" : fmtYear(l.end)}`)}</title></path>`);
        }
      }
    }
    $("layerLife").innerHTML = out.join("");
  }

  function applyTransform() {
    $("world").setAttribute("transform", `translate(${view.x}, ${view.y}) scale(${view.scale})`);
    $("zoomLabel").textContent = Math.round(view.scale * 100) + "%";
    const map = $("map");
    map.classList.toggle("z-far", view.scale < 0.4);
    map.classList.toggle("z-mid", view.scale >= 0.4 && view.scale < 0.75);
    map.classList.toggle("z-near", view.scale >= 0.75 && view.scale < 1.1);
    map.style.setProperty("--inv", (1 / view.scale).toFixed(3));
    renderAxis();
  }

  function renderAxis() {
    if (!AX) return;
    const axis = $("axis");
    const w = axis.clientWidth || 800;
    const y0 = yearAtWorldX(-view.x / view.scale);
    const y1 = yearAtWorldX((w - view.x) / view.scale);
    const out = [];
    let lastX = -Infinity;
    for (let y = y0; y <= y1; y++) {
      const sx = view.x + X(y) * view.scale;
      const hasEv = AX.perYear.has(y);
      const major = y % 10 === 0;
      if (!hasEv && !major) continue;
      if (inGap(y) && !hasEv) continue;
      if (sx - lastX < 46) continue;
      lastX = sx;
      out.push(`<g class="${major || hasEv ? "major" : ""}"><line x1="${sx}" y1="${hasEv ? 16 : 21}" x2="${sx}" y2="30" stroke="${hasEv ? "#ffb347" : "rgba(255,160,60,.4)"}"/><text x="${sx + 3}" y="12" text-anchor="start">${esc(fmtYear(y))}</text></g>`);
    }
    for (const gp of AX.gaps) {
      const gx = view.x + ((X(gp.from) + XE(gp.to)) / 2) * view.scale;
      if (gx > 0 && gx < w) out.push(`<text x="${gx}" y="26" text-anchor="middle" fill="#5ef2d6">≈</text>`);
    }
    axis.innerHTML = out.join("");
  }

  // ------------------------------------------------------------ view / camera
  function viewportRect() {
    const vp = $("viewport");
    const r = vp.getBoundingClientRect();
    return { left: r.left, top: r.top, width: vp.clientWidth, height: vp.clientHeight };
  }

  function inspectorCover() {
    const insp = $("inspector");
    if (insp.hidden) return { right: 0, bottom: 0 };
    if (window.innerWidth <= 900) return { right: 0, bottom: insp.offsetHeight };
    return { right: insp.offsetWidth + 20, bottom: 0 };
  }

  function contentBounds() {
    if (!LAY.groups.length) return { x0: 0, x1: 1000, y0: -200, y1: 200 };
    return { x0: X(AX.lo) - 340, x1: XE(AX.hi) + 160, y0: LAY.groups[0].y0 - BAND_PAD - 10, y1: LAY.groups[LAY.groups.length - 1].y1 + BAND_PAD + 10 };
  }

  function fitView(animate = true) {
    const r = viewportRect();
    if (!r.width || !r.height) return;
    camPlaced = true;
    const cover = inspectorCover();
    const w = r.width - cover.right;
    const h = r.height - cover.bottom;
    const b = contentBounds();
    const scale = clamp(Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)), 0.02, 1.2);
    const target = { scale, x: (w - (b.x1 - b.x0) * scale) / 2 - b.x0 * scale, y: (h - (b.y1 - b.y0) * scale) / 2 - b.y0 * scale };
    animate ? animateView(target) : ((view = target), applyTransform());
  }

  /** Readable starting view: the first universe's lane, starting where its story gets busy. */
  function homeView(animate = true) {
    const r = viewportRect();
    if (!r.width || !r.height || !LAY.rows.length) return;
    camPlaced = true;
    const first = LAY.rows[0].tl;
    const w = worldOf(first);
    const busy = w.events.find((e) => e.year >= 1900) || w.events[0];
    const scale = clamp(Math.min(0.62, r.height / 900), 0.3, 0.8);
    const startX = busy ? X(busy.year) - 380 : X(w.startYear) - 300;
    const target = { scale, x: 24 - startX * scale, y: r.height * 0.32 - laneY(first) * scale };
    animate ? animateView(target) : ((view = target), applyTransform());
  }

  /*
   * Phones often lay the page out after the first frame (in-app browsers, background tabs,
   * link previews), so the map can still be 0×0 when boot places the camera. Place it as soon
   * as the map has a real size, and keep the same spot centred when the screen rotates or resizes.
   */
  let camPlaced = false;
  function watchViewportSize() {
    const vp = $("viewport");
    let last = { w: vp.clientWidth, h: vp.clientHeight };
    const onSize = () => {
      const w = vp.clientWidth, h = vp.clientHeight;
      if (!w || !h) return;
      if (!camPlaced) {
        homeView(false);
      } else if (last.w && last.h && (w !== last.w || h !== last.h)) {
        cancelAnimationFrame(camAnim);
        view.x += (w - last.w) / 2;
        view.y += (h - last.h) / 2;
        applyTransform();
      }
      last = { w, h };
    };
    if (window.ResizeObserver) new ResizeObserver(onSize).observe(vp);
    window.addEventListener("resize", onSize);
    window.addEventListener("orientationchange", () => setTimeout(onSize, 250));
    window.addEventListener("pageshow", onSize);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) onSize(); });
  }

  function focusPoint(wx, wy, scale = Math.max(view.scale, 0.85), animate = true) {
    const r = viewportRect();
    const cover = inspectorCover();
    const target = { scale, x: (r.width - cover.right) / 2 - wx * scale, y: (r.height - cover.bottom) / 2 - wy * scale };
    animate ? animateView(target) : ((view = target), applyTransform());
  }

  let camAnim = 0;
  function animateView(target, ms = 650) {
    cancelAnimationFrame(camAnim);
    const from = { ...view };
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, scale: from.scale + (target.scale - from.scale) * e };
      applyTransform();
      if (t < 1) camAnim = requestAnimationFrame(step);
    };
    camAnim = requestAnimationFrame(step);
  }

  function zoomAt(factor, sx, sy) {
    cancelAnimationFrame(camAnim);
    const next = clamp(view.scale * factor, 0.02, 3);
    const k = next / view.scale;
    view.x = sx - (sx - view.x) * k;
    view.y = sy - (sy - view.y) * k;
    view.scale = next;
    applyTransform();
  }

  function zoomCenter(f) {
    const r = viewportRect();
    zoomAt(f, r.width / 2, r.height / 2);
  }

  function toWorld(clientX, clientY) {
    const r = viewportRect();
    return { x: (clientX - r.left - view.x) / view.scale, y: (clientY - r.top - view.y) / view.scale };
  }

  function centerOnTimeline(tl, year) {
    ensureVisible(tl);
    computeLayout();
    renderMap();
    const w = worldOf(tl);
    const y0 = year ?? (tl.parentId ? tl.divergeYear : (w.events.find((e) => e.year >= 1900) || w.events[0] || { year: w.startYear }).year);
    focusPoint(X(y0) + 260, laneY(tl), Math.max(view.scale, 0.55));
  }

  function centerOnEvent(tl, ev) {
    ensureVisible(tl);
    computeLayout();
    renderMap();
    focusPoint(evX(tl.universe, ev), laneY(tl), Math.max(view.scale, 0.8));
  }

  // ------------------------------------------------------------ effects
  function fxBurst(x, y, color, rings = 3) {
    const layer = $("layerFx");
    let html = "";
    for (let i = 0; i < rings; i++) html += `<circle class="burst" cx="${x}" cy="${y}" r="10" stroke="${color}" stroke-width="${3 - i * 0.6}" style="animation-delay:${i * 0.12}s"/>`;
    for (let i = 0; i < 14; i++) {
      const a = (Math.PI * 2 * i) / 14 + Math.random() * 0.3;
      const d = 30 + Math.random() * 50;
      html += `<circle class="spark" cx="${x}" cy="${y}" r="${1.5 + Math.random() * 2}" fill="${color}" style="--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;animation-delay:${Math.random() * 0.15}s"/>`;
    }
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.innerHTML = html;
    layer.appendChild(g);
    setTimeout(() => g.remove(), 1300);
  }

  function fxComet(from, to, color, ms, done) {
    const layer = $("layerFx");
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const cy = Math.min(from.y, to.y) - 110 - Math.min(400, Math.abs(from.x - to.x) * 0.05);
    const cx = (from.x + to.x) / 2;
    g.innerHTML = `<path d="M ${from.x} ${from.y} Q ${cx} ${cy} ${to.x} ${to.y}" fill="none" stroke="${color}" stroke-opacity=".25" stroke-width="2" stroke-dasharray="4 6"/><polyline fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" opacity=".7"/><circle r="7" fill="#fff"/><circle r="16" fill="${color}" opacity=".35"/>`;
    layer.appendChild(g);
    const [, trail, head, halo] = g.children;
    const pts = [];
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const x = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * cx + e * e * to.x;
      const y = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * cy + e * e * to.y;
      pts.push(`${x},${y}`);
      if (pts.length > 18) pts.shift();
      trail.setAttribute("points", pts.join(" "));
      head.setAttribute("cx", x);
      head.setAttribute("cy", y);
      halo.setAttribute("cx", x);
      halo.setAttribute("cy", y);
      if (t < 1) requestAnimationFrame(step);
      else {
        g.remove();
        done();
      }
    };
    requestAnimationFrame(step);
  }

  function fxSparksAlong(tl) {
    if (laneY(tl) == null) return;
    const g = tlGeometry(tl);
    const x0 = g.laneStartX;
    const x1 = g.endX;
    for (let i = 0; i < 6; i++) setTimeout(() => fxBurst(x0 + Math.random() * (x1 - x0), g.y, "#ff4d4d", 1), i * 90);
  }

  // ------------------------------------------------------------ actions
  /** Perform an intervention with animation. op: remove|insert|travel */
  function engage({ op, tlId, charId, year, departYear, def }, opts = {}) {
    const source = tlById(tlId) || firstRoot();
    const iv = { type: op, charId, year };
    if (op === "travel") {
      iv.fromTimeline = source.id;
      iv.departYear = departYear;
    }
    const c = charDef(charId, def);
    if (def) iv.def = def;
    else if (c && op !== "remove") iv.def = defOf(c);
    const host = hostAt(source.id, year);
    ensureVisible(host);
    ensureVisible(source);
    computeLayout();
    renderMap();
    const hostY = laneY(host);
    const point = { x: X(year) - CURVE, y: yAt(host, X(year) - CURVE) };
    const finish = () => {
      const tl = forkAt(source.id, year, iv, opts);
      const a = analysis(tl);
      const vs = a.vsParent;
      log(`${tl.name}: new branch of ${uniOf(tl).name} at ${fmtYear(year)}. ${ivText(tl.own[0])}. ${vs.eventChanges.length} event(s) and ${vs.charChanges.length} fate(s) change.`, "branch", tl.id);
      if (!opts.quiet) {
        sel = { type: "timeline", tl: tl.id };
        S.focusTl = tl.id;
      }
      save();
      renderAll();
      fxBurst(point.x, point.y, op === "remove" ? "#ff4d4d" : op === "travel" ? "#ffd166" : "#5ef2d6");
      if (!opts.quiet) {
        toast(`⑂ Branch created: ${tl.name}. The timeline you changed is untouched.`, "good");
        setTimeout(() => {
          const ny = laneY(tl);
          focusPoint(X(year) + 260, Math.abs(ny - hostY) < 450 ? (hostY + ny) / 2 : ny - 60, Math.max(0.55, Math.min(view.scale, 1)));
        }, 250);
      }
    };
    if (!opts.quiet) focusPoint(point.x + 120, hostY, Math.max(0.5, Math.min(view.scale, 0.9)));
    const delay = opts.quiet ? 0 : 450;
    if (op === "travel") {
      const sy = laneY(source) ?? hostY;
      const from = { x: X(departYear), y: sy };
      setTimeout(() => {
        fxBurst(from.x, from.y, "#ffd166", 2);
        fxComet(from, point, "#ffd166", 1000, finish);
      }, delay);
    } else if (op === "remove") {
      setTimeout(() => {
        fxBurst(point.x, point.y, "#ff4d4d", 4);
        setTimeout(finish, 450);
      }, delay);
    } else {
      setTimeout(() => fxComet({ x: point.x - 200, y: point.y - 260 }, point, "#5ef2d6", 750, finish), delay);
    }
    if (!opts.quiet) closeDrawer();
  }

  function closeBranch(tl) {
    if (!tl || tl.canon) return;
    fx.collapsing.add(tl.id);
    renderMap();
    setTimeout(() => {
      fx.collapsing.delete(tl.id);
      const parentName = tlById(tl.parentId)?.name || "its parent";
      removeTimeline(tl);
      log(`${tl.name} closed: what was taken was returned, so the branch folded back into ${parentName}.`, "close");
      toast(`Branch closed. “${tl.name}” folded back into its parent.`, "good");
      save();
      renderAll();
    }, 950);
  }

  function removeTimeline(tl) {
    for (const k of S.timelines.filter((t) => t.parentId === tl.id)) k.parentId = tl.parentId;
    S.timelines = S.timelines.filter((t) => t.id !== tl.id);
    simCache.delete(tl.id);
    anaCache.delete(tl.id);
    delete S.collapsed[tl.id];
    if (sel && sel.tl === tl.id) sel = null;
    if (S.focusTl === tl.id) S.focusTl = tl.parentId;
  }

  function prune(tl, reason) {
    if (tl.canon) return;
    const victims = [tl, ...descendants(tl).filter((d) => !d.canon && !d.anchored && d.status === "active")];
    for (const v of victims) {
      v.status = "pruned";
      v.pruneAt = null;
      v.prunedAt = Date.now();
      fx.pruning.add(v.id);
      fxSparksAlong(v);
    }
    log(`${tl.name} pruned by the TVA (${reason})${victims.length > 1 ? ` along with ${victims.length - 1} branch(es) that grew from it` : ""}.`, "prune", tl.id);
    toast(`✂ PRUNED: “${tl.name}” was reset by the TVA.`, "nexus");
    if (S.focusTl && victims.some((v) => v.id === S.focusTl)) S.focusTl = "u:" + tl.universe;
    save();
    renderAll();
    setTimeout(() => victims.forEach((v) => fx.pruning.delete(v.id)), 1300);
  }

  function wardenTick() {
    if (!booted) return;
    let changed = false;
    const now = Date.now();
    for (const tl of S.timelines) {
      if (tl.status !== "active") continue;
      const watch = S.settings.tva && !tl.anchored && isNexus(tl);
      if (watch) {
        if (!tl.pruneAt) {
          tl.pruneAt = now + PRUNE_MS;
          changed = true;
          log(`NEXUS EVENT: ${tl.name} crossed the red line (Δ${severity(tl)} ≥ ${S.settings.redLine}). The TVA is moving in.`, "nexus", tl.id);
          toast(`⚠ NEXUS EVENT on “${tl.name}”. Anchor it or close it within ${PRUNE_MS / 1000}s, or it gets pruned.`, "nexus");
        } else if (now >= tl.pruneAt) {
          prune(tl, `divergence Δ${severity(tl)}`);
          return;
        }
      } else if (tl.pruneAt) {
        tl.pruneAt = null;
        changed = true;
      }
    }
    if (changed) {
      save();
      renderAll();
    }
    document.querySelectorAll("[data-cd]").forEach((el) => {
      const tl = tlById(el.getAttribute("data-cd"));
      if (tl && tl.pruneAt) el.textContent = `NEXUS · PRUNING IN ${Math.max(0, Math.ceil((tl.pruneAt - now) / 1000))}s`;
    });
    const cd = document.querySelector("[data-insp-cd]");
    if (cd) {
      const tl = tlById(cd.getAttribute("data-insp-cd"));
      if (tl && tl.pruneAt) cd.textContent = `Pruning in ${Math.max(0, Math.ceil((tl.pruneAt - now) / 1000))}s`;
    }
    if (!S.settings.tva && S.settings.freeWill && now > freeWillTimer) {
      freeWillTimer = now + 4500 + Math.random() * 3000;
      spawnSpontaneous();
    }
  }

  function spawnSpontaneous() {
    const count = S.timelines.filter((t) => t.spontaneous && t.status === "active").length;
    if (count >= MAX_SPONTANEOUS) return;
    const act = LAY.rows.map((r) => r.tl).filter((t) => t.status === "active");
    if (!act.length) return;
    const host = act[Math.floor(Math.random() * act.length)];
    const w = worldOf(host);
    const lo = host.parentId ? host.divergeYear + 1 : w.startYear;
    const candidates = w.events.filter((e) => e.year > lo && e.year < w.nowYear && !e.outsideTime);
    if (!candidates.length) return;
    const ev = candidates[Math.floor(Math.random() * candidates.length)];
    const year = Math.max(lo, ev.year - Math.floor(Math.random() * 3));
    const archs = Object.keys(DOC.archetypes);
    const arch = archs[Math.floor(Math.random() * archs.length)];
    const name = WANDERERS[Math.floor(Math.random() * WANDERERS.length)];
    const id = "w" + S.seq;
    engage({ op: "insert", tlId: host.id, charId: id, year, def: { name, archetype: arch, color: "#b9b9b9", from: "nowhere" } }, { quiet: true, spontaneous: true, name: `≈ ${name} · ${fmtYear(year)}` });
  }

  // ------------------------------------------------------------ selection
  function selectTimeline(id, { center = false } = {}) {
    const tl = tlById(id);
    if (!tl) return;
    sel = { type: "timeline", tl: id };
    S.focusTl = id;
    ensureVisible(tl);
    closeDrawer();
    save();
    renderAll();
    if (center) centerOnTimeline(tl);
  }

  function selectEvent(tlId, evId, { center = false } = {}) {
    const tl = tlById(tlId);
    if (!tl) return;
    sel = { type: "event", tl: tlId, id: evId };
    S.focusTl = tlId;
    closeDrawer();
    save();
    renderAll();
    if (center && IX.e.has(evId)) centerOnEvent(tl, IX.e.get(evId));
  }

  function selectChar(id) {
    sel = sel && sel.type === "char" && sel.id === id ? null : { type: "char", id, tl: S.focusTl };
    if (sel) closeDrawer();
    renderAll();
  }

  function selectTitle(id) {
    sel = { type: "title", id, tl: S.focusTl };
    closeDrawer();
    renderAll();
  }

  // ------------------------------------------------------------ avatars & badges
  // ------------------------------------------------------------ original artwork (no official images)
  const shade = (hex, k) => {
    const n = parseInt(String(hex).slice(1), 16);
    if (!Number.isFinite(n)) return hex;
    const f = (v) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
    return "#" + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, "0")).join("");
  };

  /** A dossier portrait drawn from the character's colour, archetype and role: a silhouette, never a likeness. */
  function avatarSvg(c, opts = {}) {
    const gone = !!opts.gone;
    const color = gone ? "#7a7068" : c.color || "#ffb347";
    const ini = initials(c.name);
    const arch = DOC.archetypes[c.archetype];
    const villain = c.role === "villain";
    const h = hashStr(c.id + "|" + c.name);
    const rnd = rng(h);
    const dark = "#120a05";
    const suit = shade(color, -0.25);
    const deep = shade(color, -0.6);
    const head = shade(color, -0.72);
    // backdrop: rays or rings, seeded per character
    const bg = [];
    if (h % 2) for (let i = 0; i < 12; i++) bg.push(`<path d="M20 20 L${(20 + 22 * Math.cos((i * Math.PI) / 6)).toFixed(1)} ${(20 + 22 * Math.sin((i * Math.PI) / 6)).toFixed(1)} L${(20 + 22 * Math.cos(((i + 0.45) * Math.PI) / 6)).toFixed(1)} ${(20 + 22 * Math.sin(((i + 0.45) * Math.PI) / 6)).toFixed(1)}Z" fill="${color}" opacity=".08"/>`);
    else for (let r = 6; r < 19; r += 3.2) bg.push(`<circle cx="20" cy="17" r="${r}" fill="none" stroke="${color}" stroke-opacity=".1"/>`);
    // headgear by a seeded style: bare, visor, cowl, crest, horns (villains lean to horns and cowls)
    const styles = villain ? ["horns", "cowl", "visor", "horns", "bare"] : ["bare", "visor", "cowl", "crest", "bare", "visor"];
    const style = styles[(h >>> 5) % styles.length];
    let gear = "";
    if (style === "visor") gear = `<rect x="13.2" y="14.6" width="13.6" height="3" rx="1.5" fill="${color}"/>`;
    else if (style === "cowl") gear = `<path d="M12.6 19 C12.4 10.5 15.8 8.6 20 8.6 C24.2 8.6 27.6 10.5 27.4 19 L25.4 16.4 L23.6 17.2 H16.4 L14.6 16.4 Z" fill="${suit}"/><path d="M15.6 15.4 l3 .9 M24.4 15.4 l-3 .9" stroke="${color}" stroke-width="1.3" stroke-linecap="round"/>`;
    else if (style === "crest") gear = `<path d="M18.6 9.6 L20 4.4 L21.4 9.6 Z" fill="${color}"/><path d="M13.4 13.6 C14 9.6 26 9.6 26.6 13.6" fill="none" stroke="${color}" stroke-width="1.6"/>`;
    else if (style === "horns") gear = `<path d="M14.6 11.6 C12.4 9.2 12 6 13 3.8 C14.2 6.6 15.8 8.6 17.2 9.6 Z M25.4 11.6 C27.6 9.2 28 6 27 3.8 C25.8 6.6 24.2 8.6 22.8 9.6 Z" fill="${color}"/>`;
    const eyes = style === "visor" ? "" : `<path d="M16.4 16.2 h2.2 M21.4 16.2 h2.2" stroke="${villain ? "#ff6b6b" : shade(color, 0.55)}" stroke-width="1.2" stroke-linecap="round"/>`;
    const collar = rnd() < 0.5 ? `<path d="M15.2 27.2 L20 31.6 L24.8 27.2" fill="none" stroke="${color}" stroke-width="1.1" opacity=".8"/>` : `<path d="M11 31 C14 28.6 26 28.6 29 31" fill="none" stroke="${color}" stroke-width="1" opacity=".6"/>`;
    return `<svg class="${opts.cls || "avatar"}" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="18.6" fill="${dark}"/>
      ${bg.join("")}
      <path d="M5.1 31 C8.6 27.6 13.6 26 20 26 C26.4 26 31.4 27.6 34.9 31 A18.5 18.5 0 0 1 5.1 31 Z" fill="${suit}"/>
      <path d="M5.1 31 C8.6 27.6 13.6 26 20 26 C26.4 26 31.4 27.6 34.9 31" fill="none" stroke="${color}" stroke-width="1.1"/>
      <rect x="17.6" y="21.4" width="4.8" height="5.4" fill="${deep}"/>
      <ellipse cx="20" cy="15.8" rx="6.6" ry="7.4" fill="${head}" stroke="${color}" stroke-width="1"/>
      ${gear}${eyes}${collar}
      <text x="20" y="36.6" text-anchor="middle" font-size="5.4" font-weight="800" fill="${shade(color, 0.7)}" font-family="inherit" letter-spacing=".3">${esc(ini)}</text>
      <circle cx="20" cy="20" r="18.6" fill="none" stroke="${color}" stroke-opacity="${villain ? 0.9 : 0.55}" stroke-width="${villain ? 1.4 : 1}" ${opts.dashed || gone ? 'stroke-dasharray="3 2"' : ""}/>
      <circle cx="33" cy="33" r="5.8" fill="#0b0704" stroke="${color}" stroke-width=".9"/>
      <text x="33" y="35.6" text-anchor="middle" font-size="6.6" fill="${color}">${esc(arch ? arch.glyph : "?")}</text>
      ${gone ? `<line x1="8" y1="32" x2="32" y2="8" stroke="#ff4d4d" stroke-width="2" opacity=".85"/>` : ""}
    </svg>`;
  }

  /** A seeded geometric motif for covers and crests. */
  function motif(seed, color, cx, cy, R) {
    const kind = seed % 5;
    const out = [];
    if (kind === 0) for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8; out.push(`<path d="M${cx} ${cy} L${(cx + R * Math.cos(a)).toFixed(1)} ${(cy + R * Math.sin(a)).toFixed(1)} L${(cx + R * Math.cos(a + 0.18)).toFixed(1)} ${(cy + R * Math.sin(a + 0.18)).toFixed(1)}Z" fill="${color}" opacity=".22"/>`); }
    else if (kind === 1) for (let r = R * 0.18; r < R; r += R * 0.16) out.push(`<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="none" stroke="${color}" stroke-opacity=".28" stroke-width="${(R / 30).toFixed(2)}"/>`);
    else if (kind === 2) for (let i = -4; i <= 4; i++) out.push(`<path d="M${(cx - R).toFixed(1)} ${(cy + i * R * 0.24 + R * 0.4).toFixed(1)} L${cx} ${(cy + i * R * 0.24 - R * 0.1).toFixed(1)} L${(cx + R).toFixed(1)} ${(cy + i * R * 0.24 + R * 0.4).toFixed(1)}" fill="none" stroke="${color}" stroke-opacity=".24" stroke-width="${(R / 22).toFixed(2)}"/>`);
    else if (kind === 3) for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; out.push(`<ellipse cx="${cx}" cy="${cy}" rx="${R}" ry="${(R * 0.32).toFixed(1)}" transform="rotate(${(a * 180) / Math.PI} ${cx} ${cy})" fill="none" stroke="${color}" stroke-opacity=".26" stroke-width="${(R / 34).toFixed(2)}"/>`); }
    else { const pts = []; for (let i = 0; i < 10; i++) { const r = i % 2 ? R * 0.42 : R; const a = (i * Math.PI) / 5 - Math.PI / 2; pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`); } out.push(`<polygon points="${pts.join(" ")}" fill="${color}" opacity=".2"/><circle cx="${cx}" cy="${cy}" r="${(R * 0.3).toFixed(1)}" fill="none" stroke="${color}" stroke-opacity=".4"/>`); }
    return out.join("");
  }


  /** Generated crest for a film or series: no official logos, just an original badge. */
  /** Generated crest for a film or series: no official logos, just an original badge. Shape follows the kind. */
  function badgeSvg(t, cls = "badge-svg") {
    const u = IX.u.get(t.universe);
    const color = u ? u.color : "#ffb347";
    const abbr = (t.badge || initials(t.name)).slice(0, 6);
    const fs = abbr.length > 4 ? 8.5 : abbr.length > 2 ? 10.5 : 13;
    const shape = t.kind === "series" ? `<rect x="4" y="8" width="40" height="32" rx="7"/>` : t.kind === "animated" ? `<circle cx="24" cy="24" r="21"/>` : t.kind === "film" ? `<path d="M24 2 L44 12 V34 L24 46 L4 34 V12 Z"/>` : `<path d="M24 2 L46 24 L24 46 L2 24 Z"/>`;
    return `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true">
      <g fill="#140d08" stroke="${color}" stroke-width="1.6">${shape}</g>
      ${motif(hashStr(t.id), color, 24, 24, 19)}
      <rect x="7" y="${24 - fs * 0.62}" width="34" height="${fs * 1.24}" rx="2" fill="#0b0704" fill-opacity=".82"/>
      <text x="24" y="${24 + fs * 0.36}" text-anchor="middle" font-size="${fs}" font-weight="800" fill="#fff4e0" font-family="inherit" letter-spacing=".5">${esc(abbr)}</text>
    </svg>`;
  }

  /** A full original cover for a title: seeded motif, universe colours, the name set in big type. */
  function posterSvg(t) {
    const u = IX.u.get(t.universe);
    const color = u ? u.color : "#ffb347";
    const h = hashStr(t.id);
    const words = String(t.name).replace(/[:–—]/g, " ").toUpperCase().split(/\s+/).filter(Boolean);
    const lines = [];
    for (const w of words) {
      const last = lines[lines.length - 1];
      if (last && (last + " " + w).length <= 11) lines[lines.length - 1] = last + " " + w;
      else lines.push(w);
    }
    const shown = lines.slice(0, 4);
    if (lines.length > 4) shown[3] = shown[3].slice(0, 9) + "…";
    const longest = Math.max(...shown.map((l) => l.length), 4);
    const fs = Math.min(22, Math.floor(104 / (longest * 0.56)));
    const top = 118 - shown.length * fs * 0.95;
    const year = (t.released || "").slice(0, 4);
    const tag = (KIND_LABEL[t.kind] || t.kind || "").toUpperCase();
    return `<svg class="poster" viewBox="0 0 120 170" role="img" aria-label="${esc("Generated cover for " + t.name)}">
      <rect width="120" height="170" rx="8" fill="#0e0906"/>
      <rect y="0" width="120" height="96" rx="8" fill="${shade(color, -0.78)}"/>
      ${motif(h, color, 60, 52 + (h % 9), 54)}
      ${motif(h >>> 3, shade(color, 0.4), 60, 52, 22)}
      <path d="M0 ${96 - (h % 13)} L120 ${84 + (h % 17)} V170 H0 Z" fill="#0e0906"/>
      <path d="M0 ${96 - (h % 13)} L120 ${84 + (h % 17)}" stroke="${color}" stroke-width="1.4"/>
      ${shown.map((l, i) => `<text x="60" y="${(top + i * fs * 0.95 + fs * 0.8).toFixed(1)}" text-anchor="middle" font-size="${fs}" font-weight="900" fill="#fff3df" style="font-family:'Bebas Neue','Oswald',Impact,'Arial Narrow',sans-serif" letter-spacing=".5">${esc(l)}</text>`).join("")}
      <text x="60" y="140" text-anchor="middle" font-size="6.5" fill="${color}" letter-spacing="1.6" font-family="inherit">${esc(tag)}${year ? " · " + esc(year) : ""}</text>
      <text x="60" y="160" text-anchor="middle" font-size="4.6" fill="#a89a88" letter-spacing="1.2" font-family="inherit">FAN CHRONICLE · NOT AN OFFICIAL COVER</text>
      <rect x=".5" y=".5" width="119" height="169" rx="8" fill="none" stroke="${color}" stroke-opacity=".5"/>
    </svg>`;
  }

  /** Contributor artwork (with its credit) if the data provides it, otherwise the generated art. */
  function artOr(x, fallback, cls) {
    if (!x.image) return fallback;
    return `<figure class="${cls}"><img src="${esc(x.image)}" alt="${esc(x.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.closest('figure').classList.add('broken')"/>${x.imageCredit ? `<figcaption>${esc(x.imageCredit)}</figcaption>` : ""}</figure>`;
  }


  function initials(name) {
    const parts = String(name).replace(/\(.*?\)/g, "").replace(/^(Dr\.|The|A|An|Old|King|Captain)\s+/i, "").split(/[\s/]+/).filter(Boolean);
    if (!parts.length) return "?";
    return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function charStatus(sim, w, c) {
    if (!c.custom && inWorld(w, c.id)) {
      const f = E.nativeFate(sim, c.id);
      const variants = sim.instances.filter((i) => i.charId === c.id && i.kind !== "native");
      let text = f.fate === "alive" ? "Alive at the end" : f.fate === "dead" ? `Dies ${fmtYear(f.year)}` : f.fate === "erased" ? `Removed ${fmtYear(f.year)}` : "Never exists";
      if (variants.length) text += ` · ${variants.length} variant${variants.length > 1 ? "s" : ""}`;
      return { cls: f.fate, text, gone: f.fate === "never" || f.fate === "erased", here: true };
    }
    const inst = sim.instances.filter((i) => i.charId === c.id);
    if (!inst.length) return { cls: "never", text: c.custom ? "Not in this timeline" : `From ${IX.u.get(c.universe)?.name || "elsewhere"}`, gone: false, here: false };
    const alive = inst.find((i) => i.fate === "alive");
    return alive ? { cls: "alive", text: `Here since ${fmtYear(alive.start)}`, here: true } : { cls: "erased", text: `Gone ${fmtYear(inst[0].end)}`, gone: true, here: true };
  }

  // ------------------------------------------------------------ roster
  function renderRoster() {
    const focus = focusTl();
    const w = worldOf(focus);
    $("focusName").textContent = focus.name;
    const sim = getSim(focus);
    const q = $("charSearch").value.trim().toLowerCase();
    const uniSel = $("rosterUni");
    const opts = [`<option value="">This timeline's universe</option>`, `<option value="*">Every universe</option>`, ...DOC.universes.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`)];
    if (uniSel.dataset.sig !== String(DOC.universes.length) + DOC.universes.map((u) => u.id).join()) {
      uniSel.innerHTML = opts.join("");
      uniSel.dataset.sig = String(DOC.universes.length) + DOC.universes.map((u) => u.id).join();
    }
    uniSel.value = S.rosterUni || "";
    let list;
    if (!S.rosterUni) list = [...w.characters, ...S.customChars];
    else if (S.rosterUni === "*") list = [...DOC.characters, ...S.customChars];
    else list = DOC.characters.filter((c) => c.universe === S.rosterUni);
    const match = (c) => !q || [c.name, c.alias, c.playedBy, DOC.archetypes[c.archetype]?.label, IX.u.get(c.universe)?.name].some((s) => s && String(s).toLowerCase().includes(q));
    const shown = list.filter(match);
    const groups = new Map();
    for (const c of shown) {
      const k = c.custom ? "__custom" : c.universe;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
    const html = [];
    for (const [k, cs] of groups) {
      const u = IX.u.get(k);
      html.push(`<div class="group-label" style="--gc:${k === "__custom" ? "#5ee6d0" : u ? u.color : "#ff9d3c"}"><b>${k === "__custom" ? "YOUR CHARACTERS" : esc((u ? u.name : k).toUpperCase())}</b><span>${cs.length}</span></div>`);
      for (const c of cs.slice(0, 400)) {
        const st = charStatus(sim, w, c);
        const arch = DOC.archetypes[c.archetype];
        const isSel = sel && sel.type === "char" && sel.id === c.id;
        const native = !c.custom && inWorld(w, c.id);
        const tip = [arch ? `${arch.glyph} ${arch.label}` : "", c.born != null ? `born ${c.bornApprox ? "c. " : ""}${fmtYear(c.born)}` : "", c.playedBy ? `played by ${c.playedBy}` : ""].filter(Boolean).join(" · ");
        html.push(`<div class="char-card${isSel ? " sel" : ""}${st.gone ? " gone" : ""}" data-char="${esc(c.id)}" tabindex="0" title="${esc(tip)}">
          ${avatarSvg(c, { gone: st.gone })}
          <div class="cc-main"><div class="cc-name">${esc(c.name)}${c.custom ? '<i class="mine">YOURS</i>' : c.role === "villain" ? '<i class="vil">VILLAIN</i>' : ""}</div><div class="cc-status ${st.cls}">${esc(st.text)}</div></div>
          <div class="cc-actions">${native
            ? `<button data-act="travel" data-char="${esc(c.id)}" title="Send back in time" aria-label="Send ${esc(c.name)} back in time">⟲</button><button data-act="remove" data-char="${esc(c.id)}" class="danger" title="Remove from a timeline" aria-label="Remove ${esc(c.name)}">✕</button>`
            : `<button data-act="drop" data-char="${esc(c.id)}" title="${c.custom ? "Drop" : "Cross over"} into ${esc(focus.name)}" aria-label="Drop ${esc(c.name)} in">⇣</button>${st.here ? `<button data-act="remove" data-char="${esc(c.id)}" class="danger" aria-label="Remove ${esc(c.name)}">✕</button>` : ""}`}</div>
        </div>`);
      }
    }
    $("charList").innerHTML = html.join("") || `<p class="hint">No characters match.</p>`;
    $("charCount").textContent = shown.length;
  }

  // ------------------------------------------------------------ library (titles)
  function renderLibrary() {
    const q = $("libSearch").value.trim().toLowerCase();
    const kind = $("libKind").value;
    const sort = $("libSort").value;
    let list = DOC.titles.filter((t) => (!kind || t.kind === kind) && (!q || [t.name, t.creators, t.plot, IX.u.get(t.universe)?.name].some((s) => s && s.toLowerCase().includes(q))));
    const html = [];
    if (sort === "release") {
      list = [...list].sort((a, b) => (a.released || "9999").localeCompare(b.released || "9999"));
      for (const t of list) html.push(libItem(t));
    } else {
      for (const u of DOC.universes) {
        const ts = list.filter((t) => t.universe === u.id).sort((a, b) => (a.released || "").localeCompare(b.released || ""));
        if (!ts.length) continue;
        html.push(`<div class="group-label" style="--gc:${u.color}"><b>${esc(u.name.toUpperCase())}</b><span>${ts.length}</span></div>`);
        for (const t of ts) html.push(libItem(t));
      }
    }
    $("libList").innerHTML = html.join("") || `<p class="hint">No titles match.</p>`;
    $("libCount").textContent = list.length;
  }

  function libItem(t) {
    const isSel = sel && sel.type === "title" && sel.id === t.id;
    return `<div class="lib-item${isSel ? " sel" : ""}" data-title="${esc(t.id)}" tabindex="0">${badgeSvg(t)}<div style="min-width:0;flex:1"><div class="cc-name">${esc(t.name)}</div>
      <div class="sub-line">${esc(KIND_LABEL[t.kind] || t.kind)}${t.released ? " · " + esc(t.released.slice(0, 4)) : ""}${t.plotHoles.length ? ` · <span class="hole-count">⚠ ${t.plotHoles.length}</span>` : ""}</div></div></div>`;
  }

  function renderHoles() {
    const q = $("holeSearch").value.trim().toLowerCase();
    const has = (...xs) => !q || xs.some((x) => x && String(x).toLowerCase().includes(q));
    const html = [];
    let total = 0;
    const holeList = (hs) => hs.map((h) => `<div class="hole">${esc(h)}</div>`).join("");
    for (const u of DOC.universes) {
      const cards = [];
      let n = 0;
      const uh = has(u.name) ? u.plotHoles : u.plotHoles.filter((h) => has(h));
      if (uh.length) {
        n += uh.length;
        cards.push(`<div class="hole-card"><div class="hole-card-head" data-hole-uni="${esc(u.id)}"><span class="tl-swatch" style="color:${u.color}"></span><span class="hc-name">${esc(u.name)}</span><span class="hc-meta">TIMELINE</span></div>${holeList(uh)}</div>`);
      }
      const ts = DOC.titles.filter((t) => t.universe === u.id && t.plotHoles.length).sort((a, b) => (a.released || "").localeCompare(b.released || ""));
      for (const t of ts) {
        const hs = has(t.name) ? t.plotHoles : t.plotHoles.filter((h) => has(h));
        if (!hs.length) continue;
        n += hs.length;
        cards.push(`<div class="hole-card"><div class="hole-card-head" data-title="${esc(t.id)}">${badgeSvg(t, "badge-mini")}<span class="hc-name">${esc(t.name)}</span><span class="hc-meta">${esc((t.released || "").slice(0, 4))}</span></div>${holeList(hs)}</div>`);
      }
      if (cards.length) {
        total += n;
        html.push(`<div class="group-label" style="--gc:${u.color}"><b>${esc(u.name.toUpperCase())}</b><span>${n}</span></div>`, ...cards);
      }
    }
    $("holeList").innerHTML = html.join("") || `<p class="hint">No plot holes match.</p>`;
    $("holeCount").textContent = total;
  }

  // ------------------------------------------------------------ timeline list
  function renderTimelineList() {
    const out = [];
    const walk = (tl, d) => {
      const sev = severity(tl);
      const nexus = isNexus(tl);
      const isSel = sel && sel.tl === tl.id && sel.type === "timeline";
      const color = tl.status === "pruned" ? "#777" : tl.color;
      const u = uniOf(tl);
      const ks = kids(tl).sort((a, b) => (a.canon === b.canon ? 0 : a.canon ? -1 : 1) || a.divergeYear - b.divergeYear);
      const badge = tl.canon ? `<span class="badge prime">${u.kind === "sacred" ? "SACRED" : "CANON"}</span>` : tl.status === "pruned" ? `<span class="badge pruned">PRUNED</span>` : nexus && !tl.anchored ? `<span class="badge nexus">NEXUS</span>` : tl.anchored ? `<span class="badge anchored">ANCHORED</span>` : `<span class="badge user">YOURS</span>`;
      const pct = Math.min(100, (sev / Math.max(S.settings.redLine * 1.5, 1)) * 100);
      const mark = Math.min(100, (S.settings.redLine / Math.max(S.settings.redLine * 1.5, 1)) * 100);
      const w = worldOf(tl);
      const isRoot = !tl.parentId;
      out.push(`<div class="tl-item${isSel ? " sel" : ""}${tl.status === "pruned" ? " pruned" : ""}${isRoot && S.hidden[tl.id] ? " hidden-tl" : ""}" data-tl="${esc(tl.id)}" tabindex="0" style="margin-left:${Math.min(d, 6) * 12}px">
        ${ks.length ? `<button class="tl-fold" data-fold="${esc(tl.id)}" title="${S.collapsed[tl.id] ? "Show" : "Hide"} branches">${S.collapsed[tl.id] ? "▸" : "▾"}</button>` : `<span class="tl-swatch" style="color:${color}"></span>`}
        <div style="min-width:0">
          <div class="tl-name" style="color:${tl.canon ? color : ""}">${esc(tl.name)}</div>
          <div class="tl-meta">${tl.parentId ? `from ${esc(fmtYear(tl.divergeYear))}` : `${esc(fmtYear(w.startYear))}–${esc(fmtYear(w.nowYear))}`} ${badge} ${!tl.canon ? `<span class="sev" title="Divergence Δ${sev}"><i style="width:${pct}%"></i><b style="left:${mark}%"></b></span> Δ${sev}` : ""}</div>
        </div>
        ${isRoot ? `<button class="small eye" data-eye="${esc(tl.id)}" title="${S.hidden[tl.id] ? "Show on map" : "Hide from map"}">${S.hidden[tl.id] ? "◌" : "◉"}</button>` : ""}
        <button class="small" data-tlmenu="${esc(tl.id)}" aria-label="Timeline actions">⋯</button>
      </div>`);
      if (!S.collapsed[tl.id]) ks.forEach((k) => walk(k, d + 1));
    };
    CANON.filter((t) => !t.parentId).forEach((r) => walk(r, 0));
    $("tlList").innerHTML = out.join("");
  }

  // ------------------------------------------------------------ inspector
  let lastInspKey = "";
  function renderInspector() {
    const insp = $("inspector");
    const body = $("inspBody");
    if (!sel) {
      insp.hidden = true;
      lastInspKey = "";
      return;
    }
    let html = "";
    if (sel.type === "timeline") html = inspTimeline(tlById(sel.tl));
    else if (sel.type === "event") html = inspEvent(tlById(sel.tl), sel.id);
    else if (sel.type === "char") html = inspChar(sel.id);
    else if (sel.type === "title") html = inspTitle(sel.id);
    if (!html) {
      sel = null;
      insp.hidden = true;
      return;
    }
    const key = sel.type + "|" + (sel.id || "") + "|" + (sel.type === "char" || sel.type === "title" ? "" : sel.tl);
    const same = key === lastInspKey && !insp.hidden;
    const openState = new Map();
    if (same) body.querySelectorAll("details > summary").forEach((s) => openState.set(s.textContent, s.parentElement.open));
    const scroll = insp.scrollTop;
    body.innerHTML = html;
    if (same) {
      body.querySelectorAll("details > summary").forEach((s) => {
        if (openState.has(s.textContent)) s.parentElement.open = openState.get(s.textContent);
      });
      insp.scrollTop = scroll;
    } else {
      insp.scrollTop = 0;
      if (!insp.hidden) {
        insp.style.animation = "none";
        void insp.offsetWidth;
        insp.style.animation = "";
      }
    }
    insp.hidden = false;
    lastInspKey = key;
  }

  /** A collapsible inspector section. Empty bodies render nothing. */
  function sec(label, body, { open = false, count = null } = {}) {
    if (!body) return "";
    return `<details class="insp-sec"${open ? " open" : ""}><summary>${esc(label)}${count != null ? ` <span>${count}</span>` : ""}</summary>${body}</details>`;
  }

  /** The discussion thread for whatever is selected (canon things only: your branches are private). */
  function discussCtx() {
    if (!sel) return null;
    if (sel.type === "title") {
      const t = IX.t.get(sel.id);
      return t ? { key: "title:" + t.id, label: t.name } : null;
    }
    if (sel.type === "char") {
      const c = charDef(sel.id);
      return c && !c.custom ? { key: "char:" + c.id, label: c.name } : null;
    }
    if (sel.type === "event") {
      const ev = IX.e.get(sel.id);
      return ev ? { key: "event:" + ev.id, label: ev.title } : null;
    }
    const tl = tlById(sel.tl);
    if (tl && tl.canon) {
      const u = uniOf(tl);
      return { key: "universe:" + u.id, label: u.name };
    }
    return null;
  }

  function discussBtn() {
    const c = discussCtx();
    return c ? `<button class="small" data-act="discuss" data-key="${esc(c.key)}" data-label="${esc(c.label)}">💬 Discuss</button>` : "";
  }

  function actionsBar(primary, row) {
    row = (row || "") + discussBtn();
    if (!primary && !row) return `<div class="insp-spacer"></div>`;
    return `<div class="insp-actions">${primary || ""}${row ? `<div class="row">${row}</div>` : ""}</div>`;
  }

  function gauge(sev) {
    const max = Math.max(S.settings.redLine * 1.6, sev + 1);
    return `<div class="gauge"><i style="width:${(sev / max) * 100}%"></i><b style="left:${(S.settings.redLine / max) * 100}%"></b></div>
      <div class="gauge-cap"><span>Δ${sev} divergence from canon</span><span>red line ${S.settings.redLine}</span></div>`;
  }

  function changesHtml(d, limit = 40) {
    if (!d) return "";
    const items = [...d.eventChanges.map((c) => `<div class="change ${c.kind}">${esc(c.text)}</div>`), ...d.charChanges.map((c) => `<div class="change char">${esc(c.text)}</div>`)];
    if (!items.length) return `<p class="insp-p dim">No visible changes yet. The intervention happened, but nothing downstream depended on it.</p>`;
    return items.slice(0, limit).join("") + (items.length > limit ? `<p class="insp-p dim">…and ${items.length - limit} more.</p>` : "");
  }

  function holesHtml(holes) {
    if (!holes || !holes.length) return "";
    return `<section class="holes-box"><div class="holes-head"><span>⚠ PLOT HOLES</span><span>${holes.length}</span></div>${holes.map((h) => `<div class="hole">${esc(h)}</div>`).join("")}</section>`;
  }

  function chips(ids, kind) {
    return ids.map((id) => {
      const c = charDef(id);
      if (!c) return "";
      return `<button class="chip ${kind}" data-act="open-char" data-char="${esc(id)}" style="--c:${c.color}">${esc(c.name)}</button>`;
    }).join("");
  }

  function inspTimeline(tl) {
    if (!tl) return "";
    const a = analysis(tl);
    const u = uniOf(tl);
    const w = worldOf(tl);
    const parent = tl.parentId ? tlById(tl.parentId) : null;
    const nexus = isNexus(tl);
    const sev = a.vsCanon.severity;
    const chipsTl = tl.canon
      ? `<span class="status-chip st-canon">${u.kind === "sacred" ? "SACRED TIMELINE" : u.kind === "branch" ? "CANON BRANCH" : "CANON REALITY"}</span>`
      : tl.status === "pruned" ? `<span class="status-chip st-absent">PRUNED</span>` : nexus ? `<span class="status-chip st-failed">NEXUS EVENT</span>` : `<span class="status-chip st-altered">UNDER REVIEW</span>`;
    let html = `<div class="insp-kicker">${tl.canon ? esc([u.designation, u.franchise].filter(Boolean).join(" · ") || "Canon") : `Your branch · from ${esc(parent?.name || "?")} · ${esc(fmtYear(tl.divergeYear))}`}</div>
      <div class="insp-title">${esc(tl.name)}</div>
      <div class="chips-line">${chipsTl}${tl.anchored && !tl.canon ? `<span class="status-chip st-restored">ANCHORED</span>` : ""}${tl.pruneAt && tl.status === "active" ? `<span class="status-chip st-failed" data-insp-cd="${esc(tl.id)}">Pruning in ${Math.max(0, Math.ceil((tl.pruneAt - Date.now()) / 1000))}s</span>` : ""}</div>`;
    if (tl.canon) {
      html += `<p class="insp-p">${esc(u.summary || "No summary yet. Add one in the Data Studio.")}</p>
        <p class="insp-p dim">${esc(fmtYear(w.startYear))} – ${esc(fmtYear(w.nowYear))}${u.kind === "branch" ? ` · splits from ${esc(IX.u.get(u.parent)?.name || "?")} in ${esc(fmtYear(u.divergeYear))}` : ""}${u.studio ? " · " + esc(u.studio) : ""}</p>`;
      html += holesHtml(u.plotHoles);
      const titles = DOC.titles.filter((t) => t.universe === u.id).sort((x, y) => (x.released || "").localeCompare(y.released || ""));
      html += sec("Movies & series", titles.length ? `<div class="mini-lib">${titles.map((t) => `<button class="mini-title" data-act="open-title" data-title="${esc(t.id)}" title="${esc(t.name)}">${badgeSvg(t, "badge-mini")}<span>${esc(t.name)}</span></button>`).join("")}</div>` : "", { count: titles.length });
      html += sec("Canon notes", u.canon ? `<p class="insp-p dim">${esc(u.canon)}</p>` : "");
    } else {
      html += `<div class="insp-label">Divergence from canon</div>${gauge(sev)}`;
      if (nexus && tl.status === "active") html += `<p class="warn-line">This branch crossed the red line. ${S.settings.tva && !tl.anchored ? "Anchor it or close it, or the TVA prunes it." : "Nobody is pruning it."}</p>`;
      html += sec("What you changed", tl.own.map((iv) => `<div class="change ${iv.type === "remove" ? "failed" : iv.type === "travel" ? "altered" : "new"}">${esc(ivText(iv))}${iv.type === "travel" ? `. They go home afterwards, and a variant stays behind.` : "."}</div>`).join("") + (tl.inherited.length ? `<p class="insp-p dim">Also carries ${tl.inherited.length} earlier change(s) from the branches above it.</p>` : ""), { open: true });
      const nChanges = a.vsParent ? a.vsParent.eventChanges.length + a.vsParent.charChanges.length : 0;
      html += sec("What happens because of it", changesHtml(a.vsParent), { open: nChanges <= 8, count: nChanges });
    }
    const rows = w.characters.map((c) => {
      const f = E.nativeFate(a.sim, c.id);
      return `<div class="cast-row" data-act="open-char" data-char="${esc(c.id)}">${avatarSvg(c, { cls: "", gone: f.fate === "never" || f.fate === "erased" })}<div class="grow"><div>${esc(c.name)}</div><div class="why">${esc(f.text)}</div></div></div>`;
    });
    const extras = a.sim.instances.filter((i) => i.kind !== "native").map((i) => {
      const c = charDef(i.charId, i.def) || { id: i.charId, name: i.charId, archetype: Object.keys(DOC.archetypes)[0], color: "#aaa" };
      return `<div class="cast-row">${avatarSvg(c, { cls: "", dashed: true })}<div class="grow"><div>${esc(c.name)} <span class="tag ${i.kind === "variant" ? "variant" : "custom"}">${i.kind === "variant" ? "VARIANT" : "OUTSIDER"}</span></div><div class="why">arrived ${esc(fmtYear(i.start))}${i.def?.from ? ` · from ${esc(i.def.from)}` : ""} · ${i.fate === "alive" ? "still here" : `gone ${esc(fmtYear(i.end))}`}</div></div></div>`;
    });
    html += sec("People", `<div class="cast-scroll">${extras.join("")}${rows.join("")}</div>`, { count: rows.length + extras.length });
    let primary = tl.status === "active" ? `<button class="primary" data-act="console" data-tl="${esc(tl.id)}">⟲ Change this timeline's past</button>` : "";
    let row = "";
    if (!tl.canon && tl.status === "active") {
      row += `<button class="small" data-act="anchor" data-tl="${esc(tl.id)}">${tl.anchored ? "⚓ Unanchor" : "⚓ Anchor"}</button><button class="small" data-act="close" data-tl="${esc(tl.id)}">↩ Close branch</button><button class="small danger" data-act="prune" data-tl="${esc(tl.id)}">✂ Prune</button>`;
    }
    if (!tl.canon) row += `<button class="small" data-act="rename" data-tl="${esc(tl.id)}">✎ Rename</button>`;
    if (tl.status === "pruned") row += `<button class="small danger" data-act="delete" data-tl="${esc(tl.id)}">🗑 Delete</button>`;
    row += `<button class="small" data-act="center" data-tl="${esc(tl.id)}">◎ Center</button>`;
    if (tl.canon) row += `<a class="btn small" href="editor/#universe=${encodeURIComponent(tl.universe)}" target="_blank" rel="noopener">✎ Edit data</a>`;
    return html + actionsBar(primary, row);
  }

  function titleCard(t) {
    const u = IX.u.get(t.universe);
    return `<div class="title-card">${artOr(t, posterSvg(t), "art-poster")}<div style="min-width:0">
      <div class="insp-kicker" style="padding-right:0">${esc((KIND_LABEL[t.kind] || t.kind).toUpperCase())}${t.released ? " · " + esc(t.released) : ""}</div>
      <div class="tc-name">${esc(t.name)}</div>
      <div class="insp-p dim" style="margin:6px 0 0">${t.creators ? esc(t.creators) : ""}${u ? `${t.creators ? " · " : ""}${esc(u.name)}` : ""}</div></div></div>`;
  }


  function inspTitle(id) {
    const t = IX.t.get(id);
    if (!t) return "";
    let html = titleCard(t);
    if (t.plot) html += `<p class="insp-p">${esc(t.plot)}</p>`;
    if (t.setYear) html += `<p class="insp-p dim">Set in ${esc(t.setYear)}</p>`;
    if (t.heroes.length) html += `<div class="chip-row"><span class="chip-lbl">HEROES</span>${chips(t.heroes, "hero")}</div>`;
    if (t.villains.length) html += `<div class="chip-row"><span class="chip-lbl">VILLAINS</span>${chips(t.villains, "villain")}</div>`;
    html += holesHtml(t.plotHoles);
    const evs = DOC.events.filter((e) => e.titleRef === id).sort((a, b) => a.year - b.year);
    html += sec("On the map", evs.length ? evs.map((e) => `<button class="ev-link" data-act="goto-event" data-ev="${esc(e.id)}"><b>${esc(yearLabel(e))}</b><span>${esc(e.title)}</span><i>${esc(uniCode(IX.u.get(e.universe) || { name: "", designation: "" }))}</i></button>`).join("") : `<p class="insp-p dim">Nothing from this title is on the map yet.</p>`, { open: true, count: evs.length });
    html += sec("Canon status", t.canon ? `<p class="insp-p dim">${esc(t.canon)}</p>` : "");
    return html + actionsBar("", `<a class="btn small" href="editor/#title=${encodeURIComponent(id)}" target="_blank" rel="noopener">✎ Edit in Data Studio</a>`);
  }

  function inspEvent(tl, evId) {
    if (!tl) return "";
    const ev = IX.e.get(evId);
    if (!ev) return "";
    const sim = getSim(tl);
    const canonSim = getSim(canonOf(tl.universe));
    const r = sim.events.get(evId);
    const cr = canonSim.events.get(evId);
    if (!r) return "";
    const nc = tl.canon ? (r.status === "canon" ? "canon" : r.status) : nodeClass(r, cr);
    let html = `<div class="insp-kicker">${esc(yearLabel(ev))} · ${esc(tl.name)}</div>
      <div class="insp-title">${esc(r.title)}</div>
      <div class="chips-line"><span class="status-chip st-${nc}">${STATUS_TEXT[nc]}</span>${ev.yearApprox ? `<span class="status-chip st-absent" title="The in-universe year isn't firmly established">APPROX. YEAR</span>` : ""}</div>
      <p class="insp-p">${esc(r.desc)}</p>`;
    if (nc !== "canon") html += `<p class="insp-p dim"><b style="color:var(--amber)">Why:</b> ${esc(cap(r.reason))}.</p>`;
    const film = ev.titleRef ? IX.t.get(ev.titleRef) : null;
    if (film) html += `<button class="from-link" data-act="open-title" data-title="${esc(film.id)}">${badgeSvg(film, "badge-mini")}<span>${esc(film.name)}</span><small>${esc((KIND_LABEL[film.kind] || "").toUpperCase())}${film.plotHoles.length ? ` · ⚠ ${film.plotHoles.length}` : ""}</small></button>`;
    if (cr && cr.status !== "absent" && (cr.title !== r.title || cr.status !== r.status)) html += sec("In canon", `<p class="insp-p dim">${esc(cr.title)}: ${esc(cr.desc)}</p>`, { open: true });
    const deaths = (r.kills || []).filter((id) => sim.natives.get(id)?.cause?.eventId === ev.id).map((id) => charDef(id)?.name || id);
    if (deaths.length) html += `<p class="warn-line">† Lost here: ${esc(deaths.join(", "))}</p>`;
    const castRows = (ev.cast || []).map((id) => {
      const c = charDef(id);
      if (!c) return "";
      const here = E.isAliveAt(sim, id, ev.year);
      return `<div class="cast-row" data-act="open-char" data-char="${esc(id)}">${avatarSvg(c, { cls: "", gone: !here })}<div class="grow"><div>${esc(c.name)}</div><div class="why">${here ? "present" : esc(E.nativeFate(sim, id).text)}</div></div>
        ${here && tl.status === "active" ? `<button class="small danger" data-act="quick-remove" data-tl="${esc(tl.id)}" data-char="${esc(id)}" data-year="${ev.year}" title="Remove them just before this event" aria-label="Remove ${esc(c.name)}">✕</button>` : ""}</div>`;
    }).filter(Boolean);
    html += sec("Key people", castRows.join(""), { open: true, count: castRows.length });
    const outsiders = sim.instances.filter((i) => i.kind !== "native" && i.start <= ev.year && (i.end == null || i.end > ev.year));
    html += sec("Visitors from out of time", outsiders.map((i) => {
      const c = charDef(i.charId, i.def);
      return `<p class="insp-p dim">${esc(c ? c.name : i.charId)} · ${esc(DOC.archetypes[c?.archetype]?.label || "")}${i.kind === "variant" ? " variant" : ""} (arrived ${esc(fmtYear(i.start))})</p>`;
    }).join(""), { open: true, count: outsiders.length });
    const hooks = [...new Set((ev.hooks || []).filter((h) => DOC.archetypes[h.archetype]).map((h) => `${DOC.archetypes[h.archetype].glyph} ${DOC.archetypes[h.archetype].label}`))];
    if (hooks.length && tl.status === "active") html += `<p class="insp-p dim">✦ Butterfly hint: a ${esc(E.joinNames(hooks))} from out of time could change how this goes.</p>`;
    let primary = "";
    if (tl.status === "active") {
      primary = `<div class="insp-label">Go back to ${esc(fmtYear(ev.year))}</div><div class="go-grid">
        <button class="primary" data-act="console-op" data-op="travel" data-tl="${esc(tl.id)}" data-year="${ev.year}"><b>⟲</b>Send back</button>
        <button data-act="console-op" data-op="insert" data-tl="${esc(tl.id)}" data-year="${ev.year}"><b>⇣</b>Drop in</button>
        <button class="danger" data-act="console-op" data-op="remove" data-tl="${esc(tl.id)}" data-year="${ev.year}"><b>✕</b>Remove</button></div>`;
    }
    const row = `<button class="small" data-act="open-tl" data-tl="${esc(tl.id)}">← ${esc(tl.name.length > 26 ? tl.name.slice(0, 25) + "…" : tl.name)}</button><a class="btn small" href="editor/#event=${encodeURIComponent(ev.id)}" target="_blank" rel="noopener">✎ Edit</a>`;
    return html + actionsBar(primary, row);
  }

  function inspChar(id) {
    const c = charDef(id);
    if (!c) return "";
    const arch = DOC.archetypes[c.archetype];
    const u = c.universe ? IX.u.get(c.universe) : null;
    const parents = (c.parents || []).map((p) => charDef(p)?.name).filter(Boolean);
    let html = `<div class="bio-head">${artOr(c, avatarSvg(c, { cls: "" }), "art-portrait")}<div style="min-width:0"><div class="insp-kicker">${arch ? esc(arch.glyph + " " + arch.label) : ""}${c.role ? " · " + esc(c.role) : ""}${c.custom ? " · yours" : ""}</div><div class="insp-title" style="margin:0">${esc(c.name)}</div>
      <div class="insp-p dim" style="margin:4px 0 0">${c.born != null ? `Born ${c.bornApprox ? "c. " : ""}${esc(fmtYear(c.born))}` : c.custom ? "From outside time" : "Origin predates the timeline"}${u ? ` · ${esc(u.name)}` : ""}${c.playedBy ? ` · ${esc(c.playedBy)}` : ""}</div></div></div>
      <p class="insp-p">${esc(c.bio || (arch ? arch.desc : ""))}</p>
      ${parents.length ? `<p class="insp-p dim">Child of ${esc(parents.join(", "))}.</p>` : ""}
      <p class="insp-p dim">Their lifeline is lit on the map: solid for the original, dashed for variants.</p>`;
    const variants = DOC.characters.filter((x) => x.id !== c.id && ((c.variantOf && (x.id === c.variantOf || x.variantOf === c.variantOf)) || x.variantOf === c.id));
    html += sec("Variants across the multiverse", variants.length ? `<div class="chip-row">${chips(variants.map((v) => v.id), "hero")}</div>` : "", { count: variants.length });
    const apps = DOC.titles.filter((t) => t.heroes.includes(c.id) || t.villains.includes(c.id) || DOC.events.some((e) => e.titleRef === t.id && e.cast.includes(c.id)));
    html += sec("Appears in", apps.length ? `<div class="mini-lib">${apps.map((t) => `<button class="mini-title" data-act="open-title" data-title="${esc(t.id)}" title="${esc(t.name)}">${badgeSvg(t, "badge-mini")}<span>${esc(t.name)}</span></button>`).join("")}</div>` : "", { open: true, count: apps.length });
    const fates = [];
    for (const row of LAY.rows) {
      const tl = row.tl;
      if (tl.status === "pruned") continue;
      const w = worldOf(tl);
      const sim = getSim(tl);
      if (!c.custom && !inWorld(w, c.id) && !sim.instances.some((i) => i.charId === c.id)) continue;
      if (c.custom && !sim.instances.some((i) => i.charId === c.id)) continue;
      const st = charStatus(sim, w, c);
      fates.push(`<div class="cast-row" data-act="open-tl" data-tl="${esc(tl.id)}"><span class="tl-swatch" style="color:${laneColor(tl, false)}"></span><div class="grow"><div>${esc(tl.name)}</div><div class="why cc-status ${st.cls}">${esc(st.text)}</div></div></div>`);
    }
    html += sec("Fate on each timeline", fates.join(""), { count: fates.length });
    const focus = focusTl();
    const native = !c.custom && inWorld(worldOf(focus), c.id);
    const primary = native
      ? `<button class="primary" data-act="console-op" data-op="travel" data-char="${esc(c.id)}">⟲ Send ${esc(c.name)} back in time</button>`
      : `<button class="primary" data-act="console-op" data-op="insert" data-char="${esc(c.id)}">⇣ ${c.custom ? "Drop" : "Cross"} into ${esc(focus.name)}</button>`;
    let row = `<button class="small danger" data-act="console-op" data-op="remove" data-char="${esc(c.id)}">✕ Remove from a timeline</button>`;
    if (c.custom) row += `<button class="small" data-act="edit-char" data-char="${esc(c.id)}">✎ Edit</button><button class="small danger" data-act="delete-char" data-char="${esc(c.id)}">🗑 Delete</button>`;
    else row += `<a class="btn small" href="editor/#character=${encodeURIComponent(c.id)}" target="_blank" rel="noopener">✎ Edit data</a>`;
    return html + actionsBar(primary, row);
  }

  // ------------------------------------------------------------ chronicle
  function log(text, kind = "info", tl = null) {
    S.log.unshift({ t: Date.now(), text, kind, tl });
    if (S.log.length > 200) S.log.length = 200;
  }

  function renderChronicle() {
    const items = S.log.length
      ? S.log.map((l, i) => `<li class="k-${esc(l.kind)}" data-log="${i}"${l.tl ? ` data-tl="${esc(l.tl)}"` : ""}><time>${new Date(l.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time><span>${esc(l.text)}</span></li>`).join("")
      : `<li><span style="color:var(--dim)">Nothing has changed yet. Every timeline is still canon.</span></li>`;
    $("chronList").innerHTML = items;
    $("chronList2").innerHTML = items;
    $("chronCount").textContent = S.log.length;
    $("chronCount2").textContent = S.log.length;
    $("chronLast").textContent = S.log[0] ? S.log[0].text : "Every timeline is still canon.";
  }

  // ------------------------------------------------------------ modals
  let modalClose = null;
  function openModal(html, { small = false, onMount, onClose } = {}) {
    const root = $("modalRoot");
    root.innerHTML = `<div class="modal${small ? " small" : ""}" role="dialog" aria-modal="true">${html}</div>`;
    root.classList.add("open");
    modalClose = onClose || null;
    onMount && onMount(root.firstElementChild);
    const f = root.querySelector("[autofocus]") || root.querySelector("input:not([type=range]):not([type=color]), select, button.primary");
    f && f.focus();
  }

  function closeModal() {
    const root = $("modalRoot");
    if (!root.classList.contains("open")) return;
    root.classList.remove("open");
    root.innerHTML = "";
    const cb = modalClose;
    modalClose = null;
    cb && cb();
  }

  function askText(title, value) {
    return new Promise((resolve) => {
      let result = null;
      openModal(`<h2>${esc(title)}</h2><label class="f">Name<input id="askIn" maxlength="80" value="${esc(value)}" autofocus /></label>
        <div class="modal-actions"><button data-x="cancel">Cancel</button><button class="primary" data-x="ok">Save</button></div>`, {
        small: true,
        onClose: () => resolve(result),
        onMount: (m) => {
          const inp = m.querySelector("#askIn");
          setTimeout(() => inp.select(), 0);
          const ok = () => {
            result = inp.value.trim() || null;
            closeModal();
          };
          m.querySelector("[data-x=ok]").onclick = ok;
          m.querySelector("[data-x=cancel]").onclick = closeModal;
          inp.addEventListener("keydown", (e) => e.key === "Enter" && ok());
        }
      });
    });
  }

  function confirmBox(title, text, okLabel = "Confirm", danger = true) {
    return new Promise((resolve) => {
      let result = false;
      openModal(`<h2>${esc(title)}</h2><p class="sub">${esc(text)}</p><div class="modal-actions"><button data-x="cancel">Cancel</button><button class="${danger ? "danger" : "primary"}" data-x="ok">${esc(okLabel)}</button></div>`, {
        small: true,
        onClose: () => resolve(result),
        onMount: (m) => {
          m.querySelector("[data-x=ok]").onclick = () => {
            result = true;
            closeModal();
          };
          m.querySelector("[data-x=cancel]").onclick = closeModal;
        }
      });
    });
  }

  /** Create/edit a personal (sandbox) character. Canon characters are edited in the Data Studio. */
  function charForm(existing) {
    return new Promise((resolve) => {
      let result = null;
      let arch = existing?.archetype || Object.keys(DOC.archetypes)[0];
      const color = existing?.color || PALETTE[(S.customChars.length + 1) % PALETTE.length];
      openModal(`<h2>${existing ? "EDIT YOUR CHARACTER" : "NEW CHARACTER"}</h2>
        <p class="sub">An original character from outside the timelines, kept in your browser only. To add a character to the shared data, use the Data Studio. Their archetype decides which moments in history they can change.</p>
        <label class="f">Name<input id="cfName" maxlength="60" value="${esc(existing?.name || "")}" placeholder="e.g. Agent Mira Vale" autofocus /></label>
        <div class="f" style="font-size:11px;color:var(--text-dim)">Archetype</div>
        <div class="arche-grid" id="cfArch">${Object.entries(DOC.archetypes).map(([k, a]) => `<button type="button" data-arch="${esc(k)}" class="${k === arch ? "on" : ""}">${esc(a.glyph)} ${esc(a.label)}<small>${esc(a.desc)}</small></button>`).join("")}</div>
        <div class="row2"><label class="f">Color<input id="cfColor" type="color" value="${color}" /></label>
        <label class="f">Short bio (optional)<input id="cfBio" maxlength="200" value="${esc(existing?.bio || "")}" /></label></div>
        <div class="modal-actions"><button data-x="cancel">Cancel</button><button class="primary" data-x="ok">${existing ? "Save" : "Create character"}</button></div>`, {
        onClose: () => resolve(result),
        onMount: (m) => {
          m.querySelectorAll("[data-arch]").forEach((b) => (b.onclick = () => {
            arch = b.dataset.arch;
            m.querySelectorAll("[data-arch]").forEach((x) => x.classList.toggle("on", x === b));
          }));
          m.querySelector("[data-x=cancel]").onclick = closeModal;
          m.querySelector("[data-x=ok]").onclick = () => {
            const name = m.querySelector("#cfName").value.trim();
            if (!name) return toast("Give your character a name.", "error");
            const data = { name, archetype: arch, color: m.querySelector("#cfColor").value, bio: m.querySelector("#cfBio").value.trim() };
            if (existing) {
              Object.assign(existing, data);
              result = existing;
            } else {
              result = { id: "c" + S.seq++, custom: true, ...data };
              S.customChars.push(result);
              log(`New character created: ${name} (${DOC.archetypes[arch].label}).`, "info");
            }
            save();
            closeModal();
            renderAll();
          };
        }
      });
    });
  }

  // ---------------- The Temporal Console (the core action) ----------------
  function openConsole(pre = {}) {
    const focus = focusTl();
    const st = {
      op: pre.op || "travel",
      tlId: (tlById(pre.tl) && tlById(pre.tl).status === "active" ? pre.tl : null) || (focus.status === "active" ? focus.id : firstRoot().id),
      charId: pre.charId || null,
      year: pre.year ?? null
    };
    if (pre.charId) {
      const c = charDef(pre.charId);
      const w = worldOf(tlById(st.tlId));
      const native = c && !c.custom && inWorld(w, c.id);
      if (st.op === "travel" && !native) st.op = "insert";
      if (st.op === "insert" && native) st.op = "travel";
    }

    openModal(`<h2>⟲ TEMPORAL CONSOLE</h2>
      <p class="sub">Change the past and watch what happens. You never rewrite the timeline you came from: every change splits off a new branch at the year you pick.</p>
      <div class="op-tabs" id="opTabs">
        <button data-op="travel">⟲ Send back in time<small>Someone from this universe goes to its past and leaves a variant</small></button>
        <button data-op="insert">⇣ Drop a character in<small>Cross a character over from another universe, or use one of your own</small></button>
        <button data-op="remove">✕ Remove a character<small>Take someone out of time from a year onward</small></button>
      </div>
      <div class="row2">
        <label class="f">Timeline<select id="cTl"></select></label>
        <label class="f">Character<select id="cChar"></select></label>
      </div>
      <div id="cNewCharRow" class="btn-row" style="margin:-4px 0 10px"></div>
      <div class="year-box">
        <div class="year-top"><span id="cYearLabel">Arrive in</span><span id="cDepart"></span></div>
        <div class="year-row"><div class="year-big" id="cYearBig">—</div><input type="number" id="cYearNum" aria-label="Year" /><select id="cJump" aria-label="Jump to an event"></select></div>
        <div class="year-ticks" id="cTicks"></div>
        <input type="range" id="cYear" aria-label="Year" />
        <div class="year-near" id="cNear"></div>
      </div>
      <div class="insp-label">PREVIEW · WHAT WILL HAPPEN</div>
      <div class="preview" id="cPreview"></div>
      <div class="modal-actions"><button data-x="cancel">Cancel</button><button class="primary" id="cGo">⟲ ENGAGE</button></div>`, {
      onMount: (m) => {
        const q = (s) => m.querySelector(s);
        const tlSel = q("#cTl");
        const chSel = q("#cChar");
        const yr = q("#cYear");
        const yrNum = q("#cYearNum");
        const jump = q("#cJump");
        let previewTimer = 0;
        const curTl = () => tlById(st.tlId);

        const fillTimelines = () => {
          const groups = [];
          for (const root of CANON.filter((t) => !t.parentId)) {
            const list = [root, ...descendants(root)].filter((t) => t.status === "active");
            groups.push(`<optgroup label="${esc(root.name)}">${list.map((t) => `<option value="${esc(t.id)}" ${t.id === st.tlId ? "selected" : ""}>${"· ".repeat(Math.min(depth(t), 4))}${esc(t.name)}${t.canon ? "" : " (yours)"}</option>`).join("")}</optgroup>`);
          }
          tlSel.innerHTML = groups.join("");
        };

        const candidates = () => {
          const tl = curTl();
          const w = worldOf(tl);
          const sim = getSim(tl);
          if (st.op === "insert") {
            const out = S.customChars.map((c) => ({ c, group: "Your characters", note: DOC.archetypes[c.archetype]?.label || "" }));
            for (const c of DOC.characters) if (!inWorld(w, c.id)) out.push({ c, group: IX.u.get(c.universe)?.name || "Elsewhere", note: DOC.archetypes[c.archetype]?.label || "" });
            return out;
          }
          if (st.op === "travel") {
            return w.characters.map((c) => {
              const dep = E.departureYear(sim, c.id, w.nowYear);
              return { c, dep, group: "", note: dep == null ? "never exists here" : dep === w.nowYear ? `departs ${fmtYear(w.nowYear)}` : `departs ${fmtYear(dep)}, just before they're gone` };
            });
          }
          const extra = [...S.customChars, ...DOC.characters.filter((c) => !inWorld(w, c.id))].filter((c) => sim.instances.some((i) => i.charId === c.id));
          return [...w.characters, ...extra].map((c) => ({ c, group: "", note: charStatus(sim, w, c).text }));
        };

        const fillChars = () => {
          const list = candidates();
          if (!list.length) {
            chSel.innerHTML = `<option value="">— nobody available —</option>`;
            st.charId = null;
          } else {
            if (!list.some((x) => x.c.id === st.charId && (st.op !== "travel" || x.dep != null))) {
              const firstOk = list.find((x) => st.op !== "travel" || x.dep != null);
              st.charId = firstOk ? firstOk.c.id : null;
            }
            const opt = (x) => `<option value="${esc(x.c.id)}" ${x.c.id === st.charId ? "selected" : ""} ${st.op === "travel" && x.dep == null ? "disabled" : ""}>${esc(x.c.name)}${x.note ? " — " + esc(x.note) : ""}</option>`;
            const groups = new Map();
            for (const x of list) {
              if (!groups.has(x.group)) groups.set(x.group, []);
              groups.get(x.group).push(x);
            }
            chSel.innerHTML = [...groups].map(([g, xs]) => (g ? `<optgroup label="${esc(g)}">${xs.map(opt).join("")}</optgroup>` : xs.map(opt).join(""))).join("");
          }
          q("#cNewCharRow").innerHTML = st.op === "insert" ? `<button class="small" id="cNewChar">＋ Create a new character</button>` : "";
          const nb = q("#cNewChar");
          if (nb) nb.onclick = async () => {
            const keep = { ...st };
            closeModal();
            const c = await charForm();
            openConsole({ op: "insert", tl: keep.tlId, charId: c ? c.id : keep.charId, year: keep.year });
          };
        };

        const yearRange = () => {
          const tl = curTl();
          const w = worldOf(tl);
          let max = w.nowYear;
          if (st.op === "travel" && st.charId) {
            const dep = E.departureYear(getSim(tl), st.charId, w.nowYear);
            max = dep == null ? w.startYear : Math.max(w.startYear, dep - 1);
          }
          return { min: w.startYear, max };
        };

        const syncYear = (fromInput) => {
          const { min, max } = yearRange();
          const tl = curTl();
          const w = worldOf(tl);
          if (st.year == null) {
            const ev = sel && sel.type === "event" ? IX.e.get(sel.id) : null;
            st.year = ev && ev.year >= min && ev.year <= max ? ev.year : tl.parentId ? Math.min(max, tl.divergeYear + 1) : (w.events.find((e) => e.year >= Math.max(min, 1900)) || { year: Math.round((min + max) / 2) }).year;
          }
          st.year = clamp(st.year, min, max);
          // slider covers a readable window; the number box reaches anything
          const sMin = max - min > 400 ? Math.max(min, Math.min(st.year, max - 300)) : min;
          yr.min = sMin;
          yr.max = max;
          yr.value = st.year;
          yrNum.min = min;
          yrNum.max = max;
          if (fromInput !== "num") yrNum.value = st.year;
          q("#cYearBig").textContent = fmtYear(st.year);
          q("#cYearLabel").textContent = st.op === "remove" ? "Remove them from" : "Arrive in";
          const sim = getSim(tl);
          if (st.op === "travel" && st.charId) {
            const dep = E.departureYear(sim, st.charId, w.nowYear);
            q("#cDepart").textContent = dep == null ? "" : `departs ${fmtYear(dep)} from ${tl.name}`;
          } else q("#cDepart").textContent = "";
          const span = Math.max(1, max - sMin);
          const evs = w.events.filter((e) => sim.events.get(e.id)?.status !== "absent");
          q("#cTicks").innerHTML = evs
            .filter((e) => e.year >= sMin && e.year <= max)
            .map((e) => `<i class="${e.year === st.year ? "hit" : ""}" style="left:${((e.year - sMin) / span) * 100}%" title="${esc(fmtYear(e.year) + " " + sim.events.get(e.id).title)}"></i>`)
            .join("");
          jump.innerHTML = `<option value="">Jump to an event…</option>` + evs.filter((e) => e.year >= min && e.year <= max && !e.outsideTime).map((e) => `<option value="${e.year}">${esc(yearLabel(e))} · ${esc(sim.events.get(e.id).title)}</option>`).join("");
          const near = evs.filter((e) => e.year >= st.year && e.year <= st.year + 2);
          q("#cNear").textContent = near.length ? `Coming up: ${near.slice(0, 4).map((e) => `${fmtYear(e.year)} ${sim.events.get(e.id).title}`).join(" · ")}${near.length > 4 ? " …" : ""}` : "";
        };

        const proposal = () => {
          if (!st.charId) return { ok: false, why: st.op === "insert" ? "Pick someone to cross over, or create a character." : "Pick a character." };
          const tl = curTl();
          const w = worldOf(tl);
          const sim = getSim(tl);
          const c = charDef(st.charId);
          if (!c) return { ok: false, why: "That character no longer exists in the data." };
          if (st.op === "travel") {
            const dep = E.departureYear(sim, st.charId, w.nowYear);
            if (dep == null) return { ok: false, why: `${c.name} never exists on ${tl.name}, so they can't travel from it.` };
            if (st.year >= dep) return { ok: false, why: "You can only travel into the past." };
            return { ok: true, payload: { op: "travel", tlId: st.tlId, charId: st.charId, year: st.year, departYear: dep, def: defOf(c) } };
          }
          if (st.op === "remove") {
            const host = hostAt(st.tlId, st.year);
            const hs = getSim(host);
            const alive = E.isAliveAt(hs, st.charId, st.year);
            const n = hs.natives.get(st.charId);
            const unborn = n && (n.start == null ? n.fate !== "never" : n.start > st.year);
            if (!alive && !unborn) return { ok: false, why: `${c.name} isn't alive in ${fmtYear(st.year)} on ${host.name}, so there's nobody to remove.` };
            return { ok: true, payload: { op: "remove", tlId: st.tlId, charId: st.charId, year: st.year }, unborn: !alive };
          }
          return { ok: true, payload: { op: "insert", tlId: st.tlId, charId: st.charId, year: st.year, def: defOf(c) } };
        };

        const renderPreview = () => {
          const p = proposal();
          const box = q("#cPreview");
          q("#cGo").disabled = !p.ok;
          if (!p.ok) {
            box.innerHTML = `<p class="insp-p dim">${esc(p.why)}</p>`;
            return;
          }
          const host = hostAt(st.tlId, st.year);
          const w = worldOf(host);
          const iv = { ...p.payload, type: p.payload.op, id: "preview" };
          if (iv.type === "travel") iv.fromTimeline = st.tlId;
          const c = charDef(iv.charId);
          const ivs = [...ivsOf(host).filter((i) => i.year <= st.year), iv];
          const sim = E.simulate(w, ivs, S.customChars);
          const dParent = E.diff(w, getSim(host), sim, S.customChars);
          const dCanon = E.diff(w, getSim(canonOf(host.universe)), sim, S.customChars);
          const nexus = dCanon.severity >= S.settings.redLine;
          let html = `<p class="insp-p dim">A new branch splits from <b style="color:var(--amber)">${esc(host.name)}</b> in ${esc(fmtYear(st.year))}.${host.id !== st.tlId ? ` (${esc(curTl().name)} doesn't exist yet in ${esc(fmtYear(st.year))}. It splits off later.)` : ""}</p>`;
          if (p.unborn) html += `<p class="insp-p">${esc(c.name)} isn't born yet in ${esc(fmtYear(st.year))}. They'll be erased before they ever exist, and so will anyone whose birth depends on them.</p>`;
          if (iv.type === "travel") html += `<p class="insp-p dim">No paradox: ${esc(c.name)} goes home to ${esc(fmtYear(iv.departYear))} on ${esc(curTl().name)} straight after. Only the new branch changes.</p>`;
          if (iv.type === "insert" && c && !c.custom) html += `<p class="insp-p dim">${esc(c.name)} crosses over from ${esc(IX.u.get(c.universe)?.name || "another universe")} as an outsider (${esc(DOC.archetypes[c.archetype]?.label || "")}).</p>`;
          html += changesHtml(dParent, 8);
          html += gauge(dCanon.severity);
          html += nexus
            ? `<div class="warn-box">⚠ This branch will be a NEXUS EVENT.${S.settings.tva ? " The TVA will prune it within seconds unless you anchor or close it." : " The TVA is offline, so it will survive."}</div>`
            : `<div class="ok-box">✓ Below the red line. The TVA won't notice this branch.</div>`;
          box.innerHTML = html;
        };

        const refresh = () => {
          m.querySelectorAll("#opTabs [data-op]").forEach((b) => b.classList.toggle("on", b.dataset.op === st.op));
          fillTimelines();
          fillChars();
          syncYear();
          renderPreview();
        };

        m.querySelectorAll("#opTabs [data-op]").forEach((b) => (b.onclick = () => {
          st.op = b.dataset.op;
          refresh();
        }));
        tlSel.onchange = () => {
          st.tlId = tlSel.value;
          refresh();
        };
        chSel.onchange = () => {
          st.charId = chSel.value || null;
          syncYear();
          renderPreview();
        };
        const later = () => {
          clearTimeout(previewTimer);
          previewTimer = setTimeout(renderPreview, 60);
        };
        yr.oninput = () => {
          st.year = Number(yr.value);
          syncYear();
          later();
        };
        yrNum.oninput = () => {
          if (yrNum.value === "" || !Number.isFinite(Number(yrNum.value))) return;
          st.year = Math.round(Number(yrNum.value));
          syncYear("num");
          later();
        };
        yrNum.onchange = () => syncYear();
        jump.onchange = () => {
          if (!jump.value) return;
          st.year = Number(jump.value);
          syncYear();
          renderPreview();
        };
        q("[data-x=cancel]").onclick = closeModal;
        q("#cGo").onclick = () => {
          const p = proposal();
          if (!p.ok) return;
          closeModal();
          engage(p.payload);
        };
        refresh();
      }
    });
  }

  function openHelp(first) {
    openModal(`<h2>${first ? "WELCOME, ANALYST" : "HOW TIME WORKS"}</h2>
      <p class="sub">${esc(DOC.meta.title)}: ${DOC.universes.length} universes, ${DOC.titles.length} titles and ${DOC.characters.length} people. Change the past and watch the timelines branch.</p>
      <div class="rules"><ol>
        <li><b>Change the past, get a branch.</b> The timeline you came from is never rewritten.</li>
        <li><b>No grandfather paradox.</b> Erase a parent and the child just never exists in that branch.</li>
        <li><b>Variants.</b> Time travellers go home afterwards, and a copy of them stays behind.</li>
        <li><b>Close a branch</b> by giving back what was taken, and it folds into its parent.</li>
        <li><b>The red line.</b> Drift too far from canon and it's a Nexus event. The TVA prunes it unless you anchor it.</li>
      </ol></div>
      <p class="sub">Drag to pan · scroll or pinch to zoom · hover or tap a marker for details · right-click (long-press) a line to act at that year. Data comes from the <a href="editor/" target="_blank" rel="noopener">Data Studio</a>.</p>
      <div class="insp-label">Try one</div>
      <div class="scenario-list" id="helpScen"></div>
      <p class="disclaimer-small">${esc(DOC.meta.disclaimer)}</p>
      <div class="modal-actions"><button class="primary" data-x="ok">${first ? "Start monitoring" : "Close"}</button></div>`, {
      onClose: () => {
        if (!S.seenIntro) {
          S.seenIntro = true;
          save();
        }
      },
      onMount: (m) => {
        m.querySelector("[data-x=ok]").onclick = closeModal;
        m.querySelector("#helpScen").innerHTML = scenarioButtons();
        m.querySelector("#helpScen").addEventListener("click", (e) => {
          const b = e.target.closest("[data-scen]");
          if (b) {
            closeModal();
            runScenario(b.dataset.scen);
          }
        });
      }
    });
  }

  // ------------------------------------------------------------ scenarios (only shown if the data has what they need)
  const SCENARIOS = {
    snap: { title: "Stop the Snap", text: "Send Doctor Strange back to 2017, before Thanos comes for the Time Stone.", needs: ["sacred", "strange", "s_snap"], run: () => travelTo("u:sacred", "strange", 2017) },
    tony: { title: "Tony doesn't have to snap", text: "Drop a genius into 2023 who can share the strain of the Gauntlet.", needs: ["sacred", "s_battle_earth"], run: () => customInsert("c-mira", "Dr. Mira Okafor", "genius", "#5ef2d6", "u:sacred", 2023) },
    erskine: { title: "Save Abraham Erskine", text: "Send Natasha Romanoff back to 1943 to spot HYDRA's assassin at Project Rebirth.", needs: ["sacred", "natasha", "s_rebirth"], run: () => travelTo("u:sacred", "natasha", 1943) },
    gwen: { title: "Wolverine saves Gwen", text: "Cross Logan over from the Fox universe into Earth-120703 in 2014.", needs: ["tasm", "logan", "a_clocktower"], run: () => crossOver("u:tasm", "logan", 2014) },
    paradox: { title: "The grandfather paradox", text: "Erase Hank Pym in 1975. Is Hope van Dyne ever born?", needs: ["sacred", "hank", "hope"], run: () => go({ op: "remove", tlId: "u:sacred", charId: "hank", year: 1975 }) }
  };

  function scenarioOk(s) {
    return s.needs.every((id) => IX.u.has(id) || IX.c.has(id) || IX.e.has(id));
  }

  function scenarioButtons() {
    const list = Object.entries(SCENARIOS).filter(([, s]) => scenarioOk(s));
    if (!list.length) return `<p class="hint">The built-in scenarios need data that isn't in the current file.</p>`;
    return list.map(([k, s]) => `<button class="scenario" data-scen="${k}">▸ ${esc(s.title)}<small>${esc(s.text)}</small></button>`).join("");
  }

  function renderScenarios() {
    $("scenarioList").innerHTML = scenarioButtons();
  }

  function go(payload) {
    closeDrawer();
    engage(payload);
  }

  function travelTo(tlId, charId, year) {
    const tl = tlById(tlId);
    const dep = E.departureYear(getSim(tl), charId, worldOf(tl).nowYear);
    if (dep == null || dep <= year) return toast("That character can't make this trip in the current data.", "error");
    go({ op: "travel", tlId, charId, year, departYear: dep, def: defOf(charDef(charId)) });
  }

  function crossOver(tlId, charId, year) {
    go({ op: "insert", tlId, charId, year, def: defOf(charDef(charId)) });
  }

  function customInsert(id, name, archetype, color, tlId, year) {
    let c = S.customChars.find((x) => x.id === id);
    if (!c) {
      c = { id, name, archetype: DOC.archetypes[archetype] ? archetype : Object.keys(DOC.archetypes)[0], color, bio: "A scenario character from outside time.", custom: true };
      S.customChars.push(c);
    }
    go({ op: "insert", tlId, charId: id, year, def: defOf(c) });
  }

  function runScenario(key) {
    const s = SCENARIOS[key];
    if (s && scenarioOk(s)) s.run();
  }

  // ------------------------------------------------------------ context menu
  function showMenu(title, items, x, y) {
    const menu = $("ctxMenu");
    menu.innerHTML = (title ? `<div class="ctx-title">${esc(title)}</div>` : "") + items.map((it, i) => (it === "-" ? "<hr/>" : `<button role="menuitem" data-i="${i}" ${it.disabled ? "disabled" : ""}>${esc(it.label)}</button>`)).join("");
    menu.style.display = "block";
    menu.style.left = "0px";
    menu.style.top = "0px";
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = clamp(x, 6, window.innerWidth - w - 6) + "px";
    menu.style.top = clamp(y, 6, window.innerHeight - h - 6) + "px";
    menu.onclick = (e) => {
      const b = e.target.closest("[data-i]");
      if (!b) return;
      hideMenu();
      items[Number(b.dataset.i)].action();
    };
    const first = menu.querySelector("button:not([disabled])");
    first && first.focus();
  }

  function hideMenu() {
    $("ctxMenu").style.display = "none";
  }

  function timelineMenuItems(tl) {
    const items = [{ label: "Inspect timeline", action: () => selectTimeline(tl.id, { center: true }) }];
    if (tl.status === "active") items.push({ label: "⟲ Change this timeline's past…", action: () => openConsole({ tl: tl.id }) });
    if (kids(tl).length) items.push({ label: S.collapsed[tl.id] ? "▸ Show its branches" : "▾ Hide its branches", action: () => toggleCollapse(tl.id) });
    if (!tl.parentId) items.push({ label: "◌ Hide this universe from the map", action: () => toggleHidden(tl.id) });
    if (!tl.canon) {
      items.push({ label: "✎ Rename…", action: () => renameTl(tl) });
      if (tl.status === "active") {
        items.push({ label: tl.anchored ? "⚓ Remove anchor" : "⚓ Anchor (protect)", action: () => toggleAnchor(tl) });
        items.push({ label: "↩ Return what was taken (close)", action: () => closeBranch(tl) });
        items.push({ label: "✂ Prune now", action: () => prune(tl, "manual order") });
      } else items.push({ label: "🗑 Delete pruned remains", action: () => deleteTl(tl) });
    } else items.push({ label: "✎ Edit this universe in the Data Studio", action: () => window.open("editor/#universe=" + encodeURIComponent(tl.universe), "_blank", "noopener") });
    return items;
  }

  function mapMenu(clientX, clientY, target) {
    const node = target && target.closest && target.closest(".node");
    const hit = target && target.closest && target.closest("[data-tl]");
    const w = toWorld(clientX, clientY);
    if (node) {
      const tl = tlById(node.dataset.tl);
      const ev = IX.e.get(node.dataset.ev);
      if (!tl || !ev) return;
      const r = getSim(tl).events.get(ev.id);
      const items = [{ label: "Inspect event", action: () => selectEvent(tl.id, ev.id) }];
      if (ev.titleRef && IX.t.has(ev.titleRef)) items.push({ label: `🎞 ${IX.t.get(ev.titleRef).name}`, action: () => selectTitle(ev.titleRef) });
      if (tl.status === "active") {
        items.push("-");
        items.push({ label: `⟲ Send someone back to ${fmtYear(ev.year)}…`, action: () => openConsole({ op: "travel", tl: tl.id, year: ev.year }) });
        items.push({ label: `⇣ Drop a character into ${fmtYear(ev.year)}…`, action: () => openConsole({ op: "insert", tl: tl.id, year: ev.year }) });
        items.push({ label: `✕ Remove someone in ${fmtYear(ev.year)}…`, action: () => openConsole({ op: "remove", tl: tl.id, year: ev.year }) });
      }
      items.push("-");
      items.push({ label: "✎ Edit event in the Data Studio", action: () => window.open("editor/#event=" + encodeURIComponent(ev.id), "_blank", "noopener") });
      return showMenu(`${yearLabel(ev)} · ${r ? r.title : ev.title}`, items, clientX, clientY);
    }
    if (hit) {
      const tl = tlById(hit.dataset.tl);
      if (tl) {
        const wd = worldOf(tl);
        const year = clamp(yearAtWorldX(w.x), tl.parentId ? tl.divergeYear : wd.startYear, wd.nowYear);
        const items = [];
        if (tl.status === "active") {
          items.push({ label: `⟲ Send someone back to ${fmtYear(year)}…`, action: () => openConsole({ op: "travel", tl: tl.id, year }) });
          items.push({ label: `⇣ Drop a character into ${fmtYear(year)}…`, action: () => openConsole({ op: "insert", tl: tl.id, year }) });
          items.push({ label: `✕ Remove someone in ${fmtYear(year)}…`, action: () => openConsole({ op: "remove", tl: tl.id, year }) });
          items.push("-");
        }
        return showMenu(`${tl.name} · ${fmtYear(year)}`, [...items, ...timelineMenuItems(tl)], clientX, clientY);
      }
    }
    showMenu("Multiverse", [
      { label: "⟲ Change the past…", action: () => openConsole({}) },
      { label: "＋ New character (sandbox)…", action: () => charForm() },
      { label: "✎ Open the Data Studio", action: () => window.open("editor/", "_blank", "noopener") },
      "-",
      { label: "⌂ Home view", action: () => homeView() },
      { label: "⤢ Fit everything", action: () => fitView() },
      { label: "▶ Replay history", action: () => startReplay() },
      { label: "◉ Show every universe", action: () => { S.hidden = {}; save(); renderAll(); } },
      { label: "? How time works", action: () => openHelp(false) }
    ], clientX, clientY);
  }

  function toggleCollapse(id) {
    if (S.collapsed[id]) delete S.collapsed[id];
    else S.collapsed[id] = true;
    if (sel && sel.tl && S.collapsed[id] && descendants(tlById(id)).some((d) => d.id === sel.tl)) sel = null;
    save();
    renderAll();
  }

  function toggleHidden(id) {
    if (S.hidden[id]) delete S.hidden[id];
    else S.hidden[id] = true;
    if (sel && sel.tl && S.hidden[id] && rootTl(tlById(sel.tl) || firstRoot()).id === id) sel = null;
    save();
    renderAll();
  }

  async function renameTl(tl) {
    const name = await askText("Rename timeline", tl.name);
    if (name) {
      log(`${tl.name} renamed to ${name}.`, "info", tl.id);
      tl.name = name;
      save();
      renderAll();
    }
  }

  function toggleAnchor(tl) {
    tl.anchored = !tl.anchored;
    if (tl.anchored) tl.pruneAt = null;
    log(`${tl.name} ${tl.anchored ? "anchored. The TVA can't prune it" : "un-anchored"}.`, "info", tl.id);
    toast(tl.anchored ? `⚓ “${tl.name}” is anchored and safe from pruning.` : `Anchor removed from “${tl.name}”.`, tl.anchored ? "good" : "");
    save();
    renderAll();
  }

  async function deleteTl(tl) {
    if (!(await confirmBox("Delete branch", `Delete “${tl.name}” for good? Branches that grew from it are kept.`, "Delete"))) return;
    removeTimeline(tl);
    log(`${tl.name} deleted.`, "info");
    save();
    renderAll();
  }

  // ------------------------------------------------------------ replay
  function startReplay() {
    if (replay) return stopReplay();
    const rect = $("revealRect");
    const ph = $("layerPlayhead");
    const b = contentBounds();
    const r = viewportRect();
    const fitH = r.height / (b.y1 - b.y0);
    const scale = clamp(Math.max(0.22, Math.min(0.45, fitH)), 0.05, 1);
    const baseY = Math.min(40, (r.height - (b.y1 - b.y0) * scale) / 2) - b.y0 * scale;
    const x0 = X(AX.lo) - 40;
    const x1 = XE(AX.hi) + 40;
    const ms = 16000;
    const t0 = performance.now() + 300;
    cancelAnimationFrame(camAnim);
    $("btnStopReplay").hidden = false;
    replay = { raf: 0 };
    const step = (now) => {
      const t = clamp((now - t0) / ms, 0, 1);
      const x = x0 + (x1 - x0) * t;
      view = { scale, y: baseY, x: clamp(r.width * 0.62 - x * scale, r.width - 40 - b.x1 * scale, 16 - b.x0 * scale) };
      applyTransform();
      rect.setAttribute("x", -1e7);
      rect.setAttribute("width", x + 1e7);
      const yr = yearAtWorldX(x);
      const topY = -view.y / view.scale;
      const botY = (r.height - view.y) / view.scale;
      ph.innerHTML = `<g class="playhead"><line class="wide" x1="${x}" y1="${topY}" x2="${x}" y2="${botY}"/><line x1="${x}" y1="${topY}" x2="${x}" y2="${botY}"/><text class="halo" x="${x + 8 / view.scale}" y="${topY + 22 / view.scale}" style="font-size:${14 / view.scale}px">${esc(fmtYear(yr))}</text></g>`;
      if (t < 1) replay.raf = requestAnimationFrame(step);
      else stopReplay();
    };
    replay.raf = requestAnimationFrame(step);
  }

  function stopReplay() {
    if (!replay) return;
    cancelAnimationFrame(replay.raf);
    replay = null;
    $("revealRect").setAttribute("x", -1e7);
    $("revealRect").setAttribute("width", 2e7);
    $("layerPlayhead").innerHTML = "";
    $("btnStopReplay").hidden = true;
  }

  // ------------------------------------------------------------ import / export (your branches, not the data file)
  function exportJson() {
    const blob = new Blob([JSON.stringify({ format: "canonball-branches", data: DOC.meta.title, ...S }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `canonball-branches-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast("Your branches were exported.", "good");
  }

  async function importJson(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (_) {
      return toast("That file isn't valid JSON.", "error");
    }
    if (!data || data.format !== "canonball-branches") return toast("That isn't a Canonball branches export. (Data files go in the Data Studio.)", "error");
    if (!(await confirmBox("Import branches", "Replace every one of your branches, characters and settings with this file?", "Import"))) return;
    S = normalizeState(data);
    simCache.clear();
    anaCache.clear();
    sel = null;
    $("optTva").checked = S.settings.tva;
    $("optRedLine").value = S.settings.redLine;
    $("optFreeWill").checked = S.settings.freeWill;
    save();
    renderAll();
    toast(`Imported ${S.timelines.length} branch(es).`, "good");
  }

  // ------------------------------------------------------------ bindings
  const isPhone = () => window.matchMedia("(max-width: 760px)").matches;

  function activateTab(name) {
    document.querySelectorAll(".tabs [data-tab]").forEach((x) => x.classList.toggle("active", x.dataset.tab === name));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.dataset.panel === name));
  }

  function setNav(name) {
    document.querySelectorAll("#bottomNav [data-nav]").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
  }

  function openSheet(name) {
    activateTab(name);
    $("side").classList.add("open");
    $("drawerScrim").classList.add("open");
    setNav(name);
  }

  function closeDrawer() {
    $("side").classList.remove("open");
    $("drawerScrim").classList.remove("open");
    setNav("map");
  }

  /** Drag a bottom sheet down by its grip to dismiss it. */
  function swipeToClose(handle, panel, onClose) {
    let y0 = null;
    let dy = 0;
    handle.addEventListener("pointerdown", (e) => {
      y0 = e.clientY;
      dy = 0;
      try { handle.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      panel.style.transition = "none";
    });
    handle.addEventListener("pointermove", (e) => {
      if (y0 == null) return;
      dy = Math.max(0, e.clientY - y0);
      panel.style.transform = `translateY(${dy}px)`;
    });
    const end = () => {
      if (y0 == null) return;
      y0 = null;
      panel.style.transition = "";
      panel.style.transform = "";
      if (dy > 70) onClose();
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  /** Bindings that work before the data has loaded. */
  function bindStatic() {
    document.querySelectorAll(".tabs [data-tab]").forEach((b) => (b.onclick = () => activateTab(b.dataset.tab)));
    $("bottomNav").addEventListener("click", (e) => {
      const b = e.target.closest("[data-nav]");
      if (!b) return;
      const n = b.dataset.nav;
      if (CB.community.isOpen()) CB.community.close();
      const active = document.querySelector(".tabs [data-tab].active")?.dataset.tab;
      if (n === "map" || ($("side").classList.contains("open") && active === n)) return closeDrawer();
      if (booted && sel) {
        sel = null;
        renderAll();
      }
      openSheet(n);
    });
    $("drawerScrim").onclick = closeDrawer;
    swipeToClose($("sideGrip"), $("side"), closeDrawer);
    try {
      if (localStorage.getItem("canonball_side") === "1") $("app").classList.add("side-collapsed");
    } catch (_) { /* ignore */ }
    $("btnSide").onclick = () => {
      const c = $("app").classList.toggle("side-collapsed");
      try { localStorage.setItem("canonball_side", c ? "1" : "0"); } catch (_) { /* ignore */ }
      setTimeout(renderAxis, 400);
    };
  }

  function showTip(node, x, y) {
    const tl = tlById(node.dataset.tl);
    const ev = IX.e.get(node.dataset.ev);
    if (!tl || !ev) return hideTip();
    const r = getSim(tl).events.get(ev.id);
    if (!r) return hideTip();
    const film = ev.titleRef ? IX.t.get(ev.titleRef) : null;
    const nc = tl.canon ? (r.status === "canon" ? "canon" : r.status) : nodeClass(r, getSim(canonOf(tl.universe)).events.get(ev.id));
    const tip = $("tip");
    const key = tl.id + "|" + ev.id;
    if (tip.dataset.k !== key) {
      tip.innerHTML = `<div class="t-k">${esc(yearLabel(ev))} · ${esc(tl.name)}</div><div class="t-t">${esc(r.title)}</div>${film ? `<div class="t-k">${esc(film.name)}</div>` : ""}<div class="t-s st-${nc}">${STATUS_TEXT[nc]}</div>`;
      tip.dataset.k = key;
    }
    tip.hidden = false;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(x + 14, window.innerWidth - w - 8)) + "px";
    tip.style.top = (y + 18 + h > window.innerHeight ? y - h - 12 : y + 18) + "px";
  }

  function hideTip() {
    const t = $("tip");
    if (t.hidden) return;
    t.hidden = true;
    t.dataset.k = "";
  }

  function bind() {
    const vp = $("viewport");
    const svg = $("map");
    const pointers = new Map();
    let drag = null;
    let pinch = null;
    let longPress = 0;
    renderScenarios();

    svg.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      hideMenu();
      hideTip();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { svg.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale };
        drag = null;
        clearTimeout(longPress);
        return;
      }
      cancelAnimationFrame(camAnim);
      drag = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y, moved: false, target: e.target };
      vp.classList.add("panning");
      if (e.pointerType !== "mouse") {
        const { clientX, clientY, target } = e;
        longPress = setTimeout(() => {
          if (drag && !drag.moved) {
            drag = null;
            vp.classList.remove("panning");
            mapMenu(clientX, clientY, target);
          }
        }, 550);
      }
    });

    svg.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const r = viewportRect();
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        zoomAt((pinch.scale * (d / pinch.d)) / view.scale, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 5) {
        drag.moved = true;
        clearTimeout(longPress);
      }
      if (drag.moved) {
        view.x = drag.ox + dx;
        view.y = drag.oy + dy;
        applyTransform();
      }
    });

    const end = (e) => {
      pointers.delete(e.pointerId);
      clearTimeout(longPress);
      if (pointers.size < 2) pinch = null;
      if (!drag) return;
      const d = drag;
      drag = null;
      vp.classList.remove("panning");
      if (e.type === "pointercancel" || d.moved) return;
      const t = d.target;
      const node = t.closest && t.closest(".node");
      const tag = t.closest && t.closest(".tl-tag, .iv-mark, .tl-hit");
      if (node) selectEvent(node.dataset.tl, node.dataset.ev);
      else if (tag) selectTimeline(tag.dataset.tl);
      else if (sel) {
        sel = null;
        renderAll();
      }
    };
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);

    vp.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = viewportRect();
      if (e.shiftKey && !e.ctrlKey) {
        view.x -= e.deltaY || e.deltaX;
        applyTransform();
      } else if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        view.x -= e.deltaX;
        applyTransform();
      } else {
        const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        zoomAt(Math.exp(-clamp(delta, -150, 150) * 0.0024), e.clientX - r.left, e.clientY - r.top);
      }
    }, { passive: false });

    svg.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      mapMenu(e.clientX, e.clientY, e.target);
    });
    svg.addEventListener("keydown", (e) => {
      const node = e.target.closest && e.target.closest(".node");
      if (node && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        selectEvent(node.dataset.tl, node.dataset.ev);
      }
    });

    $("btnZoomIn").onclick = () => zoomCenter(1.25);
    $("btnZoomOut").onclick = () => zoomCenter(0.8);
    $("btnFit").onclick = () => fitView();
    $("btnHome").onclick = () => homeView();
    $("btnMore").onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      showMenu("Menu", [
        { label: "▶ Replay history", action: () => startReplay() },
        { label: "? FAQ", action: () => CB.community.open("faq") },
        { label: "💬 Discuss", action: () => CB.community.open("talk", discussCtx()) },
        { label: "⌛ How time works", action: () => openHelp(false) },
        { label: "⤢ Fit everything", action: () => fitView() },
        { label: "⌂ Home view", action: () => homeView() },
        "-",
        { label: "✎ Open the Data Studio", action: () => window.open("editor/", "_blank", "noopener") },
        { label: "⟳ Reload data", action: () => reloadData(false) }
      ], r.right - 240, r.bottom + 6);
    };
    $("btnConsole").onclick = () => openConsole({});
    const discussHere = () => CB.community.open("talk", discussCtx());
    $("btnFaq").onclick = () => CB.community.open("faq");
    $("btnFaq2").onclick = () => CB.community.open("faq");
    $("btnTalk").onclick = discussHere;
    $("btnTalk2").onclick = discussHere;
    $("btnStopReplay").onclick = stopReplay;
    $("ticker").addEventListener("click", (e) => {
      const s = e.target.closest("[data-tick]");
      if (s) selectTimeline(s.dataset.tick, { center: true });
    });
    $("holeSearch").addEventListener("input", renderHoles);
    $("holeList").addEventListener("click", (e) => {
      const t = e.target.closest("[data-title]");
      if (t) return selectTitle(t.dataset.title);
      const u = e.target.closest("[data-hole-uni]");
      if (u) selectTimeline("u:" + u.dataset.holeUni, { center: true });
    });
    $("chronList2").addEventListener("click", (e) => {
      const li = e.target.closest("[data-tl]");
      if (li && tlById(li.dataset.tl)) selectTimeline(li.dataset.tl, { center: true });
    });
    swipeToClose($("inspGrip"), $("inspector"), () => {
      sel = null;
      renderAll();
    });
    svg.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || (drag && drag.moved)) return hideTip();
      const n = e.target.closest && e.target.closest(".node");
      if (n) showTip(n, e.clientX, e.clientY);
      else hideTip();
    });
    svg.addEventListener("pointerleave", hideTip);
    $("btnNewChar").onclick = () => charForm();
    $("btnNewTl").onclick = () => openConsole({});
    $("btnShowAll").onclick = () => {
      S.hidden = {};
      S.collapsed = {};
      save();
      renderAll();
    };
    $("btnCloseInsp").onclick = () => {
      sel = null;
      renderAll();
    };

    $("charSearch").addEventListener("input", renderRoster);
    $("rosterUni").addEventListener("change", (e) => {
      S.rosterUni = e.target.value;
      save();
      renderRoster();
    });
    $("charList").addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]");
      if (act) {
        e.stopPropagation();
        const id = act.dataset.char;
        if (act.dataset.act === "travel") openConsole({ op: "travel", charId: id });
        if (act.dataset.act === "drop") openConsole({ op: "insert", charId: id });
        if (act.dataset.act === "remove") openConsole({ op: "remove", charId: id });
        return;
      }
      const card = e.target.closest("[data-char]");
      if (card) selectChar(card.dataset.char);
    });
    $("charList").addEventListener("keydown", (e) => {
      const card = e.target.closest(".char-card");
      if (card && e.target === card && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        selectChar(card.dataset.char);
      }
    });

    for (const id of ["libSearch", "libKind", "libSort"]) $(id).addEventListener(id === "libSearch" ? "input" : "change", renderLibrary);
    $("libList").addEventListener("click", (e) => {
      const it = e.target.closest("[data-title]");
      if (it) selectTitle(it.dataset.title);
    });
    $("libList").addEventListener("keydown", (e) => {
      const it = e.target.closest("[data-title]");
      if (it && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        selectTitle(it.dataset.title);
      }
    });

    $("tlList").addEventListener("click", (e) => {
      const fold = e.target.closest("[data-fold]");
      if (fold) {
        e.stopPropagation();
        return toggleCollapse(fold.dataset.fold);
      }
      const eye = e.target.closest("[data-eye]");
      if (eye) {
        e.stopPropagation();
        return toggleHidden(eye.dataset.eye);
      }
      const m = e.target.closest("[data-tlmenu]");
      if (m) {
        e.stopPropagation();
        const tl = tlById(m.dataset.tlmenu);
        const r = m.getBoundingClientRect();
        return showMenu(tl.name, timelineMenuItems(tl), r.left, r.bottom + 2);
      }
      const it = e.target.closest("[data-tl]");
      if (it) {
        selectTimeline(it.dataset.tl, { center: true });
        closeDrawer();
      }
    });
    $("tlList").addEventListener("keydown", (e) => {
      const it = e.target.closest(".tl-item");
      if (it && e.target === it && e.key === "Enter") selectTimeline(it.dataset.tl, { center: true });
    });
    $("tlList").addEventListener("contextmenu", (e) => {
      const it = e.target.closest("[data-tl]");
      if (!it) return;
      e.preventDefault();
      const tl = tlById(it.dataset.tl);
      showMenu(tl.name, timelineMenuItems(tl), e.clientX, e.clientY);
    });

    $("inspBody").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const tl = b.dataset.tl ? tlById(b.dataset.tl) : null;
      const a = b.dataset.act;
      if (a === "console") openConsole({ tl: tl.id });
      if (a === "console-op") openConsole({ op: b.dataset.op, tl: b.dataset.tl || S.focusTl, year: b.dataset.year ? Number(b.dataset.year) : null, charId: b.dataset.char || null });
      if (a === "quick-remove") openConsole({ op: "remove", tl: tl.id, year: Number(b.dataset.year), charId: b.dataset.char });
      if (a === "anchor") toggleAnchor(tl);
      if (a === "close") closeBranch(tl);
      if (a === "prune") prune(tl, "manual order");
      if (a === "rename") renameTl(tl);
      if (a === "delete") deleteTl(tl);
      if (a === "center" || a === "open-tl") tl && selectTimeline(tl.id, { center: true });
      if (a === "open-char") selectChar(b.dataset.char);
      if (a === "open-title") selectTitle(b.dataset.title);
      if (a === "discuss") CB.community.open("talk", { key: b.dataset.key, label: b.dataset.label });
      if (a === "goto-event") {
        const ev = IX.e.get(b.dataset.ev);
        if (ev) selectEvent("u:" + ev.universe, ev.id, { center: true });
      }
      if (a === "edit-char") charForm(charDef(b.dataset.char));
      if (a === "delete-char") {
        const c = charDef(b.dataset.char);
        if (await confirmBox("Delete character", `Remove ${c.name} from your roster? Branches they already changed keep a copy of them.`, "Delete")) {
          S.customChars = S.customChars.filter((x) => x.id !== c.id);
          sel = null;
          log(`${c.name} deleted from the roster.`, "info");
          save();
          renderAll();
        }
      }
    });

    // TVA
    $("optTva").onchange = (e) => {
      S.settings.tva = e.target.checked;
      if (S.settings.tva) {
        S.settings.freeWill = false;
        $("optFreeWill").checked = false;
      }
      log(S.settings.tva ? "The TVA is back on watch." : "The TVA has gone offline. Nobody is pruning branches.", S.settings.tva ? "info" : "nexus");
      toast(S.settings.tva ? "TVA active. Nexus branches will be pruned." : "TVA offline. The multiverse is unwatched.", S.settings.tva ? "" : "nexus");
      save();
      renderAll();
    };
    $("optRedLine").oninput = (e) => {
      S.settings.redLine = Number(e.target.value);
      save();
      renderAll();
    };
    $("optFreeWill").onchange = (e) => {
      S.settings.freeWill = e.target.checked && !S.settings.tva;
      freeWillTimer = Date.now() + 1500;
      if (S.settings.freeWill) log("Free will unleashed. Branches will now sprout on their own.", "branch");
      save();
      renderAll();
    };
    $("scenarioList").addEventListener("click", (e) => {
      const b = e.target.closest("[data-scen]");
      if (b) runScenario(b.dataset.scen);
    });
    $("btnExport").onclick = exportJson;
    $("btnImport").onclick = () => $("importFile").click();
    $("importFile").onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importJson(f);
      e.target.value = "";
    };
    $("btnReloadData").onclick = () => reloadData(false);
    $("btnPruneClear").onclick = () => {
      const n = S.timelines.filter((t) => t.status === "pruned").length;
      if (!n) return toast("Nothing has been pruned.");
      S.timelines.filter((t) => t.status === "pruned").forEach(removeTimeline);
      log(`Cleared ${n} pruned branch(es).`, "info");
      save();
      renderAll();
    };
    $("btnReset").onclick = async () => {
      if (!(await confirmBox("Reset everything", "Delete every one of your branches, custom characters and log entries? The data file isn't touched.", "Reset"))) return;
      S = defaultState();
      S.seenIntro = true;
      simCache.clear();
      anaCache.clear();
      sel = null;
      $("optTva").checked = true;
      $("optRedLine").value = S.settings.redLine;
      $("optFreeWill").checked = false;
      save();
      renderAll();
      homeView();
      toast("Your sandbox has been reset. Every timeline is canon again.", "good");
    };

    $("btnChron").onclick = () => {
      S.chronOpen = !$("chronicle").classList.toggle("collapsed");
      save();
    };
    $("chronList").addEventListener("click", (e) => {
      const li = e.target.closest("[data-tl]");
      if (li && tlById(li.dataset.tl)) selectTimeline(li.dataset.tl, { center: true });
    });

    document.addEventListener("pointerdown", (e) => {
      if (!$("ctxMenu").contains(e.target)) hideMenu();
    });
    $("modalRoot").addEventListener("pointerdown", (e) => {
      if (e.target === $("modalRoot")) closeModal();
    });
    window.addEventListener("resize", () => {
      hideMenu();
      renderAxis();
    });
    window.addEventListener("blur", hideMenu);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if ($("modalRoot").classList.contains("open")) return closeModal();
        if ($("ctxMenu").style.display === "block") return hideMenu();
        if ($("side").classList.contains("open")) return closeDrawer();
        if (replay) return stopReplay();
        if (sel) {
          sel = null;
          renderAll();
        }
        return;
      }
      const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName);
      if (typing || $("modalRoot").classList.contains("open") || e.ctrlKey || e.metaKey || e.altKey) return;
      const r = viewportRect();
      if (e.key === "n" || e.key === "N") { e.preventDefault(); openConsole({}); }
      else if (e.key === "f" || e.key === "F") fitView();
      else if (e.key === "h" || e.key === "H") homeView();
      else if (e.key === "r" || e.key === "R") startReplay();
      else if (e.key === "?") openHelp(false);
      else if (e.key === "+" || e.key === "=") zoomAt(1.2, r.width / 2, r.height / 2);
      else if (e.key === "-" || e.key === "_") zoomAt(1 / 1.2, r.width / 2, r.height / 2);
      else if (e.key.startsWith("Arrow") && !(document.activeElement && document.activeElement.closest && document.activeElement.closest(".side"))) {
        e.preventDefault();
        const s = 60;
        if (e.key === "ArrowLeft") view.x += s;
        if (e.key === "ArrowRight") view.x -= s;
        if (e.key === "ArrowUp") view.y += s;
        if (e.key === "ArrowDown") view.y -= s;
        applyTransform();
      }
    });
    window.addEventListener("storage", (e) => {
      if (e.key === KEY) {
        S = loadState();
        simCache.clear();
        anaCache.clear();
        renderAll();
      }
    });
  }

  // ------------------------------------------------------------ utils
  function toast(msg, kind = "") {
    const el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = msg;
    const box = $("toasts");
    box.appendChild(el);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => el.classList.add("out"), 4300);
    setTimeout(() => el.remove(), 4700);
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function cap(s) {
    s = String(s || "");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // a tiny debug surface (handy for testing in the console)
  window.CANONBALL = {
    get state() { return S; },
    get doc() { return DOC; },
    engage,
    runScenario,
    reloadData,
    simulate: (id) => getSim(tlById(id) || firstRoot()),
    validate: () => D.validate(DOC)
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
