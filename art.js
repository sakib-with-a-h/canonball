/* CANONBALL — generated artwork shared by the Explorer and the What-If simulator.
 * Every cover, crest and portrait is drawn from data (ids, names, colours), so there are
 * no official posters, logos or likenesses anywhere on the site.
 */
(function () {
  "use strict";
  const CB = (window.CB = window.CB || {});

  const KIND_LABEL = { film: "Film", series: "Series", animated: "Animated", special: "Special" };

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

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

  /** Lighten (k > 0) or darken (k < 0) a #rrggbb colour. */
  function shade(hex, k) {
    const n = parseInt(String(hex).slice(1), 16);
    if (!Number.isFinite(n)) return hex;
    const f = (v) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
    return "#" + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, "0")).join("");
  }

  function initials(name) {
    const parts = String(name).replace(/\(.*?\)/g, "").replace(/^(Dr\.|The|A|An|Old|King|Captain)\s+/i, "").split(/[\s/]+/).filter(Boolean);
    if (!parts.length) return "?";
    return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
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

  /** A dossier portrait drawn from the character's colour, archetype and role: a silhouette, never a likeness. */
  function avatarSvg(c, archetypes = {}, opts = {}) {
    const gone = !!opts.gone;
    const color = gone ? "#7a7068" : c.color || "#ffb347";
    const ini = initials(c.name);
    const arch = archetypes[c.archetype];
    const villain = c.role === "villain";
    const h = hashStr(c.id + "|" + c.name);
    const rnd = rng(h);
    const dark = "#120a05";
    const suit = shade(color, -0.25);
    const deep = shade(color, -0.6);
    const head = shade(color, -0.72);
    const bg = [];
    if (h % 2) for (let i = 0; i < 12; i++) bg.push(`<path d="M20 20 L${(20 + 22 * Math.cos((i * Math.PI) / 6)).toFixed(1)} ${(20 + 22 * Math.sin((i * Math.PI) / 6)).toFixed(1)} L${(20 + 22 * Math.cos(((i + 0.45) * Math.PI) / 6)).toFixed(1)} ${(20 + 22 * Math.sin(((i + 0.45) * Math.PI) / 6)).toFixed(1)}Z" fill="${color}" opacity=".08"/>`);
    else for (let r = 6; r < 19; r += 3.2) bg.push(`<circle cx="20" cy="17" r="${r}" fill="none" stroke="${color}" stroke-opacity=".1"/>`);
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

  /** Generated crest for a film or series: no official logos, just an original badge. Shape follows the kind. */
  function badgeSvg(t, color = "#ffb347", cls = "badge-svg") {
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
  function posterSvg(t, color = "#ffb347") {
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

  CB.art = { KIND_LABEL, esc, hashStr, rng, shade, initials, motif, avatarSvg, badgeSvg, posterSvg, artOr };
})();
