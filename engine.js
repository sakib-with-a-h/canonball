/* CANONBALL — Continuum engine (pure logic, no DOM).
 *
 * The rules:
 *  1. Branching. You can't rewrite your own past. Any change made in the past creates a NEW
 *     timeline that splits off at that year. The timeline you came from carries on untouched.
 *  2. No grandfather paradox. If you stop your own ancestor, the branch simply never produces
 *     you. You still exist, as a displaced variant from another timeline.
 *  3. Variants. A traveller sent back coexists with their younger self in the new branch.
 *     Travel is a round trip: they return to the moment they left, so the source timeline
 *     doesn't change. They leave a living variant behind in the branch.
 *  4. Closing a branch. Undo every change a branch made ("return what was taken") and it is
 *     identical to its parent again, so it collapses back into it.
 *  5. Nexus events. The TVA watches every strand. A branch whose divergence from its universe's
 *     canon crosses the red line is a Nexus event. If the TVA is active it prunes the branch,
 *     along with every branch that grew from it, unless it has been anchored.
 *
 * A "world" is one universe as the engine sees it (built by CB.data.index().worldOf):
 *   { startYear, nowYear, archetypes, flagLabels, characters[], events[] }
 * Years can be anything (5000 BC is -5000). Only years where something happens are visited.
 */
