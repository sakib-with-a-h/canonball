/*
 * Canonball community panel: the FAQ (data/faq.json) and discussion threads.
 * Threads are GitHub Discussions shown through giscus, so the site stays a static page with
 * no server or database of its own. The site owner sets it up in config.js.
 */
(function () {
  "use strict";
  const CB = (window.CB = window.CB || {});
  const CFG = window.CANONBALL_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const repo = /^[\w.-]+\/[\w.-]+$/.test(CFG.repo || "") ? CFG.repo : "";
  const D = CFG.discussions || {};
  const talkReady = !!(D.repo && D.repoId && D.category && D.categoryId);

  const BASE_THREADS = [
    { key: "general", label: "General chat" },
    { key: "theories", label: "Theories & what-ifs" },
    { key: "plot-holes", label: "Plot holes" },
    { key: "data", label: "Data corrections" },
    { key: "ideas", label: "Ideas & feature requests" }
  ];

  let faq = null;
  let tab = "faq";
  let context = null; // { key, label } of the thing that was open when Discuss was pressed
  let thread = "general";
  let loadedTerm = "";

  /** Tiny, safe markup for FAQ answers: **bold**, `code`, [text](https://…), blank line = new paragraph. */
  function md(text) {
    return String(text)
      .split(/\n\s*\n/)
      .map((p) => {
        let h = esc(p);
        h = h.replace(/`([^`]+)`/g, "<code>$1</code>");
        h = h.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
        h = h.replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
        return `<p>${h.replace(/\n/g, "<br>")}</p>`;
      })
      .join("");
  }

  async function loadFaq() {
    if (faq) return faq;
    try {
      const r = await fetch("data/faq.json?ts=" + Date.now(), { cache: "no-store" });
      const raw = await r.json();
      faq = Array.isArray(raw.sections) ? raw.sections : [];
    } catch (_) {
      faq = [];
    }
    return faq;
  }

  async function renderFaq() {
    const list = $("faqList");
    const sections = await loadFaq();
    const q = $("faqSearch").value.trim().toLowerCase();
    let n = 0;
    const html = sections
      .map((sec) => {
        const items = (sec.items || []).filter((it) => !q || (it.q + " " + it.a).toLowerCase().includes(q));
        if (!items.length) return "";
        n += items.length;
        return `<div class="faq-sec"><div class="faq-sec-title">${esc(sec.title)}</div>${items
          .map((it) => `<details class="faq-item"${q ? " open" : ""}><summary>${esc(it.q)}</summary><div class="faq-a">${md(it.a)}</div></details>`)
          .join("")}</div>`;
      })
      .join("");
    list.innerHTML = html || `<p class="hint">${sections.length ? "No questions match that search." : "The FAQ file (data/faq.json) couldn't be loaded."}</p>`;
    if (!q && n) list.querySelector(".faq-item")?.setAttribute("open", "");
  }

  function threads() {
    const t = BASE_THREADS.slice();
    if (context && !t.some((x) => x.key === context.key)) t.unshift(context);
    return t;
  }

  function termOf(th) {
    return `${th.label} [${th.key}]`;
  }

  function renderTalk() {
    const sel = $("threadSel");
    const list = threads();
    if (!list.some((t) => t.key === thread)) thread = list[0].key;
    sel.innerHTML = list.map((t) => `<option value="${esc(t.key)}" ${t.key === thread ? "selected" : ""}>${t === context ? "💬 " : "# "}${esc(t.label)}</option>`).join("");
    const chat = CFG.chatLink && /^https:\/\//.test(CFG.chatLink) ? `<a class="btn small" href="${esc(CFG.chatLink)}" target="_blank" rel="noopener">⚡ ${esc(CFG.chatLabel || "Live chat")}</a>` : "";
    $("chatLinkSlot").innerHTML = chat;
    const info = $("talkInfo");
    if (!talkReady) {
      info.innerHTML = `<div class="talk-off">
        <b>Discussion isn't switched on for this copy yet.</b>
        <p>Threads run on GitHub Discussions through <a href="https://giscus.app" target="_blank" rel="noopener">giscus</a>, so the site needs no server or database. To switch them on, the site owner:</p>
        <ol><li>makes the GitHub repo public and turns on <b>Discussions</b>,</li><li>installs the <a href="https://github.com/apps/giscus" target="_blank" rel="noopener">giscus app</a> on the repo,</li><li>fills in the <code>discussions</code> part of <code>config.js</code> with the four values from giscus.app.</li></ol>
        ${repo ? `<p>Until then, use <a href="https://github.com/${esc(repo)}/discussions" target="_blank" rel="noopener">the repo's Discussions page</a>.</p>` : ""}
      </div>`;
      $("giscusBox").innerHTML = "";
      return;
    }
    info.innerHTML = `<p class="hint">Sign in with GitHub to post. Be kind, and tag spoilers for anything recent.</p>`;
    const th = list.find((t) => t.key === thread);
    const term = termOf(th);
    if (term === loadedTerm && $("giscusBox").childElementCount) return;
    loadedTerm = term;
    const box = $("giscusBox");
    box.innerHTML = `<div class="hint">Loading the thread…</div>`;
    const s = document.createElement("script");
    s.src = "https://giscus.app/client.js";
    s.async = true;
    s.crossOrigin = "anonymous";
    const attrs = {
      repo: D.repo,
      "repo-id": D.repoId,
      category: D.category,
      "category-id": D.categoryId,
      mapping: "specific",
      term,
      strict: "1",
      "reactions-enabled": "1",
      "emit-metadata": "0",
      "input-position": "top",
      theme: D.theme || "transparent_dark",
      lang: D.lang || "en",
      loading: "lazy"
    };
    for (const [k, v] of Object.entries(attrs)) s.setAttribute("data-" + k, v);
    s.onload = () => box.querySelector(".hint")?.remove();
    box.appendChild(s);
  }

  function renderFoot() {
    const label = context ? context.label : "";
    const links = [];
    if (repo) {
      links.push(`<a class="btn small" href="https://github.com/${esc(repo)}/issues/new?template=data-correction.yml&title=${encodeURIComponent("Data: " + (label || "…"))}" target="_blank" rel="noopener">⚑ Report a mistake</a>`);
      links.push(`<a class="btn small" href="https://github.com/${esc(repo)}/fork" target="_blank" rel="noopener">⑂ Fork</a>`);
      links.push(`<a class="btn small" href="https://github.com/${esc(repo)}" target="_blank" rel="noopener">⌥ Source</a>`);
    } else {
      links.push(`<span class="hint">Open source: see README.md to fork it and host your own copy.</span>`);
    }
    $("comFoot").innerHTML = links.join("");
  }

  function setTab(t) {
    tab = t;
    document.querySelectorAll("#community [data-ctab]").forEach((b) => b.classList.toggle("active", b.dataset.ctab === t));
    document.querySelectorAll("#community [data-cpane]").forEach((p) => p.classList.toggle("active", p.dataset.cpane === t));
    if (t === "faq") renderFaq();
    else renderTalk();
  }

  function open(t = "faq", ctx = null) {
    if (ctx && ctx.key) {
      context = { key: String(ctx.key).slice(0, 80), label: String(ctx.label || ctx.key).slice(0, 80) };
      thread = context.key;
    }
    const el = $("community");
    el.hidden = false;
    document.body.classList.add("com-open");
    renderFoot();
    setTab(t);
  }

  function close() {
    $("community").hidden = true;
    document.body.classList.remove("com-open");
  }

  function bind() {
    document.querySelectorAll("#community [data-ctab]").forEach((b) => (b.onclick = () => setTab(b.dataset.ctab)));
    $("btnCloseCom").onclick = close;
    $("faqSearch").addEventListener("input", renderFaq);
    $("threadSel").onchange = (e) => {
      thread = e.target.value;
      renderTalk();
    };
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("community").hidden && !document.querySelector(".modal-root.open")) close();
    });
    let y0 = null;
    let dy = 0;
    const grip = $("comGrip");
    const panel = $("community");
    grip.addEventListener("pointerdown", (e) => {
      y0 = e.clientY;
      dy = 0;
      grip.setPointerCapture(e.pointerId);
      panel.style.transition = "none";
    });
    grip.addEventListener("pointermove", (e) => {
      if (y0 == null) return;
      dy = Math.max(0, e.clientY - y0);
      panel.style.transform = `translateY(${dy}px)`;
    });
    const end = () => {
      if (y0 == null) return;
      y0 = null;
      panel.style.transition = "";
      panel.style.transform = "";
      if (dy > 70) close();
    };
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  }

  CB.community = { open, close, isOpen: () => !$("community").hidden, repo, talkReady };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
