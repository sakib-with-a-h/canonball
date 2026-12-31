/* CANONBALL — shared data layer (used by the site and by the Data Studio).
 * The multiverse lives in data/multiverse.json. Nothing about the universes, titles,
 * characters or events is baked into the site: it is all read from that file.
 */
(function () {
  "use strict";
  const CB = (window.CB = window.CB || {});

  const FORMAT = "canonball-multiverse";
  const KINDS = ["sacred", "branch", "reality"];
  const TITLE_KINDS = ["film", "series", "animated", "special"];
  const ROLES = ["hero", "villain", "ally", "neutral"];
  const HEX = /^#[0-9a-f]{6}$/i;

  const str = (v, max = 4000) => (v == null ? "" : String(v)).slice(0, max);
  /** Optional artwork: an https:// link or a path inside the repo's images/ folder. Nothing else (no data:, no javascript:). */
  const img = (v) => {
    const s = str(v, 600).trim();
    return /^https:\/\/[^\s"'<>]+$/i.test(s) || /^images\/[\w\-./]+\.(png|jpe?g|webp|svg|gif|avif)$/i.test(s) ? s : "";
  };
  const numf = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
  const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));
  const arr = (v) => (Array.isArray(v) ? v : []);
  const ids = (v) => arr(v).filter((x) => typeof x === "string" && x);
  const needList = (v) =>
    arr(v)
      .map((n) => (Array.isArray(n) ? n.filter((x) => typeof x === "string" && x) : typeof n === "string" ? n : null))
      .filter((n) => n && (typeof n === "string" || n.length));

  function outcome(o) {
    if (!o || typeof o !== "object") return null;
    return { title: str(o.title, 200), desc: str(o.desc, 2000), kills: ids(o.kills), sets: ids(o.sets) };
  }

  /** Fill in defaults and coerce types, so the rest of the code can trust the shape. */
  function normalize(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    const doc = {
      format: FORMAT,
      version: 1,
      meta: {
        title: str(raw.meta?.title || "Untitled Multiverse", 200),
        subtitle: str(raw.meta?.subtitle, 300),
        updated: str(raw.meta?.updated, 40),
        disclaimer: str(raw.meta?.disclaimer, 2000),
        // a site-wide warning banner (e.g. the multiverse collapsing); delete meta.alert to turn it off
        alert: raw.meta?.alert && typeof raw.meta.alert === "object" && raw.meta.alert.title
          ? { title: str(raw.meta.alert.title, 200), text: str(raw.meta.alert.text, 1000), detail: str(raw.meta.alert.detail, 3000), until: typeof raw.meta.alert.until === "string" ? raw.meta.alert.until : null }
          : null,
        notes: str(raw.meta?.notes, 2000),
        sources: arr(raw.meta?.sources).filter((s) => s && s.label).map((s) => ({ label: str(s.label, 300), url: str(s.url, 1000) }))
      },
      archetypes: {},
      flagLabels: {},
      universes: [],
      titles: [],
      characters: [],
      events: [],
      artifacts: [],
      returns: []
    };
    const arch = raw.archetypes && typeof raw.archetypes === "object" ? raw.archetypes : {};
    for (const [k, a] of Object.entries(arch)) {
      if (!k || !a) continue;
      doc.archetypes[k] = { label: str(a.label || k, 60), glyph: str(a.glyph || "•", 4), desc: str(a.desc, 400) };
    }
    if (!Object.keys(doc.archetypes).length) doc.archetypes.hero = { label: "Hero", glyph: "★", desc: "A hero." };
    if (raw.flagLabels && typeof raw.flagLabels === "object") {
      for (const [k, v] of Object.entries(raw.flagLabels)) if (k) doc.flagLabels[k] = str(v, 300);
    }
    for (const u of arr(raw.universes)) {
      if (!u || typeof u.id !== "string" || !u.id) continue;
      doc.universes.push({
        id: u.id,
        name: str(u.name || u.id, 200),
        designation: str(u.designation, 120),
        franchise: str(u.franchise, 200),
        group: str(u.group, 60),
        studio: str(u.studio, 200),
        kind: KINDS.includes(u.kind) ? u.kind : "reality",
        parent: typeof u.parent === "string" && u.parent ? u.parent : null,
        divergeYear: num(u.divergeYear),
        causedBy: typeof u.causedBy === "string" && u.causedBy ? u.causedBy : null,
        closedBy: typeof u.closedBy === "string" && u.closedBy ? u.closedBy : null,
        terminatedBy: typeof u.terminatedBy === "string" && u.terminatedBy ? u.terminatedBy : null,
        replaces: ids(u.replaces),
        color: HEX.test(u.color) ? u.color : "#ffb347",
        startYear: num(u.startYear),
        nowYear: num(u.nowYear),
        summary: str(u.summary),
        canon: str(u.canon, 2000),
        plotHoles: arr(u.plotHoles).map((h) => str(h, 2000)).filter(Boolean)
      });
    }
    for (const t of arr(raw.titles)) {
      if (!t || typeof t.id !== "string" || !t.id) continue;
      doc.titles.push({
        id: t.id,
        universe: str(t.universe, 200),
        name: str(t.name || t.id, 200),
        kind: TITLE_KINDS.includes(t.kind) ? t.kind : "film",
        released: str(t.released, 40),
        setYear: str(t.setYear, 200),
        storyYear: numf(t.storyYear),
        phase: str(t.phase, 40),
        saga: str(t.saga, 60),
        creators: str(t.creators, 300),
        heroes: ids(t.heroes),
        villains: ids(t.villains),
        plot: str(t.plot),
        plotHoles: arr(t.plotHoles).map((h) => str(h, 2000)).filter(Boolean),
        canon: str(t.canon, 1000),
        badge: str(t.badge, 8),
        image: img(t.image),
        imageCredit: str(t.imageCredit, 300)
      });
    }
    for (const c of arr(raw.characters)) {
      if (!c || typeof c.id !== "string" || !c.id) continue;
      doc.characters.push({
        id: c.id,
        universe: str(c.universe, 200),
        name: str(c.name || c.id, 120),
        alias: str(c.alias, 120),
        born: num(c.born),
        bornApprox: !!c.bornApprox,
        archetype: doc.archetypes[c.archetype] ? c.archetype : Object.keys(doc.archetypes)[0],
        role: ROLES.includes(c.role) ? c.role : "hero",
        color: HEX.test(c.color) ? c.color : "#ffcf99",
        bio: str(c.bio, 2000),
        parents: ids(c.parents),
        variantOf: typeof c.variantOf === "string" && c.variantOf ? c.variantOf : null,
        playedBy: str(c.playedBy, 200),
        image: img(c.image),
        imageCredit: str(c.imageCredit, 300)
      });
    }
    for (const e of arr(raw.events)) {
      if (!e || typeof e.id !== "string" || !e.id) continue;
      const ev = {
        id: e.id,
        universe: str(e.universe, 200),
        year: num(e.year) ?? 0,
        yearApprox: !!e.yearApprox,
        outsideTime: !!e.outsideTime,
        title: str(e.title || e.id, 200),
        desc: str(e.desc),
        titleRef: typeof e.titleRef === "string" && e.titleRef ? e.titleRef : null,
        cast: ids(e.cast),
        needs: needList(e.needs),
        blockedBy: ids(e.blockedBy),
        kills: ids(e.kills),
        sets: ids(e.sets)
      };
      if (typeof e.leadsTo === "string" && e.leadsTo) ev.leadsTo = e.leadsTo;
      if (typeof e.incursion === "string" && e.incursion) ev.incursion = e.incursion;
      const f = outcome(e.fail);
      if (f && (f.title || f.desc || f.kills.length || f.sets.length)) ev.fail = f;
      if (e.failBy && typeof e.failBy === "object") {
        const fb = {};
        for (const [k, v] of Object.entries(e.failBy)) {
          const o = outcome(v);
          if (k && o) fb[k] = o;
        }
        if (Object.keys(fb).length) ev.failBy = fb;
      }
      const hooks = arr(e.hooks)
        .filter((h) => h && h.archetype)
        .map((h) => ({ archetype: String(h.archetype), when: h.when === "fail" ? "fail" : "always", title: str(h.title, 200), desc: str(h.desc, 2000), kills: ids(h.kills), sets: ids(h.sets) }));
      if (hooks.length) ev.hooks = hooks;
      doc.events.push(ev);
    }
    // returns: characters who came back after dying (variants, rebuilds, the Blip, fakes)
    for (const r of arr(raw.returns)) {
      if (!r || typeof r.character !== "string" || !r.character) continue;
      doc.returns.push({
        character: r.character,
        year: num(r.year) ?? 0,
        kind: ["variant", "rebuilt", "regrew", "revived", "afterlife", "ghost", "fake", "past", "blip"].includes(r.kind) ? r.kind : "revived",
        how: str(r.how, 1000),
        universe: str(r.universe, 200),
        titleRef: typeof r.titleRef === "string" && r.titleRef ? r.titleRef : null,
        event: typeof r.event === "string" && r.event ? r.event : null
      });
    }
    // artifacts: things whose whereabouts we track across time (the Infinity Stones, and anything else)
    for (const a of arr(raw.artifacts)) {
      if (!a || typeof a.id !== "string" || !a.id) continue;
      doc.artifacts.push({
        id: a.id,
        name: str(a.name || a.id, 200),
        alias: str(a.alias, 200),
        kind: str(a.kind, 80),
        color: HEX.test(a.color) ? a.color : "#ffb347",
        desc: str(a.desc, 2000),
        path: arr(a.path)
          .filter((p) => p && typeof p === "object")
          .map((p) => ({
            universe: str(p.universe, 200),
            year: num(p.year) ?? 0,
            yearApprox: !!p.yearApprox,
            who: str(p.who, 400),
            place: str(p.place, 200),
            holder: typeof p.holder === "string" && p.holder ? p.holder : null,
            titleRef: typeof p.titleRef === "string" && p.titleRef ? p.titleRef : null,
            event: typeof p.event === "string" && p.event ? p.event : null,
            status: ["destroyed", "borrowed", "branch"].includes(p.status) ? p.status : "held"
          }))
      });
    }
    return doc;
  }

  /** Index + derived engine worlds. Rebuild whenever the document changes. */
  function index(doc) {
    const u = new Map(doc.universes.map((x) => [x.id, x]));
    const t = new Map(doc.titles.map((x) => [x.id, x]));
    const c = new Map(doc.characters.map((x) => [x.id, x]));
    const e = new Map(doc.events.map((x) => [x.id, x]));
    const worlds = new Map();

    function lineage(uid) {
      const out = [];
      const seen = new Set();
      let cur = u.get(uid);
      while (cur && !seen.has(cur.id)) {
        out.push(cur);
        seen.add(cur.id);
        cur = cur.kind === "branch" && cur.parent ? u.get(cur.parent) : null;
      }
      return out;
    }
    const root = (uid) => {
      const l = lineage(uid);
      return l[l.length - 1] || null;
    };
    const isBranch = (x) => x && x.kind === "branch" && x.parent && u.has(x.parent) && lineage(x.id).length > 1 && !lineage(x.id).slice(1).some((p) => p.id === x.id);

    function range(uid) {
      const l = lineage(uid);
      const r = l[l.length - 1];
      let start = r && r.startYear != null ? r.startYear : null;
      let now = null;
      for (const a of l) if (a.nowYear != null) { now = a.nowYear; break; }
      const evs = doc.events.filter((x) => l.some((a) => a.id === x.universe)).map((x) => x.year);
      if (start == null) start = evs.length ? Math.min(...evs) - 5 : 2000;
      if (now == null) now = evs.length ? Math.max(...evs) + 2 : start + 30;
      if (now < start) now = start;
      return { start, now };
    }

    /** Events a universe experiences: its parent's history up to the divergence, then its own. */
    function eventsOf(uid, guard = new Set()) {
      const x = u.get(uid);
      if (!x || guard.has(uid)) return [];
      guard.add(uid);
      const own = doc.events.filter((ev) => ev.universe === uid);
      if (!isBranch(x)) return own;
      const div = x.divergeYear ?? -Infinity;
      const inherited = eventsOf(x.parent, guard).filter((ev) => ev.year < div || (ev.year === div && !x.replaces.includes(ev.id)));
      return [...inherited, ...own];
    }

    function worldOf(uid) {
      if (worlds.has(uid)) return worlds.get(uid);
      const x = u.get(uid);
      if (!x) return null;
      const l = lineage(uid).map((a) => a.id);
      const { start, now } = range(uid);
      const order = new Map(doc.events.map((ev, i) => [ev.id, i]));
      const events = eventsOf(uid)
        .filter((ev) => ev.year >= start && ev.year <= now)
        .sort((a, b) => a.year - b.year || order.get(a.id) - order.get(b.id));
      const characters = doc.characters.filter((ch) => l.includes(ch.universe));
      const w = {
        id: uid,
        title: x.name,
        startYear: start,
        nowYear: now,
        archetypes: doc.archetypes,
        flagLabels: doc.flagLabels,
        characters,
        events,
        own: new Set(events.filter((ev) => ev.universe === uid).map((ev) => ev.id))
      };
      worlds.set(uid, w);
      return w;
    }

    const childrenOf = (uid) => doc.universes.filter((x) => x.parent === uid && isBranch(x));
    const roots = () => doc.universes.filter((x) => !isBranch(x));
    return { doc, u, t, c, e, lineage, root, isBranch, range, worldOf, childrenOf, roots };
  }

  /** Every problem worth telling an editor about. level: error (breaks things) | warn (probably wrong). */
  function validate(doc) {
    const out = [];
    const X = index(doc);
    const err = (msg, ref) => out.push({ level: "error", msg, ref });
    const warn = (msg, ref) => out.push({ level: "warn", msg, ref });
    const seen = new Map();
    for (const [type, list] of [["universe", doc.universes], ["title", doc.titles], ["character", doc.characters], ["event", doc.events]]) {
      for (const x of list) {
        if (seen.has(x.id)) err(`Duplicate id “${x.id}” (${type} and ${seen.get(x.id)}).`, { type, id: x.id });
        else seen.set(x.id, type);
      }
    }
    for (const [type, list] of [["title", doc.titles], ["character", doc.characters]]) {
      for (const x of list) {
        if (x.image && !x.imageCredit.trim()) warn(`“${x.name}” has an image but no credit line. Say who made it, where it's from and its licence, and only use art you have the right to share.`, { type, id: x.id });
      }
    }
    if (!doc.universes.length) err("There are no universes yet. Right-click in the tree and choose “New universe”.", null);
    for (const u of doc.universes) {
      const ref = { type: "universe", id: u.id };
      if (u.kind === "branch") {
        if (!u.parent) err(`Branch “${u.name}” has no parent universe.`, ref);
        else if (!X.u.has(u.parent)) err(`Branch “${u.name}” points to a parent that doesn't exist (${u.parent}).`, ref);
        else if (X.lineage(u.id).length < 2 || X.lineage(u.parent).some((p) => p.id === u.id)) err(`Branch “${u.name}” is part of a parent loop.`, ref);
        if (u.divergeYear == null) err(`Branch “${u.name}” needs a divergence year.`, ref);
        for (const r of u.replaces) if (!X.e.has(r)) warn(`Branch “${u.name}” replaces an event that doesn't exist (${r}).`, ref);
      } else {
        if (u.startYear == null) warn(`Universe “${u.name}” has no start year. It will be guessed from its events.`, ref);
      }
      if (u.startYear != null && u.nowYear != null && u.nowYear < u.startYear) err(`Universe “${u.name}” ends (${u.nowYear}) before it starts (${u.startYear}).`, ref);
      for (const k of ["causedBy", "closedBy", "terminatedBy"]) if (u[k] && !X.e.has(u[k])) warn(`Universe “${u.name}” is ${k === "causedBy" ? "created" : k === "closedBy" ? "closed" : "destroyed"} by an event that doesn't exist (${u[k]}).`, ref);
      if (u.kind === "branch" && X.u.has(u.parent) && u.divergeYear != null) {
        const pr = X.range(u.parent);
        if (u.divergeYear < pr.start || u.divergeYear > pr.now) warn(`Branch “${u.name}” diverges in ${u.divergeYear}, outside its parent's years (${pr.start}–${pr.now}).`, ref);
      }
    }
    for (const t of doc.titles) {
      const ref = { type: "title", id: t.id };
      if (!X.u.has(t.universe)) err(`“${t.name}” belongs to a universe that doesn't exist (${t.universe || "none"}).`, ref);
      for (const id of [...t.heroes, ...t.villains]) if (!X.c.has(id)) warn(`“${t.name}” lists a character that doesn't exist (${id}).`, ref);
      if (t.released && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(t.released)) warn(`“${t.name}” has a release date that isn't YYYY, YYYY-MM or YYYY-MM-DD.`, ref);
    }
    for (const c of doc.characters) {
      const ref = { type: "character", id: c.id };
      if (!X.u.has(c.universe)) {
        err(`${c.name} belongs to a universe that doesn't exist (${c.universe || "none"}).`, ref);
        continue;
      }
      const w = X.worldOf(c.universe);
      for (const p of c.parents) {
        if (!w.characters.some((x) => x.id === p)) err(`${c.name}'s parent “${p}” isn't in the same universe line.`, ref);
        const pc = X.c.get(p);
        if (pc && pc.born != null && c.born != null && pc.born > c.born) warn(`${c.name} is born before their parent ${pc.name}.`, ref);
      }
      if (c.variantOf && !X.c.has(c.variantOf)) warn(`${c.name} is a variant of a character that doesn't exist (${c.variantOf}).`, ref);
    }
    const flags = new Set(Object.keys(doc.flagLabels));
    for (const e of doc.events) {
      flags.add(e.id);
      e.sets.forEach((f) => flags.add(f));
      e.fail?.sets.forEach((f) => flags.add(f));
      Object.values(e.failBy || {}).forEach((o) => o.sets.forEach((f) => flags.add(f)));
      (e.hooks || []).forEach((h) => h.sets.forEach((f) => flags.add(f)));
    }
    for (const r of doc.returns) {
      const where = `The return of ${r.character} (${r.year})`;
      if (!X.c.has(r.character)) warn(`${where} names a character who doesn't exist.`, null);
      if (r.titleRef && !X.t.has(r.titleRef)) warn(`${where} links to a title that doesn't exist (${r.titleRef}).`, null);
      if (r.event && !X.e.has(r.event)) warn(`${where} links to an event that doesn't exist (${r.event}).`, null);
    }
    for (const a of doc.artifacts) {
      for (const p of a.path) {
        const where = `“${a.name}” (${p.year})`;
        if (p.universe && !X.u.has(p.universe)) warn(`${where} is in a universe that doesn't exist (${p.universe}).`, null);
        if (p.titleRef && !X.t.has(p.titleRef)) warn(`${where} links to a title that doesn't exist (${p.titleRef}).`, null);
        if (p.event && !X.e.has(p.event)) warn(`${where} links to an event that doesn't exist (${p.event}).`, null);
        if (p.holder && !X.c.has(p.holder)) warn(`${where} names a holder who doesn't exist (${p.holder}).`, null);
      }
    }
    for (const e of doc.events) {
      const ref = { type: "event", id: e.id };
      if (!X.u.has(e.universe)) {
        err(`Event “${e.title}” belongs to a universe that doesn't exist (${e.universe || "none"}).`, ref);
        continue;
      }
      const w = X.worldOf(e.universe);
      const inWorld = (id) => w.characters.some((x) => x.id === id);
      for (const id of e.cast) if (!inWorld(id)) err(`Event “${e.title}” has ${X.c.get(id)?.name || id} in its cast, but they aren't in this universe's line.`, ref);
      for (const id of e.kills) if (!inWorld(id)) err(`Event “${e.title}” kills ${X.c.get(id)?.name || id}, who isn't in this universe's line.`, ref);
      for (const n of e.needs) for (const f of Array.isArray(n) ? n : [n]) if (!flags.has(f)) warn(`Event “${e.title}” needs “${f}”, which no event ever sets.`, ref);
      for (const f of e.blockedBy) if (!flags.has(f)) warn(`Event “${e.title}” is blocked by “${f}”, which no event ever sets.`, ref);
      if (e.titleRef && !X.t.has(e.titleRef)) warn(`Event “${e.title}” links to a title that doesn't exist (${e.titleRef}).`, ref);
      if (e.incursion && !X.u.has(e.incursion)) warn(`Event “${e.title}” is an incursion with a universe that doesn't exist (${e.incursion}).`, ref);
      if (e.leadsTo && !X.e.has(e.leadsTo)) warn(`Event “${e.title}” time-travels to an event that doesn't exist (${e.leadsTo}).`, ref);
      const r = X.range(e.universe);
      if (e.year < r.start || e.year > r.now) warn(`Event “${e.title}” (${e.year}) is outside its universe's years (${r.start}–${r.now}), so it won't be shown.`, ref);
      for (const h of e.hooks || []) if (!doc.archetypes[h.archetype]) err(`Event “${e.title}” has a butterfly hook for an unknown archetype (${h.archetype}).`, ref);
      for (const k of Object.keys(e.failBy || {})) if (!e.cast.includes(k)) warn(`Event “${e.title}” has a failure outcome for ${k}, who isn't in its cast.`, ref);
    }
    // Canon must play out as canon: run the engine on every universe and report events that don't happen.
    if (CB.engine && !out.some((o) => o.level === "error")) {
      for (const u of doc.universes) {
        const w = X.worldOf(u.id);
        if (!w) continue;
        let sim;
        try {
          sim = CB.engine.simulate(w, [], []);
        } catch (ex) {
          err(`The engine crashed simulating “${u.name}”: ${ex.message}`, { type: "universe", id: u.id });
          continue;
        }
        for (const ev of w.events) {
          if (!w.own.has(ev.id)) continue;
          const r = sim.events.get(ev.id);
          if (r && r.status !== "canon") warn(`In canon, “${ev.title}” doesn't play out (${r.status}): ${r.reason}. Check its cast, needs and dates.`, { type: "event", id: ev.id });
        }
      }
    }
    return out;
  }

  /** Where a title sits in story order: its storyYear if set, else the first year in its setting, else its release year. */
  function storyKey(t) {
    if (t.storyYear != null) return t.storyYear;
    const m = /(\d{1,4})\s*(BC)?/i.exec(t.setYear || "");
    if (m) return m[2] ? -Number(m[1]) : Number(m[1]);
    const r = parseInt(t.released, 10);
    return Number.isFinite(r) ? r : 9999;
  }

  function slug(s) {
    return String(s || "item")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "item";
  }

  function uniqueId(doc, base) {
    const taken = new Set([...doc.universes, ...doc.titles, ...doc.characters, ...doc.events].map((x) => x.id));
    let id = slug(base);
    if (!taken.has(id)) return id;
    for (let i = 2; i < 100000; i++) if (!taken.has(`${id}_${i}`)) return `${id}_${i}`;
    return id + "_" + Date.now();
  }

  async function fetchDoc(url = "data/multiverse.json") {
    const r = await fetch(url + (url.includes("?") ? "&" : "?") + "ts=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error(`Couldn't load ${url} (HTTP ${r.status}).`);
    let raw;
    try {
      raw = await r.json();
    } catch (_) {
      throw new Error(`${url} isn't valid JSON.`);
    }
    if (!raw || raw.format !== FORMAT) throw new Error(`${url} isn't a Canonball multiverse file (missing "format": "${FORMAT}").`);
    return normalize(raw);
  }

  CB.data = { FORMAT, KINDS, TITLE_KINDS, ROLES, normalize, index, validate, storyKey, slug, uniqueId, fetchDoc, CHANNEL: "canonball-data" };
})();
