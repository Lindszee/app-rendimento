/**
 * L'app-rendimento — multi-episode Capisco-style study player
 */
(() => {
  const CATALOG_URL = new URL("catalog.json?v=20260928a", document.baseURI).href;
  const assetUrl = (rel) => (rel ? new URL(String(rel).replace(/^\//, ""), document.baseURI).href : "");
  const SPEEDS = [0.75, 1, 1.25, 1.5];

  const appEl = document.getElementById("app");
  const audio = document.getElementById("audio");

  let catalog = null;
  let episode = null; // loaded episode JSON
  let episodeMeta = null; // catalog entry
  let studied = new Set();
  let route = parseRoute();

  let state = {
    blockId: null,
    phraseIdx: 0,
    tab: "text",
    speedIdx: 1,
    looping: false,
    playAll: false,
    playing: false,
    seekToken: 0,
    seekReady: false,
  };

  audio.addEventListener("error", () => {
    if (!episodeMeta) return;
    const src = audio.src || "";
    const fb = episodeMeta.audioFallback;
    if (!fb || src.indexOf(fb) >= 0) return;
    // Prefer m4a/mp3 fallback — never another ogg on iOS
    if (/\.(ogg|opus)(\?|$)/i.test(src) || /\.(m4a|mp4|mp3)(\?|$)/i.test(fb)) {
      console.warn("audio failed, trying fallback", fb);
      audio.src = assetUrl(fb);
      audio.load();
    }
  });


  function pickAudioUrl(meta) {
    if (!meta) return "";
    const a = meta.audio || "";
    const fb = meta.audioFallback || "";
    const probe = document.createElement("audio");
    const canMp4 = !!(probe.canPlayType && (
      probe.canPlayType('audio/mp4; codecs="mp4a.40.2"') ||
      probe.canPlayType("audio/mp4") ||
      probe.canPlayType("audio/aac")
    ));
    const canOgg = !!(probe.canPlayType && (
      probe.canPlayType('audio/ogg; codecs="opus"') ||
      probe.canPlayType("audio/ogg")
    ));
    const isOgg = (u) => /\.(ogg|opus)(\?|$)/i.test(u || "");
    const isM4a = (u) => /\.(m4a|mp4|aac)(\?|$)/i.test(u || "");
    const isMp3 = (u) => /\.mp3(\?|$)/i.test(u || "");
    // iPhone: prefer m4a/mp3; only use ogg if supported
    if (canMp4) {
      if (isM4a(a)) return assetUrl(a);
      if (isM4a(fb)) return assetUrl(fb);
      if (isMp3(a)) return assetUrl(a);
      if (isMp3(fb)) return assetUrl(fb);
    }
    if (canOgg) {
      if (isOgg(a)) return assetUrl(a);
      if (isOgg(fb)) return assetUrl(fb);
    }
    // Prefer non-ogg when ogg unsupported
    if (!canOgg && isOgg(a) && fb && !isOgg(fb)) return assetUrl(fb);
    return assetUrl(a || fb || "");
  }

  function storageKey(epId) {
    return `app-rendimento:studied:${epId || "unknown"}`;
  }
  function loadStudied(epId) {
    try {
      const raw = localStorage.getItem(storageKey(epId));
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch {
      return new Set();
    }
  }
  function saveStudied() {
    if (!episode) return;
    localStorage.setItem(storageKey(episode.episodeId), JSON.stringify([...studied]));
  }
  function isStudied(id) {
    return studied.has(id);
  }
  function toggleStudied(id) {
    if (studied.has(id)) studied.delete(id);
    else studied.add(id);
    saveStudied();
  }
  function studiedCountIn(phrases) {
    return phrases.filter((p) => studied.has(p.id)).length;
  }
  function resumePhraseIdx(block) {
    if (!block || !block.phrases || !block.phrases.length) return 0;
    let last = -1;
    for (let i = 0; i < block.phrases.length; i++) {
      if (isStudied(block.phrases[i].id)) last = i;
    }
    if (last < 0) return 0;
    return Math.min(last + 1, block.phrases.length - 1);
  }

  function parseRoute() {
    const h = (location.hash || "#/").replace(/^#/, "") || "/";
    const parts = h.split("/").filter(Boolean);
    if (parts[0] === "show") return { view: "episodes", showId: parts[1] };
    if (parts[0] === "ep" && parts[2] === "block")
      return { view: "study", epId: parts[1], blockId: parts[3] };
    if (parts[0] === "ep") return { view: "blocks", epId: parts[1] };
    return { view: "home" };
  }
  function go(hash) {
    location.hash = hash;
  }
  window.addEventListener("hashchange", async () => {
    stopPlayback();
    route = parseRoute();
    await ensureEpisodeLoaded();
    if (route.view === "study") {
      state.blockId = route.blockId;
      state.phraseIdx = resumePhraseIdx(currentBlock());
    }
    render();
  });

  function findShow(showId) {
    return (catalog?.shows || []).find((s) => s.id === showId) || catalog?.shows?.[0];
  }
  function findEpisodeMeta(epId) {
    for (const show of catalog?.shows || []) {
      const ep = (show.episodes || []).find((e) => String(e.id) === String(epId));
      if (ep) return { show, ep };
    }
    return null;
  }

  async function ensureEpisodeLoaded() {
    const epId = route.epId;
    if (!epId) {
      episode = null;
      episodeMeta = null;
      return;
    }
    if (episode && String(episode.episodeId) === String(epId)) return;
    const hit = findEpisodeMeta(epId);
    if (!hit) {
      episode = null;
      episodeMeta = null;
      return;
    }
    episodeMeta = hit.ep;
    const res = await fetch(assetUrl(hit.ep.json) + (hit.ep.json.includes("?") ? "&" : "?") + "v=20260928a");
    if (!res.ok) throw new Error(`JSON ${res.status} for ep ${epId}`);
    episode = await res.json();
    studied = loadStudied(episode.episodeId);
    audio.src = pickAudioUrl(hit.ep);
    audio.preload = "auto";
  }

  function stopPlayback() {
    state.seekToken += 1;
    try { audio.pause(); } catch (_) {}
    state.playing = false;
    state.playAll = false;
    state.seekReady = false;
  }

  function currentBlock() {
    if (!episode) return null;
    return episode.blocks.find((b) => b.id === (route.blockId || state.blockId));
  }
  function currentPhrase() {
    const block = currentBlock();
    if (!block) return null;
    return block.phrases[state.phraseIdx] || null;
  }
  function phraseWindow(phrase) {
    return { start: phrase.cleanStart, end: phrase.cleanEnd };
  }

  function whenSeeked(t, cb) {
    const token = ++state.seekToken;
    state.seekReady = false;
    const onSeeked = () => {
      if (token !== state.seekToken) return;
      audio.removeEventListener("seeked", onSeeked);
      state.seekReady = true;
      cb();
    };
    audio.addEventListener("seeked", onSeeked);
    try {
      const target = Math.max(0, t);
      if (Math.abs(audio.currentTime - target) < 0.04) {
        audio.removeEventListener("seeked", onSeeked);
        state.seekReady = true;
        cb();
      } else {
        audio.currentTime = target;
      }
    } catch (_) {
      audio.removeEventListener("seeked", onSeeked);
      state.seekReady = true;
      cb();
    }
  }

  function seekToPhrase(phrase) {
    if (!phrase) return null;
    const w = phraseWindow(phrase);
    whenSeeked(w.start, () => {});
    return w;
  }

  function playPhrase(opts = {}) {
    const phrase = currentPhrase();
    if (!phrase) return;
    if (!opts.keepPlayAll) state.playAll = false;
    if (!audio.src && episodeMeta) audio.src = pickAudioUrl(episodeMeta);
    const w = phraseWindow(phrase);
    state.playing = true;
    updatePlayerUI();
    whenSeeked(w.start, () => {
      if (!state.playing) return;
      audio.playbackRate = SPEEDS[state.speedIdx];
      const p = audio.play();
      if (p && p.catch) {
        p.catch((err) => {
          console.warn("audio.play failed", err);
          state.playing = false;
          updatePlayerUI();
        });
      }
      state.playing = true;
      updatePlayerUI();
    });
  }

  function pausePlayback() {
    state.seekToken += 1;
    audio.pause();
    state.playing = false;
    state.seekReady = false;
    updatePlayerUI();
  }
  function togglePlay() {
    if (state.playing && !audio.paused) pausePlayback();
    else playPhrase();
  }
  function cycleSpeed() {
    state.speedIdx = (state.speedIdx + 1) % SPEEDS.length;
    audio.playbackRate = SPEEDS[state.speedIdx];
    updatePlayerUI();
  }
  function toggleLoop() {
    state.looping = !state.looping;
    if (state.looping) state.playAll = false;
    updatePlayerUI();
  }
  function startPlayAll() {
    state.playAll = true;
    state.looping = false;
    playPhrase({ keepPlayAll: true });
  }

  audio.addEventListener("timeupdate", () => {
    const phrase = currentPhrase();
    if (!phrase || audio.paused) { updateScrubber(); return; }
    if (!state.seekReady) { updateScrubber(); return; }
    const w = phraseWindow(phrase);
    const end = w ? w.end : phrase.cleanEnd;
    if (audio.currentTime >= end) {
      if (state.looping) {
        state.seekReady = false;
        whenSeeked(w.start, () => { audio.play().catch(() => {}); });
      } else if (state.playAll) {
        const block = currentBlock();
        if (block && state.phraseIdx < block.phrases.length - 1) {
          state.phraseIdx += 1;
          renderStudyContent();
          playPhrase({ keepPlayAll: true });
        } else {
          pausePlayback();
          state.playAll = false;
          updatePlayerUI();
        }
      } else {
        pausePlayback();
        try { audio.currentTime = Math.max(w.start, end - 0.01); } catch (_) {}
      }
    }
    updateScrubber();
  });
  audio.addEventListener("ended", () => { state.playing = false; state.playAll = false; updatePlayerUI(); });
  audio.addEventListener("play", () => { state.playing = true; updatePlayerUI(); });
  audio.addEventListener("pause", () => { state.playing = false; updatePlayerUI(); });

  function fmt(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }
  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function cardSpeakerLabel(phrase) {
    if (!phrase) return "";
    if (Array.isArray(phrase.speakers) && phrase.speakers.length > 1) return phrase.speakers.join(" · ");
    if (Array.isArray(phrase.speakers) && phrase.speakers.length === 1) return phrase.speakers[0];
    return phrase.speaker || "";
  }
  function formatCardText(text) {
    return esc(text).replace(/\n/g, "<br>");
  }

  function render() {
    if (!catalog) {
      appEl.innerHTML = `<div class="screen"><div class="loading">Caricamento…</div></div>`;
      return;
    }
    switch (route.view) {
      case "episodes": renderEpisodes(); break;
      case "blocks":
        if (!episode) { appEl.innerHTML = `<div class="screen"><div class="error">Episodio non trovato</div></div>`; return; }
        renderBlocks(); break;
      case "study":
        if (!episode) { appEl.innerHTML = `<div class="screen"><div class="error">Episodio non trovato</div></div>`; return; }
        renderStudy(); break;
      default: renderHome();
    }
  }

  function renderHome() {
    const shows = catalog.shows || [];
    const cards = shows.map((show) => {
      const n = (show.episodes || []).length;
      return `
        <div class="card" data-nav="#/show/${esc(show.id)}" role="button" tabindex="0">
          <div class="card-icon">${esc(show.icon || "🎧")}</div>
          <div class="card-body">
            <h3>${esc(show.title)}</h3>
            <p>${n} episod${n === 1 ? "io" : "i"}</p>
          </div>
          <div class="card-chevron">›</div>
        </div>`;
    }).join("");
    appEl.innerHTML = `
      <div class="screen">
        <div class="brand">
          <div class="logo" aria-hidden="true">L</div>
          <h1>L'app-rendimento</h1>
          <p>Impara l'italiano vero, 5 minuti alla volta</p>
        </div>
        <div class="content">
          <div class="section-label">Shows</div>
          ${cards}
        </div>
      </div>`;
    bindNav();
  }

  function renderEpisodes() {
    const show = findShow(route.showId);
    if (!show) {
      appEl.innerHTML = `<div class="screen"><div class="error">Show non trovato</div></div>`;
      return;
    }
    const eps = (show.episodes || []).slice().sort((a, b) => Number(b.id) - Number(a.id));
    const cards = eps.map((ep) => {
      const doneSet = loadStudied(ep.id);
      const done = doneSet.size;
      return `
        <div class="card episode-card" data-nav="#/ep/${esc(ep.id)}" role="button" tabindex="0">
          <div class="card-icon">${esc(ep.id)}</div>
          <div class="card-body">
            <h3>Ep. ${esc(ep.id)} — ${esc(ep.title)}</h3>
            <div class="meta">
              <span class="chip">${done ? done + " studied" : "Da studiare"}</span>
            </div>
          </div>
          <div class="card-chevron">›</div>
        </div>`;
    }).join("");
    appEl.innerHTML = `
      <div class="screen">
        <div class="topbar">
          <button class="icon-btn ghost" data-nav="#/" aria-label="Indietro">‹</button>
          <div>
            <h1>${esc(show.title)}</h1>
            <div class="sub">L'app-rendimento</div>
          </div>
        </div>
        <div class="content">
          <div class="section-label">Episodes</div>
          ${cards}
        </div>
      </div>`;
    bindNav();
  }

  function renderBlocks() {
    const tiles = episode.blocks.map((b) => {
      const n = b.phrases.length;
      const done = studiedCountIn(b.phrases);
      const pct = n ? Math.round((done / n) * 100) : 0;
      return `
        <div class="block-tile" data-nav="#/ep/${esc(episode.episodeId)}/block/${esc(b.id)}" role="button" tabindex="0">
          <div class="time">${esc(b.label)}</div>
          <div class="count">${n} cards</div>
          <div class="progress"><span style="width:${pct}%"></span></div>
          <div class="studied-label">${done}/${n} studied</div>
        </div>`;
    }).join("");
    appEl.innerHTML = `
      <div class="screen">
        <div class="topbar">
          <button class="icon-btn ghost" data-nav="#/show/${esc(episode.showId)}" aria-label="Indietro">‹</button>
          <div>
            <h1>Ep. ${esc(episode.episodeId)}</h1>
            <div class="sub">${esc(episode.title)}</div>
          </div>
        </div>
        <div class="content">
          <div class="section-label">5-minute blocks</div>
          <div class="blocks-grid">${tiles}</div>
        </div>
      </div>`;
    bindNav();
  }

  function renderStudy() {
    const block = episode.blocks.find((b) => b.id === route.blockId);
    if (!block) {
      appEl.innerHTML = `<div class="screen"><div class="error">Block not found</div></div>`;
      return;
    }
    state.blockId = block.id;
    if (state.phraseIdx >= block.phrases.length) state.phraseIdx = 0;
    const n = block.phrases.length;
    const idx = state.phraseIdx;
    const phrase = block.phrases[idx];
    const studiedFlag = isStudied(phrase.id);
    const dots = block.phrases.map((p, i) => {
      const cls = ["phrase-dot", i === idx ? "active" : "", isStudied(p.id) ? "studied" : ""].filter(Boolean).join(" ");
      return `<button class="${cls}" data-phrase="${i}" aria-label="Card ${i + 1}">${i + 1}</button>`;
    }).join("");
    appEl.innerHTML = `
      <div class="screen study">
        <div class="study-header">
          <button class="icon-btn ghost" data-nav="#/ep/${esc(episode.episodeId)}" aria-label="Chiudi">✕</button>
          <div class="title">${esc(block.label)} · <span class="counter">${idx + 1}/${n}</span></div>
          <span style="width:36px"></span>
        </div>
        <div class="phrase-nav" id="phrase-nav">${dots}</div>
        <div class="study-body" id="study-body"></div>
        <div class="mark-row">
          <button class="mark-btn ${studiedFlag ? "done" : ""}" id="mark-btn">
            ${studiedFlag ? "✓ Studied" : "Mark as studied"}
          </button>
        </div>
        <div class="nav-row">
          <button class="nav-btn" id="prev-btn" ${idx === 0 ? "disabled" : ""}>‹ Prev</button>
          <button class="nav-btn" id="next-btn" ${idx >= n - 1 ? "disabled" : ""}>Next ›</button>
        </div>
        <div class="player" id="player">
          <div class="scrubber-row">
            <span class="time-label" id="t-cur">0:00</span>
            <input type="range" class="scrubber" id="scrubber" min="0" max="1000" value="0" />
            <span class="time-label right" id="t-rem">-0:00</span>
          </div>
          <div class="controls">
            <button class="ctrl" id="speed-btn" title="Speed">${SPEEDS[state.speedIdx]}x</button>
            <button class="ctrl play" id="play-btn" aria-label="Play">▶</button>
            <button class="ctrl ${state.looping ? "active" : ""}" id="loop-btn" title="Loop" aria-pressed="${state.looping ? "true" : "false"}">${state.looping ? "⟲ Loop on" : "⟲ Loop"}</button>
            <button class="ctrl ${state.playAll ? "active" : ""}" id="playall-btn" title="Play all" aria-pressed="${state.playAll ? "true" : "false"}">${state.playAll ? "▶ Play All on" : "Play All"}</button>
          </div>
        </div>
        <div class="tabbar">
          <button class="tab ${state.tab === "text" ? "active" : ""}" data-tab="text">Text</button>
          <button class="tab ${state.tab === "translation" ? "active" : ""}" data-tab="translation">Translation</button>
          <button class="tab ${state.tab === "audio" ? "active" : ""}" data-tab="audio">Audio</button>
        </div>
      </div>`;
    renderStudyContent();
    bindStudyEvents();
    scrollActiveDot();
    updateScrubber();
    updatePlayerUI();
  }

  function renderStudyContent() {
    const body = document.getElementById("study-body");
    if (!body) return;
    const phrase = currentPhrase();
    if (!phrase) { body.innerHTML = `<div class="empty-hint">No phrase</div>`; return; }
    const who = cardSpeakerLabel(phrase);
    if (state.tab === "audio") {
      body.innerHTML = `<div class="audio-only"><div class="wave">🎧</div><p>Just listen — no text. Focus on the sound of Italian.</p><div class="speaker" style="margin:0">${esc(who)}</div></div>`;
    } else if (state.tab === "translation") {
      body.innerHTML = `<div class="speaker">${esc(who)}</div><div class="phrase-it">${formatCardText(phrase.it)}</div><div class="phrase-en-box"><div class="label">English</div><div class="phrase-en">${formatCardText(phrase.en)}</div></div>`;
    } else {
      body.innerHTML = `<div class="speaker">${esc(who)}</div><div class="phrase-it">${formatCardText(phrase.it)}</div>`;
    }
    const block = currentBlock();
    const counter = document.querySelector(".study-header .counter");
    if (counter && block) counter.textContent = `${state.phraseIdx + 1}/${block.phrases.length}`;
    const title = document.querySelector(".study-header .title");
    if (title && block) title.innerHTML = `${esc(block.label)} · <span class="counter">${state.phraseIdx + 1}/${block.phrases.length}</span>`;
    document.querySelectorAll(".phrase-dot").forEach((el, i) => {
      el.classList.toggle("active", i === state.phraseIdx);
      el.classList.toggle("studied", isStudied(block.phrases[i].id));
    });
    const mark = document.getElementById("mark-btn");
    if (mark) {
      const done = isStudied(phrase.id);
      mark.classList.toggle("done", done);
      mark.textContent = done ? "✓ Studied" : "Mark as studied";
    }
    const prev = document.getElementById("prev-btn");
    const next = document.getElementById("next-btn");
    if (prev) prev.disabled = state.phraseIdx === 0;
    if (next) next.disabled = state.phraseIdx >= block.phrases.length - 1;
    scrollActiveDot();
    updateScrubber();
  }

  function scrollActiveDot() {
    const nav = document.getElementById("phrase-nav");
    const active = nav && nav.querySelector(".phrase-dot.active");
    if (active) active.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }
  function updateScrubber() {
    const phrase = currentPhrase();
    const scrubber = document.getElementById("scrubber");
    const tCur = document.getElementById("t-cur");
    const tRem = document.getElementById("t-rem");
    if (!phrase || !scrubber) return;
    const w = phraseWindow(phrase);
    const dur = Math.max(0.01, w.end - w.start);
    let pos = audio.currentTime - w.start;
    if (pos < 0) pos = 0;
    if (pos > dur) pos = dur;
    scrubber.value = Math.round((pos / dur) * 1000);
    if (tCur) tCur.textContent = fmt(pos);
    if (tRem) tRem.textContent = `-${fmt(dur - pos)}`;
  }
  function updatePlayerUI() {
    const playBtn = document.getElementById("play-btn");
    const speedBtn = document.getElementById("speed-btn");
    const loopBtn = document.getElementById("loop-btn");
    const playAllBtn = document.getElementById("playall-btn");
    if (playBtn) playBtn.textContent = state.playing && !audio.paused ? "❚❚" : "▶";
    if (speedBtn) speedBtn.textContent = `${SPEEDS[state.speedIdx]}x`;
    if (loopBtn) {
      loopBtn.classList.toggle("active", state.looping);
      loopBtn.setAttribute("aria-pressed", state.looping ? "true" : "false");
      loopBtn.textContent = state.looping ? "⟲ Loop on" : "⟲ Loop";
    }
    if (playAllBtn) {
      playAllBtn.classList.toggle("active", state.playAll);
      playAllBtn.setAttribute("aria-pressed", state.playAll ? "true" : "false");
      playAllBtn.textContent = state.playAll ? "▶ Play All on" : "Play All";
    }
  }
  function bindNav() {
    appEl.querySelectorAll("[data-nav]").forEach((el) => {
      const goTo = () => go(el.getAttribute("data-nav"));
      el.addEventListener("click", goTo);
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goTo(); }
      });
    });
  }
  function bindStudyEvents() {
    document.querySelectorAll(".phrase-dot").forEach((el) => {
      el.addEventListener("click", () => {
        const i = Number(el.getAttribute("data-phrase"));
        if (Number.isNaN(i)) return;
        const wasPlaying = state.playing && !audio.paused;
        const keepPlayAll = state.playAll;
        state.phraseIdx = i;
        renderStudyContent();
        seekToPhrase(currentPhrase());
        if (wasPlaying || keepPlayAll) playPhrase({ keepPlayAll });
        else updateScrubber();
      });
    });
    document.querySelectorAll(".tab").forEach((el) => {
      el.addEventListener("click", () => {
        state.tab = el.getAttribute("data-tab");
        document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.getAttribute("data-tab") === state.tab));
        renderStudyContent();
      });
    });
    document.getElementById("mark-btn")?.addEventListener("click", () => {
      const p = currentPhrase();
      if (!p) return;
      toggleStudied(p.id);
      renderStudyContent();
    });
    document.getElementById("prev-btn")?.addEventListener("click", () => {
      if (state.phraseIdx <= 0) return;
      const keep = state.playAll;
      state.phraseIdx -= 1;
      renderStudyContent();
      seekToPhrase(currentPhrase());
      if (state.playing || keep) playPhrase({ keepPlayAll: keep });
      else updateScrubber();
    });
    document.getElementById("next-btn")?.addEventListener("click", () => {
      const block = currentBlock();
      if (!block || state.phraseIdx >= block.phrases.length - 1) return;
      const keep = state.playAll;
      state.phraseIdx += 1;
      renderStudyContent();
      seekToPhrase(currentPhrase());
      if (state.playing || keep) playPhrase({ keepPlayAll: keep });
      else updateScrubber();
    });
    document.getElementById("play-btn")?.addEventListener("click", togglePlay);
    document.getElementById("speed-btn")?.addEventListener("click", cycleSpeed);
    document.getElementById("loop-btn")?.addEventListener("click", toggleLoop);
    document.getElementById("playall-btn")?.addEventListener("click", () => {
      if (state.playAll && state.playing) { pausePlayback(); state.playAll = false; updatePlayerUI(); }
      else startPlayAll();
    });
    const scrubber = document.getElementById("scrubber");
    if (scrubber) {
      scrubber.addEventListener("input", () => {
        const phrase = currentPhrase();
        if (!phrase) return;
        const w = phraseWindow(phrase);
        const dur = Math.max(0.01, w.end - w.start);
        const pos = (Number(scrubber.value) / 1000) * dur;
        try { audio.currentTime = w.start + pos; } catch (_) {}
        updateScrubber();
      });
    }
    bindNav();
  }

  async function boot() {
    appEl.innerHTML = `<div class="screen"><div class="loading">Caricamento di L'app-rendimento…</div></div>`;
    try {
      const res = await fetch(CATALOG_URL);
      if (!res.ok) throw new Error(`catalog ${res.status}`);
      catalog = await res.json();
      route = parseRoute();
      await ensureEpisodeLoaded();
      if (route.view === "study") {
        state.blockId = route.blockId;
        state.phraseIdx = resumePhraseIdx(currentBlock());
      }
      render();
    } catch (err) {
      console.error(err);
      appEl.innerHTML = `<div class="screen"><div class="error">Impossibile caricare l'app.<br/><small>${esc(err.message)}</small></div></div>`;
    }
  }
  boot();
})();
