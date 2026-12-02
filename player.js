(() => {
  const player = document.getElementById("player");
  const count = document.getElementById("count");
  const status = document.getElementById("status");
  const hero = document.getElementById("hero");
  const stage = document.getElementById("stage");
  const queueWrap = document.getElementById("queue-wrap");
  const dock = document.getElementById("dock");
  const kicker = document.getElementById("kicker");
  const title = document.getElementById("title");
  const elapsed = document.getElementById("elapsed");
  const total = document.getElementById("total");
  const scrubber = document.getElementById("scrubber");
  const queueEl = document.getElementById("queue");
  const playBtn = document.getElementById("play");
  const prevBtn = document.getElementById("prev");
  const nextBtn = document.getElementById("next");
  const dipBtn = document.getElementById("dip");
  const addBtn = document.getElementById("add");
  const clearBtn = document.getElementById("clear");
  const picker = document.getElementById("picker");

  const queue = [];
  let currentIndex = -1;
  let lastTime = 0;
  let handoffLock = false;
  let ignoreSeek = false;
  let scrubbing = false;
  let started = false;
  let arming = false;
  let clearTimer = 0;
  let statusTimer = 0;
  let artworkUrl = "";
  const probeQueue = [];
  let probing = false;

  player.playsInline = true;
  // A natural "ended" closes the iOS audio session, and a locked phone will not
  // reopen it for the next song. Loop the element and treat the jump back to
  // the start as the cue to load the next file, so the session never fully ends.
  player.loop = false;

  if ("audioSession" in navigator) {
    try {
      navigator.audioSession.type = "playback";
    } catch (_) {}
  }

  function id() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function isAudio(file) {
    const name = file.name.toLowerCase();
    return (
      name.endsWith(".mp3") ||
      name.endsWith(".m4a") ||
      file.type === "audio/mpeg" ||
      file.type === "audio/mp4" ||
      file.type === "audio/x-m4a" ||
      file.type === "audio/aac"
    );
  }

  function titleFrom(name) {
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    return base.replace(/[_]+/g, " ").trim() || name;
  }

  function fmt(seconds) {
    if (!Number.isFinite(seconds)) return "0:00";
    const whole = Math.max(0, Math.round(seconds));
    const min = Math.floor(whole / 60);
    const sec = String(whole % 60).padStart(2, "0");
    return `${min}:${sec}`;
  }

  function flash(message) {
    window.clearTimeout(statusTimer);
    status.hidden = !message;
    status.textContent = message || "";
    if (message) {
      statusTimer = window.setTimeout(() => {
        status.hidden = true;
        status.textContent = "";
      }, 4200);
    }
  }

  function current() {
    return currentIndex >= 0 ? queue[currentIndex] : null;
  }

  function syncLoop() {
    player.loop = currentIndex >= 0 && currentIndex < queue.length - 1;
  }

  function paintTransport() {
    const playing = !player.paused && !player.ended && currentIndex >= 0;
    playBtn.classList.toggle("is-playing", playing);
    playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    prevBtn.disabled = queue.length === 0;
    nextBtn.disabled = queue.length === 0 || (currentIndex >= 0 && currentIndex >= queue.length - 1);
  }

  function paintProgress() {
    const dur = Number.isFinite(player.duration) ? player.duration : 0;
    const now = player.currentTime || 0;
    if (!scrubbing) {
      scrubber.max = String(dur || 0);
      scrubber.value = String(Math.min(now, dur || now));
      scrubber.disabled = !(dur > 0);
    }
    elapsed.textContent = fmt(scrubbing ? Number(scrubber.value) : now);
    total.textContent = fmt(dur);
    maybePosition();
  }

  function setKicker(text) {
    kicker.textContent = text;
  }

  function render() {
    const has = queue.length > 0;
    document.querySelector(".app").classList.toggle("is-empty", !has);
    hero.hidden = has;
    count.hidden = !has;
    stage.hidden = !has;
    queueWrap.hidden = !has;
    dock.hidden = !has;
    count.textContent = queue.length === 1 ? "1 song" : `${queue.length} songs`;
    clearBtn.disabled = !has;

    const track = current();
    const shown = track || queue[0];
    title.textContent = shown ? shown.title : "Nothing queued";
    const ended = !handoffLock && started && (player.ended || atEndOfTrack());
    if (!has) setKicker("Ready");
    else if (!ended && (handoffLock || (!player.paused && !player.ended))) setKicker("Playing");
    else if (ended) setKicker("Ended");
    else if (!started) setKicker("Ready");
    else setKicker("Paused");

    document.title = track ? `${track.title} · mp3dipper` : "mp3dipper";
    paintTransport();
    paintProgress();
    renderQueue();
    if (currentIndex >= 0) bindSession();
  }

  function renderQueue() {
    queueEl.replaceChildren();
    queue.forEach((track, index) => {
      const row = document.createElement("li");
      row.className = "row" + (index === currentIndex ? " is-current" : "");
      row.dataset.id = track.id;
      if (index === currentIndex) row.setAttribute("aria-current", "true");

      const grip = document.createElement("button");
      grip.type = "button";
      grip.className = "grip";
      grip.setAttribute("aria-label", `Reorder ${track.title}`);
      grip.addEventListener("pointerdown", (event) => startDrag(event, row));
      grip.addEventListener("click", (event) => event.stopPropagation());

      const main = document.createElement("button");
      main.type = "button";
      main.className = "row-main";
      const strong = document.createElement("strong");
      strong.textContent = track.title;
      const meta = document.createElement("span");
      meta.className = "meta";
      const dur = track.duration ? fmt(track.duration) : "";
      meta.textContent = dur ? `${index + 1} · ${dur}` : `${index + 1}`;
      main.append(strong, meta);
      main.addEventListener("click", () => onRow(track.id));

      const actions = document.createElement("div");
      actions.className = "row-actions";
      actions.append(
        iconButton("up", "Move earlier", track.id, index === 0),
        iconButton("down", "Move later", track.id, index === queue.length - 1),
        iconButton("remove", "Remove from queue", track.id, false)
      );

      row.append(grip, main, actions);
      queueEl.append(row);
    });
  }

  function iconButton(action, label, idValue, disabled) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-btn" + (action === "remove" ? " remove" : "");
    button.dataset.action = action;
    button.dataset.id = idValue;
    button.setAttribute("aria-label", label);
    button.disabled = disabled;
    button.innerHTML =
      action === "remove"
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8h8v11H8zM6 6h12v2H6zM10 4h4v2h-4z"/></svg>'
        : action === "up"
          ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6l6 7H6z"/></svg>'
          : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 18l-6-7h12z"/></svg>';
    return button;
  }

  queueEl.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const trackId = button.dataset.id;
    if (button.dataset.action === "remove") removeTrack(trackId);
    if (button.dataset.action === "up") moveTrack(trackId, -1);
    if (button.dataset.action === "down") moveTrack(trackId, 1);
  });

  function startDrag(event, row) {
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    row.classList.add("is-dragging");
    const pointerId = event.pointerId;
    try {
      row.setPointerCapture(pointerId);
    } catch (_) {}
    row.style.pointerEvents = "none";
    let done = false;

    function move(ev) {
      if (ev.pointerId !== pointerId) return;
      if (ev.clientY < 72) window.scrollBy(0, -12);
      else if (ev.clientY > window.innerHeight - 96) window.scrollBy(0, 12);
      let over = null;
      for (const other of queueEl.children) {
        if (other === row) continue;
        const box = other.getBoundingClientRect();
        if (ev.clientY >= box.top && ev.clientY <= box.bottom) {
          over = other;
          break;
        }
      }
      if (!over) return;
      const box = over.getBoundingClientRect();
      const before = ev.clientY < box.top + box.height / 2;
      queueEl.insertBefore(row, before ? over : over.nextSibling);
    }

    function end(ev) {
      if (done || ev.pointerId !== pointerId) return;
      done = true;
      row.style.pointerEvents = "";
      row.classList.remove("is-dragging");
      row.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      const ids = [...queueEl.querySelectorAll(".row")].map((item) => item.dataset.id);
      commitOrder(ids);
    }

    row.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  function commitOrder(ids) {
    const currentId = current()?.id;
    const map = new Map(queue.map((track) => [track.id, track]));
    const next = ids.map((item) => map.get(item)).filter(Boolean);
    if (next.length !== queue.length) return;
    queue.splice(0, queue.length, ...next);
    if (currentId) currentIndex = queue.findIndex((track) => track.id === currentId);
    syncLoop();
    render();
    bindSession();
  }

  function moveTrack(trackId, direction) {
    const index = queue.findIndex((track) => track.id === trackId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= queue.length) return;
    const currentId = current()?.id || null;
    const [item] = queue.splice(index, 1);
    queue.splice(target, 0, item);
    if (currentId) currentIndex = queue.findIndex((track) => track.id === currentId);
    syncLoop();
    render();
  }

  function onRow(trackId) {
    const index = queue.findIndex((track) => track.id === trackId);
    if (index < 0) return;
    if (index === currentIndex) {
      togglePlay();
      return;
    }
    loadTrack(index, true);
  }

  function openPicker() {
    picker.click();
  }

  function addFiles(fileList) {
    const incoming = [...fileList];
    let added = 0;
    let bad = 0;
    incoming.forEach((file) => {
      if (!isAudio(file)) {
        bad += 1;
        return;
      }
      const track = {
        id: id(),
        url: URL.createObjectURL(file),
        title: titleFrom(file.name),
        duration: null,
      };
      queue.push(track);
      queueProbe(track);
      added += 1;
    });
    if (currentIndex < 0 && added > 0) loadTrack(0, false);
    else {
      syncLoop();
      render();
    }
    if (added || bad) flash(describeAdd(added, bad));
  }

  function describeAdd(added, bad) {
    if (!added && bad) return "Those files need to be mp3 or m4a.";
    const parts = [];
    parts.push(added === 1 ? "Added 1 song." : `Added ${added} songs.`);
    if (bad) {
      parts.push(
        bad === 1
          ? "Left out 1 file that was not mp3 or m4a."
          : `Left out ${bad} files that were not mp3 or m4a.`
      );
    }
    return parts.join(" ");
  }

  function removeTrack(trackId) {
    const index = queue.findIndex((track) => track.id === trackId);
    if (index < 0) return;
    const wasCurrent = index === currentIndex;
    const wasPlaying = !player.paused && !player.ended;
    URL.revokeObjectURL(queue[index].url);
    queue.splice(index, 1);
    disarmClear();
    if (!queue.length) {
      stopHard();
      return;
    }
    if (wasCurrent) {
      loadTrack(Math.min(index, queue.length - 1), wasPlaying);
      return;
    }
    if (index < currentIndex) currentIndex -= 1;
    syncLoop();
    render();
    bindSession();
  }

  function clearAll() {
    queue.forEach((track) => URL.revokeObjectURL(track.url));
    queue.splice(0, queue.length);
    disarmClear();
    stopHard();
  }

  function stopHard() {
    handoffLock = true;
    player.pause();
    player.loop = false;
    player.removeAttribute("src");
    player.load();
    currentIndex = -1;
    lastTime = 0;
    started = false;
    arming = false;
    handoffLock = false;
    document.title = "mp3dipper";
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
    }
    render();
  }

  function loadTrack(index, autoplay) {
    const track = queue[index];
    if (!track) return;
    currentIndex = index;
    handoffLock = true;
    ignoreSeek = true;
    arming = true;
    lastTime = 0;
    player.pause();
    syncLoop();
    player.src = track.url;
    if (!autoplay) {
      handoffLock = false;
      ignoreSeek = false;
      render();
      return;
    }
    render();
    bindSession();
    const pending = player.play();
    if (pending) {
      pending.catch(() => {
        handoffLock = false;
        ignoreSeek = false;
        flash("Tap play to keep going.");
        render();
      });
    } else {
      handoffLock = false;
    }
  }

  function atEndOfTrack() {
    const dur = player.duration;
    if (Number.isFinite(dur) && dur > 0) return player.currentTime >= dur - 0.05;
    return player.ended;
  }

  function resumeCurrent() {
    if (atEndOfTrack() && currentIndex < queue.length - 1) {
      loadTrack(currentIndex + 1, true);
      return;
    }
    if (atEndOfTrack()) {
      ignoreSeek = true;
      player.currentTime = 0;
    }
    const pending = player.play();
    if (pending) pending.catch(() => flash("Tap play to keep going."));
  }

  function togglePlay() {
    if (!queue.length) {
      openPicker();
      return;
    }
    if (currentIndex < 0) {
      loadTrack(0, true);
      return;
    }
    if (!player.paused && !player.ended) {
      player.pause();
      return;
    }
    resumeCurrent();
  }

  function skip(direction) {
    if (!queue.length) return;
    if (direction < 0 && currentIndex >= 0 && player.currentTime > 3) {
      ignoreSeek = true;
      player.currentTime = 0;
      if (player.paused || player.ended) {
        const pending = player.play();
        if (pending) pending.catch(() => flash("Tap play to keep going."));
      }
      return;
    }
    let index = currentIndex < 0 ? 0 : currentIndex + direction;
    if (index < 0) index = 0;
    if (index >= queue.length) return;
    loadTrack(index, true);
  }

  function isLoopWrap(from, to) {
    if (handoffLock || ignoreSeek) return false;
    if (currentIndex < 0 || currentIndex >= queue.length - 1) return false;
    if (!(to < 0.35 && from > 0.5 && from - to > 0.45)) return false;
    const dur = player.duration;
    if (Number.isFinite(dur) && dur > 0) {
      const nearEnd = from > dur - 1.25 || from > dur * 0.92;
      if (!nearEnd) return false;
    }
    return true;
  }

  function noteTime(time) {
    if (handoffLock) return;
    if (arming) {
      const previous = lastTime;
      lastTime = time;
      paintProgress();
      const normalStart = time < 2;
      const normalCrawl = previous > 0.2 && time > previous && time - previous < 5;
      if (!player.paused && (normalStart || normalCrawl)) arming = false;
      return;
    }
    const playing = !player.paused && !player.ended;
    const hasNext = currentIndex >= 0 && currentIndex < queue.length - 1;
    const dur = player.duration;
    if (
      playing &&
      hasNext &&
      !handoffLock &&
      !ignoreSeek &&
      Number.isFinite(dur) &&
      time > 0.25 &&
      dur - time < 0.15 &&
      dur - time >= 0
    ) {
      loadTrack(currentIndex + 1, true);
      return;
    }
    if (playing && isLoopWrap(lastTime, time)) {
      loadTrack(currentIndex + 1, true);
      return;
    }
    lastTime = time;
    paintProgress();
  }

  function queueProbe(track) {
    probeQueue.push(track);
    drainProbes();
  }

  function drainProbes() {
    if (probing) return;
    const track = probeQueue.shift();
    if (!track) return;
    probing = true;
    const probe = new Audio();
    probe.preload = "metadata";
    probe.muted = true;
    const finish = () => {
      probe.removeAttribute("src");
      probe.load();
      probing = false;
      drainProbes();
    };
    probe.addEventListener(
      "loadedmetadata",
      () => {
        if (queue.includes(track) && Number.isFinite(probe.duration)) {
          track.duration = probe.duration;
          const row = queueEl.querySelector(`[data-id="${CSS.escape(track.id)}"] .meta`);
          if (row) {
            const index = queue.indexOf(track);
            row.textContent = `${index + 1} · ${fmt(track.duration)}`;
          }
        }
        finish();
      },
      { once: true }
    );
    probe.addEventListener("error", finish, { once: true });
    probe.src = track.url;
  }

  function ensureArtwork() {
    if (artworkUrl) return artworkUrl;
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#14120e";
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = "#f0a202";
    ctx.fillStyle = "#f0a202";
    ctx.lineWidth = 10;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const points = [
      [430, 90],
      [340, 150],
      [250, 200],
      [170, 180],
      [100, 270],
      [180, 330],
      [250, 230],
    ];
    ctx.beginPath();
    points.forEach(([x, y], index) => {
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(points[3][0], points[3][1]);
    ctx.stroke();
    points.forEach(([x, y]) => {
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, Math.PI * 2);
      ctx.fill();
    });
    artworkUrl = canvas.toDataURL("image/png");
    return artworkUrl;
  }

  function bindSession() {
    if (!("mediaSession" in navigator)) return;
    const track = current();
    const session = navigator.mediaSession;
    if (track) {
      const art = ensureArtwork();
      try {
        session.metadata = new MediaMetadata({
          title: track.title,
          artist: "mp3dipper",
          album: `${currentIndex + 1} of ${queue.length}`,
          artwork: art ? [{ src: art, sizes: "512x512", type: "image/png" }] : [],
        });
      } catch (_) {
        session.metadata = new MediaMetadata({
          title: track.title,
          artist: "mp3dipper",
          album: `${currentIndex + 1} of ${queue.length}`,
        });
      }
    }
    session.playbackState = player.paused ? "paused" : "playing";
    setHandler(session, "play", () => resumeCurrent());
    setHandler(session, "pause", () => player.pause());
    setHandler(session, "previoustrack", () => skip(-1));
    setHandler(session, "nexttrack", () => skip(1));
    setHandler(session, "seekbackward", null);
    setHandler(session, "seekforward", null);
    setHandler(session, "seekto", (details) => {
      if (details.seekTime == null) return;
      ignoreSeek = true;
      player.currentTime = details.seekTime;
      window.setTimeout(() => {
        ignoreSeek = false;
      }, 400);
    });
  }

  function setHandler(session, name, handler) {
    try {
      session.setActionHandler(name, handler);
    } catch (_) {}
  }

  let lastPositionAt = 0;
  function maybePosition() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
    const dur = player.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const now = Date.now();
    if (now - lastPositionAt < 1000) return;
    lastPositionAt = now;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: player.playbackRate || 1,
        position: Math.min(player.currentTime || 0, dur),
      });
    } catch (_) {}
  }

  function disarmClear() {
    window.clearTimeout(clearTimer);
    clearBtn.classList.remove("is-armed");
    clearBtn.textContent = "Clear";
  }

  dipBtn.addEventListener("click", openPicker);
  addBtn.addEventListener("click", openPicker);
  playBtn.addEventListener("click", togglePlay);
  prevBtn.addEventListener("click", () => skip(-1));
  nextBtn.addEventListener("click", () => skip(1));

  clearBtn.addEventListener("click", () => {
    if (!queue.length) return;
    if (!clearBtn.classList.contains("is-armed")) {
      clearBtn.classList.add("is-armed");
      clearBtn.textContent = "Confirm";
      clearTimer = window.setTimeout(disarmClear, 2500);
      return;
    }
    clearAll();
  });

  picker.addEventListener("change", () => {
    addFiles(picker.files);
    picker.value = "";
  });

  player.addEventListener("timeupdate", () => noteTime(player.currentTime || 0));
  player.addEventListener("seeking", () => noteTime(player.currentTime || 0));
  player.addEventListener("ended", () => {
    if (handoffLock || player.loop) return;
    if (currentIndex < queue.length - 1) {
      loadTrack(currentIndex + 1, true);
      return;
    }
    render();
    bindSession();
  });
  player.addEventListener("playing", () => {
    handoffLock = false;
    ignoreSeek = false;
    started = true;
    lastTime = player.currentTime || 0;
    render();
    bindSession();
  });
  player.addEventListener("error", () => {
    if (!player.getAttribute("src") || currentIndex < 0) return;
    const track = current();
    flash(track ? `Couldn't play ${track.title}.` : "Couldn't play that file.");
  });
  player.addEventListener("pause", () => {
    if (handoffLock) return;
    render();
    bindSession();
  });
  player.addEventListener("loadedmetadata", () => {
    lastTime = player.currentTime || 0;
    paintProgress();
  });

  scrubber.addEventListener("pointerdown", () => {
    scrubbing = true;
    ignoreSeek = true;
  });
  scrubber.addEventListener("input", () => {
    elapsed.textContent = fmt(Number(scrubber.value));
  });
  scrubber.addEventListener("change", () => {
    ignoreSeek = true;
    const next = Number(scrubber.value);
    if (Number.isFinite(next)) player.currentTime = next;
    scrubbing = false;
    window.setTimeout(() => {
      ignoreSeek = false;
    }, 500);
  });

  window.addEventListener("keydown", (event) => {
    if (event.target.closest("input, textarea, button")) return;
    if (event.code === "Space") {
      event.preventDefault();
      togglePlay();
    }
  });

  window.addEventListener("pagehide", () => {
    queue.forEach((track) => URL.revokeObjectURL(track.url));
  });

  render();
})();
