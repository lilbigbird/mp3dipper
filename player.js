(() => {
  const player = document.getElementById("player");
  const count = document.getElementById("count");
  const status = document.getElementById("status");
  const hero = document.getElementById("hero");
  const stage = document.getElementById("stage");
  const cover = document.getElementById("cover");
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
  const artQueue = [];
  let readingArt = false;
  const probeQueue = [];
  let probing = false;
  let editingId = null;
  let renameDraft = "";
  let suppressRenameBlur = false;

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
    cover.src = (shown && shown.artUrl) || placeholderUrl;
    cover.alt = shown ? `${shown.title} artwork` : "";
    paintTransport();
    paintProgress();
    renderQueue();
    if (currentIndex >= 0) bindSession();
  }

  function renderQueue() {
    suppressRenameBlur = true;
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

      const thumb = document.createElement("img");
      thumb.className = "thumb";
      thumb.alt = "";
      thumb.src = track.artUrl || placeholderUrl;

      const main = document.createElement("div");
      main.className = "row-main";
      const nameLine = document.createElement("div");
      nameLine.className = "name-line";
      if (editingId === track.id) {
        nameLine.append(renameField(track));
      } else {
        const playName = document.createElement("button");
        playName.type = "button";
        playName.className = "play-hit";
        const strong = document.createElement("strong");
        strong.textContent = track.title;
        playName.append(strong);
        playName.addEventListener("click", () => onRow(track.id));
        nameLine.append(playName);
      }
      const metaLine = document.createElement("div");
      metaLine.className = "meta-line";
      const meta = document.createElement("button");
      meta.type = "button";
      meta.className = "play-hit meta";
      const dur = track.duration ? fmt(track.duration) : "";
      meta.textContent = dur ? `${index + 1} · ${dur}` : `${index + 1}`;
      meta.addEventListener("click", () => onRow(track.id));
      metaLine.append(meta);
      if (editingId !== track.id) {
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "rename-btn";
        edit.setAttribute("aria-label", `Rename ${track.title}`);
        edit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.2V21h3.8L19.1 8.7l-3.8-3.8L3 17.2zM17.2 3.1l3.7 3.7-1.5 1.5-3.7-3.7 1.5-1.5z"/></svg>';
        edit.addEventListener("click", () => beginRename(track.id));
        metaLine.append(edit);
      }
      main.append(nameLine, metaLine);

      const actions = document.createElement("div");
      actions.className = "row-actions";
      actions.append(
        iconButton("up", "Move earlier", track.id, index === 0),
        iconButton("down", "Move later", track.id, index === queue.length - 1),
        iconButton("remove", "Remove from queue", track.id, false)
      );

      row.append(grip, thumb, main, actions);
      queueEl.append(row);
    });
    suppressRenameBlur = false;
  }

  function renameField(track) {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "rename";
    input.value = renameDraft;
    input.maxLength = 80;
    input.enterKeyHint = "done";
    input.setAttribute("aria-label", "Song name");
    input.addEventListener("input", () => {
      renameDraft = input.value;
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        renameDraft = input.value;
        finishRename();
      } else if (event.key === "Escape") {
        event.preventDefault();
        editingId = null;
        renameDraft = "";
        renderQueue();
      }
    });
    input.addEventListener("blur", () => {
      if (suppressRenameBlur || editingId !== track.id) return;
      renameDraft = input.value;
      finishRename();
    });
    return input;
  }

  function beginRename(trackId) {
    if (editingId && editingId !== trackId) finishRename();
    const track = queue.find((item) => item.id === trackId);
    if (!track) return;
    editingId = track.id;
    renameDraft = track.title;
    renderQueue();
    const input = queueEl.querySelector(".rename");
    if (!input) return;
    input.focus();
    input.select();
  }

  function finishRename() {
    const track = queue.find((item) => item.id === editingId);
    const next = renameDraft.trim();
    editingId = null;
    renameDraft = "";
    if (track && next) track.title = next;
    render();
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
      queueArt(track, file);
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
    releaseTrack(queue[index]);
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

  function releaseTrack(track) {
    URL.revokeObjectURL(track.url);
    if (track.artUrl) URL.revokeObjectURL(track.artUrl);
  }

  function clearAll() {
    queue.forEach(releaseTrack);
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

  function roundedRect(ctx, size, radius) {
    ctx.beginPath();
    ctx.moveTo(radius, 0);
    ctx.arcTo(size, 0, size, size, radius);
    ctx.arcTo(size, size, 0, size, radius);
    ctx.arcTo(0, size, 0, 0, radius);
    ctx.arcTo(0, 0, size, 0, radius);
    ctx.closePath();
  }

  function makePlaceholder() {
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    roundedRect(ctx, size, 108);
    const wash = ctx.createLinearGradient(0, 0, size, size);
    wash.addColorStop(0, "#f4f4f8");
    wash.addColorStop(1, "#d5d5dc");
    ctx.fillStyle = wash;
    ctx.fill();
    ctx.save();
    ctx.translate(size / 2 + 6, size / 2 + 8);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.ellipse(-22, 86, 58, 40, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(26, -132, 20, 232);
    ctx.beginPath();
    ctx.moveTo(46, -132);
    ctx.bezierCurveTo(138, -118, 150, -18, 52, 8);
    ctx.lineTo(52, 36);
    ctx.bezierCurveTo(132, 12, 124, -78, 46, -88);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return canvas.toDataURL("image/png");
  }

  const placeholderUrl = makePlaceholder();

  function latin(bytes, start, length) {
    let text = "";
    const end = Math.min(bytes.length, start + length);
    for (let i = start; i < end; i += 1) text += String.fromCharCode(bytes[i]);
    return text;
  }

  function u32(bytes, offset) {
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  }

  function synchsafe(bytes, offset) {
    return ((bytes[offset] & 0x7f) << 21) | ((bytes[offset + 1] & 0x7f) << 14) | ((bytes[offset + 2] & 0x7f) << 7) | (bytes[offset + 3] & 0x7f);
  }

  function imageBlob(bytes) {
    if (!bytes || bytes.length < 16) return null;
    let type = "image/jpeg";
    if (bytes[0] === 0x89 && bytes[1] === 0x50) type = "image/png";
    else if (bytes[0] === 0x47 && bytes[1] === 0x49) type = "image/gif";
    else if (bytes[0] === 0x52 && bytes[1] === 0x49) type = "image/webp";
    return new Blob([bytes], { type });
  }

  function decodePicture(pic, v22) {
    let index = 0;
    const encoding = pic[index];
    index += 1;
    if (v22) index += 3;
    else {
      while (index < pic.length && pic[index] !== 0) index += 1;
      index += 1;
    }
    index += 1;
    if (encoding === 1 || encoding === 2) {
      while (index + 1 < pic.length && !(pic[index] === 0 && pic[index + 1] === 0)) index += 2;
      index += 2;
    } else {
      while (index < pic.length && pic[index] !== 0) index += 1;
      index += 1;
    }
    return imageBlob(pic.subarray(index));
  }

  async function readMp3Cover(file) {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head.length < 10 || latin(head, 0, 3) !== "ID3") return null;
    const version = head[3];
    if (version < 2 || version > 4) return null;
    const tag = new Uint8Array(await file.slice(10, 10 + synchsafe(head, 6)).arrayBuffer());
    let offset = 0;
    const headerSize = version === 2 ? 6 : 10;
    while (offset + headerSize <= tag.length) {
      const id = latin(tag, offset, version === 2 ? 3 : 4);
      if (!id || id.charCodeAt(0) === 0) break;
      const frameSize = version === 2
        ? (tag[offset + 3] << 16) | (tag[offset + 4] << 8) | tag[offset + 5]
        : version === 4
          ? synchsafe(tag, offset + 4)
          : u32(tag, offset + 4);
      const start = offset + headerSize;
      const end = start + frameSize;
      if (frameSize <= 0 || end > tag.length) break;
      if (id === "APIC" || id === "PIC") return decodePicture(tag.subarray(start, end), id === "PIC");
      offset = end;
    }
    return null;
  }

  async function readAtom(file, offset) {
    if (offset + 8 > file.size) return null;
    const bytes = new Uint8Array(await file.slice(offset, Math.min(file.size, offset + 16)).arrayBuffer());
    if (bytes.length < 8) return null;
    let size = u32(bytes, 0);
    const type = latin(bytes, 4, 4);
    let header = 8;
    if (size === 1 && bytes.length >= 16) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      size = Number(view.getBigUint64(8));
      header = 16;
    } else if (size === 0) size = file.size - offset;
    if (!Number.isFinite(size) || size < header) return null;
    return { type, size, header };
  }

  async function findCovr(file, start, end) {
    let offset = start;
    while (offset + 8 <= end) {
      const atom = await readAtom(file, offset);
      if (!atom || offset + atom.size > file.size) break;
      const content = offset + atom.header;
      const next = offset + atom.size;
      if (atom.type === "covr") return { start: content, end: next };
      if (atom.type === "moov" || atom.type === "udta" || atom.type === "ilst") {
        const found = await findCovr(file, content, next);
        if (found) return found;
      } else if (atom.type === "meta") {
        const found = await findCovr(file, content + 4, next);
        if (found) return found;
      }
      offset = next;
    }
    return null;
  }

  async function readM4aCover(file) {
    const covr = await findCovr(file, 0, file.size);
    if (!covr) return null;
    const bytes = new Uint8Array(await file.slice(covr.start, covr.end).arrayBuffer());
    let offset = 0;
    while (offset + 16 <= bytes.length) {
      const size = u32(bytes, offset);
      const type = latin(bytes, offset + 4, 4);
      if (size < 16 || offset + size > bytes.length) break;
      if (type === "data") return imageBlob(bytes.subarray(offset + 16, offset + size));
      offset += size;
    }
    return imageBlob(bytes);
  }

  async function readCover(file) {
    const name = file.name.toLowerCase();
    try {
      if (name.endsWith(".m4a") || name.endsWith(".mp4") || /mp4|m4a/.test(file.type)) return await readM4aCover(file);
      return await readMp3Cover(file);
    } catch (_) {
      return null;
    }
  }

  function queueArt(track, file) {
    artQueue.push({ track, file });
    drainArt();
  }

  function drainArt() {
    if (readingArt) return;
    const job = artQueue.shift();
    if (!job) return;
    readingArt = true;
    readCover(job.file).then((blob) => {
      if (blob && queue.includes(job.track)) adoptArt(job.track, blob);
    }).catch(() => {}).finally(() => {
      readingArt = false;
      drainArt();
    });
  }

  function adoptArt(track, blob) {
    track.artUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      if (!queue.includes(track)) return;
      const canvas = document.createElement("canvas");
      const size = 512;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const scale = Math.max(size / image.width, size / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      ctx.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      track.sessionArt = canvas.toDataURL("image/jpeg", 0.82);
      paintArt(track);
      if (current() === track) bindSession();
    };
    image.src = track.artUrl;
    paintArt(track);
  }

  function paintArt(track) {
    const src = track.artUrl || placeholderUrl;
    const thumb = queueEl.querySelector(`[data-id="${CSS.escape(track.id)}"] .thumb`);
    if (thumb) thumb.src = src;
    const shown = current() || queue[0];
    if (shown === track) {
      cover.src = src;
      cover.alt = `${track.title} artwork`;
    }
  }

  function bindSession() {
    if (!("mediaSession" in navigator)) return;
    const track = current();
    const session = navigator.mediaSession;
    if (track) {
      const art = track.sessionArt || placeholderUrl;
      try {
        session.metadata = new MediaMetadata({
          title: track.title,
          artist: "mp3dipper",
          album: `${currentIndex + 1} of ${queue.length}`,
          artwork: [{ src: art, sizes: "512x512", type: art.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png" }],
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
    queue.forEach(releaseTrack);
  });

  render();
})();
