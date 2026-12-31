/* CANONBALL — Data Studio.
 * A separate editor for data/multiverse.json. Right-click anything in the tree (or the
 * timeline strip) to add universes, branch timelines, movies, series, characters and events.
 * Saving writes the file through server.py; the simulator picks the change up live.
 */
(function () {
  "use strict";
  const D = CB.data;
  const E = CB.engine;
  const DATA_URL = "../data/multiverse.json";
  const DRAFT_KEY = "canonball_studio_draft_v1";
  const OPEN_KEY = "canonball_studio_open_v1";
  const PALETTE = ["#ffb347", "#5ef2d6", "#ff7ab8", "#9be39b", "#66a3ff", "#e58bff", "#ffd166", "#7fd1ff", "#ff8c42", "#c9b28a", "#b0ff6b", "#ff9e9e"];
  const KIND_LABEL = { sacred: "Sacred timeline", reality: "Separate reality", branch: "Branch timeline" };
  const TITLE_KIND_LABEL = { film: "Film", series: "Series", animated: "Animated", special: "Special" };
  const ROLE_GLYPH = { hero: "☺", villain: "☠", ally: "☆", neutral: "◌" };
  const $ = (id) => document.getElementById(id);

  let doc = null;
  let ix = null;
  let sel = null; // { type: "universe"|"title"|"character"|"event"|"settings", id }
  let issues = [];
  let issueMap = new Map();
  let savedJson = "";
  let loadedMtime = null;
  let writable = false;
  let undo = [];
  let redo = [];
  let lastKey = null;
  let lastT = 0;
  let open = new Set();
  let channel = null;

  // ------------------------------------------------------------ boot
  async function init() {
    try { channel = new BroadcastChannel(D.CHANNEL); } catch (_) { channel = null; }
    try { open = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || "[]")); } catch (_) { open = new Set(); }
    bind();
    try {
      const r = await fetch("../api/meta", { cache: "no-store" });
      if (r.ok) {
        const m = await r.json();
        writable = !!m.writable;
        loadedMtime = m.mtime;
      }
    } catch (_) { writable = false; }
    let loaded = null;
    try {
      loaded = await D.fetchDoc(DATA_URL);
    } catch (ex) {
      toast(`Couldn't load the data file: ${ex.message}`, "error");
      loaded = D.normalize({ meta: { title: "New Multiverse" } });
      loaded.universes.push(blankUniverse(loaded, "The Sacred Timeline", "sacred"));
    }
    doc = loaded;
    savedJson = JSON.stringify(doc);
    if (!open.size && doc.universes[0]) open.add("u:" + doc.universes[0].id);
    rebuild();
    renderAll();
    offerDraft();
    routeHash();
    window.addEventListener("hashchange", routeHash);
  }

  function offerDraft() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (_) { d = null; }
    if (!d || typeof d.json !== "string" || d.json === savedJson) return;
    if (d.base !== savedJson.length + ":" + hash(savedJson)) {
      // the file changed since the draft was made; still offer it, but say so
    }
    confirmBox("Unsaved changes found", `You have unsaved changes from ${new Date(d.t).toLocaleString()}. Restore them?${d.base !== savedJson.length + ":" + hash(savedJson) ? " Note: the data file has changed since then, so restoring will overwrite those newer changes when you save." : ""}`, "Restore", false).then((ok) => {
      if (ok) {
        try {
          snapshot();
          doc = D.normalize(JSON.parse(d.json));
          rebuild();
          renderAll();
          toast("Unsaved changes restored.", "good");
        } catch (_) {
          toast("The saved draft was damaged and couldn't be restored.", "error");
        }
      } else localStorage.removeItem(DRAFT_KEY);
    });
  }

  function rebuild() {
    ix = D.index(doc);
  }

  // ------------------------------------------------------------ history & dirty state
  function snapshot() {
    undo.push(JSON.stringify(doc));
    if (undo.length > 150) undo.shift();
    redo = [];
  }

  /** Every change goes through here. Text typing in one field is grouped into one undo step. */
  function mutate(fn, key = null, { form = true } = {}) {
    const now = Date.now();
    if (!(key && key === lastKey && now - lastT < 1500)) snapshot();
    lastKey = key;
    lastT = now;
    fn();
    rebuild();
    if (form) renderAll();
    else scheduleLight();
    scheduleDraft();
  }

  function doUndo() {
    if (!undo.length) return;
    redo.push(JSON.stringify(doc));
    doc = JSON.parse(undo.pop());
    lastKey = null;
    afterHistory();
  }

  function doRedo() {
    if (!redo.length) return;
    undo.push(JSON.stringify(doc));
    doc = JSON.parse(redo.pop());
    lastKey = null;
    afterHistory();
  }

  function afterHistory() {
    rebuild();
    if (sel && sel.type !== "settings" && !objOf(sel)) sel = null;
    renderAll();
    scheduleDraft();
  }

  let draftTimer = 0;
  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const json = JSON.stringify(doc);
      try {
        if (json === savedJson) localStorage.removeItem(DRAFT_KEY);
        else localStorage.setItem(DRAFT_KEY, JSON.stringify({ t: Date.now(), json, base: savedJson.length + ":" + hash(savedJson) }));
      } catch (_) { /* storage full: ignore */ }
    }, 800);
  }

  function hash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i += 7) h = (h * 31 + s.charCodeAt(i)) | 0;
    return h;
  }

  const isDirty = () => JSON.stringify(doc) !== savedJson;

  let lightTimer = 0;
  function scheduleLight() {
    clearTimeout(lightTimer);
    lightTimer = setTimeout(() => {
      renderTree();
      renderHeader();
      renderStrip();
      renderBar();
      scheduleIssues();
    }, 160);
  }

  // ------------------------------------------------------------ lookups
  function objOf(s) {
    if (!s) return null;
    if (s.type === "settings") return doc;
    if (s.type === "universe") return ix.u.get(s.id) || null;
    if (s.type === "title") return ix.t.get(s.id) || null;
    if (s.type === "character") return ix.c.get(s.id) || null;
    if (s.type === "event") return ix.e.get(s.id) || null;
    return null;
  }

  const listOf = (type) => ({ universe: doc.universes, title: doc.titles, character: doc.characters, event: doc.events })[type];
  const nameOf = (type, o) => (type === "event" ? o.title : o.name);
  const uniName = (id) => ix.u.get(id)?.name || id || "—";
  const lineageIds = (uid) => ix.lineage(uid).map((u) => u.id);

  function fmtYear(y) {
    if (y == null) return "";
    return y < 0 ? `${-y} BC` : String(y);
  }

  function universeOfSel() {
    const o = objOf(sel);
    if (!o || sel.type === "settings") return doc.universes[0]?.id || null;
    return sel.type === "universe" ? o.id : o.universe;
  }

  // ------------------------------------------------------------ factories
  function blankUniverse(d, name, kind, parent = null, divergeYear = null) {
    const n = d.universes.length;
    return {
      id: D.uniqueId(d, name),
      name,
      designation: "",
      franchise: "",
      studio: "",
      kind,
      parent: kind === "branch" ? parent : null,
      divergeYear: kind === "branch" ? divergeYear : null,
      replaces: [],
      color: PALETTE[n % PALETTE.length],
      startYear: kind === "branch" ? null : 2000,
      nowYear: kind === "branch" ? null : 2030,
      summary: "",
      canon: "",
      plotHoles: []
    };
  }

  function initials(name) {
    const words = String(name).split(/[\s:\-–—,.']+/).filter((w) => w && !/^(the|of|and|a|in|an|s)$/i.test(w));
    return words.slice(0, 4).map((w) => w[0]).join("").toUpperCase() || "?";
  }

  function insertAfter(list, ref, item) {
    const i = ref ? list.indexOf(ref) : -1;
    if (i < 0) list.push(item);
    else list.splice(i + 1, 0, item);
  }

  async function createUniverse(kind, parentId = null, year = null) {
    const parent = parentId ? ix.u.get(parentId) : null;
    const fields = [
      { k: "name", label: kind === "branch" ? "Branch name" : "Universe name", value: "", placeholder: kind === "branch" ? "e.g. What If… Loki Became Sorcerer Supreme" : "e.g. Earth-199999 (Some Studio)" }
    ];
    if (kind === "branch") {
      fields.push({ k: "parent", label: "Branches off", type: "select", value: parentId || doc.universes[0]?.id, options: doc.universes.map((u) => [u.id, u.name]) });
      fields.push({ k: "divergeYear", label: "Year it splits off", type: "number", value: year ?? (parent ? ix.range(parent.id).start + 1 : 2000) });
    } else {
      fields.push({ k: "startYear", label: "Starts in (year, negative = BC)", type: "number", value: 1900 });
      fields.push({ k: "nowYear", label: "Ends in (its present)", type: "number", value: 2030 });
    }
    const r = await formModal(kind === "branch" ? "NEW BRANCH TIMELINE" : kind === "sacred" ? "NEW SACRED TIMELINE" : "NEW UNIVERSE", kind === "branch" ? "A branch inherits everything its parent has up to the year it splits off, then has its own events." : "A separate reality with its own history, characters and titles.", fields);
    if (!r || !r.name) return;
    mutate(() => {
      const u = blankUniverse(doc, r.name, kind, r.parent || null, r.divergeYear ?? null);
      if (kind !== "branch") {
        u.startYear = r.startYear ?? 1900;
        u.nowYear = r.nowYear ?? 2030;
      }
      insertAfter(doc.universes, kind === "branch" ? lastOfFamily(r.parent) : null, u);
      open.add("u:" + u.id);
      if (u.parent) open.add("u:" + u.parent);
      select({ type: "universe", id: u.id }, false);
    });
    toast(`Created “${r.name}”.`, "good");
  }

  function lastOfFamily(uid) {
    const fam = new Set([uid]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const u of doc.universes) if (u.parent && fam.has(u.parent) && !fam.has(u.id)) { fam.add(u.id); grew = true; }
    }
    const list = doc.universes.filter((u) => fam.has(u.id));
    return list[list.length - 1] || null;
  }

  async function createTitle(uid, kind = "film", setYear = null) {
    const r = await formModal(`NEW ${kind === "series" ? "SERIES" : kind === "animated" ? "ANIMATED TITLE" : "MOVIE"}`, `Added to ${uniName(uid)}. Write the plot in your own words.`, [
      { k: "name", label: "Title", value: "" },
      { k: "kind", label: "Kind", type: "select", value: kind, options: D.TITLE_KINDS.map((k) => [k, TITLE_KIND_LABEL[k]]) },
      { k: "released", label: "Release date (YYYY-MM-DD)", value: "" },
      { k: "setYear", label: "Set in (in-universe year)", value: setYear != null ? String(setYear) : "" },
      { k: "withEvent", label: setYear != null ? `Also add an event in ${fmtYear(setYear)}` : "Also add an event for it", type: "check", value: setYear != null }
    ]);
    if (!r || !r.name) return;
    mutate(() => {
      const t = { id: D.uniqueId(doc, "t_" + r.name), universe: uid, name: r.name, kind: r.kind, released: r.released || "", setYear: r.setYear || "", creators: "", heroes: [], villains: [], plot: "", plotHoles: [], canon: "", badge: initials(r.name).slice(0, 6) };
      doc.titles.push(t);
      open.add("u:" + uid);
      open.add(`f:${uid}:titles`);
      let target = { type: "title", id: t.id };
      if (r.withEvent) {
        const y = setYear ?? (parseInt(r.setYear, 10) || parseInt(r.released, 10) || ix.range(uid).start);
        const ev = blankEvent(uid, y, r.name);
        ev.titleRef = t.id;
        doc.events.push(ev);
        open.add(`f:${uid}:events`);
      }
      select(target, false);
    });
    toast(`Added “${r.name}”.`, "good");
  }

  function blankEvent(uid, year, title) {
    return { id: D.uniqueId(doc, "e_" + title), universe: uid, year: Math.round(year), yearApprox: false, outsideTime: false, title, desc: "", titleRef: null, cast: [], needs: [], blockedBy: [], kills: [], sets: [] };
  }

  async function createEvent(uid, year = null, titleRef = null) {
    const r0 = ix.range(uid);
    const t = titleRef ? ix.t.get(titleRef) : null;
    const r = await formModal("NEW EVENT", `A moment on ${uniName(uid)}'s timeline. Add who's involved and what it depends on after creating it.`, [
      { k: "title", label: "What happens", value: t ? t.name : "" },
      { k: "year", label: `Year (${fmtYear(r0.start)} to ${fmtYear(r0.now)})`, type: "number", value: year ?? (t ? parseInt(t.setYear, 10) || parseInt(t.released, 10) : null) ?? r0.now },
      { k: "titleRef", label: "From movie / series", type: "select", value: titleRef || "", options: [["", "— none —"], ...titlesFor(uid).map((x) => [x.id, x.name])] }
    ]);
    if (!r || !r.title || r.year == null) return;
    mutate(() => {
      const ev = blankEvent(uid, r.year, r.title);
      ev.titleRef = r.titleRef || null;
      doc.events.push(ev);
      open.add("u:" + uid);
      open.add(`f:${uid}:events`);
      select({ type: "event", id: ev.id }, false);
    });
    if (r.year < r0.start || r.year > r0.now) toast(`Heads up: ${fmtYear(r.year)} is outside this universe's years, so the site won't show it until you widen the range.`, "error");
  }

  function titlesFor(uid) {
    const l = new Set(lineageIds(uid));
    return [...doc.titles.filter((t) => l.has(t.universe)), ...doc.titles.filter((t) => !l.has(t.universe))];
  }

  async function createCharacter(uid) {
    const r = await formModal("NEW CHARACTER", `Joins ${uniName(uid)}. Characters in a universe are also available to its branch timelines.`, [
      { k: "name", label: "Name", value: "" },
      { k: "role", label: "Role", type: "select", value: "hero", options: D.ROLES.map((x) => [x, cap(x)]) },
      { k: "archetype", label: "Archetype", type: "select", value: Object.keys(doc.archetypes)[0], options: Object.entries(doc.archetypes).map(([k, a]) => [k, `${a.glyph} ${a.label}`]) },
      { k: "born", label: "Born (year, optional)", type: "number", value: null },
      { k: "playedBy", label: "Played by (optional)", value: "" }
    ]);
    if (!r || !r.name) return;
    mutate(() => {
      const c = { id: D.uniqueId(doc, r.name), universe: uid, name: r.name, alias: "", born: r.born ?? null, bornApprox: false, archetype: r.archetype, role: r.role, color: r.role === "villain" ? "#ff6b6b" : "#ffcf99", bio: "", parents: [], variantOf: null, playedBy: r.playedBy || "" };
      doc.characters.push(c);
      open.add("u:" + uid);
      open.add(`f:${uid}:chars`);
      select({ type: "character", id: c.id }, false);
    });
  }

  // ------------------------------------------------------------ edit operations
  function duplicate(s) {
    const o = objOf(s);
    if (!o || s.type === "settings") return;
    mutate(() => {
      const copy = JSON.parse(JSON.stringify(o));
      copy.id = D.uniqueId(doc, o.id + "_copy");
      if (s.type === "event") copy.title = o.title + " (copy)";
      else copy.name = o.name + " (copy)";
      insertAfter(listOf(s.type), o, copy);
      select({ type: s.type, id: copy.id }, false);
    });
  }

  async function createVariant(cid) {
    const c = ix.c.get(cid);
    const r = await formModal("NEW VARIANT", `A version of ${c.name} in another universe. It's linked back to the original.`, [
      { k: "universe", label: "Universe", type: "select", value: doc.universes.find((u) => u.id !== c.universe)?.id, options: doc.universes.map((u) => [u.id, u.name]) },
      { k: "name", label: "Name", value: c.name },
      { k: "playedBy", label: "Played by", value: c.playedBy }
    ]);
    if (!r) return;
    mutate(() => {
      const v = { ...JSON.parse(JSON.stringify(c)), id: D.uniqueId(doc, `${c.id}_${r.universe}`), universe: r.universe, name: r.name || c.name, playedBy: r.playedBy || "", parents: [], variantOf: c.variantOf || c.id };
      doc.characters.push(v);
      open.add("u:" + r.universe);
      open.add(`f:${r.universe}:chars`);
      select({ type: "character", id: v.id }, false);
    });
  }

  async function moveTo(s) {
    const o = objOf(s);
    if (!o) return;
    const cur = s.type === "universe" ? o.parent : o.universe;
    const opts = doc.universes.filter((u) => s.type !== "universe" || (u.id !== o.id && !ix.lineage(u.id).some((a) => a.id === o.id))).map((u) => [u.id, u.name]);
    const r = await formModal(s.type === "universe" ? "MOVE BRANCH" : "MOVE TO ANOTHER UNIVERSE", s.type === "universe" ? "Pick the timeline this branch splits off from." : "References to people outside the new universe's line will show up in the checks panel.", [
      { k: "to", label: s.type === "universe" ? "New parent" : "Universe", type: "select", value: cur, options: opts }
    ]);
    if (!r || !r.to || r.to === cur) return;
    mutate(() => {
      if (s.type === "universe") o.parent = r.to;
      else o.universe = r.to;
      open.add("u:" + r.to);
    });
  }

  function moveUniverse(uid, dir) {
    const u = ix.u.get(uid);
    const sibs = doc.universes.filter((x) => (ix.isBranch(x) ? x.parent : null) === (ix.isBranch(u) ? u.parent : null));
    const i = sibs.indexOf(u);
    const other = sibs[i + dir];
    if (!other) return;
    mutate(() => {
      const a = doc.universes.indexOf(u);
      const b = doc.universes.indexOf(other);
      doc.universes[a] = other;
      doc.universes[b] = u;
    });
  }

  function removalSet(s) {
    const gone = { universe: new Set(), title: new Set(), character: new Set(), event: new Set() };
    if (s.type === "universe") {
      const stack = [s.id];
      while (stack.length) {
        const id = stack.pop();
        if (gone.universe.has(id)) continue;
        gone.universe.add(id);
        for (const u of doc.universes) if (u.parent === id && u.kind === "branch") stack.push(u.id);
      }
      for (const t of doc.titles) if (gone.universe.has(t.universe)) gone.title.add(t.id);
      for (const c of doc.characters) if (gone.universe.has(c.universe)) gone.character.add(c.id);
      for (const e of doc.events) if (gone.universe.has(e.universe)) gone.event.add(e.id);
    } else gone[s.type].add(s.id);
    return gone;
  }

  async function remove(s) {
    const o = objOf(s);
    if (!o || s.type === "settings") return;
    const g = removalSet(s);
    const parts = [];
    if (g.universe.size > 1) parts.push(`${g.universe.size - 1} branch timeline(s)`);
    if (s.type === "universe") {
      if (g.title.size) parts.push(`${g.title.size} title(s)`);
      if (g.character.size) parts.push(`${g.character.size} character(s)`);
      if (g.event.size) parts.push(`${g.event.size} event(s)`);
    }
    const refs = countRefs(g);
    const msg = `Delete “${nameOf(s.type, o)}”?${parts.length ? ` This also deletes ${parts.join(", ")}.` : ""}${refs ? ` ${refs} reference(s) to it elsewhere will be cleaned up.` : ""} You can undo this with Ctrl+Z until you close the Studio.`;
    if (!(await confirmBox("Delete", msg, "Delete"))) return;
    mutate(() => {
      doc.universes = doc.universes.filter((x) => !g.universe.has(x.id));
      doc.titles = doc.titles.filter((x) => !g.title.has(x.id));
      doc.characters = doc.characters.filter((x) => !g.character.has(x.id));
      doc.events = doc.events.filter((x) => !g.event.has(x.id));
      cleanRefs(g);
      if (sel && g[sel.type] && g[sel.type].has(sel.id)) sel = null;
    });
    toast("Deleted.", "good");
  }

  /** Visit every reference in the document. fn(kind, value) returns the replacement, or undefined to drop it. */
  function mapRefs(fn) {
    const mapList = (kind, list) => list.map((v) => fn(kind, v)).filter((v) => v !== undefined);
    for (const u of doc.universes) {
      if (u.parent) u.parent = fn("universe", u.parent) ?? null;
      if (u.causedBy) u.causedBy = fn("event", u.causedBy) ?? null;
      if (u.closedBy) u.closedBy = fn("event", u.closedBy) ?? null;
      if (u.terminatedBy) u.terminatedBy = fn("event", u.terminatedBy) ?? null;
      u.replaces = mapList("event", u.replaces);
    }
    for (const t of doc.titles) {
      t.universe = fn("universe", t.universe) ?? t.universe;
      t.heroes = mapList("character", t.heroes);
      t.villains = mapList("character", t.villains);
    }
    for (const c of doc.characters) {
      c.universe = fn("universe", c.universe) ?? c.universe;
      c.parents = mapList("character", c.parents);
      if (c.variantOf) c.variantOf = fn("character", c.variantOf) ?? null;
    }
    for (const e of doc.events) {
      e.universe = fn("universe", e.universe) ?? e.universe;
      if (e.titleRef) e.titleRef = fn("title", e.titleRef) ?? null;
      if (e.leadsTo) e.leadsTo = fn("event", e.leadsTo) ?? undefined;
      if (e.incursion) e.incursion = fn("universe", e.incursion) ?? undefined;
      e.cast = mapList("character", e.cast);
      e.kills = mapList("character", e.kills);
      e.needs = e.needs
        .map((n) => (Array.isArray(n) ? mapList("flag", n) : fn("flag", n)))
        .filter((n) => n !== undefined && (!Array.isArray(n) || n.length))
        .map((n) => (Array.isArray(n) && n.length === 1 ? n[0] : n));
      e.blockedBy = mapList("flag", e.blockedBy);
      if (e.fail) e.fail.kills = mapList("character", e.fail.kills);
      if (e.failBy) {
        const fb = {};
        for (const [k, v] of Object.entries(e.failBy)) {
          const nk = fn("character", k);
          if (nk !== undefined) fb[nk] = { ...v, kills: mapList("character", v.kills) };
        }
        e.failBy = fb;
        if (!Object.keys(fb).length) delete e.failBy;
      }
      for (const h of e.hooks || []) h.kills = mapList("character", h.kills);
    }
  }

  function countRefs(g) {
    let n = 0;
    const json = JSON.stringify({ ...doc, universes: doc.universes.map((u) => ({ ...u, id: null })), titles: doc.titles.map((t) => ({ ...t, id: null })), characters: doc.characters.map((c) => ({ ...c, id: null })), events: doc.events.map((e) => ({ ...e, id: null })) });
    for (const set of Object.values(g)) for (const id of set) n += json.split(`"${id}"`).length - 1;
    return n;
  }

  function cleanRefs(g) {
    mapRefs((kind, v) => {
      if (kind === "flag") return g.event.has(v) ? undefined : v;
      return g[kind] && g[kind].has(v) ? undefined : v;
    });
  }

  function renameId(type, from, to) {
    mapRefs((kind, v) => (v === from && (kind === type || (kind === "flag" && type === "event")) ? to : v));
    if (type === "event") {
      for (const e of doc.events) {
        e.sets = e.sets.map((f) => (f === from ? to : f));
        if (e.fail) e.fail.sets = e.fail.sets.map((f) => (f === from ? to : f));
        for (const o of Object.values(e.failBy || {})) o.sets = o.sets.map((f) => (f === from ? to : f));
        for (const h of e.hooks || []) h.sets = h.sets.map((f) => (f === from ? to : f));
      }
    }
  }

  // ------------------------------------------------------------ save / load
  function serialize() {
    const clean = (o, keep) => {
      const out = {};
      for (const [k, v] of Object.entries(o)) {
        if (keep.includes(k)) out[k] = v;
        else if (v === null || v === "" || v === false || (Array.isArray(v) && !v.length)) continue;
        else out[k] = v;
      }
      return out;
    };
    const cleanOutcome = (o) => clean(o, []);
    const out = {
      format: D.FORMAT,
      version: 1,
      meta: clean(doc.meta, ["title"]),
      archetypes: doc.archetypes,
      flagLabels: doc.flagLabels,
      universes: doc.universes.map((u) => clean(u, ["id", "name", "kind"])),
      titles: doc.titles.map((t) => clean(t, ["id", "universe", "name", "kind"])),
      characters: doc.characters.map((c) => clean(c, ["id", "universe", "name", "archetype", "role"])),
      events: doc.events.map((e) => {
        const x = clean(e, ["id", "universe", "year", "title"]);
        if (x.fail) x.fail = cleanOutcome(x.fail);
        if (x.failBy) x.failBy = Object.fromEntries(Object.entries(x.failBy).map(([k, v]) => [k, cleanOutcome(v)]));
        if (x.hooks) x.hooks = x.hooks.map((h) => clean(h, ["archetype", "when"]));
        return x;
      })
    };
    return JSON.stringify(out, null, 1);
  }

  async function save() {
    const errs = issues.filter((i) => i.level === "error").length;
    if (errs && !(await confirmBox("Save with errors?", `${errs} error(s) in the checks panel would make parts of the multiverse break or disappear on the site. Save anyway?`, "Save anyway"))) return;
    doc.meta.updated = new Date().toISOString().slice(0, 10);
    const body = serialize();
    if (!writable) {
      download(body, "multiverse.json");
      toast(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
        ? "This server can't save, so the file was downloaded instead. Put it in the data folder, or run python server.py."
        : "Downloaded multiverse.json. To share your changes, replace data/multiverse.json in your fork and open a pull request.", "good");
      return;
    }
    try {
      const m = await fetch("../api/meta", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
      if (m && loadedMtime != null && m.mtime !== loadedMtime) {
        if (!(await confirmBox("The file changed on disk", "Someone (or another Studio tab) saved data/multiverse.json after you opened it. Overwrite it with your version?", "Overwrite"))) return;
      }
      const r = await fetch("../api/data", { method: "PUT", headers: { "Content-Type": "application/json" }, body });
      const res = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(res.error || `HTTP ${r.status}`);
      loadedMtime = res.mtime ?? null;
      savedJson = JSON.stringify(doc);
      localStorage.removeItem(DRAFT_KEY);
      if (channel) channel.postMessage({ type: "saved", t: Date.now() });
      renderBar();
      toast(`Saved: ${doc.universes.length} universes, ${doc.titles.length} titles, ${doc.characters.length} characters, ${doc.events.length} events. The site updates on its own.${res.backup ? " The previous version is in data/backups." : ""}`, "good");
    } catch (ex) {
      toast(`Save failed: ${ex.message}`, "error");
    }
  }

  function download(text, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  async function importFile(file) {
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch (_) {
      return toast("That file isn't valid JSON.", "error");
    }
    if (!raw || raw.format !== D.FORMAT) return toast(`That isn't a Canonball multiverse file (it needs "format": "${D.FORMAT}").`, "error");
    if (!(await confirmBox("Import", "Replace everything in the Studio with this file? Nothing is written to disk until you save, and you can undo.", "Import", false))) return;
    mutate(() => {
      doc = D.normalize(raw);
      sel = null;
    });
    toast("Imported. Review it, then save.", "good");
  }

  async function reloadFromDisk() {
    if (isDirty() && !(await confirmBox("Discard changes?", "Reload data/multiverse.json from disk and throw away your unsaved changes?", "Discard"))) return;
    try {
      const d = await D.fetchDoc(DATA_URL);
      snapshot();
      doc = d;
      savedJson = JSON.stringify(doc);
      const m = await fetch("../api/meta", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      loadedMtime = m ? m.mtime : null;
      localStorage.removeItem(DRAFT_KEY);
      rebuild();
      if (sel && !objOf(sel)) sel = null;
      renderAll();
      toast("Reloaded from disk.", "good");
    } catch (ex) {
      toast(ex.message, "error");
    }
  }

  // ------------------------------------------------------------ selection & routing
  function select(s, render = true) {
    sel = s;
    if (s && s.type !== "settings") {
      const o = objOf(s);
      if (o) {
        const uid = s.type === "universe" ? o.id : o.universe;
        for (const a of ix.lineage(uid)) open.add("u:" + a.id);
        if (s.type === "title") open.add(`f:${uid}:titles`);
        if (s.type === "character") open.add(`f:${uid}:chars`);
        if (s.type === "event") open.add(`f:${uid}:events`);
        saveOpen();
      }
    }
    const h = s ? (s.type === "settings" ? "#settings" : `#${s.type}=${encodeURIComponent(s.id)}`) : "";
    if (location.hash !== h) history.replaceState(null, "", h || location.pathname);
    if (render) renderAll();
    requestAnimationFrame(() => {
      const n = document.querySelector(".node.sel");
      if (n) n.scrollIntoView({ block: "nearest" });
    });
  }

  function routeHash() {
    const m = location.hash.match(/^#(universe|title|character|event)=(.+)$/);
    if (m) {
      const s = { type: m[1], id: decodeURIComponent(m[2]) };
      if (objOf(s)) select(s);
    } else if (location.hash === "#settings") select({ type: "settings" });
  }

  function saveOpen() {
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...open])); } catch (_) { /* ignore */ }
  }

  // ------------------------------------------------------------ render
  function renderAll() {
    renderBar();
    renderTree();
    renderForm();
    renderStrip();
    scheduleIssues(true);
  }

  function renderBar() {
    $("docTitle").textContent = doc.meta.title + (doc.meta.subtitle ? " · " + doc.meta.subtitle : "");
    document.title = `${isDirty() ? "● " : ""}Data Studio — ${doc.meta.title}`;
    $("btnUndo").disabled = !undo.length;
    $("btnRedo").disabled = !redo.length;
    const st = $("saveState");
    const dirty = isDirty();
    st.className = "save-state " + (!writable ? "ro" : dirty ? "dirty" : "ok");
    st.textContent = !writable ? (dirty ? "● unsaved · read-only server" : "read-only server") : dirty ? "● unsaved changes" : "✓ all saved";
    st.title = writable ? "" : "Start the Studio through python server.py to save straight to the data file. Until then, Save downloads the file.";
  }

  // ---- tree
  function treeModel() {
    const q = $("treeSearch").value.trim().toLowerCase();
    const match = (...xs) => !q || xs.some((x) => x != null && String(x).toLowerCase().includes(q));
    const uniNode = (u) => {
      const kids = [];
      const titles = doc.titles.filter((t) => t.universe === u.id).sort((a, b) => (a.released || "~").localeCompare(b.released || "~"));
      const chars = doc.characters.filter((c) => c.universe === u.id);
      const events = doc.events.filter((e) => e.universe === u.id).sort((a, b) => a.year - b.year);
      const mk = (key, label, icon, items, add) => ({ key, folder: true, label, icon, count: items.length, kids: items, add });
      const tn = titles.filter((t) => match(t.name, t.id, t.creators, t.released)).map((t) => ({ key: "t:" + t.id, sel: { type: "title", id: t.id }, icon: t.kind === "film" ? "🎞" : t.kind === "series" ? "📺" : "✎", label: t.name, meta: t.released ? t.released.slice(0, 4) : "" }));
      const cn = chars.filter((c) => match(c.name, c.id, c.alias, c.playedBy)).map((c) => ({ key: "c:" + c.id, sel: { type: "character", id: c.id }, icon: ROLE_GLYPH[c.role] || "☺", label: c.name, meta: c.born != null ? "b. " + fmtYear(c.born) : "" }));
      const en = events.filter((e) => match(e.title, e.id, e.year)).map((e) => ({ key: "e:" + e.id, sel: { type: "event", id: e.id }, icon: "◆", label: e.title, meta: (e.yearApprox ? "c." : "") + fmtYear(e.year) }));
      const branches = doc.universes.filter((x) => x.parent === u.id && ix.isBranch(x)).map(uniNode).filter(Boolean);
      if (!q || tn.length) kids.push(mk(`f:${u.id}:titles`, "Movies & Series", "▤", tn, "title"));
      if (!q || cn.length) kids.push(mk(`f:${u.id}:chars`, "Characters", "☺", cn, "character"));
      if (!q || en.length) kids.push(mk(`f:${u.id}:events`, "Events", "◆", en, "event"));
      if (branches.length) kids.push(...branches);
      const selfMatch = match(u.name, u.id, u.designation, u.franchise);
      if (q && !selfMatch && !kids.length) return null;
      return { key: "u:" + u.id, sel: { type: "universe", id: u.id }, color: u.color, label: u.name, meta: u.kind === "branch" ? "⑂ " + fmtYear(u.divergeYear) : u.designation, kids, uni: u.id };
    };
    const roots = doc.universes.filter((u) => !ix.isBranch(u)).map(uniNode).filter(Boolean);
    return [{ key: "settings", sel: { type: "settings" }, icon: "⚙", label: "Settings, archetypes & sources" }, ...roots];
  }

  function renderTree() {
    const q = $("treeSearch").value.trim();
    const tree = $("tree");
    const scroll = tree.scrollTop;
    const html = [];
    const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig") : null;
    const hl = (s) => (re ? esc(s).replace(re, (m) => `<mark>${m}</mark>`) : esc(s));
    const walk = (n) => {
      const hasKids = n.kids && (n.kids.length || n.folder);
      const isOpen = q ? true : open.has(n.key);
      const isSel = sel && n.sel && sel.type === n.sel.type && (sel.type === "settings" || sel.id === n.sel.id);
      const lvl = n.sel && n.sel.id ? issueMap.get(n.sel.type + ":" + n.sel.id) : null;
      html.push(`<div class="node${n.folder ? " folder" : ""}${isSel ? " sel" : ""}${lvl ? " " + (lvl === "error" ? "err" : "warn") : ""}" data-key="${esc(n.key)}" role="treeitem" aria-expanded="${hasKids ? isOpen : ""}" ${n.sel ? `data-type="${n.sel.type}" data-id="${esc(n.sel.id || "")}"` : ""}>
        <span class="tw" data-tw="${esc(n.key)}">${hasKids ? (isOpen ? "▾" : "▸") : ""}</span>
        ${n.color ? `<span class="dot" style="color:${n.color}"></span>` : `<span class="ic">${n.icon || ""}</span>`}
        <span class="lb">${hl(n.label)}</span>
        <span class="mt">${n.folder ? n.count : esc(n.meta || "")}</span></div>`);
      if (hasKids && isOpen) {
        html.push(`<div class="kids">`);
        n.kids.forEach(walk);
        html.push(`</div>`);
      }
    };
    treeModel().forEach(walk);
    tree.innerHTML = html.join("") || `<p class="empty">Nothing matches.</p>`;
    tree.scrollTop = scroll;
  }

  // ---- header / form
  function renderHeader() {
    const o = objOf(sel);
    const h = document.querySelector(".f-title");
    if (h && o && sel.type !== "settings") h.textContent = nameOf(sel.type, o) || "(untitled)";
  }

  function renderForm() {
    const wrap = $("formWrap");
    const o = objOf(sel);
    if (!sel || !o) {
      wrap.innerHTML = welcome();
      return;
    }
    const scroll = wrap.scrollTop;
    const keepFocus = document.activeElement && wrap.contains(document.activeElement) ? document.activeElement.dataset.path || document.activeElement.dataset.chipInput : null;
    if (sel.type === "settings") wrap.innerHTML = formSettings();
    else if (sel.type === "universe") wrap.innerHTML = formUniverse(o);
    else if (sel.type === "title") wrap.innerHTML = formTitle(o);
    else if (sel.type === "character") wrap.innerHTML = formCharacter(o);
    else if (sel.type === "event") wrap.innerHTML = formEvent(o);
    wrap.scrollTop = scroll;
    if (keepFocus) {
      const el = wrap.querySelector(`[data-path="${CSS.escape(keepFocus)}"], [data-chip-input="${CSS.escape(keepFocus)}"]`);
      if (el) el.focus();
    }
  }

  function welcome() {
    return `<div class="empty"><h1>DATA STUDIO</h1>
      <p>This is where the multiverse lives. Everything the simulator shows (every universe, branch timeline, movie, series, character and event) comes from <b>data/multiverse.json</b>, and this Studio edits that file.</p>
      <p><b>Right-click</b> in the tree on the left to add things:</p>
      <ul><li>a universe → new branch timeline, movie, series, character or event inside it</li><li>a folder → add one more of that kind</li><li>any item → rename, duplicate, move to another universe or delete (references are cleaned up for you)</li><li>empty space → new universe or sacred timeline</li></ul>
      <p>Pick a universe to get its timeline strip above, then right-click the strip to drop an event or a movie at a year.</p>
      <p><span class="kbd">Ctrl+S</span> save · <span class="kbd">Ctrl+Z</span> undo · <span class="kbd">Ctrl+Y</span> redo · <span class="kbd">Del</span> delete the selected item · <span class="kbd">F2</span> rename</p>
      <p>The checks panel on the right runs the same engine as the simulator. It tells you when an event's cast, needs or dates would stop it playing out as canon.</p>
      <p>${writable ? "✓ Connected to server.py. Saves go straight to the data file, the old version goes to data/backups, and any open simulator tab reloads by itself." : "⚠ Not connected to server.py, so Save will download the file instead. Run <b>python server.py</b> and open http://127.0.0.1:8765/editor/ to save in place."}</p>
      <p style="opacity:.75">Write plots and summaries in your own words, and don't paste in official posters, logos or artwork. The site draws its own badges.</p></div>`;
  }

  function head(kind, o, extra = "") {
    const type = sel.type;
    return `<div class="f-head">${extra}<div><div class="f-kind">${esc(kind)}</div><div class="f-title">${esc(nameOf(type, o) || "(untitled)")}</div></div>
      <div class="f-actions"><button class="small" data-act="dup">⧉ Duplicate</button>${type !== "universe" || ix.isBranch(o) ? `<button class="small" data-act="move">⇄ Move…</button>` : ""}<button class="small danger" data-act="del">🗑 Delete</button></div></div>`;
  }

  // field helpers
  const F = {
    text: (path, label, value, o = {}) => `<div class="fld${o.wide ? " wide" : ""}"><label>${esc(label)}</label><input data-path="${esc(path)}" data-type="str" value="${esc(value ?? "")}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ""} ${o.list ? `list="${o.list}"` : ""}/>${o.help ? `<div class="help">${esc(o.help)}</div>` : ""}</div>`,
    id: (value, type) => `<div class="fld"><label>ID</label><input data-id-field="${type}" value="${esc(value)}" spellcheck="false"/><div class="help">Used in links between items. Renaming updates every reference.</div></div>`,
    area: (path, label, value, o = {}) => `<div class="fld wide"><label>${esc(label)}</label><textarea data-path="${esc(path)}" data-type="str" rows="${o.rows || 3}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ""}>${esc(value ?? "")}</textarea>${o.help ? `<div class="help">${esc(o.help)}</div>` : ""}</div>`,
    num: (path, label, value, o = {}) => `<div class="fld"><label>${esc(label)}</label><input type="number" data-path="${esc(path)}" data-type="num" value="${value ?? ""}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ""}/>${o.help ? `<div class="help">${esc(o.help)}</div>` : ""}</div>`,
    dec: (path, label, value, o = {}) => `<div class="fld"><label>${esc(label)}</label><input type="number" step="any" data-path="${esc(path)}" data-type="dec" value="${value ?? ""}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ""}/>${o.help ? `<div class="help">${esc(o.help)}</div>` : ""}</div>`,
    check: (path, label, value) => `<div class="fld"><label class="chk"><input type="checkbox" data-path="${esc(path)}" data-type="bool" ${value ? "checked" : ""}/> ${esc(label)}</label></div>`,
    select: (path, label, value, options, o = {}) => `<div class="fld${o.wide ? " wide" : ""}"><label>${esc(label)}</label><select data-path="${esc(path)}" data-type="${o.type || "str"}" ${o.rerender ? 'data-rerender="1"' : ""}>${options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>${o.help ? `<div class="help">${esc(o.help)}</div>` : ""}</div>`,
    color: (path, label, value) => `<div class="fld"><label>${esc(label)}</label><input type="color" data-path="${esc(path)}" data-type="str" value="${esc(value || "#ffb347")}"/></div>`,
    lines: (path, label, values, o = {}) => `<div class="fld wide"><label>${esc(label)}</label>${values.map((v, i) => `<div class="list-item"><textarea data-path="${esc(path)}.${i}" data-type="str" rows="2">${esc(v)}</textarea><button class="small danger" data-act="list-rm" data-list="${esc(path)}" data-i="${i}" title="Remove">✕</button></div>`).join("")}<div><button class="small" data-act="list-add" data-list="${esc(path)}">＋ ${esc(o.add || "Add")}</button></div>${o.help ? `<div class="help">${esc(o.help)}</div>` : ""}</div>`
  };

  /** Chip input for references. kind: char | flag | event | needs. */
  function chipsField(path, label, values, kind, scopeUid, o = {}) {
    const listId = `dl-${kind}-${scopeUid || "all"}`;
    const chip = (v, i) => {
      const many = Array.isArray(v);
      const items = many ? v : [v];
      const bad = items.some((x) => !refExists(kind, x, scopeUid));
      const text = items.map((x) => refLabel(kind, x)).join(" OR ");
      return `<span class="chip${many ? " or" : ""}${bad ? " bad" : ""}" title="${esc(items.join(" | "))}${bad ? " (not found)" : ""}"><span class="go" data-act="goto-ref" data-kind="${kind}" data-ref="${esc(items[0])}">${esc(text)}</span><button data-act="chip-rm" data-path="${esc(path)}" data-i="${i}" aria-label="Remove">✕</button></span>`;
    };
    return `<div class="fld${o.wide === false ? "" : " wide"}"><label>${esc(label)}</label><div class="chips" data-chips="${esc(path)}" data-kind="${kind}">${values.map(chip).join("")}<input data-chip-input="${esc(path)}" data-kind="${kind}" list="${listId}" placeholder="${esc(o.ph || (kind === "char" ? "type a name, Enter to add" : "type an id, Enter to add"))}" spellcheck="false"/></div>${datalist(listId, kind, scopeUid)}${o.help ? `<div class="help">${esc(o.help)}</div>` : ""}</div>`;
  }

  function scopeChars(scopeUid) {
    if (!scopeUid) return doc.characters;
    const l = new Set(lineageIds(scopeUid));
    return doc.characters.filter((c) => l.has(c.universe));
  }

  function scopeFlags(scopeUid) {
    const w = scopeUid ? ix.worldOf(scopeUid) : null;
    const evs = w ? w.events : doc.events;
    const out = new Map();
    for (const e of evs) out.set(e.id, `event: ${e.title} (${fmtYear(e.year)})`);
    for (const e of evs) {
      for (const f of [...e.sets, ...(e.fail?.sets || []), ...Object.values(e.failBy || {}).flatMap((x) => x.sets), ...(e.hooks || []).flatMap((h) => h.sets)]) if (!out.has(f)) out.set(f, doc.flagLabels[f] || `flag set by ${e.title}`);
    }
    for (const [k, v] of Object.entries(doc.flagLabels)) if (!out.has(k)) out.set(k, v);
    return out;
  }

  const dlCache = new Map();
  function datalist(id, kind, scopeUid) {
    let opts;
    if (kind === "char") opts = scopeChars(scopeUid).map((c) => [c.id, `${c.name}${c.universe !== scopeUid ? " · " + uniName(c.universe) : ""}`]);
    else if (kind === "event") opts = (scopeUid ? ix.worldOf(scopeUid).events : doc.events).map((e) => [e.id, `${fmtYear(e.year)} · ${e.title}`]);
    else opts = [...scopeFlags(scopeUid)];
    const html = `<datalist id="${esc(id)}">${opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</datalist>`;
    dlCache.set(id, opts);
    return html;
  }

  function refExists(kind, v, scopeUid) {
    if (kind === "char") return scopeChars(scopeUid).some((c) => c.id === v);
    if (kind === "event") return ix.e.has(v);
    return scopeFlags(scopeUid).has(v);
  }

  function refLabel(kind, v) {
    if (kind === "char") return ix.c.get(v)?.name || v;
    if (kind === "event") return ix.e.get(v)?.title || v;
    const e = ix.e.get(v);
    return e ? `${e.title}` : doc.flagLabels[v] ? `${v}` : v;
  }

  function resolveTyped(kind, text, scopeUid) {
    const t = text.trim();
    if (!t) return null;
    if (kind === "char") {
      const pool = scopeChars(scopeUid);
      const lc = t.toLowerCase();
      return (pool.find((c) => c.id === t) || pool.find((c) => c.name.toLowerCase() === lc) || pool.find((c) => c.name.toLowerCase().startsWith(lc)))?.id || null;
    }
    if (kind === "event") return ix.e.has(t) ? t : doc.events.find((e) => e.title.toLowerCase() === t.toLowerCase())?.id || null;
    return t.replace(/\s+/g, "_");
  }

  function formUniverse(u) {
    const branch = u.kind === "branch";
    const r = ix.range(u.id);
    const w = ix.worldOf(u.id);
    const counts = { t: doc.titles.filter((t) => t.universe === u.id).length, c: doc.characters.filter((c) => c.universe === u.id).length, e: doc.events.filter((e) => e.universe === u.id).length };
    const parentEvents = branch && u.parent && ix.u.has(u.parent) ? u.parent : null;
    return `${head(KIND_LABEL[u.kind].toUpperCase(), u)}
      <div class="grid">
        ${F.text("name", "Name", u.name, { wide: true })}
        ${F.id(u.id, "universe")}
        ${F.select("kind", "Kind", u.kind, D.KINDS.map((k) => [k, KIND_LABEL[k]]), { rerender: true, help: "Sacred = the main canon line. Reality = a separate universe. Branch = splits off another timeline." })}
        ${F.color("color", "Line colour", u.color)}
        ${F.text("designation", "Designation", u.designation, { ph: "e.g. Earth-616" })}
        ${F.text("franchise", "Franchise", u.franchise, { ph: "e.g. Marvel Cinematic Universe" })}
        ${F.text("group", "Explorer group", u.group, { list: "dl-groups", ph: "e.g. MCU, Spider-Man, X-Men", help: "The filter chip this universe appears under on the Explorer." })}<datalist id="dl-groups">${[...new Set(doc.universes.map((x) => x.group).filter(Boolean))].map((g) => `<option value="${esc(g)}"></option>`).join("")}</datalist>
        ${F.text("studio", "Studio", u.studio)}
        ${branch ? F.select("parent", "Branches off", u.parent || "", [["", "— pick —"], ...doc.universes.filter((x) => x.id !== u.id).map((x) => [x.id, x.name])], { rerender: true }) : ""}
        ${branch ? F.num("divergeYear", "Splits off in", u.divergeYear, { help: "Everything before this year is inherited from the parent." }) : ""}
        ${branch ? F.select("causedBy", "Created by (time travel / nexus event)", u.causedBy || "", [["", "— nothing shown —"], ...doc.events.filter((e) => e.universe !== u.id).map((e) => [e.id, `${e.title} · ${uniName(e.universe)} ${fmtYear(e.year)}`])], { help: "The Explorer draws a time-travel arc from this event to where the branch splits off." }) : ""}
        ${F.select("terminatedBy", "Destroyed by", u.terminatedBy || "", [["", "— still exists —"], ...doc.events.map((e) => [e.id, `${e.title} · ${uniName(e.universe)} ${fmtYear(e.year)}`])], { help: "If this universe is destroyed (an incursion, a collapse…). The Explorer stamps it TERMINATED." })}
        ${branch ? F.select("closedBy", "Closed by", u.closedBy || "", [["", "— still open —"], ...doc.events.filter((e) => e.universe !== u.id).map((e) => [e.id, `${e.title} · ${uniName(e.universe)} ${fmtYear(e.year)}`])], { help: "If something later closes or prunes this branch (e.g. the stones are returned)." }) : ""}
        ${F.num("startYear", branch ? "Starts (inherited if empty)" : "Starts in", u.startYear, { help: `Now ${fmtYear(r.start)}. Negative years are BC.` })}
        ${F.num("nowYear", branch ? "Ends (inherited if empty)" : "Ends in (its present)", u.nowYear, { help: `Now ${fmtYear(r.now)}.` })}
      </div>
      ${branch && parentEvents ? `<section class="sec"><h3>REPLACED PARENT EVENTS</h3>${chipsField("replaces", "Parent events in the split year that this branch does NOT inherit", u.replaces, "event", parentEvents, { help: "Use this when the branch rewrites what happened in its split year (e.g. Peggy takes the serum instead of Steve)." })}</section>` : ""}
      <section class="sec"><h3>ABOUT</h3><div class="grid">
        ${F.area("summary", "Summary (your own words)", u.summary, { rows: 4 })}
        ${F.area("canon", "Canon notes / sources", u.canon, { rows: 2 })}
        ${F.lines("plotHoles", "Plot holes & continuity snags", u.plotHoles, { add: "Add a plot hole" })}
      </div></section>
      <section class="sec"><h3>CONTENTS<span class="grow"></span><button class="small" data-act="new" data-what="title" data-uid="${esc(u.id)}">＋ Movie</button><button class="small" data-act="new" data-what="series" data-uid="${esc(u.id)}">＋ Series</button><button class="small" data-act="new" data-what="character" data-uid="${esc(u.id)}">＋ Character</button><button class="small" data-act="new" data-what="event" data-uid="${esc(u.id)}">＋ Event</button><button class="small" data-act="new" data-what="branch" data-uid="${esc(u.id)}">⑂ Branch</button></h3>
        <p class="help">${counts.t} titles · ${counts.c} characters · ${counts.e} own events${branch ? ` · ${w.events.length - counts.e} inherited events` : ""} · ${fmtYear(r.start)} to ${fmtYear(r.now)}</p></section>`;
  }

  function badgeSvg(t) {
    const u = ix.u.get(t.universe);
    const color = u ? u.color : "#ffb347";
    const abbr = (t.badge || initials(t.name)).slice(0, 6);
    const fs = abbr.length > 4 ? 9 : abbr.length > 2 ? 11 : 14;
    return `<svg class="badge-prev" viewBox="0 0 48 48"><path d="M24 2 L44 12 V34 L24 46 L4 34 V12 Z" fill="${color}" fill-opacity=".18" stroke="${color}" stroke-width="1.6"/><path d="M24 7 L39 15 V32 L24 41 L9 32 V15 Z" fill="none" stroke="${color}" stroke-opacity=".35" stroke-dasharray="2 2"/><text x="24" y="${26 + fs / 3}" text-anchor="middle" font-size="${fs}" font-weight="800" fill="#fff4e0" font-family="monospace">${esc(abbr)}</text></svg>`;
  }

  function formTitle(t) {
    const evs = doc.events.filter((e) => e.titleRef === t.id).sort((a, b) => a.year - b.year);
    return `${head(`${TITLE_KIND_LABEL[t.kind].toUpperCase()} · ${uniName(t.universe)}`, t, badgeSvg(t))}
      <div class="grid">
        ${F.text("name", "Title", t.name, { wide: true })}
        ${F.id(t.id, "title")}
        ${F.select("universe", "Universe", t.universe, doc.universes.map((u) => [u.id, u.name]), { rerender: true })}
        ${F.select("kind", "Kind", t.kind, D.TITLE_KINDS.map((k) => [k, TITLE_KIND_LABEL[k]]), { rerender: true })}
        ${F.text("released", "Released", t.released, { ph: "YYYY-MM-DD" })}
        ${F.text("setYear", "Set in", t.setYear, { ph: "e.g. 2012, or 1943–1945" })}
        ${F.dec("storyYear", "Story-order position (optional)", t.storyYear, { ph: String(D.storyKey({ ...t, storyYear: null })), help: "Where the Explorer puts it in story order. Empty = the first year in “Set in”. Decimals break ties, e.g. 2018.5 comes after 2018." })}
        ${F.text("phase", "Phase (optional)", t.phase, { list: "dl-phases", ph: "e.g. Phase 4" })}<datalist id="dl-phases">${[...new Set(doc.titles.map((x) => x.phase).filter(Boolean))].sort().map((g) => `<option value="${esc(g)}"></option>`).join("")}</datalist>
        ${F.text("saga", "Saga (optional)", t.saga, { list: "dl-sagas", ph: "e.g. Multiverse Saga" })}<datalist id="dl-sagas">${[...new Set(doc.titles.map((x) => x.saga).filter(Boolean))].map((g) => `<option value="${esc(g)}"></option>`).join("")}</datalist>
        ${F.text("creators", "Director / showrunner", t.creators)}
        ${F.text("badge", "Badge letters (max 6)", t.badge, { help: "The site draws an original badge from these letters instead of using official logos." })}
        ${F.text("image", "Cover art (optional)", t.image, { ph: "images/titles/… or https://…", help: "Only fan art you made or openly licensed art (CC0 / CC BY). Never official posters, logos, stills or promo images. Leave empty to use the generated cover." })}
        ${F.text("imageCredit", "Cover credit & licence", t.imageCredit, { ph: "Artist · source · CC BY 4.0" })}
      </div>
      <section class="sec"><h3>PEOPLE</h3><div class="grid">
        ${chipsField("heroes", "Heroes", t.heroes, "char", null)}
        ${chipsField("villains", "Villains", t.villains, "char", null)}
      </div></section>
      <section class="sec"><h3>STORY</h3><div class="grid">
        ${F.area("plot", "Plot (in your own words, no copied synopses)", t.plot, { rows: 5 })}
        ${F.lines("plotHoles", "Plot holes & continuity snags", t.plotHoles, { add: "Add a plot hole" })}
        ${F.area("canon", "Canon status / notes", t.canon, { rows: 2 })}
      </div></section>
      <section class="sec"><h3>ON THE TIMELINE<span class="grow"></span><button class="small" data-act="new" data-what="event" data-uid="${esc(t.universe)}" data-title="${esc(t.id)}">＋ Add an event from this ${t.kind === "series" ? "series" : "title"}</button></h3>
        <div class="links">${evs.map((e) => `<button class="small" data-act="goto" data-type="event" data-id="${esc(e.id)}">${esc(fmtYear(e.year))} · ${esc(e.title)}</button>`).join("") || `<span class="help">No events link to this title yet, so it won't appear on the map.</span>`}</div></section>`;
  }

  function formCharacter(c) {
    const apps = doc.titles.filter((t) => t.heroes.includes(c.id) || t.villains.includes(c.id));
    const evs = doc.events.filter((e) => e.cast.includes(c.id) || e.kills.includes(c.id)).sort((a, b) => a.year - b.year);
    const variants = doc.characters.filter((x) => x.variantOf === c.id || (c.variantOf && (x.id === c.variantOf || (x.variantOf === c.variantOf && x.id !== c.id))));
    return `${head(`CHARACTER · ${uniName(c.universe)}`, c)}
      <div class="grid">
        ${F.text("name", "Name", c.name, { wide: true })}
        ${F.id(c.id, "character")}
        ${F.text("alias", "Alias", c.alias)}
        ${F.select("universe", "Universe", c.universe, doc.universes.map((u) => [u.id, u.name]), { rerender: true })}
        ${F.select("role", "Role", c.role, D.ROLES.map((r) => [r, cap(r)]))}
        ${F.select("archetype", "Archetype", c.archetype, Object.entries(doc.archetypes).map(([k, a]) => [k, `${a.glyph} ${a.label}`]), { help: "Decides which butterfly hooks they can trigger as a time traveller." })}
        ${F.num("born", "Born (year)", c.born, { help: "Leave empty if their origin is before the universe's timeline starts." })}
        ${F.check("bornApprox", "Birth year is approximate", c.bornApprox)}
        ${F.color("color", "Colour", c.color)}
        ${F.text("playedBy", "Played by", c.playedBy)}
        ${F.text("image", "Portrait image (optional)", c.image, { ph: "images/characters/… or https://…", help: "Only art you made or that is openly licensed (CC0 / CC BY). Never official posters, stills, promo art or logos. Leave empty to use the generated portrait." })}
        ${F.text("imageCredit", "Image credit & licence", c.imageCredit, { ph: "Artist · source · CC BY 4.0" })}
        ${F.select("variantOf", "Variant of", c.variantOf || "", [["", "— not a variant —"], ...doc.characters.filter((x) => x.id !== c.id).map((x) => [x.id, `${x.name} · ${uniName(x.universe)}`])], { rerender: true })}
      </div>
      <section class="sec"><h3>FAMILY</h3>${chipsField("parents", "Parents (no parent alive at their birth year → never born)", c.parents, "char", c.universe)}</section>
      <section class="sec"><h3>BIO</h3><div class="grid">${F.area("bio", "Bio (your own words)", c.bio, { rows: 4 })}</div></section>
      <section class="sec"><h3>APPEARS IN<span class="grow"></span><button class="small" data-act="variant">⧉ Make a variant in another universe</button></h3>
        <div class="links">${apps.map((t) => `<button class="small" data-act="goto" data-type="title" data-id="${esc(t.id)}">🎞 ${esc(t.name)}</button>`).join("")}${evs.map((e) => `<button class="small" data-act="goto" data-type="event" data-id="${esc(e.id)}">${esc(fmtYear(e.year))} · ${esc(e.title)}${e.kills.includes(c.id) ? " †" : ""}</button>`).join("")}${apps.length + evs.length ? "" : `<span class="help">Not in any title or event yet.</span>`}</div>
        ${variants.length ? `<p class="lbl" style="margin-top:12px">VARIANTS</p><div class="links">${variants.map((v) => `<button class="small" data-act="goto" data-type="character" data-id="${esc(v.id)}">${esc(v.name)} · ${esc(uniName(v.universe))}</button>`).join("")}</div>` : ""}</section>`;
  }

  function outcomeFields(path, o, uid) {
    return `<div class="grid">
      ${F.text(path + ".title", "Title when it goes wrong", o.title, { wide: true })}
      ${F.area(path + ".desc", "What happens instead", o.desc, { rows: 2 })}
      ${chipsField(path + ".kills", "Who dies instead", o.kills, "char", uid)}
      ${chipsField(path + ".sets", "Flags it sets", o.sets, "flag", uid)}
    </div>`;
  }

  function formEvent(e) {
    const w = ix.worldOf(e.universe);
    const range = ix.range(e.universe);
    let status = null;
    try {
      const sim = E.simulate(w, [], []);
      status = sim.events.get(e.id);
    } catch (_) { status = null; }
    const castNoFail = e.cast.filter((c) => !(e.failBy || {})[c]);
    return `${head(`EVENT · ${uniName(e.universe)} · ${fmtYear(e.year)}`, e)}
      <div class="grid">
        ${F.text("title", "What happens", e.title, { wide: true })}
        ${F.id(e.id, "event")}
        ${F.select("universe", "Universe", e.universe, doc.universes.map((u) => [u.id, u.name]), { rerender: true })}
        ${F.num("year", `Year (${fmtYear(range.start)} to ${fmtYear(range.now)})`, e.year)}
        ${F.check("yearApprox", "Year is approximate (shows “c.”)", e.yearApprox)}
        ${F.check("outsideTime", "Happens outside time (TVA)", e.outsideTime)}
        ${F.select("titleRef", "From movie / series", e.titleRef || "", [["", "— none —"], ...titlesFor(e.universe).map((t) => [t.id, `${t.name}${t.universe !== e.universe ? " · " + uniName(t.universe) : ""}`])], { wide: true, rerender: true })}
        ${F.area("desc", "Description (your own words)", e.desc, { rows: 3 })}
        ${F.select("incursion", "Incursion with", e.incursion || "", [["", "— none —"], ...doc.universes.filter((u) => u.id !== e.universe).map((u) => [u.id, u.name])], { wide: true, help: "Two Earths collide. The Explorer draws a warning link between them." })}
        ${F.select("leadsTo", "Time-travels to", e.leadsTo || "", [["", "— no jump —"], ...doc.events.filter((x) => x.id !== e.id).map((x) => [x.id, `${x.title} · ${uniName(x.universe)} ${fmtYear(x.year)}`])], { wide: true, help: "Someone jumps from this moment to another one. The Explorer draws it as an arc." })}
      </div>
      <section class="sec"><h3>CANON CHECK ${status ? `<span class="status ${status.status}">${esc(status.status.toUpperCase())}</span>` : `<span class="status absent">NOT ON THE MAP</span>`}</h3>
        <p class="help">${status ? (status.status === "canon" ? "With nobody changing the past, this event plays out exactly as written." : esc(cap(status.reason)) + ". Fix its cast, needs or year so canon plays out as canon.") : `Its year is outside ${esc(uniName(e.universe))}'s range (${fmtYear(range.start)} to ${fmtYear(range.now)}), so it isn't simulated or shown.`}</p></section>
      <section class="sec"><h3>WHO & WHAT</h3><div class="grid">
        ${chipsField("cast", "Key people (if any of them is missing, it goes wrong)", e.cast, "char", e.universe)}
        ${chipsField("kills", "Who dies", e.kills, "char", e.universe)}
        ${chipsField("needs", "Needs these to have happened (type a|b for either/or)", e.needs, "needs", e.universe, { help: "Event ids or flags. If a need is missing, the event never happens on that timeline." })}
        ${chipsField("blockedBy", "Doesn't happen if any of these happened", e.blockedBy, "flag", e.universe)}
        ${chipsField("sets", "Flags it sets (other events can need these)", e.sets, "flag", e.universe, { help: "The event's own id is always set when it plays out. Add extra flags for alternate ways of reaching the same state." })}
      </div></section>
      <section class="sec"><h3>WHEN IT GOES WRONG<span class="grow"></span><label class="chk" style="padding:0"><input type="checkbox" data-act="toggle-fail" ${e.fail ? "checked" : ""}/> general failure outcome</label></h3>
        ${e.fail ? outcomeFields("fail", e.fail, e.universe) : `<p class="help">Without one, the site just says the event goes differently when someone in its cast is missing.</p>`}
        ${Object.entries(e.failBy || {}).map(([cid, o]) => `<div class="sub-card"><button class="small danger x" data-act="failby-rm" data-char="${esc(cid)}">✕</button><p class="lbl">IF ${esc((ix.c.get(cid)?.name || cid).toUpperCase())} IS MISSING</p>${outcomeFields(`failBy.${cid}`, o, e.universe)}</div>`).join("")}
        ${castNoFail.length ? `<div class="row" style="display:flex;gap:6px;align-items:center"><select id="failByPick">${castNoFail.map((c) => `<option value="${esc(c)}">${esc(ix.c.get(c)?.name || c)}</option>`).join("")}</select><button class="small" data-act="failby-add">＋ Outcome if this person is missing</button></div>` : ""}
      </section>
      <section class="sec"><h3>BUTTERFLY HOOKS<span class="grow"></span><button class="small" data-act="hook-add">＋ Hook</button></h3>
        <p class="help">What an out-of-time visitor of a given archetype changes here (e.g. a spy spots the assassin).</p>
        ${(e.hooks || []).map((h, i) => `<div class="sub-card"><button class="small danger x" data-act="hook-rm" data-i="${i}">✕</button><div class="grid">
          ${F.select(`hooks.${i}.archetype`, "Visitor archetype", h.archetype, Object.entries(doc.archetypes).map(([k, a]) => [k, `${a.glyph} ${a.label}`]))}
          ${F.select(`hooks.${i}.when`, "Fires", h.when, [["always", "always"], ["fail", "only if the event goes wrong"]])}
          ${F.text(`hooks.${i}.title`, "New title", h.title, { wide: true })}
          ${F.area(`hooks.${i}.desc`, "What happens instead", h.desc, { rows: 2 })}
          ${chipsField(`hooks.${i}.kills`, "Who dies", h.kills, "char", e.universe)}
          ${chipsField(`hooks.${i}.sets`, "Flags it sets", h.sets, "flag", e.universe)}
        </div></div>`).join("")}
      </section>`;
  }

  function formSettings() {
    return `<div class="f-head"><div><div class="f-kind">SETTINGS</div><div class="f-title">${esc(doc.meta.title)}</div></div></div>
      <div class="grid">
        ${F.text("meta.title", "Multiverse title", doc.meta.title, { wide: true })}
        ${F.text("meta.subtitle", "Subtitle", doc.meta.subtitle, { wide: true })}
        ${F.area("meta.disclaimer", "Disclaimer (shown on the site)", doc.meta.disclaimer, { rows: 3 })}
        ${F.area("meta.notes", "Notes", doc.meta.notes, { rows: 2 })}
      </div>
      <section class="sec"><h3>SOURCES<span class="grow"></span><button class="small" data-act="src-add">＋ Source</button></h3>
        ${doc.meta.sources.map((s, i) => `<div class="list-item">${`<input data-path="meta.sources.${i}.label" data-type="str" value="${esc(s.label)}" placeholder="Label"/><input data-path="meta.sources.${i}.url" data-type="str" value="${esc(s.url)}" placeholder="https://…"/>`}<button class="small danger" data-act="src-rm" data-i="${i}">✕</button></div>`).join("")}
      </section>
      <section class="sec"><h3>ARCHETYPES<span class="grow"></span><button class="small" data-act="arch-add">＋ Archetype</button></h3>
        <p class="help">Every character has one. Butterfly hooks fire when an out-of-time visitor of that archetype is present.</p>
        ${Object.entries(doc.archetypes).map(([k, a]) => `<div class="sub-card"><button class="small danger x" data-act="arch-rm" data-key="${esc(k)}">✕</button><div class="grid">
          <div class="fld"><label>Key</label><input value="${esc(k)}" disabled/></div>
          ${F.text(`archetypes.${k}.label`, "Label", a.label)}
          ${F.text(`archetypes.${k}.glyph`, "Glyph", a.glyph)}
          ${F.text(`archetypes.${k}.desc`, "Description", a.desc, { wide: true })}
        </div></div>`).join("")}
      </section>
      <section class="sec"><h3>FLAG LABELS<span class="grow"></span><button class="small" data-act="flag-add">＋ Flag label</button></h3>
        <p class="help">Readable names for flags that events set, used when the site explains why something didn't happen.</p>
        ${Object.entries(doc.flagLabels).map(([k, v]) => `<div class="list-item"><input value="${esc(k)}" disabled style="max-width:220px"/><input data-path="flagLabels.${esc(k)}" data-type="str" value="${esc(v)}"/><button class="small danger" data-act="flag-rm" data-key="${esc(k)}">✕</button></div>`).join("")}
      </section>`;
  }

  // ---- timeline strip
  function renderStrip() {
    const wrap = $("stripWrap");
    const uid = sel && sel.type !== "settings" && objOf(sel) ? universeOfSel() : null;
    if (!uid || !ix.u.has(uid)) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    const u = ix.u.get(uid);
    const w = ix.worldOf(uid);
    const r = ix.range(uid);
    const years = [...new Set(w.events.map((e) => e.year))].sort((a, b) => a - b);
    const strip = $("strip");
    const minW = strip.clientWidth || 600;
    const gap = Math.max(44, years.length ? (minW - 80) / Math.max(1, years.length) : 60);
    const xs = new Map(years.map((y, i) => [y, 40 + i * gap + gap / 2]));
    const width = Math.max(minW, 80 + years.length * gap);
    $("stripTitle").textContent = `${u.name} · ${fmtYear(r.start)} to ${fmtYear(r.now)} · ${w.events.length} events`;
    let sim = null;
    try { sim = E.simulate(w, [], []); } catch (_) { sim = null; }
    const out = [`<svg width="${width}" viewBox="0 0 ${width} 70" data-w="${width}"><line x1="10" y1="40" x2="${width - 10}" y2="40" stroke="${u.color}" stroke-opacity=".6" stroke-width="2"/>`];
    for (const y of years) {
      const x = xs.get(y);
      const evs = w.events.filter((e) => e.year === y);
      out.push(`<text class="yr" x="${x}" y="12" text-anchor="middle">${esc(fmtYear(y))}</text>`);
      evs.forEach((e, i) => {
        const own = e.universe === uid;
        const st = sim ? sim.events.get(e.id)?.status : "canon";
        const cy = 40 + (i - (evs.length - 1) / 2) * 11;
        const stroke = st && st !== "canon" ? "#ff4d4d" : own ? u.color : "#777";
        const isSel = sel && sel.type === "event" && sel.id === e.id;
        out.push(`<g class="ev${isSel ? " sel" : ""}" data-ev="${esc(e.id)}"><title>${esc(fmtYear(e.year) + " · " + e.title + (own ? "" : " (inherited from " + uniName(e.universe) + ")") + (st && st !== "canon" ? " · " + st.toUpperCase() : ""))}</title><circle cx="${x}" cy="${cy}" r="${own ? 5.5 : 4}" fill="#0b0704" stroke="${stroke}" stroke-width="2"/></g>`);
      });
    }
    if (u.kind === "branch" && u.divergeYear != null) {
      const before = years.filter((y) => y < u.divergeYear);
      const x = before.length ? xs.get(before[before.length - 1]) + gap / 2 : 30;
      out.push(`<line x1="${x}" y1="18" x2="${x}" y2="62" stroke="#5ef2d6" stroke-dasharray="3 3"/><text class="yr" x="${x + 4}" y="66" fill="#5ef2d6">⑂ ${esc(fmtYear(u.divergeYear))}</text>`);
    }
    out.push(`</svg>`);
    strip.innerHTML = out.join("");
    strip._years = years;
    strip._xs = xs;
    strip._gap = gap;
    strip._uid = uid;
    const selEv = strip.querySelector(".ev.sel circle");
    if (selEv) {
      const cx = Number(selEv.getAttribute("cx"));
      if (cx < strip.scrollLeft || cx > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = cx - strip.clientWidth / 2;
    }
  }

  function stripYearAt(clientX) {
    const strip = $("strip");
    const years = strip._years || [];
    const r = strip.getBoundingClientRect();
    const x = clientX - r.left + strip.scrollLeft;
    const range = ix.range(strip._uid);
    if (!years.length) return range.start;
    const xs = years.map((y) => strip._xs.get(y));
    if (x <= xs[0]) return Math.max(range.start, years[0] - 1);
    if (x >= xs[xs.length - 1]) return Math.min(range.now, years[years.length - 1] + 1);
    for (let i = 0; i < xs.length - 1; i++) {
      if (x >= xs[i] && x <= xs[i + 1]) {
        if (Math.abs(x - xs[i]) < 8) return years[i];
        if (Math.abs(x - xs[i + 1]) < 8) return years[i + 1];
        const f = (x - xs[i]) / (xs[i + 1] - xs[i]);
        return Math.round(years[i] + f * (years[i + 1] - years[i]));
      }
    }
    return years[0];
  }

  // ---- issues
  let issueTimer = 0;
  function scheduleIssues(now = false) {
    clearTimeout(issueTimer);
    issueTimer = setTimeout(renderIssues, now ? 30 : 500);
  }

  function renderIssues() {
    try {
      issues = D.validate(doc);
    } catch (ex) {
      issues = [{ level: "error", msg: "The checker crashed: " + ex.message, ref: null }];
    }
    issueMap = new Map();
    for (const i of issues) if (i.ref) {
      const k = i.ref.type + ":" + i.ref.id;
      if (issueMap.get(k) !== "error") issueMap.set(k, i.level);
    }
    const errs = issues.filter((i) => i.level === "error").length;
    const c = $("issueCount");
    c.textContent = issues.length ? `${errs} error${errs === 1 ? "" : "s"} · ${issues.length - errs} warning${issues.length - errs === 1 ? "" : "s"}` : "all good";
    c.className = "count" + (errs ? " bad" : issues.length ? " meh" : "");
    $("issues").innerHTML = issues.length
      ? issues.map((i, n) => `<div class="issue ${i.level}" data-issue="${n}">${i.level === "error" ? "✕" : "⚠"} ${esc(i.msg)}</div>`).join("")
      : `<div class="ok-msg">✓ No problems. Every universe's canon plays out as canon, and every reference points at something real.</div>`;
    $("stats").innerHTML = `<b>${doc.universes.length}</b> universes (${doc.universes.filter((u) => u.kind === "branch").length} branches)<br><b>${doc.titles.length}</b> movies &amp; series<br><b>${doc.characters.length}</b> characters<br><b>${doc.events.length}</b> events`;
    // refresh tree markers without losing state
    document.querySelectorAll("#tree .node[data-id]").forEach((n) => {
      const lvl = issueMap.get(n.dataset.type + ":" + n.dataset.id);
      n.classList.toggle("err", lvl === "error");
      n.classList.toggle("warn", lvl === "warn");
    });
  }

  // ------------------------------------------------------------ context menus
  function menuFor(node) {
    if (!node) {
      return ["Multiverse", [
        { label: "＋ New universe (separate reality)", act: () => createUniverse("reality") },
        { label: "＋ New sacred timeline", act: () => createUniverse("sacred") },
        { label: "⑂ New branch timeline…", act: () => createUniverse("branch", universeOfSel()) },
        "-",
        { label: "⚙ Settings & archetypes", act: () => select({ type: "settings" }) },
        { label: "▾ Expand all", act: () => { treeModel().forEach(function rec(n) { if (n.kids) { open.add(n.key); n.kids.forEach(rec); } }); saveOpen(); renderTree(); } },
        { label: "▸ Collapse all", act: () => { open.clear(); saveOpen(); renderTree(); } }
      ]];
    }
    const key = node.dataset.key;
    if (key === "settings") return ["Settings", [{ label: "Open settings", act: () => select({ type: "settings" }) }]];
    const f = key.match(/^f:(.+):(titles|chars|events)$/);
    if (f) {
      const uid = f[1];
      const items = { titles: [{ label: "＋ New movie", act: () => createTitle(uid, "film") }, { label: "＋ New series", act: () => createTitle(uid, "series") }, { label: "＋ New animated title", act: () => createTitle(uid, "animated") }], chars: [{ label: "＋ New character", act: () => createCharacter(uid) }], events: [{ label: "＋ New event", act: () => createEvent(uid) }] }[f[2]];
      return [uniName(uid), items];
    }
    const s = { type: node.dataset.type, id: node.dataset.id };
    const o = objOf(s);
    if (!o) return null;
    const common = [
      "-",
      { label: "✎ Rename", key: "F2", act: () => { select(s); focusName(); } },
      { label: "⧉ Duplicate", act: () => duplicate(s) }
    ];
    if (s.type === "universe") {
      const branch = ix.isBranch(o);
      return [o.name, [
        { label: "⑂ New branch timeline from here…", act: () => createUniverse("branch", o.id) },
        { label: "＋ New movie", act: () => createTitle(o.id, "film") },
        { label: "＋ New series", act: () => createTitle(o.id, "series") },
        { label: "＋ New character", act: () => createCharacter(o.id) },
        { label: "＋ New event", act: () => createEvent(o.id) },
        ...common,
        ...(branch ? [{ label: "⇄ Change parent…", act: () => moveTo(s) }] : []),
        { label: "↑ Move up", act: () => moveUniverse(o.id, -1) },
        { label: "↓ Move down", act: () => moveUniverse(o.id, 1) },
        "-",
        { label: "🗑 Delete universe…", key: "Del", danger: true, act: () => remove(s) }
      ]];
    }
    const extra = [];
    if (s.type === "title") extra.push({ label: "＋ New event from this title", act: () => createEvent(o.universe, null, o.id) });
    if (s.type === "character") extra.push({ label: "⧉ Make a variant in another universe…", act: () => createVariant(o.id) });
    if (s.type === "event") extra.push({ label: `＋ New event in ${fmtYear(o.year)}`, act: () => createEvent(o.universe, o.year, o.titleRef) });
    return [nameOf(s.type, o), [
      { label: "Open", act: () => select(s) },
      ...extra,
      ...common,
      { label: "⇄ Move to another universe…", act: () => moveTo(s) },
      "-",
      { label: "🗑 Delete…", key: "Del", danger: true, act: () => remove(s) }
    ]];
  }

  function showMenu(title, items, x, y) {
    const m = $("ctx");
    m.innerHTML = (title ? `<div class="t">${esc(title)}</div>` : "") + items.map((it, i) => (it === "-" ? "<hr/>" : `<button role="menuitem" data-i="${i}" class="${it.danger ? "danger" : ""}">${esc(it.label)}${it.key ? `<kbd>${esc(it.key)}</kbd>` : ""}</button>`)).join("");
    m.style.display = "block";
    m.style.left = "0px";
    m.style.top = "0px";
    m.style.left = Math.max(6, Math.min(x, innerWidth - m.offsetWidth - 6)) + "px";
    m.style.top = Math.max(6, Math.min(y, innerHeight - m.offsetHeight - 6)) + "px";
    m.onclick = (e) => {
      const b = e.target.closest("[data-i]");
      if (!b) return;
      hideMenu();
      items[Number(b.dataset.i)].act();
    };
    m.querySelector("button")?.focus();
  }

  function hideMenu() {
    $("ctx").style.display = "none";
  }

  function focusName() {
    requestAnimationFrame(() => {
      const el = $("formWrap").querySelector('[data-path="name"], [data-path="title"]');
      if (el) {
        el.focus();
        el.select();
      }
    });
  }

  // ------------------------------------------------------------ modals
  let modalDone = null;
  function openModal(html, onMount, onClose) {
    const root = $("modalRoot");
    root.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    root.classList.add("open");
    modalDone = onClose;
    onMount(root.firstElementChild);
  }

  function closeModal() {
    const root = $("modalRoot");
    if (!root.classList.contains("open")) return;
    root.classList.remove("open");
    root.innerHTML = "";
    const cb = modalDone;
    modalDone = null;
    cb && cb();
  }

  function formModal(title, text, fields) {
    return new Promise((resolve) => {
      let result = null;
      const html = `<h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ""}<div class="grid">${fields.map((f, i) => {
        if (f.type === "select") return `<div class="fld wide"><label>${esc(f.label)}</label><select data-k="${i}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(f.value ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`;
        if (f.type === "check") return `<div class="fld wide"><label class="chk" style="padding:0"><input type="checkbox" data-k="${i}" ${f.value ? "checked" : ""}/> ${esc(f.label)}</label></div>`;
        return `<div class="fld wide"><label>${esc(f.label)}</label><input data-k="${i}" ${f.type === "number" ? 'type="number"' : ""} value="${esc(f.value ?? "")}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ""}/></div>`;
      }).join("")}</div><div class="modal-actions"><button data-x="cancel">Cancel</button><button class="primary" data-x="ok">Create</button></div>`;
      openModal(html, (m) => {
        const ok = () => {
          result = {};
          fields.forEach((f, i) => {
            const el = m.querySelector(`[data-k="${i}"]`);
            if (f.type === "check") result[f.k] = el.checked;
            else if (f.type === "number") result[f.k] = el.value === "" ? null : Math.round(Number(el.value));
            else result[f.k] = el.value.trim();
          });
          if (fields[0] && !result[fields[0].k] && fields[0].type !== "select") {
            result = null;
            toast(`${fields[0].label} can't be empty.`, "error");
            return;
          }
          closeModal();
        };
        m.querySelector("[data-x=ok]").onclick = ok;
        m.querySelector("[data-x=cancel]").onclick = closeModal;
        m.addEventListener("keydown", (e) => e.key === "Enter" && e.target.tagName === "INPUT" && ok());
        const first = m.querySelector("input, select");
        first && first.focus();
      }, () => resolve(result));
    });
  }

  function confirmBox(title, text, okLabel = "OK", danger = true) {
    return new Promise((resolve) => {
      let result = false;
      openModal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="modal-actions"><button data-x="cancel">Cancel</button><button class="${danger ? "danger" : "primary"}" data-x="ok">${esc(okLabel)}</button></div>`, (m) => {
        m.querySelector("[data-x=ok]").onclick = () => {
          result = true;
          closeModal();
        };
        m.querySelector("[data-x=cancel]").onclick = closeModal;
        m.querySelector("[data-x=ok]").focus();
      }, () => resolve(result));
    });
  }

  // ------------------------------------------------------------ path helpers
  function getAt(obj, path) {
    return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }

  function setAt(obj, path, val) {
    const ks = path.split(".");
    let o = obj;
    for (let i = 0; i < ks.length - 1; i++) {
      if (o[ks[i]] == null || typeof o[ks[i]] !== "object") o[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {};
      o = o[ks[i]];
    }
    o[ks[ks.length - 1]] = val;
  }

  function parseVal(el) {
    const t = el.dataset.type;
    if (t === "bool") return el.checked;
    if (t === "dec") return el.value === "" || !Number.isFinite(Number(el.value)) ? null : Math.round(Number(el.value) * 100) / 100;
    if (t === "num") return el.value === "" || !Number.isFinite(Number(el.value)) ? null : Math.round(Number(el.value));
    return el.value;
  }

  function addChip(input) {
    const path = input.dataset.chipInput;
    const kind = input.dataset.kind;
    const o = objOf(sel);
    const scope = kind === "char" && sel.type === "title" ? null : chipScope(path, o);
    const raw = input.value.trim();
    if (!raw) return;
    let val;
    if (kind === "needs" && /\s*(\||\bor\b)\s*/i.test(raw)) {
      val = raw.split(/\s*(?:\||\bor\b)\s*/i).map((x) => resolveTyped("flag", x, scope)).filter(Boolean);
      if (val.length === 1) val = val[0];
    } else {
      val = resolveTyped(kind === "needs" ? "flag" : kind, raw, scope);
    }
    if (!val || (Array.isArray(val) && !val.length)) return toast(kind === "char" ? `No character called “${raw}” in this universe's line.` : `Couldn't use “${raw}”.`, "error");
    const cur = getAt(o, path) || [];
    if (cur.some((x) => JSON.stringify(x) === JSON.stringify(val))) {
      input.value = "";
      return;
    }
    if (kind === "char" && !Array.isArray(val) && !refExists("char", val, scope)) return toast("That character isn't in this universe's line.", "error");
    mutate(() => setAt(o, path, [...cur, val]), null);
  }

  function chipScope(path, o) {
    if (sel.type === "universe") return path === "replaces" ? o.parent : o.id;
    if (sel.type === "title") return null;
    return o.universe;
  }

  // ------------------------------------------------------------ bindings
  function bind() {
    const tree = $("tree");
    tree.addEventListener("click", (e) => {
      const tw = e.target.closest("[data-tw]");
      const node = e.target.closest(".node");
      if (!node) return;
      const key = node.dataset.key;
      if (tw || !node.dataset.type) {
        if (open.has(key)) open.delete(key);
        else open.add(key);
        saveOpen();
        renderTree();
        if (tw && node.dataset.type) return;
        if (!node.dataset.type) return;
      }
      select({ type: node.dataset.type, id: node.dataset.id || undefined });
    });
    tree.addEventListener("dblclick", (e) => {
      const node = e.target.closest(".node");
      if (node && node.dataset.type && node.dataset.type !== "settings") focusName();
    });
    tree.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const node = e.target.closest(".node");
      const m = menuFor(node);
      if (m) showMenu(m[0], m[1], e.clientX, e.clientY);
    });
    $("treeSearch").addEventListener("input", renderTree);

    $("btnAdd").onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      const uid = universeOfSel();
      const items = [
        { label: "＋ New universe (separate reality)", act: () => createUniverse("reality") },
        { label: "＋ New sacred timeline", act: () => createUniverse("sacred") }
      ];
      if (uid) {
        items.push("-");
        items.push({ label: `⑂ New branch of ${uniName(uid)}…`, act: () => createUniverse("branch", uid) });
        items.push({ label: `＋ New movie in ${uniName(uid)}`, act: () => createTitle(uid, "film") });
        items.push({ label: `＋ New series in ${uniName(uid)}`, act: () => createTitle(uid, "series") });
        items.push({ label: `＋ New character in ${uniName(uid)}`, act: () => createCharacter(uid) });
        items.push({ label: `＋ New event in ${uniName(uid)}`, act: () => createEvent(uid) });
      }
      showMenu("Add", items, r.left, r.bottom + 4);
    };
    $("btnMore").onclick = (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      showMenu("Data", [
        { label: "⭱ Import a JSON file…", act: () => $("importFile").click() },
        { label: "⭳ Download a copy (JSON)", act: () => download(serialize(), `multiverse-${new Date().toISOString().slice(0, 10)}.json`) },
        { label: "⟳ Reload from disk", act: reloadFromDisk },
        "-",
        { label: "⚙ Settings & archetypes", act: () => select({ type: "settings" }) }
      ], r.right - 240, r.bottom + 4);
    };
    $("importFile").onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importFile(f);
      e.target.value = "";
    };
    $("btnSave").onclick = save;
    $("btnUndo").onclick = doUndo;
    $("btnRedo").onclick = doRedo;

    const form = $("formWrap");
    form.addEventListener("input", (e) => {
      const el = e.target;
      if (!el.dataset.path || el.tagName === "SELECT") return;
      const o = objOf(sel);
      if (!o) return;
      const v = parseVal(el);
      mutate(() => setAt(o, el.dataset.path, v), `${sel.type}:${sel.id}:${el.dataset.path}`, { form: false });
    });
    form.addEventListener("change", (e) => {
      const el = e.target;
      const o = objOf(sel);
      if (!o) return;
      if (el.dataset.idField) return changeId(el);
      if (el.dataset.act === "toggle-fail") {
        return mutate(() => {
          if (el.checked) o.fail = { title: "", desc: "", kills: [], sets: [] };
          else delete o.fail;
        });
      }
      if (el.tagName === "SELECT" && el.dataset.path) {
        let v = parseVal(el);
        if (["variantOf", "titleRef", "parent", "causedBy", "closedBy", "terminatedBy", "leadsTo", "incursion"].includes(el.dataset.path)) v = v || null;
        mutate(() => {
          setAt(o, el.dataset.path, v);
          if (sel.type === "universe" && el.dataset.path === "kind") {
            if (v === "branch" && !o.parent) o.parent = doc.universes.find((x) => x.id !== o.id)?.id || null;
            if (v !== "branch") o.parent = null;
            if (v === "branch" && o.divergeYear == null) o.divergeYear = o.startYear ?? 2000;
          }
        }, null, { form: !!el.dataset.rerender });
      }
    });
    form.addEventListener("keydown", (e) => {
      const inp = e.target.closest("[data-chip-input]");
      if (!inp) return;
      if (e.key === "Enter" || e.key === ",") {
        e.preventDefault();
        addChip(inp);
      } else if (e.key === "Backspace" && !inp.value) {
        const o = objOf(sel);
        const cur = getAt(o, inp.dataset.chipInput) || [];
        if (cur.length) mutate(() => setAt(o, inp.dataset.chipInput, cur.slice(0, -1)));
      }
    });
    form.addEventListener("input", (e) => {
      const inp = e.target.closest("[data-chip-input]");
      if (!inp || e.inputType === "insertText" || e.inputType === "deleteContentBackward") return;
      // picked from the suggestion list
      const opts = dlCache.get(inp.getAttribute("list")) || [];
      if (opts.some(([v]) => v === inp.value)) addChip(inp);
    });
    form.addEventListener("click", (e) => {
      const b = e.target.closest("[data-act]");
      if (!b || b.tagName === "INPUT") return;
      const o = objOf(sel);
      const a = b.dataset.act;
      if (a === "dup") duplicate(sel);
      else if (a === "del") remove(sel);
      else if (a === "move") moveTo(sel);
      else if (a === "variant") createVariant(o.id);
      else if (a === "goto") select({ type: b.dataset.type, id: b.dataset.id });
      else if (a === "goto-ref") {
        const k = b.dataset.kind;
        const id = b.dataset.ref;
        if (k === "char" && ix.c.has(id)) select({ type: "character", id });
        else if (ix.e.has(id)) select({ type: "event", id });
      } else if (a === "chip-rm") {
        const cur = getAt(o, b.dataset.path) || [];
        const i = Number(b.dataset.i);
        mutate(() => setAt(o, b.dataset.path, cur.filter((_, j) => j !== i)));
      } else if (a === "list-add") {
        const cur = getAt(o, b.dataset.list) || [];
        mutate(() => setAt(o, b.dataset.list, [...cur, ""]));
        requestAnimationFrame(() => {
          const els = form.querySelectorAll(`[data-path^="${CSS.escape(b.dataset.list)}."]`);
          els[els.length - 1]?.focus();
        });
      } else if (a === "list-rm") {
        const cur = getAt(o, b.dataset.list) || [];
        const i = Number(b.dataset.i);
        mutate(() => setAt(o, b.dataset.list, cur.filter((_, j) => j !== i)));
      } else if (a === "new") {
        const uid = b.dataset.uid;
        const w = b.dataset.what;
        if (w === "title") createTitle(uid, "film");
        else if (w === "series") createTitle(uid, "series");
        else if (w === "character") createCharacter(uid);
        else if (w === "event") createEvent(uid, null, b.dataset.title || null);
        else if (w === "branch") createUniverse("branch", uid);
      } else if (a === "failby-add") {
        const cid = $("failByPick").value;
        mutate(() => {
          o.failBy = o.failBy || {};
          o.failBy[cid] = { title: "", desc: "", kills: [], sets: [] };
        });
      } else if (a === "failby-rm") {
        mutate(() => {
          delete o.failBy[b.dataset.char];
          if (!Object.keys(o.failBy).length) delete o.failBy;
        });
      } else if (a === "hook-add") {
        mutate(() => {
          o.hooks = o.hooks || [];
          o.hooks.push({ archetype: Object.keys(doc.archetypes)[0], when: "always", title: "", desc: "", kills: [], sets: [] });
        });
      } else if (a === "hook-rm") {
        mutate(() => {
          o.hooks.splice(Number(b.dataset.i), 1);
          if (!o.hooks.length) delete o.hooks;
        });
      } else if (a === "src-add") mutate(() => doc.meta.sources.push({ label: "", url: "" }));
      else if (a === "src-rm") mutate(() => doc.meta.sources.splice(Number(b.dataset.i), 1));
      else if (a === "arch-add") addArchetype();
      else if (a === "arch-rm") removeArchetype(b.dataset.key);
      else if (a === "flag-add") addFlagLabel();
      else if (a === "flag-rm") mutate(() => delete doc.flagLabels[b.dataset.key]);
    });

    const strip = $("strip");
    strip.addEventListener("click", (e) => {
      const g = e.target.closest(".ev");
      if (g) select({ type: "event", id: g.dataset.ev });
    });
    strip.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const uid = strip._uid;
      const g = e.target.closest(".ev");
      if (g) {
        const m = menuFor(document.querySelector(`#tree .node[data-type="event"][data-id="${CSS.escape(g.dataset.ev)}"]`) || fakeNode("event", g.dataset.ev));
        if (m) showMenu(m[0], m[1], e.clientX, e.clientY);
        return;
      }
      const y = stripYearAt(e.clientX);
      showMenu(`${uniName(uid)} · ${fmtYear(y)}`, [
        { label: `＋ New event in ${fmtYear(y)}`, act: () => createEvent(uid, y) },
        { label: `＋ New movie set in ${fmtYear(y)}`, act: () => createTitle(uid, "film", y) },
        { label: `＋ New series set in ${fmtYear(y)}`, act: () => createTitle(uid, "series", y) },
        { label: `⑂ New branch splitting off in ${fmtYear(y)}`, act: () => createUniverse("branch", uid, y) }
      ], e.clientX, e.clientY);
    });

    $("issues").addEventListener("click", (e) => {
      const it = e.target.closest("[data-issue]");
      if (!it) return;
      const i = issues[Number(it.dataset.issue)];
      if (i && i.ref && objOf(i.ref)) select(i.ref);
    });

    document.addEventListener("pointerdown", (e) => {
      if (!$("ctx").contains(e.target)) hideMenu();
    });
    $("modalRoot").addEventListener("pointerdown", (e) => {
      if (e.target === $("modalRoot")) closeModal();
    });
    window.addEventListener("resize", () => {
      hideMenu();
      renderStrip();
    });
    window.addEventListener("blur", hideMenu);
    window.addEventListener("beforeunload", (e) => {
      if (isDirty()) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
    document.addEventListener("keydown", (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape") {
        if ($("modalRoot").classList.contains("open")) return closeModal();
        return hideMenu();
      }
      if ($("modalRoot").classList.contains("open")) return;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      } else if (mod && !typing && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        doUndo();
      } else if (mod && !typing && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
        e.preventDefault();
        doRedo();
      } else if (!typing && e.key === "Delete" && sel && sel.type !== "settings") {
        e.preventDefault();
        remove(sel);
      } else if (!typing && e.key === "F2" && sel && sel.type !== "settings") {
        e.preventDefault();
        focusName();
      } else if (!typing && e.key === "ContextMenu") {
        const n = document.querySelector("#tree .node.sel");
        if (n) {
          e.preventDefault();
          const r = n.getBoundingClientRect();
          const m = menuFor(n);
          if (m) showMenu(m[0], m[1], r.left + 30, r.bottom);
        }
      }
    });
  }

  function fakeNode(type, id) {
    return { dataset: { key: type[0] + ":" + id, type, id } };
  }

  function changeId(el) {
    const type = el.dataset.idField;
    const o = objOf(sel);
    const from = o.id;
    const to = D.slug(el.value);
    if (!to || to === from) {
      el.value = from;
      return;
    }
    const taken = [...doc.universes, ...doc.titles, ...doc.characters, ...doc.events].some((x) => x.id === to);
    if (taken) {
      el.value = from;
      return toast(`The id “${to}” is already used.`, "error");
    }
    mutate(() => {
      o.id = to;
      renameId(type, from, to);
      if (type === "universe") {
        for (const k of [...open]) if (k.includes(from)) open.add(k.replace(from, to));
      }
      sel = { type: sel.type, id: to };
    });
    toast(`Renamed id ${from} → ${to} everywhere.`, "good");
  }

  async function addArchetype() {
    const r = await formModal("NEW ARCHETYPE", "A kind of character. Butterfly hooks fire for visitors of a given archetype.", [
      { k: "key", label: "Key (letters only)", value: "" },
      { k: "label", label: "Label", value: "" },
      { k: "glyph", label: "Glyph (one symbol)", value: "◇" },
      { k: "desc", label: "Description", value: "" }
    ]);
    if (!r || !r.key) return;
    const key = D.slug(r.key);
    if (doc.archetypes[key]) return toast("That archetype already exists.", "error");
    mutate(() => (doc.archetypes[key] = { label: r.label || key, glyph: r.glyph || "◇", desc: r.desc || "" }));
  }

  async function removeArchetype(key) {
    const used = doc.characters.filter((c) => c.archetype === key).length + doc.events.reduce((n, e) => n + (e.hooks || []).filter((h) => h.archetype === key).length, 0);
    if (Object.keys(doc.archetypes).length <= 1) return toast("You need at least one archetype.", "error");
    if (!(await confirmBox("Delete archetype", `${used ? `${used} character(s) or hook(s) use “${key}”. Characters switch to the first archetype, and its hooks are removed. ` : ""}Delete it?`, "Delete"))) return;
    mutate(() => {
      delete doc.archetypes[key];
      const first = Object.keys(doc.archetypes)[0];
      for (const c of doc.characters) if (c.archetype === key) c.archetype = first;
      for (const e of doc.events) if (e.hooks) {
        e.hooks = e.hooks.filter((h) => h.archetype !== key);
        if (!e.hooks.length) delete e.hooks;
      }
    });
  }

  async function addFlagLabel() {
    const r = await formModal("NEW FLAG LABEL", "", [{ k: "key", label: "Flag id", value: "" }, { k: "text", label: "Readable text", value: "" }]);
    if (!r || !r.key) return;
    mutate(() => (doc.flagLabels[r.key.replace(/\s+/g, "_")] = r.text || r.key));
  }

  // ------------------------------------------------------------ utils
  function toast(msg, kind = "") {
    const el = document.createElement("div");
    el.className = "toast" + (kind ? " " + kind : "");
    el.textContent = msg;
    const box = $("toasts");
    box.appendChild(el);
    while (box.children.length > 3) box.firstElementChild.remove();
    setTimeout(() => el.remove(), kind === "error" ? 6500 : 4200);
  }

  function cap(s) {
    s = String(s || "");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function esc(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  window.STUDIO = { get doc() { return doc; }, select, serialize, get issues() { return issues; } };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