(function () {
  "use strict";
  const CB = (window.CB = window.CB || {});

  function flagLabel(world, flag) {
    const ev = world.events.find((e) => e.id === flag);
    if (ev) return `“${ev.title}”`;
    return world.flagLabels[flag] || flag;
  }

  function charDef(world, customChars, id, inlineDef) {
    return world.characters.find((c) => c.id === id) || customChars.find((c) => c.id === id) || (inlineDef ? { ...inlineDef, id } : null);
  }

  function nameOf(world, customChars, id, inlineDef) {
    return charDef(world, customChars, id, inlineDef)?.name || id;
  }

  function joinNames(names) {
    if (names.length <= 1) return names.join("");
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  /**
   * Simulate a whole history from startYear to nowYear with the given interventions.
   * interventions: [{ id, type: "remove"|"insert"|"travel", charId, year, def?, departYear?, fromTimeline? }]
   */
  function simulate(world, interventions, customChars) {
    customChars = customChars || [];
    const instances = [];
    let iidSeq = 0;
    const natives = new Map();
    for (const c of world.characters) {
      const inst = { iid: "n" + iidSeq++, charId: c.id, kind: "native", start: null, end: null, fate: "unborn", cause: null };
      instances.push(inst);
      natives.set(c.id, inst);
    }
    const flags = new Set();
    const events = new Map();
    const notes = []; // intervention outcomes
    const pendingErase = new Map();
    const ivs = [...interventions].sort((a, b) => a.year - b.year);
    const evs = [...world.events].sort((a, b) => a.year - b.year);
    const bornBeforeStart = (c) => c.born == null || c.born < world.startYear;
    const years = new Set([world.startYear]);
    for (const c of world.characters) if (!bornBeforeStart(c) && c.born <= world.nowYear) years.add(c.born);
    for (const iv of ivs) if (iv.year >= world.startYear && iv.year <= world.nowYear) years.add(iv.year);
    for (const ev of evs) if (ev.year >= world.startYear && ev.year <= world.nowYear) years.add(ev.year);
    const timeline = [...years].sort((a, b) => a - b);
    while (evs.length && evs[0].year < world.startYear) evs.shift();
    let ivIdx = 0;
    let evIdx = 0;

    const aliveAt = (inst, y) => inst.start != null && inst.start <= y && (inst.end == null || inst.end > y);
    const anyAlive = (charId, y) => instances.some((i) => i.charId === charId && aliveAt(i, y));
    const fateText = (charId, y) => {
      const n = natives.get(charId);
      const nm = nameOf(world, customChars, charId);
      if (!n) return `${nm} was not there`;
      if (n.fate === "erased") return `${nm} had been taken out of time in ${n.end}`;
      if (n.fate === "dead") return `${nm} had died in ${n.end}${n.cause?.eventTitle ? ` (${n.cause.eventTitle})` : ""}`;
      if (n.fate === "never") return `${nm} was never born`;
      if (n.start == null || n.start > y) return `${nm} wasn't born yet`;
      return `${nm} was not there`;
    };

    for (const y of timeline) {
      // 1. births
      for (const c of world.characters) {
        const inst = natives.get(c.id);
        if (inst.fate !== "unborn") continue;
        if (!(c.born === y || (y === world.startYear && bornBeforeStart(c)))) continue;
        if (pendingErase.has(c.id)) {
          inst.fate = "never";
          inst.cause = { type: "erased", intervention: pendingErase.get(c.id), text: `erased from history before birth (${pendingErase.get(c.id).year})` };
          continue;
        }
        const missingParent = (c.parents || []).find((p) => !bornBeforeStart(c) && natives.has(p) && !aliveAt(natives.get(p), y));
        if (missingParent) {
          inst.fate = "never";
          inst.cause = { type: "parent", parent: missingParent, text: `never born: ${fateText(missingParent, y)} when ${c.name} was due` };
          continue;
        }
        inst.start = bornBeforeStart(c) ? world.startYear : y;
        inst.fate = "alive";
      }

      // 2. interventions this year (they happen before the year's events)
      while (ivIdx < ivs.length && ivs[ivIdx].year <= y) {
        const iv = ivs[ivIdx++];
        if (iv.year < y) continue;
        if (iv.type === "remove") {
          const target = natives.get(iv.charId) && aliveAt(natives.get(iv.charId), y)
            ? natives.get(iv.charId)
            : instances.find((i) => i.charId === iv.charId && aliveAt(i, y));
          if (target) {
            target.end = y;
            target.fate = "erased";
            target.cause = { type: "erased", intervention: iv, text: `taken out of time in ${y}` };
            notes.push({ iv, ok: true, text: `${nameOf(world, customChars, iv.charId, iv.def)} is taken out of time in ${y}.` });
          } else if (natives.get(iv.charId)?.fate === "unborn") {
            pendingErase.set(iv.charId, iv);
            notes.push({ iv, ok: true, text: `${nameOf(world, customChars, iv.charId)} is erased before they are ever born.` });
          } else {
            notes.push({ iv, ok: false, text: `${nameOf(world, customChars, iv.charId, iv.def)} isn't alive in ${y} on this timeline, so there is nobody to remove.` });
          }
        } else {
          const def = charDef(world, customChars, iv.charId, iv.def);
          const isRoster = world.characters.some((c) => c.id === iv.charId);
          const inst = {
            iid: "o" + iidSeq++,
            charId: iv.charId,
            kind: isRoster ? "variant" : "outsider",
            start: y,
            end: null,
            fate: "alive",
            cause: { type: "arrived", intervention: iv },
            departYear: iv.departYear ?? null,
            def: iv.def || null
          };
          instances.push(inst);
          const coexist = isRoster && natives.get(iv.charId) && aliveAt(natives.get(iv.charId), y);
          notes.push({
            iv,
            ok: true,
            text: `${def ? def.name : iv.charId} arrives in ${y}${iv.type === "travel" ? ` from ${iv.departYear}` : ""}` +
              (coexist ? " and now exists alongside their younger self (a variant)." : ".")
          });
        }
      }

      // 3. events this year
      while (evIdx < evs.length && evs[evIdx].year === y) {
        const ev = evs[evIdx++];
        const needs = ev.needs || [];
        const missingNeed = needs.find((g) => (Array.isArray(g) ? !g.some((f) => flags.has(f)) : !flags.has(g)));
        const blocked = (ev.blockedBy || []).find((f) => flags.has(f));
        let r;
        if (missingNeed || blocked) {
          let reason;
          if (blocked) reason = `${flagLabel(world, blocked)} made it unnecessary`;
          else if (Array.isArray(missingNeed)) reason = `it needed ${missingNeed.map((f) => flagLabel(world, f)).join(" or ")}, and none of those happened here`;
          else reason = `it depended on ${flagLabel(world, missingNeed)}, which didn't happen here`;
          r = { status: "absent", title: ev.title, desc: ev.desc, reason, kills: [] };
        } else {
          const castMissing = (ev.cast || []).filter((c) => !anyAlive(c, y));
          const canonOk = castMissing.length === 0;
          const outsiders = instances.filter((i) => i.kind !== "native" && aliveAt(i, y));
          let hooked = null;
          for (const h of ev.hooks || []) {
            if ((h.when || "always") === "fail" && canonOk) continue;
            const agent = outsiders.find((o) => charDef(world, customChars, o.charId, o.def)?.archetype === h.archetype);
            if (agent) {
              hooked = { h, agent };
              break;
            }
          }
          if (hooked) {
            const a = hooked.agent;
            const aDef = charDef(world, customChars, a.charId, a.def);
            const arch = world.archetypes[aDef.archetype]?.label || aDef.archetype;
            const who = a.kind === "variant" ? `a variant of ${aDef.name} from ${a.departYear ?? "the future"}` : `${aDef.name}, who arrived from outside time in ${a.start}`;
            r = {
              status: "altered",
              title: hooked.h.title,
              desc: hooked.h.desc,
              reason: `${who} (${arch}) stepped in`,
              agent: a.iid,
              kills: hooked.h.kills || [],
              sets: hooked.h.sets || []
            };
          } else if (canonOk) {
            r = { status: "canon", title: ev.title, desc: ev.desc, reason: "played out as in canon", kills: ev.kills || [], sets: [ev.id, ...(ev.sets || [])] };
          } else {
            const f = (ev.failBy && ev.failBy[castMissing.find((c) => ev.failBy[c])]) || ev.fail || {};
            r = {
              status: "failed",
              title: f.title || `${ev.title} never comes together`,
              desc: f.desc || "A key person was missing.",
              reason: castMissing.map((c) => fateText(c, y)).join("; "),
              missing: castMissing,
              kills: f.kills || [],
              sets: f.sets || []
            };
          }
          for (const k of r.kills) {
            const inst = natives.get(k);
            if (inst && aliveAt(inst, y)) {
              inst.end = y;
              inst.fate = "dead";
              inst.cause = { type: "event", eventId: ev.id, eventTitle: r.title, text: `dies in ${y} — ${r.title}` };
            }
          }
          for (const f of r.sets || []) flags.add(f);
        }
        r.year = y;
        r.id = ev.id;
        events.set(ev.id, r);
      }
    }

    for (const i of instances) if (i.fate === "unborn") i.fate = "never";
    return { events, instances, natives, flags, notes };
  }

  function nativeFate(sim, charId) {
    const n = sim.natives.get(charId);
    if (!n) return { fate: "none", text: "not part of this world" };
    if (n.fate === "alive") return { fate: "alive", text: "alive at the present day", year: null };
    if (n.fate === "dead") return { fate: "dead", year: n.end, text: n.cause?.text || `dies in ${n.end}` };
    if (n.fate === "erased") return { fate: "erased", year: n.end, text: `taken out of time in ${n.end}` };
    return { fate: "never", text: n.cause?.text || "never born" };
  }

  function sameFate(a, b) {
    return a.fate === b.fate && (a.year ?? null) === (b.year ?? null);
  }

  /** Compare two simulations. Returns plain-English changes + a severity score. */
  function diff(world, base, other, customChars) {
    const eventChanges = [];
    for (const ev of world.events) {
      const a = base.events.get(ev.id);
      const b = other.events.get(ev.id);
      if (!a || !b) continue;
      if (a.status === b.status && a.title === b.title) continue;
      const aHappened = a.status !== "absent";
      const bHappened = b.status !== "absent";
      let text;
      if (aHappened && !bHappened) text = `“${a.title}” (${ev.year}) never happens: ${b.reason}.`;
      else if (!aHappened && bHappened) text = `New event: “${b.title}” (${ev.year}). ${b.desc}`;
      else if (b.status === "failed") text = `“${ev.title}” (${ev.year}) goes wrong. ${b.title}: ${b.reason}. ${b.desc}`;
      else if (b.status === "altered") text = `“${ev.title}” (${ev.year}) changes. ${b.title}: ${b.reason}. ${b.desc}`;
      else text = `“${b.title}” (${ev.year}) plays out as in canon again.`;
      eventChanges.push({ id: ev.id, year: ev.year, from: a, to: b, text, kind: !bHappened ? "absent" : b.status === "canon" ? "restored" : !aHappened ? "new" : b.status });
    }
    const charChanges = [];
    for (const c of world.characters) {
      const a = nativeFate(base, c.id);
      const b = nativeFate(other, c.id);
      if (sameFate(a, b)) continue;
      charChanges.push({ id: c.id, from: a, to: b, text: `${c.name}: ${describeFate(a)} → ${describeFate(b)}.` });
    }
    const variants = other.instances.filter((i) => i.kind !== "native");
    const severity = eventChanges.length + charChanges.length;
    return { eventChanges, charChanges, variants, severity };
  }

  function describeFate(f) {
    if (f.fate === "alive") return "alive today";
    if (f.fate === "dead") return `dies in ${f.year}`;
    if (f.fate === "erased") return `taken out of time in ${f.year}`;
    return "never born";
  }

  /** Interval [start, end) a character's instances are alive, for drawing lifelines. */
  function lifelines(sim, charId, nowYear) {
    return sim.instances
      .filter((i) => i.charId === charId && i.start != null)
      .map((i) => ({ start: i.start, end: i.end ?? nowYear, kind: i.kind, fate: i.fate }));
  }

  /** Latest year a character can depart from on a timeline (alive at that moment). */
  function departureYear(sim, charId, nowYear) {
    const n = sim.natives.get(charId);
    if (!n || n.start == null) return null;
    if (n.end == null) return nowYear;
    return n.end; // "moments before" their death / erasure
  }

  function isAliveAt(sim, charId, y) {
    return sim.instances.some((i) => i.charId === charId && i.start != null && i.start <= y && (i.end == null || i.end > y));
  }

  CB.engine = { simulate, diff, nativeFate, describeFate, lifelines, departureYear, isAliveAt, flagLabel, joinNames };
})();
