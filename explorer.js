/* CANONBALL — Timeline Explorer.
 * A metro-map of every universe in data/multiverse.json. Nothing about the titles is baked in:
 * change the data (in the Data Studio at /editor/) and this page redraws itself.
 *
 *  · Story order: each universe is its own line, in in-universe order; branches grow out of
 *    their parent at the point they diverge.
 *  · Release order: one shared calendar, so every line uses the same columns, with MCU phases.
 */
(function () {
  "use strict";
  const CB = window.CB;
  const D = CB.data;
  const A = CB.art;
  const esc = A.esc;
  const CFG = window.CANONBALL_CONFIG || {};
  const REPO = /^[\w.-]+\/[\w.-]+$/.test(CFG.repo || "") ? CFG.repo : "";
  const $ = (id) => document.getElementById(id);

  const COLW = 92; // gap between two titles on a line
  const LANE_H = 84; // gap between two lines
  const STUB_H = 46; // gap after a branch that has no titles
  const EVW = 76; // gap between two events on a channel
  const GROUP_GAP = 34;
  const TOP = 70;
  const LEFT = 250; // room for the lane labels at the start of each line
  const KIND = A.KIND_LABEL;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const CD_KEY = "canonball_countdown_dismissed";

  // ------------------------------------------------------------ state (mirrored in the URL)
  const st = { order: "story", group: "", trace: "", sel: null, branches: true, ch: "" };

  function readUrl() {
    const q = new URLSearchParams(location.search);
    st.order = q.get("order") === "release" ? "release" : "story";
    st.group = q.get("group") || "";
    st.trace = q.get("trace") || "";
    st.branches = q.get("branches") !== "0";
    st.ch = q.get("ch") || "";
    const t = q.get("title"), c = q.get("char"), u = q.get("universe"), e = q.get("event"), n = q.get("nexus"), inc = q.get("incursion");
    st.sel = t ? { type: "title", id: t } : c ? { type: "char", id: c } : u ? { type: "universe", id: u } : e ? { type: "event", id: e } : n ? { type: "nexus", id: n } : inc ? { type: "incursion", id: inc } : null;
  }

  function writeUrl() {
    const q = new URLSearchParams();
    if (st.order !== "story") q.set("order", st.order);
    if (st.group) q.set("group", st.group);
    if (st.trace) q.set("trace", st.trace);
    if (!st.branches) q.set("branches", "0");
    if (st.ch) q.set("ch", st.ch);
    if (st.sel) q.set(st.sel.type, st.sel.id);
    const s = q.toString();
    history.replaceState(null, "", location.pathname + (s ? "?" + s : ""));
  }

  // ------------------------------------------------------------ data
  let DOC = null;
  let IX = null;
  let TODAY = "";
  const ROOT = new Map(); // character id -> the id of the character all its variants point to
  const FAM = new Map(); // root id -> [character ids]
  const APPEAR = new Map(); // root id -> Set of title ids
  let GROUPS = [];
  let CHANNELS = [];
  const LINKS = new Map(); // event id -> universe ids it creates, closes, or jumps to (for time-travel arcs) // universe ids; channel n is CHANNELS[n - 1], channel 0 is everything
  let SEARCH = [];

  function isoToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function prep(doc) {
    DOC = doc;
    IX = D.index(doc);
    TODAY = isoToday();
    ROOT.clear();
    FAM.clear();
    APPEAR.clear();
    for (const c of doc.characters) {
      let r = c;
      const seen = new Set();
      while (r.variantOf && IX.c.has(r.variantOf) && !seen.has(r.id)) {
        seen.add(r.id);
        r = IX.c.get(r.variantOf);
      }
      ROOT.set(c.id, r.id);
      if (!FAM.has(r.id)) FAM.set(r.id, []);
      FAM.get(r.id).push(c.id);
    }
    for (const t of doc.titles) {
      for (const id of [...t.heroes, ...t.villains]) {
        const r = ROOT.get(id);
        if (!r) continue;
        if (!APPEAR.has(r)) APPEAR.set(r, new Set());
        APPEAR.get(r).add(t.id);
      }
    }
    GROUPS = [...new Set(doc.universes.map((u) => u.group || "Other"))];
    LINKS.clear();
    const link = (eid, uid) => {
      if (!eid || !uid) return;
      if (!LINKS.has(eid)) LINKS.set(eid, new Set());
      LINKS.get(eid).add(uid);
    };
    for (const u of doc.universes) (link(u.causedBy, u.id), link(u.closedBy, u.id), link(u.terminatedBy, u.id));
    for (const e of doc.events) {
      const to = e.leadsTo && IX.e.get(e.leadsTo);
      if (to) (link(e.id, to.universe), link(to.id, e.universe));
      if (e.incursion) link(e.id, e.incursion);
    }
    // channels: every universe, roots in group order, each followed by its branches
    CHANNELS = [];
    const gi = (u) => GROUPS.indexOf(u.group || "Other");
    const visit = (u, seen) => {
      if (seen.has(u.id)) return;
      seen.add(u.id);
      CHANNELS.push(u.id);
      doc.universes.filter((k) => k.parent === u.id).sort((a, b) => (a.divergeYear ?? 0) - (b.divergeYear ?? 0)).forEach((k) => visit(k, seen));
    };
    const seen = new Set();
    doc.universes.filter((u) => !u.parent || !IX.u.has(u.parent)).sort((a, b) => gi(a) - gi(b)).forEach((u) => visit(u, seen));
    doc.universes.forEach((u) => visit(u, seen)); // anything caught in a parent loop
    if (st.ch && !IX.u.has(st.ch)) st.ch = "";
    SEARCH = [
      ...doc.titles.map((t) => ({ type: "title", id: t.id, label: t.name, sub: `${KIND[t.kind] || t.kind} · ${year(t.released) || "?"} · ${uniName(t.universe)}`, hay: [t.name, t.creators, t.released, t.phase, t.saga, uniName(t.universe)].join(" ").toLowerCase() })),
      ...doc.characters.map((c) => ({ type: "char", id: c.id, label: c.name, sub: [c.alias, c.playedBy, uniName(c.universe)].filter(Boolean).join(" · "), hay: [c.name, c.alias, c.playedBy].join(" ").toLowerCase() })),
      ...doc.events.map((e) => ({ type: "event", id: e.id, label: e.title, sub: `${e.outsideTime ? "Outside time" : fmtYear(e.year)} · ${uniName(e.universe)}`, hay: [e.title, e.desc, e.year].join(" ").toLowerCase() })),
      ...doc.universes.map((u) => ({ type: "universe", id: u.id, label: u.name, sub: [u.designation, u.franchise].filter(Boolean).join(" · "), hay: [u.name, u.designation, u.franchise, u.studio].join(" ").toLowerCase() }))
    ];
  }

  const uniName = (id) => (IX.u.get(id) || {}).name || id;
  const uniColor = (id) => (IX.u.get(id) || {}).color || "#ffb347";
  const year = (s) => String(s || "").slice(0, 4);
  const sKey = (t) => D.storyKey(t);
  const isSoon = (t) => !!t.released && (t.released + "-01-01").slice(0, 10) > TODAY;

  function fmtDate(s) {
    const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(s || "");
    if (!m) return s || "";
    if (!m[2]) return m[1];
    return `${m[3] ? Number(m[3]) + " " : ""}${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  }
  const fmtYear = (y) => (y < 0 ? `${-y} BC` : String(Math.floor(y)));
  function daysUntil(s) {
    const d = new Date((s + "-01-01").slice(0, 10) + "T00:00:00");
    return Math.ceil((d - new Date()) / 864e5);
  }

  /** A short "when is this set" line for the map. */
  function settingShort(t) {
    const txt = t.setYear || "";
    if (t.storyYear == null && !/\d/.test(txt)) return txt.length > 18 ? txt.slice(0, 17) + "…" : txt || year(t.released);
    const approx = /^c\.|approx/i.test(txt) || (t.storyYear != null && !/\d/.test(txt));
    return (approx ? "c. " : "") + fmtYear(sKey(t));
  }

  function cmp(a, b) {
    if (st.order === "story") return sKey(a) - sKey(b) || (a.released || "9").localeCompare(b.released || "9") || a.name.localeCompare(b.name);
    return (a.released || "9999").localeCompare(b.released || "9999") || sKey(a) - sKey(b) || a.name.localeCompare(b.name);
  }

  // ------------------------------------------------------------ layout
  let L = { lanes: [], pos: new Map(), width: 1000, height: 600, order: [], bands: [] };

  function layout() {
    const ch = st.ch && IX.u.has(st.ch) ? IX.u.get(st.ch) : null;
    // a channel with no released titles has nothing to put in release order: show its events instead
    const story = st.order === "story" || (!!ch && !DOC.titles.some((t) => t.universe === ch.id));
    let vis;
    let ghostId = null;
    if (ch) {
      // a channel: the universe, every branch below it, and (dimmed) the line it split from
      const fam = new Set([ch.id]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const u of DOC.universes) if (u.parent && fam.has(u.parent) && !fam.has(u.id)) (fam.add(u.id), (grew = true));
      }
      if (ch.parent && IX.u.has(ch.parent) && !fam.has(ch.parent)) ghostId = ch.parent;
      vis = DOC.universes.filter((u) => fam.has(u.id) || u.id === ghostId);
    } else vis = DOC.universes.filter((u) => !st.group || (u.group || "Other") === st.group);
    const visSet = new Set(vis.map((u) => u.id));
    const cut = ghostId != null && ch.divergeYear != null ? ch.divergeYear : Infinity;
    const hasTitles = new Set(DOC.titles.map((t) => t.universe));
    // which events get a node: everything on a channel; in the overview, the events of branches and
    // title-less universes, plus the moments that create, close or jump between timelines
    const linked = (e) => [...(LINKS.get(e.id) || [])].some((id) => id !== e.universe && visSet.has(id) && id !== ghostId);
    const showEv = (e) => {
      if (!story || !eventsOf.has(e.universe)) return false;
      if (e.universe === ghostId) return e.year <= cut || linked(e);
      if (ch) return true;
      const u = IX.u.get(e.universe);
      if (linked(e)) return true;
      if (u.parent && IX.u.has(u.parent)) return st.branches;
      return !hasTitles.has(u.id);
    };

    const titlesOf = new Map(vis.map((u) => [u.id, []]));
    const eventsOf = new Map(vis.map((u) => [u.id, []]));
    for (const t of DOC.titles) if (titlesOf.has(t.universe) && (t.universe !== ghostId || sKey(t) <= cut)) titlesOf.get(t.universe).push(t);
    for (const e of DOC.events) if (showEv(e)) eventsOf.get(e.universe).push(e);
    for (const list of titlesOf.values()) list.sort(cmp);
    const evOrder = new Map(DOC.events.map((e, i) => [e.id, i]));
    const order = [...titlesOf.values()].flat().sort(cmp);

    // the tree: roots in group order, each followed by its branches (earliest divergence first)
    const kids = new Map();
    const roots = [];
    for (const u of vis) {
      if (u.parent && visSet.has(u.parent)) {
        if (!kids.has(u.parent)) kids.set(u.parent, []);
        kids.get(u.parent).push(u);
      } else roots.push(u);
    }
    const gi = (u) => GROUPS.indexOf(u.group || "Other");
    roots.sort((a, b) => gi(a) - gi(b));
    const showLane = (u) =>
      titlesOf.get(u.id).length + eventsOf.get(u.id).length > 0 || (ch ? u.id === ch.id : story && st.branches && u.parent && visSet.has(u.parent));
    const lanes = [];
    const walk = (u, depth) => {
      if (showLane(u)) {
        const titles = titlesOf.get(u.id);
        const items = [...titles.map((t) => ({ t, key: sKey(t), id: t.id })), ...eventsOf.get(u.id).map((e) => ({ e, key: e.year, id: "ev:" + e.id }))];
        items.sort((a, b) => a.key - b.key || (a.t ? 0 : 1) - (b.t ? 0 : 1) || (a.t && b.t ? cmp(a.t, b.t) : a.e && b.e ? evOrder.get(a.e.id) - evOrder.get(b.e.id) : 0));
        if (!story) items.sort((a, b) => cmp(a.t, b.t));
        lanes.push({ u, depth, titles, items, ghost: u.id === ghostId, tuned: !!ch && u.id === ch.id });
      }
      const ks = (kids.get(u.id) || []).slice().sort((a, b) => (a.divergeYear ?? 0) - (b.divergeYear ?? 0));
      for (const k of ks) walk(k, depth + 1);
    };
    roots.forEach((r) => walk(r, 0));

    // vertical
    let y = TOP;
    let prevGroup = null;
    for (const ln of lanes) {
      const g = ln.u.group || "Other";
      ln.groupStart = !ch && !st.group && g !== prevGroup && ln.depth === 0;
      if (ln.groupStart && prevGroup !== null) y += GROUP_GAP;
      if (ln.depth === 0) prevGroup = g;
      ln.y = y;
      y += ln.items.length ? LANE_H : STUB_H; // empty branches sit closer together
    }

    // horizontal
    const pos = new Map();
    const laneOf = new Map(lanes.map((l) => [l.u.id, l]));
    const colX = new Map(order.map((t, i) => [t.id, LEFT + i * COLW]));
    for (const ln of lanes) {
      const p = ln.u.parent ? laneOf.get(ln.u.parent) : null;
      ln.parent = p || null;
      if (story) {
        const sx = p ? divergeX(p, ln.u.divergeYear, pos) : null;
        let x = sx != null ? sx : LEFT - COLW;
        ln.items.forEach((it, i) => {
          x += it.t ? COLW : i && ln.items[i - 1].e ? EVW : (COLW + EVW) / 2;
          pos.set(it.id, { x, y: ln.y, lane: ln });
        });
        ln.sx = sx;
      } else {
        ln.items.forEach((it) => pos.set(it.id, { x: colX.get(it.id), y: ln.y, lane: ln }));
        ln.sx = p && ln.items.length ? pos.get(ln.items[0].id).x - COLW * 0.9 : null;
      }
      const first = ln.items.length ? pos.get(ln.items[0].id).x : null;
      const last = ln.items.length ? pos.get(ln.items[ln.items.length - 1].id).x : null;
      ln.x0 = ln.sx != null ? ln.sx : first != null ? first - 40 : LEFT;
      ln.x1 = last != null ? last + 46 : ln.x0 + COLW * 2.2;
      ln.lastReleased = null;
      for (const it of ln.items) if (!(it.t && isSoon(it.t))) ln.lastReleased = pos.get(it.id).x;
    }
    // the dimmed parent line runs a little past the split, then fades out
    for (const ln of lanes) if (ln.ghost) {
      const fork = Math.max(...lanes.filter((l) => l.parent === ln && l.sx != null).map((l) => l.sx), ln.x0);
      ln.x1 = Math.max(ln.x1, fork + COLW * 0.8);
      ln.lastReleased = ln.x1;
    }

    // TVA strands: every line wavers a little; branches swing more. Nodes sit on the wave.
    for (const ln of lanes) {
      ln.amp = ln.u.kind === "sacred" ? 3.5 : ln.parent ? 9 : 5;
      ln.wl = 210 + (A.hashStr(ln.u.id) % 70);
      if (ln.parent && ln.sx != null) {
        const first = ln.items.length ? pos.get(ln.items[0].id).x : ln.x1;
        ln.cl = Math.max(30, Math.min(COLW * 1.1, first - ln.sx - 8));
        ln.waveFrom = ln.sx + ln.cl;
      } else ln.waveFrom = ln.x0;
    }
    for (const p of pos.values()) p.y = wy(p.lane, p.x);
    const forks = new Map();
    for (const ln of lanes) if (ln.parent && ln.sx != null && !ln.ghost) forks.set(ln.u.id, { x: ln.sx, y: wy(ln.parent, ln.sx), lane: ln });

    // MCU phases (release order only: in story order they interleave)
    const bands = [];
    if (!story) {
      const spans = new Map();
      for (const t of order) {
        if (!t.phase) continue;
        const x = colX.get(t.id);
        const s = spans.get(t.phase) || { label: t.phase, saga: t.saga, x0: x, x1: x };
        s.x0 = Math.min(s.x0, x);
        s.x1 = Math.max(s.x1, x);
        spans.set(t.phase, s);
      }
      bands.push(...[...spans.values()].sort((a, b) => a.x0 - b.x0));
    }

    const width = Math.max(LEFT + 400, ...lanes.map((l) => l.x1 + 120));
    L = { lanes, pos, width, height: y + 30, order, bands, colX, ch, story, forks };
  }

  /** Screen width taken by the lane-name column (just channel numbers on phones). */
  const PHONE = matchMedia("(max-width: 640px)");
  const labelW = () => (PHONE.matches ? 50 : 252);

  /** The y of a lane's strand at x: flat where it starts, then a slow uneven wave. */
  function wy(ln, x) {
    const t = x - ln.waveFrom;
    if (t <= 0 || !ln.amp) return ln.y;
    const env = Math.min(1, t / 120);
    const w = (2 * Math.PI) / ln.wl;
    return ln.y + ln.amp * env * (Math.sin(t * w) * 0.8 + Math.sin(t * w * 2.3 + 1.1) * 0.25 * Math.sin(t * w * 0.5));
  }

  /** A strand from a to b as SVG path commands (move = start a new subpath). */
  function strand(ln, a, b, move) {
    let d = "";
    for (let x = a; x < b; x += 8) d += `${d || !move ? " L" : "M"}${x.toFixed(1)} ${wy(ln, x).toFixed(1)}`;
    return d + `${d || !move ? " L" : "M"}${b.toFixed(1)} ${wy(ln, b).toFixed(1)}`;
  }

  /** Where a branch leaves its parent line: between the parent's items that bracket the divergence year. */
  function divergeX(p, dy, pos) {
    const pts = p.items.map((it) => ({ k: it.key, x: pos.get(it.id).x }));
    if (!pts.length) return p.sx != null ? p.sx + COLW : LEFT;
    if (dy == null) return pts[0].x - COLW / 2;
    if (dy < pts[0].k) return pts[0].x - COLW / 2;
    for (let i = 0; i < pts.length - 1; i++) if (dy >= pts[i].k && dy < pts[i + 1].k) return (pts[i].x + pts[i + 1].x) / 2;
    return pts[pts.length - 1].x + COLW / 2;
  }

  // ------------------------------------------------------------ render: map
  function traceSet() {
    if (!st.trace || !APPEAR.has(st.trace)) return null;
    return APPEAR.get(st.trace);
  }

  function render() {
    layout();
    renderBands();
    renderLines();
    renderNodes();
    renderLabels();
    renderAxis();
    renderTraceBar();
    renderStat();
    renderHead();
    renderLog();
    $("mapEmpty").hidden = L.lanes.length > 0;
  }

  function renderBands() {
    const out = [];
    L.bands.forEach((b, i) => {
      const x0 = b.x0 - COLW / 2, x1 = b.x1 + COLW / 2;
      out.push(`<rect class="band ${i % 2 ? "alt" : ""}" x="${x0}" y="${TOP - 56}" width="${x1 - x0}" height="${L.height - TOP + 56}" rx="10"/>`);
      out.push(`<text class="band-label" x="${x0 + 12}" y="${TOP - 34}">${esc(b.label.toUpperCase())}</text>`);
      if (b.saga) out.push(`<text class="band-saga" x="${x0 + 12}" y="${TOP - 20}">${esc(b.saga.toUpperCase())}</text>`);
    });
    $("gBands").innerHTML = out.join("");
  }

  function renderLines() {
    const out = [];
    for (const ln of L.lanes) {
      const c = strandColor(ln.u);
      const sacred = ln.u.kind === "sacred";
      const has = ln.items.length > 0;
      const dead = isDead(ln.u) && !ln.ghost;
      if (sacred && !ln.ghost) {
        // the red lines: stray too far from the Sacred Timeline and it's a Nexus event
        for (const dy of [-30, 30]) out.push(`<path class="redline" d="M${ln.x0 - 20} ${ln.y + dy} H${ln.x1 + 40}"/>`);
        out.push(`<text class="redline-lbl" x="${ln.x0 - 16}" y="${ln.y - 35}">RED LINE</text>`);
      }
      const closed = !!ln.u.closedBy && !ln.ghost && IX.e.has(ln.u.closedBy);
      const cls = `line${sacred ? " sacred" : ""}${has ? "" : " stub"}${ln.ghost ? " ghost" : ""}${ln.parent ? " branch" : ""}`;
      let head = "";
      if (ln.parent && ln.sx != null) {
        const py = wy(ln.parent, ln.sx);
        head = `M${ln.sx} ${py} C${ln.sx + ln.cl * 0.55} ${py} ${ln.sx + ln.cl * 0.45} ${ln.y} ${ln.sx + ln.cl} ${ln.y}`;
      }
      const from = ln.waveFrom;
      const solidEnd = has ? (ln.lastReleased != null ? ln.lastReleased : from) : ln.x1;
      if (has && ln.lastReleased == null && ln.parent) {
        out.push(`<path class="${cls} soon" d="${head}${strand(ln, from, ln.x1, !head)}" stroke="${c}"/>`); // only upcoming titles
      } else {
        const end = Math.max(solidEnd, from + 30);
        out.push(`<path class="${cls}" d="${head}${strand(ln, from, end, !head)}" stroke="${c}" ${ln.ghost ? "" : sacred ? 'filter="url(#glow)"' : 'filter="url(#glowSoft)"'}/>`);
        if (has && end < ln.x1 && !ln.ghost) out.push(`<path class="line soon" d="${strand(ln, end, ln.x1, true)}" stroke="${c}"/>`);
      }
      const ex = ln.x1, ey = wy(ln, ln.x1);
      if (ln.ghost) out.push(`<text class="stub-label" x="${ex + 10}" y="${ey + 4}" fill="${c}">CONTINUES ON CH ${chNum(ln.u.id)}</text>`);
      else if (dead) out.push(`${debris(ln.u.id, ex, ey)}<g class="term" transform="translate(${ex + 14},${ey})"><rect x="0" y="-11" width="104" height="22" rx="2"/><text x="52" y="4">TERMINATED</text></g>`);
      else if (closed) out.push(`${debris(ln.u.id, ex, ey)}<g class="cap" transform="translate(${ex},${ey})"><path d="M-5 -5 L5 5 M5 -5 L-5 5" stroke="${c}"/><text x="12" y="4">BRANCH CLOSED</text></g>`);
      else if (!has) out.push(`<circle class="stub-end" cx="${ex}" cy="${ey}" r="3.5" fill="${c}"/><text class="stub-label" x="${ex + 10}" y="${ey + 4}" fill="${c}">NO EVENTS ON RECORD YET</text>`);
    }
    $("gLines").innerHTML = out.join("");
    renderTravel();
  }

  /** Dashed arcs for time travel: what created a branch, what closed it, and jumps between moments. */
  function renderTravel() {
    const out = [];
    const at = (id) => L.pos.get("ev:" + id);
    const arc = (a, b, label, cls, key, tipText) => {
      const dx = b.x - a.x;
      const lift = Math.min(230, 46 + Math.abs(dx) * 0.16);
      const top = Math.min(a.y, b.y) - lift;
      const d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)} C${a.x.toFixed(1)} ${top.toFixed(1)} ${b.x.toFixed(1)} ${top.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      const mx = (a.x + b.x) / 2;
      const my = 0.25 * Math.min(a.y, b.y) + 0.75 * top;
      out.push(`<g class="travel ${cls}" data-arc="${esc(key)}" data-tip="${esc(tipText)}">
        <path class="arc-hit" d="${d}"/><path class="arc" d="${d}" marker-end="url(#arrow-${cls})"/>
        <text class="arc-lbl" x="${mx.toFixed(1)}" y="${(my - 5).toFixed(1)}" text-anchor="middle">${esc(label)}</text></g>`);
    };
    for (const ln of L.lanes) {
      if (ln.ghost) continue;
      const u = ln.u;
      const f = L.forks.get(u.id);
      const cause = u.causedBy && IX.e.get(u.causedBy);
      if (f && cause && at(cause.id)) {
        const back = cause.year > (u.divergeYear ?? cause.year);
        arc(at(cause.id), f, back ? `TIME TRAVEL ${fmtYear(cause.year)} → ${fmtYear(u.divergeYear)}` : "BRANCHES OFF", "cause", "event:" + cause.id, `${cause.title} creates “${u.name}”`);
      }
      const close = u.closedBy && IX.e.get(u.closedBy);
      if (close && at(close.id)) arc(at(close.id), { x: ln.x1, y: wy(ln, ln.x1) }, "RETURNED · CLOSED", "close", "event:" + close.id, `${close.title} closes “${u.name}”`);
    }
    for (const e of DOC.events) {
      if (!e.leadsTo || !at(e.id) || !at(e.leadsTo)) continue;
      const to = IX.e.get(e.leadsTo);
      arc(at(e.id), at(to.id), `JUMP ${fmtYear(e.year)} → ${fmtYear(to.year)}`, "jump", "event:" + e.id, `${e.title} → ${to.title}`);
    }
    $("gTravel").innerHTML = out.join("") + incursionsSvg();
  }

  /** The comic-book starburst that marks a Nexus event: where a timeline branches. */
  function burst() {
    const pts = [];
    const n = 11;
    for (let i = 0; i < n * 2; i++) {
      const a = (Math.PI * i) / n - Math.PI / 2;
      const r = i % 2 ? 10 + ((i * 7) % 3) : 17 + ((i * 13) % 4);
      pts.push(`${(Math.cos(a) * r * 1.45).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`);
    }
    return pts.join(" ");
  }
  const BURST = burst();

  function renderNexus() {
    const out = [];
    for (const [id, f] of L.forks) {
      const u = IX.u.get(id);
      const sel = st.sel && st.sel.type === "nexus" && st.sel.id === id;
      out.push(`<g class="nexus${sel ? " sel" : ""}" data-nexus="${esc(id)}" transform="translate(${f.x.toFixed(1)},${f.y.toFixed(1)})" style="--c:${u.color}">
        <g class="nexus-burst"><polygon points="${BURST}"/><text y="3.5" transform="rotate(-8)">NEXUS</text></g></g>`);
    }
    $("gNexus").innerHTML = out.join("");
  }

  function wrap(text, max = 15, lines = 2) {
    const words = String(text).split(/\s+/);
    const out = [];
    let cur = "";
    for (const w of words) {
      if (!cur) cur = w;
      else if ((cur + " " + w).length <= max) cur += " " + w;
      else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
    if (out.length > lines) {
      out.length = lines;
      out[lines - 1] = out[lines - 1].slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
    }
    return out;
  }

  function shapeOf(kind, r) {
    if (kind === "series") return `<rect class="shape" x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" rx="4"/>`;
    if (kind === "special") return `<path class="shape" d="M0 ${-r - 2} L${r + 2} 0 L0 ${r + 2} L${-r - 2} 0 Z"/>`;
    if (kind === "animated") return `<circle class="shape" r="${r}"/><circle class="ring" r="${r - 3.4}"/>`;
    return `<circle class="shape" r="${r}"/>`;
  }

  function label(name, sub, up, lineH = 13) {
    const lines = [...name.map((n) => `<tspan class="nm" x="0" dy="1.15em">${esc(n)}</tspan>`), `<tspan class="yr" x="0" dy="1.35em">${esc(sub)}</tspan>`];
    const blockH = name.length * lineH + 15;
    return `<text class="lbl" y="${up ? -17 - blockH : 15}" text-anchor="middle">${lines.join("")}</text>`;
  }

  function renderNodes() {
    const tr = traceSet();
    const traced = tr ? L.order.filter((t) => tr.has(t.id)) : [];
    const stepOf = new Map(traced.map((t, i) => [t.id, i + 1]));
    const out = [];
    for (const ln of L.lanes) {
      const c = strandColor(ln.u);
      ln.items.forEach((it, i) => {
        const p = L.pos.get(it.id);
        const up = i % 2 === 0;
        if (it.e) {
          const e = it.e;
          const sel = st.sel && st.sel.type === "event" && st.sel.id === e.id;
          const dim = tr && !e.cast.some((id) => ROOT.get(id) === st.trace);
          const when = e.outsideTime ? "outside time" : (e.yearApprox ? "c. " : "") + fmtYear(e.year);
          out.push(`<g class="node ev${sel ? " sel" : ""}${dim ? " dim" : ""}${ln.ghost ? " ghosted" : ""}${e.kills.length ? " deadly" : ""}" data-ev="${esc(e.id)}" transform="translate(${p.x},${p.y})" style="--c:${c}">
            <circle class="hit" r="16"/>
            ${sel ? `<circle class="halo" r="13"/>` : ""}
            <path class="shape" d="M0 -6 L6 0 L0 6 L-6 0 Z"/>
            ${label(wrap(e.title, 16), when, up, 12)}
          </g>`);
          return;
        }
        const t = it.t;
        const soon = isSoon(t);
        const sel = st.sel && st.sel.type === "title" && st.sel.id === t.id;
        const dim = tr && !tr.has(t.id);
        const sub = st.order === "story" ? settingShort(t) : soon ? fmtDate(t.released) : year(t.released);
        out.push(`<g class="node k-${t.kind}${soon ? " soon" : ""}${sel ? " sel" : ""}${dim ? " dim" : ""}${ln.ghost ? " ghosted" : ""}${stepOf.has(t.id) ? " traced" : ""}" data-id="${esc(t.id)}" transform="translate(${p.x},${p.y})" style="--c:${c}">
          <circle class="hit" r="22"/>
          ${sel ? `<circle class="halo" r="17"/>` : ""}
          ${shapeOf(t.kind, 8.5)}
          ${soon ? "" : `<circle class="core" r="2.6"/>`}
          ${t.plotHoles.length ? `<circle class="hole" cx="8" cy="-8" r="3"/>` : ""}
          ${stepOf.has(t.id) ? `<g class="step" transform="translate(-11,-11)"><circle r="7"/><text y="3">${stepOf.get(t.id)}</text></g>` : ""}
          ${label(wrap(t.name), L.ch && st.order === "story" ? `${sub} · out ${year(t.released) || "?"}` : sub, up)}
        </g>`);
      });
    }
    $("gNodes").innerHTML = out.join("");
    $("gTrace").innerHTML = "";
    renderNexus();
    $("map").classList.toggle("tracing", !!tr);
  }

  // ------------------------------------------------------------ camera
  let view = { x: 0, y: 0, k: 1 };
  let anim = 0;

  function vpSize() {
    const vp = $("viewport");
    return { w: vp.clientWidth, h: vp.clientHeight };
  }

  function panelCover() {
    const p = $("panel");
    if (p.hidden) return 0;
    return window.innerWidth <= 860 ? 0 : p.offsetWidth + 16;
  }
  /** On narrow screens the panel is a sheet across the bottom of the picture instead. */
  function panelCoverY() {
    const p = $("panel");
    return p.hidden || window.innerWidth > 860 ? 0 : p.offsetHeight + 8;
  }

  function apply() {
    $("world").setAttribute("transform", `translate(${view.x.toFixed(1)},${view.y.toFixed(1)}) scale(${view.k.toFixed(4)})`);
    $("zLabel").textContent = Math.round(view.k * 100) + "%";
    $("zKnob").style.setProperty("--a", `${-135 + (270 * Math.log(view.k / 0.18)) / Math.log(2.4 / 0.18)}deg`);
    const map = $("map");
    map.classList.toggle("lod-far", view.k < 0.42);
    map.classList.toggle("lod-mid", view.k >= 0.42 && view.k < 0.7);
    renderLabels();
    renderAxis();
  }

  function clampK(k) {
    return Math.max(0.18, Math.min(2.4, k));
  }

  function animateTo(t, ms = 520) {
    cancelAnimationFrame(anim);
    const f = { ...view };
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      view = { x: f.x + (t.x - f.x) * e, y: f.y + (t.y - f.y) * e, k: f.k + (t.k - f.k) * e };
      apply();
      if (p < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }

  function zoomAt(f, sx, sy) {
    cancelAnimationFrame(anim);
    const k = clampK(view.k * f);
    const r = k / view.k;
    view = { x: sx - (sx - view.x) * r, y: sy - (sy - view.y) * r, k };
    apply();
  }

  function fit(animate = true) {
    const { w, h } = vpSize();
    if (!w || !h) return false;
    const cw = w - panelCover();
    const k = clampK(Math.min(cw / (L.width + 40), h / (L.height + 20)));
    const t = { k, x: (cw - L.width * k) / 2, y: Math.max(10, (h - L.height * k) / 2) };
    animate ? animateTo(t) : ((view = t), apply());
    return true;
  }

  /** The starting view: readable size, top-left of the map. */
  function home(animate = true) {
    const { w, h } = vpSize();
    if (!w || !h) return false;
    const k = clampK(Math.min(1, Math.max(0.62, h / (L.height + 40))));
    const t = { k, x: labelW() - (LEFT - COLW * 0.4) * k, y: 6 };
    animate ? animateTo(t) : ((view = t), apply());
    return true;
  }

  function centerOn(x, y, k = Math.max(view.k, 0.85)) {
    const { w, h } = vpSize();
    const cw = w - panelCover();
    animateTo({ k, x: cw / 2 - x * k, y: Math.max(60, (h - panelCoverY()) / 2) - y * k });
  }

  function focusTitle(id) {
    const p = L.pos.get(id);
    if (p) centerOn(p.x, p.y);
  }

  function focusLane(uid) {
    const ln = L.lanes.find((l) => l.u.id === uid);
    if (!ln) return;
    const { w } = vpSize();
    const k = Math.max(view.k, 0.75);
    animateTo({ k, x: Math.min(0, w * 0.08 - (ln.x0 - 30) * k + LEFT * 0.3), y: vpSize().h * 0.4 - ln.y * k });
  }

  // ------------------------------------------------------------ lane labels & axis (HTML/SVG overlays)
  function renderLabels() {
    const box = $("laneLabels");
    const { h } = vpSize();
    const out = [];
    const dense = LANE_H * view.k < 26;
    for (const ln of L.lanes) {
      const y = view.y + ln.y * view.k;
      if (ln.groupStart && !dense) {
        const gy = y - (GROUP_GAP * 0.5 + 26) * view.k - 10;
        if (gy > -20 && gy < h) out.push(`<div class="group-head" style="transform:translateY(${gy.toFixed(1)}px)">${esc(ln.u.group || "Other")}</div>`);
      }
      if (y < -20 || y > h + 20) continue;
      if (dense && ln.depth > 0) continue;
      const n = ln.titles.length;
      const sel = ln.tuned || (st.sel && st.sel.type === "universe" && st.sel.id === ln.u.id);
      const name = ln.ghost ? `↑ came from ${ln.u.name}` : (ln.depth && !(L.ch && ln.tuned) ? "↳ " : "") + ln.u.name;
      out.push(`<button class="lane-label${ln.depth && !ln.tuned ? " child" : ""}${sel ? " sel" : ""}${ln.ghost ? " ghost" : ""}${dense ? " tiny" : ""}" data-tune="${esc(ln.u.id)}" style="transform:translateY(${(y - 13).toFixed(1)}px);--c:${ln.u.color}" title="${esc(ln.tuned ? ln.u.name : "Tune to channel " + chNum(ln.u.id) + ": " + ln.u.name)}">
        <i></i><span class="ln-ch">${chNum(ln.u.id)}</span><span class="ln-name">${esc(name)}</span><span class="ln-n">${L.ch ? ln.items.length || "—" : n || "—"}</span></button>`);
    }
    box.innerHTML = out.join("");
  }

  function renderAxis() {
    const ax = $("axis");
    const story = L.story;
    ax.classList.toggle("story", story);
    if (story && L.ch) {
      const lane = L.lanes.find((l) => l.tuned);
      const pts = L.lanes.filter((l) => l === lane || l.ghost).flatMap((l) => l.items.map((it) => ({ x: L.pos.get(it.id).x, k: it.key, out: it.e && it.e.outsideTime })));
      pts.sort((a, b) => a.x - b.x);
      const w = ax.clientWidth || 1200;
      const out = [];
      let last = -1e9;
      let lastLab = "";
      for (const p of pts) {
        const lab = p.out ? "∞" : fmtYear(Math.floor(p.k));
        if (lab === lastLab) continue;
        lastLab = lab;
        const sx = view.x + p.x * view.k;
        if (sx < -40 || sx > w + 40 || sx - last < 50) continue;
        last = sx;
        out.push(`<g><line x1="${sx}" y1="22" x2="${sx}" y2="30"/><text x="${sx + 3}" y="17">${esc(lab)}</text></g>`);
      }
      ax.innerHTML = out.join("");
      return;
    }
    if (story) {
      ax.innerHTML = `<text x="12" y="19" class="axis-note">STORY ORDER · each line follows its own universe's calendar · tune to a channel to see its years and events</text>`;
      return;
    }
    const w = ax.clientWidth || 1200;
    const out = [];
    let last = -1e9;
    let lastLabel = "";
    for (const t of L.order) {
      const lab = year(t.released) || "?";
      if (lab === lastLabel) continue;
      const sx = view.x + L.colX.get(t.id) * view.k;
      lastLabel = lab;
      if (sx < -40 || sx > w + 40 || sx - last < 46) continue;
      last = sx;
      out.push(`<g><line x1="${sx}" y1="22" x2="${sx}" y2="30"/><text x="${sx + 3}" y="17">${esc(lab)}</text></g>`);
    }
    ax.innerHTML = out.join("");
  }

  // ------------------------------------------------------------ trace
  function traceOptions() {
    const sel = $("traceSel");
    const fams = [...APPEAR.entries()]
      .map(([root, set]) => ({ root, n: set.size, c: IX.c.get(root) }))
      .filter((x) => x.c)
      .sort((a, b) => a.c.name.localeCompare(b.c.name));
    sel.innerHTML = `<option value="">Nobody</option>` + fams.map((f) => `<option value="${esc(f.root)}">${esc(f.c.name)} (${f.n})</option>`).join("");
    if (st.trace && !APPEAR.has(st.trace)) st.trace = "";
    sel.value = st.trace;
  }

  function setTrace(root, { jump = true } = {}) {
    st.trace = root && APPEAR.has(root) ? root : "";
    $("traceSel").value = st.trace;
    renderNodes();
    renderTraceBar();
    writeUrl();
    if (st.trace && jump) {
      const first = L.order.find((t) => APPEAR.get(st.trace).has(t.id));
      if (first) focusTitle(first.id);
    }
  }

  function tracedTitles() {
    const tr = traceSet();
    return tr ? L.order.filter((t) => tr.has(t.id)) : [];
  }

  function renderTraceBar() {
    const bar = $("traceBar");
    const tr = traceSet();
    if (!tr) {
      bar.hidden = true;
      return;
    }
    const c = IX.c.get(st.trace);
    const all = [...tr].map((id) => IX.t.get(id)).filter(Boolean);
    const shown = tracedTitles();
    const unis = new Set(all.map((t) => t.universe));
    const hidden = all.length - shown.length;
    bar.hidden = false;
    bar.innerHTML = `${A.avatarSvg(c, DOC.archetypes, { cls: "tb-av" })}
      <div class="tb-text"><b>${esc(c.name)}</b><small>${all.length} title${all.length === 1 ? "" : "s"} · ${unis.size} universe${unis.size === 1 ? "" : "s"}${hidden ? ` · ${hidden} hidden by filters` : ""}</small></div>
      <button class="icon" data-tb="prev" title="Previous appearance" aria-label="Previous appearance">◂</button>
      <button class="icon" data-tb="next" title="Next appearance" aria-label="Next appearance">▸</button>
      <button class="small" data-tb="who" title="About this character">Profile</button>
      <button class="icon" data-tb="clear" title="Stop tracing" aria-label="Stop tracing">✕</button>`;
  }

  function stepTrace(dir) {
    const list = tracedTitles();
    if (!list.length) return;
    const cur = st.sel && st.sel.type === "title" ? list.findIndex((t) => t.id === st.sel.id) : -1;
    const next = list[(cur + dir + list.length) % list.length] || list[0];
    select({ type: "title", id: next.id }, { center: true });
  }

  // ------------------------------------------------------------ channels (the TV)
  const chNum = (id) => String(id ? CHANNELS.indexOf(id) + 1 : 0).padStart(2, "0");

  /** Switch to a universe's channel ("" = channel 00, everything). */
  function tune(id, { quiet = false, keepSel = false } = {}) {
    id = id && IX.u.has(id) ? id : "";
    const changed = id !== st.ch;
    st.ch = id;
    if (id) st.group = "";
    if (!keepSel && st.sel && st.sel.type !== "char" && !(st.sel.type === "universe" && st.sel.id === id)) st.sel = null;
    writeUrl();
    if (!quiet && changed) flashStatic();
    renderChips();
    render();
    renderPanel();
    renderLower();
    renderTv();
    if (!$("guide").hidden) renderGuide();
    if (!$("holes").hidden) renderHoles();
    if (!quiet) showOsd();
    placeForChannel(!quiet);
  }

  function stepChannel(dir) {
    const n = CHANNELS.length + 1;
    const cur = st.ch ? CHANNELS.indexOf(st.ch) + 1 : 0;
    const next = (cur + dir + n) % n;
    tune(next ? CHANNELS[next - 1] : "");
  }

  /** A readable first view of whatever is on screen. */
  function placeForChannel(animate) {
    const { w, h } = vpSize();
    if (!w || !h) return false;
    const k = clampK(Math.min(1, Math.max(0.6, (h - 20) / (L.height + 30))));
    if (L.ch && L.width * k < w - panelCover() - 40) return fit(animate);
    // open on the tuned line, where its own story starts
    const tunedLane = L.lanes.find((l) => l.tuned);
    const x0 = tunedLane && L.ch && tunedLane.sx != null ? tunedLane.sx - COLW * 2 : LEFT - COLW * 0.4;
    const t = { k, x: labelW() - x0 * k, y: 6 };
    animate ? animateTo(t) : ((view = t), apply());
    return true;
  }

  function renderTv() {
    const n = CHANNELS.length + 1;
    const cur = st.ch ? CHANNELS.indexOf(st.ch) + 1 : 0;
    $("chLed").textContent = chNum(st.ch);
    $("chKnob").style.setProperty("--a", `${-135 + (270 * cur) / Math.max(1, n - 1)}deg`);
    $("chAll").classList.toggle("on", !st.ch);
    document.body.classList.toggle("on-channel", !!st.ch);
  }

  let staticTimer = 0;
  function flashStatic() {
    const el = $("static");
    el.classList.remove("on");
    void el.offsetWidth;
    el.classList.add("on");
    $("screen").classList.remove("roll");
    void $("screen").offsetWidth;
    $("screen").classList.add("roll");
    clearTimeout(staticTimer);
    staticTimer = setTimeout(() => el.classList.remove("on"), 520);
  }

  let osdTimer = 0;
  function showOsd() {
    const u = st.ch ? IX.u.get(st.ch) : null;
    const osd = $("osd");
    osd.innerHTML = `<b>CH ${chNum(st.ch)}</b><span>${esc(u ? u.name : "THE MULTIVERSE · ALL CHANNELS")}</span>`;
    osd.classList.remove("show");
    void osd.offsetWidth;
    osd.classList.add("show");
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => osd.classList.remove("show"), 2600);
  }

  /** The strip along the bottom of the screen: what's on this channel. */
  function renderLower() {
    const box = $("lower");
    const u = st.ch ? IX.u.get(st.ch) : null;
    if (!u) {
      const soon = DOC.titles.filter(isSoon).length;
      box.style.setProperty("--c", "#ff9d3c");
      box.innerHTML = `<div class="lw-ch">00</div>
        <div class="lw-main"><span class="lw-kick">NOW SHOWING · EVERY UNIVERSE</span><b>The Multiverse</b>
        <span class="lw-facts">${DOC.universes.length} universes · ${DOC.titles.length} titles · ${DOC.events.length} events${soon ? ` · ${soon} coming soon` : ""}</span></div>
        <div class="lw-tip">Click a line's name, or turn the dial, to tune in</div>
        <div class="lw-btns"><button data-ch-act="guide">☰ Guide</button><button class="primary" data-ch-act="next">CH ▲</button></div>`;
      return;
    }
    const titles = DOC.titles.filter((t) => t.universe === u.id);
    const out = titles.filter((t) => !isSoon(t)).sort((a, b) => (a.released || "").localeCompare(b.released || ""));
    const latest = out[out.length - 1];
    const next = titles.filter(isSoon).sort((a, b) => a.released.localeCompare(b.released))[0];
    const evs = DOC.events.filter((e) => e.universe === u.id).length;
    const kids = DOC.universes.filter((x) => x.parent === u.id).length;
    const parent = u.parent ? IX.u.get(u.parent) : null;
    const kind = u.kind === "sacred" ? "The Sacred Timeline" : parent ? `Branch of ${parent.name}${u.divergeYear != null ? " since " + fmtYear(u.divergeYear) : ""}` : "Separate reality";
    box.style.setProperty("--c", u.color);
    box.innerHTML = `<div class="lw-ch">${chNum(u.id)}</div>
      <div class="lw-main"><span class="lw-kick">${esc([u.designation, kind].filter(Boolean).join(" · ").toUpperCase())}</span><b>${esc(u.name)}</b>
      <span class="lw-facts">${titles.length} title${titles.length === 1 ? "" : "s"} · ${evs} event${evs === 1 ? "" : "s"}${kids ? ` · ${kids} branch${kids === 1 ? "" : "es"}` : ""}</span></div>
      <div class="lw-dates">
        ${latest ? `<button data-go="title:${esc(latest.id)}"><small>LATEST</small>${esc(latest.name)}<em>${esc(fmtDate(latest.released))}</em></button>` : ""}
        ${next ? `<button class="next" data-go="title:${esc(next.id)}"><small>NEXT · IN ${daysUntil(next.released)} DAYS</small>${esc(next.name)}<em>${esc(fmtDate(next.released))}</em></button>` : ""}
      </div>
      <div class="lw-btns"><button data-go="universe:${esc(u.id)}">ⓘ Info</button><a class="btn" href="whatif/?universe=${encodeURIComponent(u.id)}">⟲ What if…?</a><button data-ch-act="all">ALL</button></div>`;
  }

  function renderGuide() {
    const rows = [`<button class="g-row${st.ch ? "" : " on"}" data-tune=""><span class="g-n">00</span><i style="--c:#ff9d3c"></i><span class="g-name">The Multiverse · everything</span><small>${DOC.titles.length} titles</small></button>`];
    let lastGroup = null;
    const depth = (u) => {
      let d = 0;
      for (let p = u; p && p.parent && IX.u.has(p.parent) && d < 6; p = IX.u.get(p.parent)) d++;
      return d;
    };
    for (const id of CHANNELS) {
      const u = IX.u.get(id);
      const g = u.group || "Other";
      if (g !== lastGroup && !depth(u)) {
        rows.push(`<div class="g-group">${esc(g)}</div>`);
        lastGroup = g;
      }
      const nt = DOC.titles.filter((t) => t.universe === id).length;
      const ne = DOC.events.filter((e) => e.universe === id).length;
      rows.push(`<button class="g-row${st.ch === id ? " on" : ""}" data-tune="${esc(id)}" style="--d:${depth(u)}"><span class="g-n">${chNum(id)}</span><i style="--c:${u.color}"></i><span class="g-name">${depth(u) ? "↳ " : ""}${esc(u.name)}</span><small>${nt ? nt + " title" + (nt === 1 ? "" : "s") : ne + " event" + (ne === 1 ? "" : "s")}</small></button>`);
    }
    $("guideList").innerHTML = rows.join("");
    $("guideSub").textContent = `${CHANNELS.length} channels · ↑ ↓ or type a number`;
    const on = $("guideList").querySelector(".g-row.on");
    if (on) on.scrollIntoView({ block: "nearest" });
  }

  function toggleGuide(open = $("guide").hidden) {
    if (open && !$("holes").hidden) toggleHoles(false);
    $("guide").hidden = !open;
    $("chGuide").classList.toggle("on", open);
    if (open) renderGuide();
  }

  // ------------------------------------------------------------ the TVA-monitor look
  /** Strands in monitor colours: a white Sacred Timeline, orange branches, pale amber realities. */
  const strandColor = (u) => (u.kind === "sacred" ? "#f4f8ff" : u.parent && IX.u.has(u.parent) ? "#ff8a2a" : "#f0b070");
  /** ":E10005" style codes, as on the incursion screens. */
  const code = (u) => {
    const m = /Earth-(\d+)/i.exec(u.designation || u.name);
    return ":E" + (m ? m[1] : u.id.toUpperCase().slice(0, 6));
  };
  const evNo = (id) => {
    const h = A.hashStr(id);
    return `${String(46400000 + (h % 99991)).padStart(8, "0")}=${String(h % 997).padStart(3, "0")}`;
  };
  const isDead = (u) => !!(u && u.terminatedBy && IX.e.has(u.terminatedBy));

  /** White flecks where a timeline has been pruned or destroyed. */
  function debris(id, x, y) {
    const rnd = A.rng(A.hashStr(id + ":debris"));
    let d = "";
    for (let i = 0; i < 16; i++) {
      const px = x + 10 + rnd() * 150, py = y + (rnd() - 0.5) * 54;
      const a = rnd() * Math.PI, l = 4 + rnd() * 10;
      d += `M${px.toFixed(1)} ${py.toFixed(1)} l${(Math.cos(a) * l).toFixed(1)} ${(Math.sin(a) * l).toFixed(1)} `;
    }
    return `<path class="debris" d="${d}"/>`;
  }

  /** A jagged beam between two points, offset to one side. */
  function jag(a, b, o) {
    const n = 16, dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, px = -dy / len, py = dx / len;
    let d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}`;
    for (let i = 1; i < n; i++) {
      const t = i / n, s = (i % 2 ? 1 : -1) * o;
      d += ` L${(a.x + dx * t + px * s).toFixed(1)} ${(a.y + dy * t + py * s).toFixed(1)}`;
    }
    return d + ` L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }

  /** Incursions: two Earths colliding, drawn as red beams between their lines. */
  function incursionsSvg() {
    const out = [];
    const at = (id) => L.pos.get("ev:" + id);
    for (const e of DOC.events) {
      if (!e.incursion || !at(e.id)) continue;
      const other = L.lanes.find((l) => l.u.id === e.incursion && !l.ghost);
      if (!other) continue;
      const back = DOC.events.find((x) => x.universe === e.incursion && x.incursion === e.universe && at(x.id));
      if (back && back.id < e.id) continue; // draw each pair once
      const a = at(e.id), b = back ? at(back.id) : { x: other.x1, y: wy(other, other.x1) };
      const ua = IX.u.get(e.universe), ub = IX.u.get(e.incursion);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      out.push(`<g class="incursion" data-inc="${esc(e.id)}" data-tip="${esc(`${code(ua)} × ${code(ub)}`)}">
        <path class="arc-hit" d="M${a.x} ${a.y} L${b.x} ${b.y}"/>
        <path class="beam" d="${jag(a, b, 6)}"/><path class="beam b2" d="${jag(a, b, -6)}"/>
        <g class="inc-tag" transform="translate(${mx.toFixed(1)},${my.toFixed(1)})"><rect x="-66" y="-12" width="132" height="24" rx="3"/><text y="4">⚠ INCURSION</text></g>
      </g>`);
    }
    return out.join("");
  }

  /** An original wireframe globe (no map data, just a seeded scatter). */
  function globeSvg(seed) {
    const r = 34, rot = (A.hashStr(seed) % 40) - 20;
    const mer = [0.22, 0.55, 0.86].map((f) => `<ellipse rx="${(r * f).toFixed(1)}" ry="${r}"/>`).join("");
    const par = [-0.62, -0.25, 0.15, 0.52].map((f) => {
      const y = r * f, w = Math.sqrt(r * r - y * y);
      return `<line x1="${(-w).toFixed(1)}" y1="${y.toFixed(1)}" x2="${w.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
    }).join("");
    const rnd = A.rng(A.hashStr(seed));
    let dots = "";
    for (let i = 0; i < 46; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r * 0.9;
      dots += `<circle cx="${(Math.cos(a) * d).toFixed(1)}" cy="${(Math.sin(a) * d).toFixed(1)}" r="1.2"/>`;
    }
    return `<svg class="globe" viewBox="-40 -40 80 80" aria-hidden="true"><g transform="rotate(${rot})"><circle r="${r}"/>${mer}${par}<g class="land">${dots}</g></g></svg>`;
  }

  function incursionPanel(e) {
    const ua = IX.u.get(e.universe), ub = IX.u.get(e.incursion);
    const back = DOC.events.find((x) => x.universe === e.incursion && x.incursion === e.universe);
    const dead = [ua, ub].filter(isDead);
    return `<div class="alert-screen">
        <div class="al-bar">!SYS ALERT!</div>
        <div class="al-globes">
          <button class="al-g" data-go="universe:${esc(ua.id)}">${globeSvg(ua.id)}<b>${esc(code(ua))}</b></button>
          <svg class="al-beams" viewBox="0 0 60 40" aria-hidden="true"><path d="M0 9 L60 31 M0 31 L60 9 M0 15 L60 25 M0 25 L60 15"/></svg>
          <button class="al-g" data-go="universe:${esc(ub.id)}">${globeSvg(ub.id)}<b>${esc(code(ub))}</b></button>
        </div>
        <div class="al-warn">WARNING · INCURSION</div>
        ${dead.map((u) => `<div class="al-term">TERMINATED <span>${esc(code(u))}</span></div>`).join("")}
      </div>
      <h2 class="al-title">${esc(e.title)}</h2>
      <div class="chips-wrap">${chipUni(ua.id)}${chipUni(ub.id)}</div>
      ${e.desc ? `<p class="p-plot">${esc(e.desc)}</p>` : ""}
      <section class="p-sec"><h4>Both sides</h4><ol class="p-list">${evRow(e)}${back ? evRow(back) : ""}</ol></section>
      ${dead.length ? `<section class="p-sec"><h4>Destroyed</h4><ol class="p-list">${dead.map((u) => evRow(IX.e.get(u.terminatedBy))).join("")}</ol></section>` : ""}
      ${actions([`<a class="btn primary" href="whatif/?universe=${encodeURIComponent(ua.id)}">⟲ What if…?</a>`, discussBtn("event:" + e.id, e.title)])}`;
  }

  // ------------------------------------------------------------ the monitor's header bar and event log
  function renderHead() {
    const pairs = new Set(DOC.events.filter((e) => e.incursion).map((e) => [e.universe, e.incursion].sort().join("|")));
    const dead = DOC.universes.filter(isDead).length;
    const lines = L.lanes.filter((l) => !l.ghost).length;
    $("scrHead").innerHTML = `<span class="sh-logo">CANONBALL</span>
      <nav class="sh-menu" aria-label="Monitor menu">
        <button data-menu="guide">GUIDE</button><button data-menu="log" class="${logOpen ? "on" : ""}">LOG</button><button data-menu="order">${st.order === "story" ? "STORY" : "RELEASE"}</button><button data-menu="holes">HOLES</button><button data-menu="help">HELP</button>
      </nav>
      <span class="sh-stat">CH ${chNum(st.ch)} · ${lines} TIMELINE${lines === 1 ? "" : "S"} · ${L.forks.size} BRANCH POINT${L.forks.size === 1 ? "" : "S"} · <b>${pairs.size} INCURSION${pairs.size === 1 ? "" : "S"}</b> · ${dead} TERMINATED</span>`;
  }

  let logOpen = (() => {
    try {
      const v = localStorage.getItem("canonball_log");
      if (v != null) return v === "1";
    } catch {}
    return window.innerWidth > 860 && window.innerHeight > 760;
  })();
  function toggleLog(open = !logOpen) {
    logOpen = open;
    try { localStorage.setItem("canonball_log", open ? "1" : "0"); } catch {}
    renderLog();
    renderHead();
  }

  /** The table under the picture: this channel's events, or every branch point, incursion and ending. */
  function renderLog() {
    const box = $("evlog");
    $("stage").classList.toggle("log-open", logOpen);
    box.hidden = !logOpen;
    if (!logOpen) return;
    let rows;
    if (L.ch) {
      rows = L.lanes.filter((l) => !l.ghost).flatMap((l) => l.items.filter((it) => it.e).map((it) => ({ kind: it.e.incursion ? "inc" : it.e.kills.length ? "kill" : "ev", e: it.e, y: it.e.year })));
    } else {
      rows = [...L.forks.keys()].map((id) => ({ kind: "nexus", u: IX.u.get(id), y: IX.u.get(id).divergeYear ?? 0 }));
      const seen = new Set();
      for (const e of DOC.events) {
        if (!e.incursion) continue;
        const k = [e.universe, e.incursion].sort().join("|");
        if (seen.has(k)) continue;
        seen.add(k);
        rows.push({ kind: "inc", e, y: e.year });
      }
      for (const u of DOC.universes) if (isDead(u)) rows.push({ kind: "term", e: IX.e.get(u.terminatedBy), y: IX.e.get(u.terminatedBy).year });
    }
    rows.sort((a, b) => a.y - b.y);
    const sel = st.sel || {};
    const body = rows.map((r) => {
      if (r.kind === "nexus") {
        const u = r.u, p = IX.u.get(u.parent);
        return `<button class="ev-row k-nexus${sel.type === "nexus" && sel.id === u.id ? " on" : ""}" data-go="nexus:${esc(u.id)}"><span>${evNo(u.id)}</span><span>${esc(u.divergeYear != null ? fmtYear(u.divergeYear) : "—")}</span><span>${esc(p ? code(p) : "")}</span><span>NEXUS · ${esc(u.name)}</span></button>`;
      }
      const e = r.e, u = IX.u.get(e.universe);
      const go = r.kind === "inc" && !L.ch ? `incursion:${e.id}` : `event:${e.id}`;
      const on = (sel.type === "event" || sel.type === "incursion") && sel.id === e.id;
      const label = r.kind === "inc" && !L.ch ? `INCURSION · ${code(u)} × ${code(IX.u.get(e.incursion))}` : r.kind === "term" ? `TERMINATED · ${u.name}` : e.title;
      return `<button class="ev-row k-${r.kind}${on ? " on" : ""}" data-go="${esc(go)}"><span>${evNo(e.id)}</span><span>${esc(e.outsideTime ? "∞" : (e.yearApprox ? "~" : "") + fmtYear(e.year))}</span><span>${esc(code(u))}</span><span>${esc(label)}</span></button>`;
    });
    box.innerHTML = `<div class="ev-head"><span>EVENT#</span><span>DATE</span><span>LOCATION</span><span>${L.ch ? "EVENT" : "BRANCH POINTS · INCURSIONS · ENDINGS"}</span></div>
      <div class="ev-body">${body.join("") || `<div class="ev-none">NO EVENTS ON RECORD</div>`}</div>`;
    const on = box.querySelector(".ev-row.on");
    if (on) on.scrollIntoView({ block: "nearest" });
  }

  // ------------------------------------------------------------ selection & detail panel
  function select(s, { center = false } = {}) {
    st.sel = s;
    writeUrl();
    renderNodes();
    renderLabels();
    renderPanel();
    renderLog();
    if (!s) return;
    if (center && s.type === "title") {
      ensureVisibleTitle(s.id);
      requestAnimationFrame(() => focusTitle(s.id));
    }
    if (center && s.type === "universe") focusLane(s.id);
    if (center && s.type === "incursion") {
      const p = L.pos.get("ev:" + s.id);
      if (p) requestAnimationFrame(() => centerOn(p.x, p.y, Math.min(view.k, 0.7)));
    }
    if (center && s.type === "nexus") {
      const f = L.forks.get(s.id);
      if (f) requestAnimationFrame(() => centerOn(f.x, f.y));
    }
    if (center && s.type === "event") {
      const p = L.pos.get("ev:" + s.id);
      if (p) requestAnimationFrame(() => centerOn(p.x, p.y));
    }
  }

  /** If a filter hides the title, widen the filter so it can be shown. */
  function ensureVisibleTitle(id) {
    if (L.pos.has(id)) return;
    const t = IX.t.get(id);
    if (!t) return;
    if (st.ch) return tune(t.universe, { keepSel: true });
    st.group = "";
    renderChips();
    render();
  }

  function renderPanel() {
    const panel = $("panel");
    const body = $("panelBody");
    const s = st.sel;
    let html = "";
    if (s && s.type === "title" && IX.t.has(s.id)) html = titlePanel(IX.t.get(s.id));
    else if (s && s.type === "universe" && IX.u.has(s.id)) html = universePanel(IX.u.get(s.id));
    else if (s && s.type === "char" && IX.c.has(s.id)) html = charPanel(IX.c.get(s.id));
    else if (s && s.type === "event" && IX.e.has(s.id)) html = eventPanel(IX.e.get(s.id));
    else if (s && s.type === "nexus" && IX.u.has(s.id)) html = nexusPanel(IX.u.get(s.id));
    else if (s && s.type === "incursion" && IX.e.has(s.id) && IX.e.get(s.id).incursion) html = incursionPanel(IX.e.get(s.id));
    panel.hidden = !html;
    $("stage").classList.toggle("has-panel", !!html);
    if (html) {
      body.innerHTML = html;
      body.scrollTop = 0;
      panel.classList.remove("enter");
      void panel.offsetWidth;
      panel.classList.add("enter");
    }
  }

  const chipUni = (id) => `<button class="uchip" data-go="universe:${esc(id)}" style="--c:${uniColor(id)}"><i></i>${esc(uniName(id))}</button>`;

  function personChip(id, role) {
    const c = IX.c.get(id);
    if (!c) return "";
    return `<button class="pchip ${role}" data-go="char:${esc(c.id)}" title="${esc(c.alias || c.name)}">${A.avatarSvg(c, DOC.archetypes, { cls: "pc-av" })}<span>${esc(c.name)}</span></button>`;
  }

  function holesBlock(list) {
    if (!list.length) return "";
    return `<section class="p-sec"><h4>⚠ Plot holes <b>${list.length}</b></h4><ul class="p-holes">${list.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></section>`;
  }

  function actions(btns) {
    return `<div class="p-actions">${btns.filter(Boolean).join("")}</div>`;
  }

  const discussBtn = (key, label) => `<button data-discuss="${esc(key)}" data-label="${esc(label)}">💬 Discuss</button>`;
  const fixLink = (label) => (REPO ? `<a class="btn" href="https://github.com/${REPO}/issues/new?template=data-correction.yml&title=${encodeURIComponent("Correction: " + label)}" target="_blank" rel="noopener">✎ Suggest a fix</a>` : "");

  function titlePanel(t) {
    const u = IX.u.get(t.universe);
    const color = uniColor(t.universe);
    const soon = isSoon(t);
    const ln = L.pos.get(t.id)?.lane;
    const sibs = ln ? ln.titles : [];
    const i = sibs.findIndex((x) => x.id === t.id);
    const prev = i > 0 ? sibs[i - 1] : null;
    const next = i >= 0 && i < sibs.length - 1 ? sibs[i + 1] : null;
    const kicker = [KIND[t.kind] || t.kind, t.phase, t.saga].filter(Boolean).join(" · ");
    const when = soon ? `${fmtDate(t.released)} <span class="soon-tag">in ${daysUntil(t.released)} days</span>` : fmtDate(t.released) || "—";
    return `<div class="p-head">
        ${A.artOr(t, A.posterSvg(t, color), "art-poster")}
        <div class="p-head-text">
          <div class="p-kicker" style="color:${color}">${esc(kicker.toUpperCase())}</div>
          <h2>${esc(t.name)}</h2>
          ${chipUni(t.universe)}
        </div>
      </div>
      <dl class="p-facts">
        <dt>${soon ? "Releases" : "Released"}</dt><dd>${when}</dd>
        <dt>Set in</dt><dd>${esc(t.setYear || "—")}</dd>
        ${t.creators ? `<dt>Made by</dt><dd>${esc(t.creators)}</dd>` : ""}
        ${t.canon ? `<dt>Studio</dt><dd>${esc(t.canon)}</dd>` : ""}
      </dl>
      ${t.plot ? `<p class="p-plot">${esc(t.plot)}</p>` : ""}
      ${t.heroes.length ? `<section class="p-sec"><h4>Heroes</h4><div class="chips-wrap">${t.heroes.map((id) => personChip(id, "hero")).join("")}</div></section>` : ""}
      ${t.villains.length ? `<section class="p-sec"><h4>Villains</h4><div class="chips-wrap">${t.villains.map((id) => personChip(id, "villain")).join("")}</div></section>` : ""}
      ${holesBlock(t.plotHoles)}
      ${actions([
        `<a class="btn primary" href="whatif/?title=${encodeURIComponent(t.id)}" title="Open this title in the What-If simulator">⟲ What if…?</a>`,
        discussBtn("title:" + t.id, t.name),
        fixLink(t.name)
      ])}
      ${sibs.length > 1 ? `<nav class="p-nav">
        <button ${prev ? `data-go="title:${esc(prev.id)}"` : "disabled"}>◂ ${prev ? esc(prev.name) : "Start of line"}</button>
        <button ${next ? `data-go="title:${esc(next.id)}"` : "disabled"}>${next ? esc(next.name) : "End of line"} ▸</button>
      </nav>
      <p class="p-hint">${st.order === "story" ? "Story" : "Release"} order on ${esc(u ? u.name : "")} · ← → keys</p>` : ""}`;
  }

  function universePanel(u) {
    const titles = DOC.titles.filter((t) => t.universe === u.id).sort(cmp);
    const kids = DOC.universes.filter((x) => x.parent === u.id);
    const parent = u.parent ? IX.u.get(u.parent) : null;
    const kind = u.kind === "sacred" ? "The Sacred Timeline" : parent ? `Branches off ${esc(parent.name)}${u.divergeYear != null ? " in " + fmtYear(u.divergeYear) : ""}` : "A separate reality";
    const holes = [...u.plotHoles, ...titles.flatMap((t) => t.plotHoles)];
    return `<div class="p-head uni" style="--c:${u.color}">
        <div class="crest" style="--c:${u.color}">${esc((u.designation || u.name).replace(/^Earth-/, "").slice(0, 6))}</div>
        <div class="p-head-text">
          <div class="p-kicker" style="color:${u.color}">${esc([u.group, u.designation].filter(Boolean).join(" · ").toUpperCase())}</div>
          <h2>${esc(u.name)}</h2>
          <div class="p-sub">${kind}</div>
          ${isDead(u) ? `<button class="al-mini term" data-go="event:${esc(u.terminatedBy)}">TERMINATED · ${esc(IX.e.get(u.terminatedBy).title)}</button>` : ""}
        </div>
      </div>
      <dl class="p-facts">
        ${u.franchise ? `<dt>Franchise</dt><dd>${esc(u.franchise)}</dd>` : ""}
        ${u.studio ? `<dt>Studio</dt><dd>${esc(u.studio)}</dd>` : ""}
        <dt>Titles</dt><dd>${titles.length}</dd>
      </dl>
      ${u.summary ? `<p class="p-plot">${esc(u.summary)}</p>` : ""}
      ${u.canon ? `<p class="p-note">${esc(u.canon)}</p>` : ""}
      ${titles.length ? `<section class="p-sec"><h4>Titles · ${st.order === "story" ? "story" : "release"} order</h4><ol class="p-list">${titles.map((t) => `<li><button data-go="title:${esc(t.id)}">${A.badgeSvg(t, u.color, "mini-badge")}<span>${esc(t.name)}</span><small>${esc(st.order === "story" ? settingShort(t) : year(t.released))}</small></button></li>`).join("")}</ol></section>` : ""}
      ${parent ? `<section class="p-sec"><h4>Parent</h4><div class="chips-wrap">${chipUni(parent.id)}</div></section>` : ""}
      ${kids.length ? `<section class="p-sec"><h4>Branches</h4><div class="chips-wrap">${kids.map((k) => chipUni(k.id)).join("")}</div></section>` : ""}
      ${holesBlock(u.plotHoles)}
      ${holes.length > u.plotHoles.length ? `<p class="p-hint">${holes.length - u.plotHoles.length} more plot holes inside its titles.</p>` : ""}
      ${actions([
        `<a class="btn primary" href="whatif/?universe=${encodeURIComponent(u.id)}">⟲ What if…?</a>`,
        `<button data-act="focus-lane" data-uni="${esc(u.id)}">◎ Show on map</button>`,
        discussBtn("universe:" + u.id, u.name)
      ])}`;
  }

  function charPanel(c) {
    const root = ROOT.get(c.id);
    const fam = (FAM.get(root) || []).map((id) => IX.c.get(id)).filter(Boolean);
    const own = DOC.titles.filter((t) => t.heroes.includes(c.id) || t.villains.includes(c.id)).sort(cmp);
    const famN = APPEAR.get(root)?.size || 0;
    const arch = DOC.archetypes[c.archetype];
    const tracing = st.trace === root;
    return `<div class="p-head">
        ${A.artOr(c, A.avatarSvg(c, DOC.archetypes, { cls: "p-avatar" }), "art-portrait")}
        <div class="p-head-text">
          <div class="p-kicker" style="color:${c.color}">${esc([c.role, arch && arch.label].filter(Boolean).join(" · ").toUpperCase())}</div>
          <h2>${esc(c.name)}</h2>
          ${c.alias ? `<div class="p-sub">${esc(c.alias)}</div>` : ""}
          ${chipUni(c.universe)}
        </div>
      </div>
      <dl class="p-facts">
        ${c.playedBy ? `<dt>Played by</dt><dd>${esc(c.playedBy)}</dd>` : ""}
        ${c.born != null ? `<dt>Born</dt><dd>${c.bornApprox ? "c. " : ""}${fmtYear(c.born)}</dd>` : ""}
      </dl>
      ${c.bio ? `<p class="p-plot">${esc(c.bio)}</p>` : ""}
      ${own.length ? `<section class="p-sec"><h4>Appears in</h4><ol class="p-list">${own.map((t) => `<li><button data-go="title:${esc(t.id)}">${A.badgeSvg(t, uniColor(t.universe), "mini-badge")}<span>${esc(t.name)}</span><small>${esc(year(t.released))}</small></button></li>`).join("")}</ol></section>` : ""}
      ${fam.length > 1 ? `<section class="p-sec"><h4>Variants across the multiverse</h4><div class="chips-wrap">${fam.map((v) => `<button class="pchip ${v.id === c.id ? "cur" : ""}" data-go="char:${esc(v.id)}">${A.avatarSvg(v, DOC.archetypes, { cls: "pc-av" })}<span>${esc(v.name)}</span><em style="color:${uniColor(v.universe)}">${esc(IX.u.get(v.universe)?.designation || uniName(v.universe))}</em></button>`).join("")}</div></section>` : ""}
      ${actions([
        famN ? `<button class="${tracing ? "on" : "primary"}" data-trace="${esc(root)}">${tracing ? "◎ Tracing" : "◎ Trace on map"} · ${famN}</button>` : "",
        `<a class="btn" href="whatif/?char=${encodeURIComponent(c.id)}">⟲ What if…?</a>`,
        discussBtn("char:" + c.id, c.name)
      ])}`;
  }

  function eventPanel(e) {
    const u = IX.u.get(e.universe);
    const t = e.titleRef ? IX.t.get(e.titleRef) : null;
    const when = e.outsideTime ? "Outside time" : (e.yearApprox ? "c. " : "") + fmtYear(e.year);
    const cast = e.cast.filter((id) => !e.kills.includes(id));
    return `<div class="p-head uni" style="--c:${u.color}">
        <div class="crest ev-crest" style="--c:${u.color}">${esc(e.outsideTime ? "∞" : fmtYear(e.year))}</div>
        <div class="p-head-text">
          <div class="p-kicker" style="color:${u.color}">EVENT · ${esc(when.toUpperCase())}</div>
          <h2>${esc(e.title)}</h2>
          ${chipUni(e.universe)}
        </div>
      </div>
      ${e.desc ? `<p class="p-plot">${esc(e.desc)}</p>` : ""}
      ${cast.length ? `<section class="p-sec"><h4>Who's there</h4><div class="chips-wrap">${cast.map((id) => personChip(id, IX.c.get(id)?.role || "hero")).join("")}</div></section>` : ""}
      ${e.kills.length ? `<section class="p-sec"><h4>Dies or disappears here</h4><div class="chips-wrap">${e.kills.map((id) => personChip(id, "villain")).join("")}</div></section>` : ""}
      ${e.incursion && IX.u.has(e.incursion) ? `<button class="al-mini" data-go="incursion:${esc(e.id)}">⚠ INCURSION WITH ${esc(code(IX.u.get(e.incursion)))} · OPEN ALERT</button>` : ""}
      ${travelSec(e)}
      ${t ? `<section class="p-sec"><h4>Seen in</h4><ol class="p-list"><li><button data-go="title:${esc(t.id)}">${A.badgeSvg(t, uniColor(t.universe), "mini-badge")}<span>${esc(t.name)}</span><small>${esc(fmtDate(t.released))}</small></button></li></ol></section>` : ""}
      ${actions([
        `<a class="btn primary" href="whatif/?universe=${encodeURIComponent(u.id)}" title="Change what happens here in the What-If simulator">⟲ Change this</a>`,
        discussBtn("event:" + e.id, e.title)
      ])}`;
  }

  const evRow = (e) => `<li><button data-go="event:${esc(e.id)}"><span class="ev-dot" style="--c:${uniColor(e.universe)}">◆</span><span>${esc(e.title)}</span><small>${esc(e.outsideTime ? "outside time" : fmtYear(e.year))}</small></button></li>`;
  const nexusRow = (u) => `<li><button data-go="nexus:${esc(u.id)}"><span class="nx-dot">✸</span><span>${esc(u.name)}</span><small>${esc(u.divergeYear != null ? fmtYear(u.divergeYear) : "")}</small></button></li>`;

  /** The time-travel links of an event: branches it creates or closes, and jumps to or from it. */
  function travelSec(e) {
    const made = DOC.universes.filter((u) => u.causedBy === e.id);
    const closed = DOC.universes.filter((u) => u.closedBy === e.id);
    const to = e.leadsTo && IX.e.get(e.leadsTo);
    const from = DOC.events.filter((x) => x.leadsTo === e.id);
    if (!made.length && !closed.length && !to && !from.length) return "";
    return `<section class="p-sec travel-sec"><h4>Time travel</h4>
      ${made.length ? `<p class="p-note">Creates ${made.length === 1 ? "a branch" : made.length + " branches"}:</p><ol class="p-list">${made.map(nexusRow).join("")}</ol>` : ""}
      ${closed.length ? `<p class="p-note">Closes ${closed.length === 1 ? "a branch" : closed.length + " branches"}:</p><ol class="p-list">${closed.map(nexusRow).join("")}</ol>` : ""}
      ${to ? `<p class="p-note">Jumps to:</p><ol class="p-list">${evRow(to)}</ol>` : ""}
      ${from.length ? `<p class="p-note">Arrivals from:</p><ol class="p-list">${from.map(evRow).join("")}</ol>` : ""}
    </section>`;
  }

  /** A Nexus event: the moment a timeline branches off its parent. */
  function nexusPanel(u) {
    const p = IX.u.get(u.parent);
    const cause = u.causedBy && IX.e.get(u.causedBy);
    const close = u.closedBy && IX.e.get(u.closedBy);
    const evs = DOC.events.filter((e) => e.universe === u.id);
    const titles = DOC.titles.filter((t) => t.universe === u.id).sort(cmp);
    return `<div class="p-head uni" style="--c:${u.color}">
        <div class="crest nexus-crest"><svg viewBox="-30 -22 60 44" aria-hidden="true"><polygon points="${BURST}"/><text y="3.5" transform="rotate(-8)">NEXUS</text></svg></div>
        <div class="p-head-text">
          <div class="p-kicker nexus-kick">NEXUS EVENT${u.divergeYear != null ? " · " + esc(fmtYear(u.divergeYear)) : ""}</div>
          <h2>${esc(u.name)}</h2>
          ${p ? `<span class="p-note">branches off ${chipUni(p.id)}</span>` : ""}
        </div>
      </div>
      ${u.summary ? `<p class="p-plot">${esc(u.summary)}</p>` : ""}
      ${cause ? `<section class="p-sec"><h4>What caused it</h4><ol class="p-list">${evRow(cause)}</ol></section>` : ""}
      ${evs.length ? `<section class="p-sec"><h4>What happens on this branch</h4><ol class="p-list">${evs.map(evRow).join("")}</ol></section>` : ""}
      ${titles.length ? `<section class="p-sec"><h4>Titles</h4><ol class="p-list">${titles.map((t) => `<li><button data-go="title:${esc(t.id)}">${A.badgeSvg(t, u.color, "mini-badge")}<span>${esc(t.name)}</span><small>${esc(year(t.released))}</small></button></li>`).join("")}</ol></section>` : ""}
      ${close ? `<section class="p-sec"><h4>Branch closed</h4><ol class="p-list">${evRow(close)}</ol></section>` : ""}
      ${u.canon ? `<p class="p-note canon-note">${esc(u.canon)}</p>` : ""}
      ${actions([
        `<button class="btn primary" data-tune="${esc(u.id)}">📺 Tune to CH ${chNum(u.id)}</button>`,
        `<a class="btn" href="whatif/?universe=${encodeURIComponent(u.id)}">⟲ What if…?</a>`,
        discussBtn("universe:" + u.id, u.name)
      ])}`;
  }

  // ------------------------------------------------------------ plot holes drawer
  function totalHoles() {
    return DOC.universes.reduce((n, u) => n + u.plotHoles.length, 0) + DOC.titles.reduce((n, t) => n + t.plotHoles.length, 0);
  }

  function renderHoles() {
    const q = $("holeSearch").value.trim().toLowerCase();
    const match = (s) => !q || s.toLowerCase().includes(q);
    const out = [];
    let n = 0;
    const onAir = st.ch ? new Set(L.lanes.filter((l) => !l.ghost).map((l) => l.u.id)) : null;
    for (const u of DOC.universes) {
      if (onAir ? !onAir.has(u.id) : st.group && (u.group || "Other") !== st.group) continue;
      const uh = u.plotHoles.filter(match);
      const ts = DOC.titles
        .filter((t) => t.universe === u.id)
        .sort(cmp)
        .map((t) => ({ t, hs: t.plotHoles.filter((h) => match(h) || match(t.name)) }))
        .filter((x) => x.hs.length);
      if (!uh.length && !ts.length) continue;
      const cnt = uh.length + ts.reduce((a, x) => a + x.hs.length, 0);
      n += cnt;
      out.push(`<section class="hole-uni" style="--c:${u.color}">
        <button class="hole-uni-head" data-go="universe:${esc(u.id)}"><i></i>${esc(u.name)}<b>${cnt}</b></button>
        ${uh.length ? `<ul>${uh.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
        ${ts.map((x) => `<div class="hole-title"><button data-go="title:${esc(x.t.id)}">${A.badgeSvg(x.t, u.color, "mini-badge")}${esc(x.t.name)}</button><ul>${x.hs.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>`).join("")}
      </section>`);
    }
    $("holeList").innerHTML = out.join("") || `<p class="empty">No plot holes match “${esc(q)}”.</p>`;
    $("holesSub").textContent = `${n} ${st.ch ? "on channel " + chNum(st.ch) : st.group ? "in " + st.group : "across the multiverse"}`;
  }

  function toggleHoles(open = $("holes").hidden) {
    if (open && !$("guide").hidden) toggleGuide(false);
    $("holes").hidden = !open;
    $("btnHoles").classList.toggle("on", open);
    if (open) {
      renderHoles();
      $("holeSearch").focus({ preventScroll: true });
    }
  }

  // ------------------------------------------------------------ countdown
  function renderCountdown() {
    const box = $("countdown");
    const next = DOC.titles.filter(isSoon).sort((a, b) => a.released.localeCompare(b.released))[0];
    let dismissed = "";
    try {
      dismissed = localStorage.getItem(CD_KEY) || "";
    } catch (_) { /* private mode */ }
    if (!next || dismissed === next.id) {
      box.hidden = true;
      return;
    }
    const days = daysUntil(next.released);
    box.hidden = false;
    box.style.setProperty("--c", uniColor(next.universe));
    box.innerHTML = `<button class="cd-main" data-go="title:${esc(next.id)}">
        <span class="cd-kicker">NEXT ON THE TIMELINE</span>
        <span class="cd-name">${esc(next.name)}</span>
        <span class="cd-when">${esc(fmtDate(next.released).toUpperCase())} · ${esc(uniName(next.universe))}</span>
      </button>
      <div class="cd-days"><b>${days}</b><small>DAY${days === 1 ? "" : "S"}</small></div>
      <button class="cd-x" data-cd="dismiss" aria-label="Hide the countdown" title="Hide">✕</button>`;
    box.dataset.id = next.id;
  }

  // ------------------------------------------------------------ header bits
  function renderChips() {
    const counts = new Map();
    for (const t of DOC.titles) {
      const g = IX.u.get(t.universe)?.group || "Other";
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    if (st.group && !GROUPS.includes(st.group)) st.group = "";
    $("groupChips").innerHTML = [`<button role="tab" data-group="" class="${st.group || st.ch ? "" : "on"}">All <b>${DOC.titles.length}</b></button>`, ...GROUPS.map((g) => `<button role="tab" data-group="${esc(g)}" class="${st.group === g ? "on" : ""}">${esc(g)} <b>${counts.get(g) || 0}</b></button>`)].join("");
  }

  function renderStat() {
    const n = L.order.length;
    $("stat").textContent = L.ch ? `CH ${chNum(st.ch)} · ${n} title${n === 1 ? "" : "s"} · ${L.lanes.filter((l) => !l.ghost).length} line${L.lanes.length === 1 ? "" : "s"}` : `${n} title${n === 1 ? "" : "s"} · ${L.lanes.length} line${L.lanes.length === 1 ? "" : "s"}`;
    document.querySelectorAll(".seg [data-order]").forEach((b) => b.classList.toggle("on", b.dataset.order === st.order));
    $("optBranches").closest("label").classList.toggle("off", st.order !== "story");
  }

  function renderFoot() {
    const m = DOC.meta;
    $("foot").innerHTML = `<span>${esc(m.disclaimer || "Unofficial fan project.")}</span>
      <span class="foot-links">${m.updated ? `<span>Data ${esc(m.updated)}</span>` : ""}
      <a href="editor/" target="_blank" rel="noopener">Data Studio</a>
      ${REPO ? `<a href="https://github.com/${REPO}" target="_blank" rel="noopener">Source on GitHub</a>` : ""}</span>`;
    $("holeCount").textContent = totalHoles();
  }

  // ------------------------------------------------------------ search
  let hits = [];
  let hitIdx = 0;

  function runSearch() {
    const q = $("q").value.trim().toLowerCase();
    const box = $("results");
    if (!q) {
      box.hidden = true;
      hits = [];
      return;
    }
    const toks = q.split(/\s+/);
    const score = (x) => {
      const l = x.label.toLowerCase();
      if (!toks.every((tk) => x.hay.includes(tk) || l.includes(tk))) return -1;
      return (l.startsWith(q) ? 30 : 0) + (l.includes(q) ? 20 : 0) + (x.type === "title" ? 4 : x.type === "char" ? 3 : x.type === "universe" ? 2 : 1);
    };
    hits = SEARCH.map((x) => ({ x, s: score(x) }))
      .filter((h) => h.s >= 0)
      .sort((a, b) => b.s - a.s || a.x.label.localeCompare(b.x.label))
      .slice(0, 12)
      .map((h) => h.x);
    hitIdx = 0;
    const label = { title: "Title", char: "Person", universe: "Universe", event: "Event" };
    box.innerHTML = hits.length
      ? hits.map((h, i) => `<button role="option" class="hit-row ${i === hitIdx ? "on" : ""}" data-hit="${i}"><em class="ht-${h.type}">${label[h.type]}</em><span>${esc(h.label)}</span><small>${esc(h.sub)}</small></button>`).join("")
      : `<div class="no-hit">Nothing found for “${esc(q)}”.</div>`;
    box.hidden = false;
  }

  function pickHit(i) {
    const h = hits[i];
    if (!h) return;
    $("q").value = "";
    $("results").hidden = true;
    $("q").blur();
    go(h.type + ":" + h.id);
  }

  /** "title:t_im", "char:peter", "universe:sacred" */
  function go(ref) {
    const i = ref.indexOf(":");
    const type = ref.slice(0, i), id = ref.slice(i + 1);
    if (type === "title") select({ type, id }, { center: true });
    else if (type === "event") {
      const e = IX.e.get(id);
      if (!e) return;
      if (!L.pos.has("ev:" + id) && (st.ch !== e.universe || st.order !== "story")) {
        st.order = "story";
        tune(e.universe, { keepSel: true });
      }
      select({ type, id }, { center: true });
    } else if (type === "incursion") {
      const e = IX.e.get(id);
      if (!e) return;
      if (!L.pos.has("ev:" + id)) {
        st.order = "story";
        if (st.ch) tune("", { keepSel: true });
        else {
          st.group = "";
          renderChips();
          render();
        }
      }
      select({ type, id }, { center: true });
    } else if (type === "nexus") {
      if (!L.forks.has(id)) {
        if (st.ch || st.order !== "story") {
          st.order = "story";
          tune(id, { keepSel: true });
        } else {
          st.group = "";
          st.branches = true;
          $("optBranches").checked = true;
          renderChips();
          render();
        }
      }
      select({ type, id }, { center: true });
    } else if (type === "universe") {
      if (st.ch && !L.lanes.some((l) => l.u.id === id && !l.ghost)) tune("", { keepSel: true });
      if (!L.lanes.some((l) => l.u.id === id) && st.group) {
        st.group = "";
        renderChips();
        render();
      }
      select({ type, id }, { center: true });
    } else if (type === "char") select({ type, id });
  }

  // ------------------------------------------------------------ tooltip
  let tipKey = "";
  let tipHide = 0;
  function showTip(node) {
    const tip = $("tip");
    clearTimeout(tipHide);
    const key = node.dataset.inc ? "inc:" + node.dataset.inc : node.dataset.ev || node.dataset.id || node.dataset.nexus || node.dataset.arc + node.dataset.tip;
    if (key === tipKey && tip.classList.contains("show")) return; // still on the same thing: leave it be
    tipKey = key;
    if (node.dataset.nexus) {
      const u = IX.u.get(node.dataset.nexus);
      const p = u && IX.u.get(u.parent);
      const cause = u && u.causedBy && IX.e.get(u.causedBy);
      if (!u) return;
      tip.innerHTML = `<div class="tip-nexus">NEXUS</div><div><b>${esc(u.name)}</b><small>Branches off ${esc(p ? p.name : "?")}${u.divergeYear != null ? " in " + esc(fmtYear(u.divergeYear)) : ""}</small>${cause ? `<small class="dim">Caused by: ${esc(cause.title)}</small>` : ""}</div>`;
      return placeTip(node);
    }
    if (node.dataset.inc) {
      const e = IX.e.get(node.dataset.inc);
      tip.innerHTML = `<div class="tip-inc">⚠</div><div><b>INCURSION ${esc(node.dataset.tip || "")}</b><small>${esc(e ? e.title : "")}</small><small class="dim">Click for the alert</small></div>`;
      return placeTip(node, true);
    }
    if (node.dataset.arc) {
      tip.innerHTML = `<div class="tip-travel">⟲</div><div><b>Time travel</b><small>${esc(node.dataset.tip || "")}</small></div>`;
      return placeTip(node, true);
    }
    if (node.dataset.ev) {
      const e = IX.e.get(node.dataset.ev);
      if (!e) return;
      tip.innerHTML = `<div class="tip-ev" style="--c:${uniColor(e.universe)}">◆</div><div><b>${esc(e.title)}</b><small>${esc(e.outsideTime ? "Outside time" : (e.yearApprox ? "c. " : "") + fmtYear(e.year))}${e.titleRef && IX.t.has(e.titleRef) ? " · " + esc(IX.t.get(e.titleRef).name) : ""}</small><small class="dim">${esc((e.desc || "").slice(0, 110))}${(e.desc || "").length > 110 ? "…" : ""}</small></div>`;
      return placeTip(node);
    }
    const t = IX.t.get(node.dataset.id);
    if (!t) return;
    const soon = isSoon(t);
    tip.innerHTML = `${A.badgeSvg(t, uniColor(t.universe), "tip-badge")}<div><b>${esc(t.name)}</b><small>${esc([KIND[t.kind], soon ? "out " + fmtDate(t.released) : year(t.released), t.phase].filter(Boolean).join(" · "))}</small><small class="dim">${esc(st.order === "story" ? "Set " + (t.setYear || "?") : uniName(t.universe))}</small>${t.plotHoles.length ? `<small class="warn">⚠ ${t.plotHoles.length} plot hole${t.plotHoles.length > 1 ? "s" : ""}</small>` : ""}</div>`;
    placeTip(node);
  }

  /** Put the card next to what it describes, then switch it on like a CRT (no sliding in from a corner). */
  function placeTip(node, atPointer = false) {
    const tip = $("tip");
    const hit = node.querySelector(".shape, polygon") || node;
    const r = atPointer && lastPointer ? { left: lastPointer.x, right: lastPointer.x, top: lastPointer.y - 6, bottom: lastPointer.y + 6, width: 0 } : hit.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.left + r.width / 2 - tw / 2;
    let y = r.top - th - 14;
    if (y < 70) y = r.bottom + 14;
    x = Math.max(8, Math.min(window.innerWidth - tw - 8, x));
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
    tip.classList.remove("show");
    void tip.offsetWidth; // restart the switch-on for each new card
    tip.classList.add("show");
  }
  let lastPointer = null;
  addEventListener("pointermove", (e) => (lastPointer = { x: e.clientX, y: e.clientY }), { passive: true });
  function hideTip() {
    clearTimeout(tipHide);
    tipHide = setTimeout(() => {
      $("tip").classList.remove("show");
      tipKey = "";
    }, 90);
  }

  // ------------------------------------------------------------ input
  function bind() {
    const vp = $("viewport");
    const pointers = new Map();
    let drag = null;
    let pinch = null;

    vp.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".countdown, .trace-bar, .lane-label")) return;
      vp.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false, target: e.target };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
        drag = null;
      }
      cancelAnimationFrame(anim);
    });
    vp.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) {
        const n = e.target.closest && e.target.closest(".node, .nexus, .travel, .incursion");
        if (n) showTip(n);
        else hideTip();
        return;
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const r = vp.getBoundingClientRect();
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        zoomAt((pinch.k * (d / pinch.d)) / view.k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      vp.classList.add("panning");
      hideTip();
      view.x = drag.vx + dx;
      view.y = drag.vy + dy;
      apply();
    });
    const end = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      vp.classList.remove("panning");
      if (pointers.size < 2) pinch = null;
      if (drag && !drag.moved && e.type === "pointerup") {
        const n = drag.target.closest && drag.target.closest(".node, .nexus, .travel, .incursion");
        if (n && n.dataset.inc) select({ type: "incursion", id: n.dataset.inc });
        else if (n && n.dataset.nexus) select({ type: "nexus", id: n.dataset.nexus });
        else if (n && n.dataset.arc) go(n.dataset.arc);
        else if (n && n.dataset.ev) select({ type: "event", id: n.dataset.ev });
        else if (n) select({ type: "title", id: n.dataset.id });
      }
      drag = null;
    };
    vp.addEventListener("pointerup", end);
    vp.addEventListener("pointercancel", end);
    vp.addEventListener("pointerleave", hideTip);
    vp.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const r = vp.getBoundingClientRect();
        if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - r.left, e.clientY - r.top);
        else {
          view.x -= e.deltaX;
          apply();
        }
      },
      { passive: false }
    );

    $("zIn").onclick = () => zoomAt(1.25, vpSize().w / 2, vpSize().h / 2);
    $("zOut").onclick = () => zoomAt(0.8, vpSize().w / 2, vpSize().h / 2);
    $("zFit").onclick = () => fit();

    document.querySelectorAll(".seg [data-order]").forEach((b) => {
      b.onclick = () => {
        if (st.order === b.dataset.order) return;
        st.order = b.dataset.order;
        writeUrl();
        render();
        renderPanel();
        if (st.sel && st.sel.type === "title" && L.pos.has(st.sel.id)) focusTitle(st.sel.id);
        else home();
      };
    });
    $("groupChips").onclick = (e) => {
      const b = e.target.closest("[data-group]");
      if (!b) return;
      st.group = b.dataset.group;
      if (st.ch) return tune("");
      writeUrl();
      renderChips();
      render();
      if (!$("holes").hidden) renderHoles();
      home();
    };
    $("traceSel").onchange = (e) => setTrace(e.target.value);
    $("optBranches").onchange = (e) => {
      st.branches = e.target.checked;
      writeUrl();
      render();
    };
    $("traceBar").onclick = (e) => {
      const a = e.target.closest("[data-tb]")?.dataset.tb;
      if (a === "prev") stepTrace(-1);
      else if (a === "next") stepTrace(1);
      else if (a === "clear") setTrace("");
      else if (a === "who") select({ type: "char", id: st.trace });
    };
    // TV controls
    $("chUp").onclick = () => stepChannel(1);
    $("chDown").onclick = () => stepChannel(-1);
    $("chAll").onclick = () => tune("");
    $("chGuide").onclick = () => toggleGuide();
    $("btnCloseGuide").onclick = () => toggleGuide(false);
    $("chKnob").onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      stepChannel(e.clientX < r.left + r.width / 2 ? -1 : 1);
    };
    let wheelAcc = 0;
    $("chKnob").addEventListener("wheel", (e) => {
      e.preventDefault();
      wheelAcc += e.deltaY;
      if (Math.abs(wheelAcc) > 60) {
        stepChannel(wheelAcc > 0 ? 1 : -1);
        wheelAcc = 0;
      }
    }, { passive: false });
    $("zKnob").addEventListener("wheel", (e) => {
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.0016), vpSize().w / 2, vpSize().h / 2);
    }, { passive: false });
    $("zKnob").onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      zoomAt(e.clientX < r.left + r.width / 2 ? 0.8 : 1.25, vpSize().w / 2, vpSize().h / 2);
    };

    // anything with data-go / data-trace / data-discuss, wherever it is
    document.addEventListener("click", (e) => {
      const tn = e.target.closest("[data-tune]");
      if (tn) {
        if (tn.dataset.tune === st.ch && tn.classList.contains("lane-label")) select({ type: "universe", id: st.ch });
        else tune(tn.dataset.tune);
        if (tn.closest(".guide") && window.innerWidth <= 860) toggleGuide(false);
        return;
      }
      const menu = e.target.closest("[data-menu]")?.dataset.menu;
      if (menu === "guide") return toggleGuide();
      if (menu === "log") return toggleLog();
      if (menu === "holes") return toggleHoles();
      if (menu === "help") return $("btnFaq").click();
      if (menu === "order") return document.querySelector(`.seg [data-order="${st.order === "story" ? "release" : "story"}"]`).click();
      const ca = e.target.closest("[data-ch-act]")?.dataset.chAct;
      if (ca === "guide") return toggleGuide();
      if (ca === "next") return stepChannel(1);
      if (ca === "all") return tune("");
      const g = e.target.closest("[data-go]");
      if (g && !g.disabled) {
        go(g.dataset.go);
        if (g.closest(".holes") && window.innerWidth <= 760) toggleHoles(false);
        return;
      }
      const tr = e.target.closest("[data-trace]");
      if (tr) {
        setTrace(st.trace === tr.dataset.trace ? "" : tr.dataset.trace);
        renderPanel();
        return;
      }
      const ds = e.target.closest("[data-discuss]");
      if (ds) {
        CB.community.open("talk", { key: ds.dataset.discuss, label: ds.dataset.label });
        return;
      }
      const fl = e.target.closest('[data-act="focus-lane"]');
      if (fl) focusLane(fl.dataset.uni);
      if (e.target.closest('[data-cd="dismiss"]')) {
        try {
          localStorage.setItem(CD_KEY, $("countdown").dataset.id || "");
        } catch (_) { /* private mode */ }
        $("countdown").hidden = true;
      }
    });

    $("btnClosePanel").onclick = () => select(null);
    $("btnHoles").onclick = () => toggleHoles();
    $("btnCloseHoles").onclick = () => toggleHoles(false);
    $("holeSearch").oninput = renderHoles;
    $("btnFaq").onclick = () => CB.community.open("faq");
    $("btnTalk").onclick = () => CB.community.open("talk");

    $("q").addEventListener("input", runSearch);
    $("q").addEventListener("focus", runSearch);
    $("q").addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!hits.length) return;
        hitIdx = (hitIdx + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
        document.querySelectorAll(".hit-row").forEach((r, i) => r.classList.toggle("on", i === hitIdx));
      } else if (e.key === "Enter") pickHit(hitIdx);
      else if (e.key === "Escape") {
        $("q").value = "";
        runSearch();
        $("q").blur();
      }
    });
    $("results").addEventListener("pointerdown", (e) => {
      const r = e.target.closest("[data-hit]");
      if (r) {
        e.preventDefault();
        pickHit(Number(r.dataset.hit));
      }
    });
    $("q").addEventListener("blur", () => setTimeout(() => ($("results").hidden = true), 120));

    document.addEventListener("keydown", (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
      if (e.key === "/" && !typing) {
        e.preventDefault();
        $("q").focus();
        return;
      }
      if (typing) return;
      if (e.key === "Escape") {
        if (CB.community.isOpen()) return CB.community.close();
        if (!$("holes").hidden) return toggleHoles(false);
        if (!$("guide").hidden) return toggleGuide(false);
        if (st.sel) return select(null);
        if (st.trace) return setTrace("");
      } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && st.sel && (st.sel.type === "title" || st.sel.type === "event")) {
        e.preventDefault();
        const key = st.sel.type === "event" ? "ev:" + st.sel.id : st.sel.id;
        const ln = L.pos.get(key)?.lane;
        if (!ln) return;
        const it = ln.items[ln.items.findIndex((x) => x.id === key) + (e.key === "ArrowRight" ? 1 : -1)];
        if (it) select(it.e ? { type: "event", id: it.e.id } : { type: "title", id: it.t.id }, { center: true });
      } else if (e.key === "ArrowUp" || e.key === "PageUp") {
        e.preventDefault();
        stepChannel(1);
      } else if (e.key === "ArrowDown" || e.key === "PageDown") {
        e.preventDefault();
        stepChannel(-1);
      } else if (/^[0-9]$/.test(e.key)) {
        // type a channel number, like a remote
        digits = (digits + e.key).slice(-2);
        $("chLed").textContent = digits.padStart(2, "-");
        clearTimeout(digitTimer);
        digitTimer = setTimeout(() => {
          const n = Number(digits);
          digits = "";
          if (n === 0) tune("");
          else if (CHANNELS[n - 1]) tune(CHANNELS[n - 1]);
          else renderTv();
        }, digits.length === 2 ? 250 : 900);
      } else if (e.key === "g" || e.key === "G") toggleGuide();
      else if (e.key === "f" || e.key === "F") fit();
      else if (e.key === "+" || e.key === "=") zoomAt(1.25, vpSize().w / 2, vpSize().h / 2);
      else if (e.key === "-") zoomAt(0.8, vpSize().w / 2, vpSize().h / 2);
    });

    // place the camera once the map has a size, and keep the same spot centred on resize
    let last = vpSize();
    const onSize = () => {
      const s = vpSize();
      if (!s.w || !s.h) return;
      if (!placed) placed = st.sel && st.sel.type === "title" && L.pos.has(st.sel.id) ? (focusTitle(st.sel.id), true) : placeForChannel(false);
      else if (last.w && (s.w !== last.w || s.h !== last.h)) {
        view.x += (s.w - last.w) / 2;
        view.y += (s.h - last.h) / 2;
        apply();
      }
      last = s;
    };
    if (window.ResizeObserver) new ResizeObserver(onSize).observe(vp);
    window.addEventListener("resize", onSize);
    onSize();
  }
  let placed = false;
  let digits = "";
  let digitTimer = 0;

  // ------------------------------------------------------------ live data (local Data Studio saves)
  function watchData() {
    try {
      const ch = new BroadcastChannel(D.CHANNEL);
      ch.onmessage = (e) => {
        if (e.data && e.data.type === "saved") reload();
      };
    } catch (_) { /* old browser */ }
    let mtime = null;
    const poll = async () => {
      try {
        const r = await fetch("api/meta", { cache: "no-store" });
        if (!r.ok) return; // a plain static host (like GitHub Pages): no live updates
        const m = await r.json();
        if (mtime != null && m.mtime !== mtime) await reload();
        mtime = m.mtime;
        setTimeout(poll, 3000);
      } catch (_) {
        setTimeout(poll, 8000);
      }
    };
    poll();
  }

  async function reload() {
    try {
      prep(await D.fetchDoc("data/multiverse.json"));
      refreshAll();
    } catch (ex) {
      console.warn(ex);
    }
  }

  function refreshAll() {
    if (st.sel) {
      const ok = st.sel.type === "title" ? IX.t.has(st.sel.id) : st.sel.type === "char" ? IX.c.has(st.sel.id) : st.sel.type === "event" ? IX.e.has(st.sel.id) : st.sel.type === "incursion" ? IX.e.has(st.sel.id) : st.sel.type === "nexus" ? IX.u.has(st.sel.id) && !!IX.u.get(st.sel.id).parent : IX.u.has(st.sel.id);
      if (!ok) st.sel = null;
    }
    renderChips();
    traceOptions();
    $("optBranches").checked = st.branches;
    render();
    renderPanel();
    renderCountdown();
    renderFoot();
    renderLower();
    renderTv();
    if (!$("guide").hidden) renderGuide();
    if (!$("holes").hidden) renderHoles();
  }

  // ------------------------------------------------------------ boot
  async function init() {
    readUrl();
    try {
      prep(await D.fetchDoc("data/multiverse.json"));
    } catch (ex) {
      const local = location.protocol === "file:";
      $("boot").innerHTML = `<div class="boot-title err">COULDN'T LOAD THE MULTIVERSE</div><p>${esc(ex.message)}</p>${local ? `<p>Browsers block data files on <code>file://</code> pages. Run <code>python server.py</code> in the project folder and open <code>http://127.0.0.1:8765</code>.</p>` : ""}`;
      return;
    }
    refreshAll();
    $("boot").classList.add("gone");
    $("screen").classList.add("power-on");
    setTimeout(showOsd, 700);
    setTimeout(() => ($("boot").hidden = true), 450);
    bind();
    watchData();
    // a debug handle for the console
    window.CANONBALL = { get state() { return st; }, get layout() { return L; }, get view() { return view; }, go, fit, home };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
