(() => {
  // receiver/now-playing.ts
  function validId(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  }
  function list(raw, active, kind) {
    if (!Array.isArray(raw) || raw.length > 64 || !(active === null || validId(active)))
      return;
    const items = [];
    const seen = new Set;
    for (const value of raw) {
      if (!value || typeof value !== "object" || !("label" in value) || !("index" in value))
        return;
      const { index, label } = value;
      const supported = "supported" in value ? value.supported : true;
      if (!validId(index) || seen.has(index) || typeof supported !== "boolean" || typeof label !== "string" || label.length > 96 || !label.trim())
        return;
      seen.add(index);
      items.push({ index, label: label.trim(), supported });
    }
    if (active !== null && !seen.has(active))
      return;
    if (kind === "subtitle" && items.length) {
      items.unshift({ index: null, label: "Off", supported: true });
    }
    return { items, active };
  }
  function selected(rows) {
    return Math.max(0, rows.items.findIndex((item) => item.index === rows.active));
  }
  function formatClock(secs) {
    const t = Math.max(0, Math.floor(secs));
    const h = Math.floor(t / 3600);
    const m = Math.floor(t % 3600 / 60);
    const s = t % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
  }
  function element(id) {
    return typeof document === "undefined" ? null : document.getElementById?.("iris-" + id) ?? null;
  }
  function text(id, value) {
    const target = element(id);
    if (target && target.textContent !== value)
      target.textContent = value;
  }

  class NowPlaying {
    loadId;
    title;
    detail;
    owner;
    read;
    send;
    page;
    snapshot;
    column = "audio";
    row = 0;
    serial = 0;
    pending;
    hideTimer;
    notice = "";
    constructor(loadId, title, detail, owner, read, send) {
      this.loadId = loadId;
      this.title = title;
      this.detail = detail;
      this.owner = owner;
      this.read = read;
      this.send = send;
    }
    receive(sender, data) {
      if (data.loadId !== this.loadId || this.owner && this.owner !== sender)
        return;
      if (data.type === "tracks" && validId(data.revision)) {
        if (this.snapshot && data.revision <= this.snapshot.revision)
          return;
        const audio = list(data.audio, data.activeAudio, "audio");
        const subtitle = list(data.subtitle, data.activeSubtitle, "subtitle");
        if (!audio || !subtitle)
          return;
        this.owner = sender;
        const held = this.snapshot?.[this.column].items[this.row];
        this.snapshot = { revision: data.revision, audio, subtitle };
        this.clearPending();
        this.notice = "";
        this.focus(this.column, held);
        this.render();
      } else if (sender === this.owner && data.type === "showControls" && (data.menu === "tracks" || data.menu === "playback")) {
        this.open(data.menu);
      } else if (sender === this.owner && data.type === "trackResult" && this.pending && !this.pending.acknowledged && this.snapshot && data.revision === this.snapshot.revision && data.requestId === this.pending.requestId && typeof data.ok === "boolean") {
        if (performance.now() >= this.pending.deadline)
          this.fail("No reply from iPhone");
        else if (!data.ok)
          this.fail("Couldn’t change track");
        else
          this.pending.acknowledged = true;
      }
    }
    focus(kind, held) {
      if (!this.snapshot)
        return;
      const other = kind === "audio" ? "subtitle" : "audio";
      const { [kind]: wanted, [other]: spare } = this.snapshot;
      this.column = wanted.items.length || !spare.items.length ? kind : other;
      const rows = this.snapshot[this.column];
      const kept = held ? rows.items.findIndex((item) => item.index === held.index && item.label === held.label) : -1;
      this.row = kept < 0 || this.column !== kind ? selected(rows) : kept;
    }
    clearPending() {
      if (this.pending)
        clearTimeout(this.pending.timer);
      this.pending = undefined;
    }
    fail(message) {
      this.clearPending();
      this.notice = message;
      this.render();
    }
    choose() {
      const current = this.snapshot;
      if (!current || !this.owner || this.pending)
        return;
      const rows = current[this.column];
      const item = rows.items[this.row];
      if (!item || !item.supported || item.index === rows.active)
        return;
      const movieTime = this.read().position;
      if (movieTime === undefined || !Number.isFinite(movieTime) || movieTime < 0) {
        this.fail("Playback isn’t ready");
        return;
      }
      let change;
      if (this.column === "audio") {
        if (item.index === null)
          return;
        change = { track: "audio", index: item.index };
      } else {
        change = { track: "subtitle", index: item.index };
      }
      const requestId = ++this.serial;
      const timeout = 15000;
      this.pending = {
        requestId,
        acknowledged: false,
        deadline: performance.now() + timeout,
        timer: setTimeout(() => this.fail(this.pending?.acknowledged ? "Track not confirmed" : "No reply from iPhone"), timeout)
      };
      if (!this.send(this.owner, {
        iris: 1,
        stage: "trackRequest",
        loadId: this.loadId,
        revision: current.revision,
        requestId,
        movieTime,
        ...change
      }))
        this.fail("iPhone disconnected");
    }
    resetTimer() {
      if (this.hideTimer !== undefined)
        clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => this.hide(), this.page === "tracks" ? 25000 : 5000);
    }
    open(page) {
      this.page = page;
      this.notice = "";
      this.focus("audio");
      this.resetTimer();
      this.render();
    }
    hide() {
      if (this.hideTimer !== undefined)
        clearTimeout(this.hideTimer);
      this.hideTimer = undefined;
      this.page = undefined;
      const panel = element("panel");
      if (panel)
        panel.hidden = true;
    }
    dispose() {
      this.clearPending();
      this.hide();
      for (const id of ["title", "detail", "audio", "subtitle", "state", "time", "left"])
        text(id, "");
    }
    key(key) {
      if (!this.owner)
        return false;
      const enter = key === "Enter" || key === "Select";
      if (!this.page) {
        if (key !== "ArrowUp" && key !== "ArrowDown")
          return false;
        this.open(key === "ArrowUp" ? "playback" : "tracks");
        return true;
      }
      if (key === "Escape" || key === "Backspace" || key === "GoBack" || key === "BrowserBack") {
        this.hide();
        return true;
      }
      const horizontal = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
      const vertical = key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0;
      if (!enter && !horizontal && !vertical)
        return false;
      this.resetTimer();
      this.notice = "";
      if (this.page === "playback") {
        if (vertical < 0)
          this.open("tracks");
        else if (vertical)
          this.hide();
        return vertical !== 0;
      }
      const last = (this.snapshot?.[this.column].items.length ?? 0) - 1;
      if (enter)
        this.choose();
      else if (horizontal)
        this.focus(horizontal < 0 ? "subtitle" : "audio");
      else if (vertical > 0 && this.row >= last)
        this.open("playback");
      else
        this.row = Math.max(0, this.row + vertical);
      this.render();
      return true;
    }
    refresh() {
      if (!this.page)
        return;
      const { position, duration, paused, waiting } = this.read();
      const known = duration !== undefined && Number.isFinite(duration) && duration > 0;
      const time = position !== undefined && Number.isFinite(position) && position >= 0 ? position : undefined;
      text("time", time === undefined ? "–:––" : formatClock(time));
      text("left", known && time !== undefined ? "-" + formatClock(duration - time) : "");
      const played = known && time !== undefined ? Math.min(100, 100 * time / duration) + "%" : "0%";
      for (const id of ["progress", "lead"]) {
        const target = element(id);
        if (target)
          target.style.width = played;
      }
      const news = this.pending ? "Changing track…" : this.notice || (waiting ? "Waiting…" : "");
      text("state", news || (paused ? "Paused" : "Playing"));
      element("state")?.classList.toggle("quiet", !news);
    }
    render() {
      if (!this.page)
        return;
      const panel = element("panel");
      const menu = element("tracks");
      if (!panel || !menu)
        return;
      panel.hidden = false;
      menu.hidden = this.page !== "tracks";
      panel.classList.toggle("menu", !menu.hidden);
      text("title", this.title);
      text("detail", this.detail);
      this.refresh();
      for (const kind of ["audio", "subtitle"]) {
        const current = !menu.hidden && this.column === kind;
        element(kind + "-button")?.classList.toggle("focused", current);
        menu.classList.toggle(kind, current);
      }
      if (menu.hidden)
        return;
      for (const kind of ["audio", "subtitle"]) {
        const column = element(kind);
        if (!column)
          continue;
        const rows = this.snapshot?.[kind];
        column.textContent = "";
        if (!rows?.items.length) {
          column.textContent = this.snapshot ? "None available" : "Waiting for iPhone…";
          continue;
        }
        const cursor = this.column === kind ? this.row : selected(rows);
        const start = Math.max(0, Math.min(cursor - 2, rows.items.length - 5));
        for (const [offset, item] of rows.items.slice(start, start + 5).entries()) {
          const row = document.createElement("div");
          row.classList.toggle("focused", this.column === kind && start + offset === cursor);
          row.classList.toggle("active", item.index === rows.active);
          row.classList.toggle("unavailable", !item.supported);
          row.textContent = (item.supported ? "" : "Unavailable: ") + item.label;
          column.appendChild(row);
        }
      }
    }
  }

  // receiver/receiver.ts
  var NAMESPACE = "urn:x-cast:app.iris";
  var IOS_PATH = /^\/(?:stream\/[a-f0-9]{64}\/(?:master\.m3u8|audio\.(?:m4b|m4a|mp3|aac))|hls\/[a-f0-9]{64}\/index\.m3u8|media\/[a-f0-9]{64})$/;
  var LOAD_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  var POSTER = /^https:\/\/image\.tmdb\.org\/t\/p\/w(?:500|780|1280)\/[A-Za-z0-9_-]{1,128}\.(?:jpg|png)$/;
  var PATH_PATTERN = /^\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(master\.m3u8|video\.m3u8|video\.mp4|audio\.(?:m4b|m4a|mp3|aac))$/;
  var POSTER_PATTERN = /^\/(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|stream\/[a-f0-9]{64})\/cover\.(?:jpg|jpeg|png|webp)$/;
  var SPEED_TEST_PATH = /^\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/speed-test\.bin$/;
  var SPEED_TEST_MAX_BYTES = 8 * 1024 * 1024;
  var SPEED_TEST_TIMEOUT_MS = 20000;
  var TRACK_RELAY_TIMEOUT_MS = 60000;
  var TOGGLE_CONFIRM_MS = 5000;
  var SEEK_INTENT_MS = 5000;
  var SEEK_ARRIVAL_SECONDS = 2;
  function parseSkipSegments(raw) {
    if (!Array.isArray(raw))
      return [];
    const out = [];
    for (const item of raw) {
      if (!isRecord(item))
        continue;
      const { label, start, end } = item;
      if (typeof label === "string" && label.length > 0 && label.length <= 32 && typeof start === "number" && typeof end === "number" && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start + 2) {
        out.push({ label, start, end });
      }
    }
    return out.slice(0, 16);
  }
  function activeSkipSegment(segments, movieTime) {
    if (!Number.isFinite(movieTime))
      return;
    return segments.find((seg) => movieTime >= seg.start && movieTime + 1 < seg.end);
  }
  function isAudioPath(pathname) {
    return /\/audio\.(?:m4b|m4a|mp3|aac)$/.test(pathname);
  }
  function audioContentType(pathname) {
    if (pathname.endsWith(".mp3"))
      return "audio/mpeg";
    if (pathname.endsWith(".aac"))
      return "audio/aac";
    return "audio/mp4";
  }
  function parseAudiobookPosterUrl(mediaUrl, raw) {
    if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048)
      return;
    let poster;
    try {
      poster = new URL(raw);
    } catch {
      return;
    }
    const mediaPrefix = mediaUrl.pathname.slice(0, mediaUrl.pathname.lastIndexOf("/") + 1);
    if (poster.origin !== mediaUrl.origin || poster.username !== "" || poster.password !== "" || poster.search !== "" || poster.hash !== "" || !poster.pathname.startsWith(mediaPrefix) || !POSTER_PATTERN.test(poster.pathname)) {
      return;
    }
    return poster.href;
  }
  function parseAudiobookChapters(raw) {
    if (!Array.isArray(raw))
      return [];
    const out = [];
    for (const item of raw) {
      if (!isRecord(item))
        continue;
      const { title, start, end } = item;
      if (typeof title === "string" && title.trim().length > 0 && title.length <= 160 && typeof start === "number" && Number.isFinite(start) && start >= 0) {
        const chapter = { title: title.trim(), start };
        if (typeof end === "number" && Number.isFinite(end) && end > start) {
          chapter.end = end;
        }
        out.push(chapter);
      }
    }
    return out.sort((a, b) => a.start - b.start).slice(0, 512);
  }
  function parseAudiobookInfo(mediaUrl, raw) {
    if (!isRecord(raw))
      return;
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (title.length === 0 || title.length > 240)
      return;
    const author = typeof raw.author === "string" && raw.author.trim().length > 0 ? raw.author.trim().slice(0, 160) : undefined;
    const narrator = typeof raw.narrator === "string" && raw.narrator.trim().length > 0 ? raw.narrator.trim().slice(0, 160) : undefined;
    const posterUrl = parseAudiobookPosterUrl(mediaUrl, raw.posterUrl);
    const chapters = parseAudiobookChapters(raw.chapters);
    return {
      title,
      ...author ? { author } : {},
      ...narrator ? { narrator } : {},
      ...posterUrl ? { posterUrl } : {},
      chapters
    };
  }
  function activeAudiobookChapterIndex(chapters, currentTime) {
    if (!Number.isFinite(currentTime) || currentTime < 0 || chapters.length === 0)
      return -1;
    let match = -1;
    for (let i = 0;i < chapters.length; i += 1) {
      if (chapters[i].start <= currentTime) {
        match = i;
      } else {
        break;
      }
    }
    if (match >= 0) {
      const ch = chapters[match];
      if (ch.end !== undefined && currentTime >= ch.end)
        return -1;
    }
    return match;
  }
  function activeAudiobookChapter(chapters, currentTime) {
    const idx = activeAudiobookChapterIndex(chapters, currentTime);
    return idx >= 0 ? chapters[idx] : undefined;
  }
  function formatAudiobookChapterLine(chapters, currentTime) {
    const idx = activeAudiobookChapterIndex(chapters, currentTime);
    if (idx < 0)
      return "";
    const chapter = chapters[idx];
    if (chapters.length <= 1)
      return chapter.title;
    return `Chapter ${idx + 1} of ${chapters.length} · ${chapter.title}`;
  }
  function adjacentAudiobookChapter(chapters, currentTime, delta) {
    if (!Number.isFinite(currentTime) || chapters.length === 0)
      return;
    const idx = activeAudiobookChapterIndex(chapters, Math.max(0, currentTime));
    if (delta > 0) {
      const next = idx < 0 ? 0 : idx + 1;
      return next < chapters.length ? chapters[next] : undefined;
    }
    if (idx < 0)
      return chapters[0];
    const current = chapters[idx];
    if (currentTime - current.start > 3)
      return current;
    return chapters[Math.max(0, idx - 1)];
  }
  function isRecord(value) {
    return typeof value === "object" && value !== null;
  }
  function nonnegativeInteger(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  }
  function presentation(raw) {
    if (!isRecord(raw) || typeof raw.title !== "string" || !raw.title.trim()) {
      return { title: "Now Playing", detail: "", metadata: undefined };
    }
    const title = raw.title.trim().slice(0, 160);
    const first = Array.isArray(raw.images) ? raw.images[0] : undefined;
    const art = isRecord(first) && typeof first.url === "string" && POSTER.test(first.url) ? { images: [{ url: first.url }] } : {};
    if (raw.metadataType === 2 && typeof raw.seriesTitle === "string" && raw.seriesTitle.trim() && nonnegativeInteger(raw.season) && nonnegativeInteger(raw.episode)) {
      const seriesTitle = raw.seriesTitle.trim().slice(0, 160);
      const detail = `Season ${raw.season} · Episode ${raw.episode}`;
      return {
        title: seriesTitle,
        detail: title === detail ? detail : detail + " · " + title,
        metadata: {
          metadataType: 2,
          title,
          seriesTitle,
          season: raw.season,
          episode: raw.episode,
          ...art
        }
      };
    }
    if (raw.metadataType === 1) {
      const subtitle = typeof raw.subtitle === "string" ? raw.subtitle.trim().slice(0, 96) : "";
      return { title, detail: subtitle, metadata: { metadataType: 1, title, subtitle, ...art } };
    }
    return { title, detail: "", metadata: { metadataType: 0, title, ...art } };
  }
  function mp4SubtitleTrack(mediaUrl, tracks) {
    if (!Array.isArray(tracks) || tracks.length !== 1)
      return;
    const track = tracks[0];
    const trackContentId = new URL("./subtitles.vtt", mediaUrl).href;
    if (!isRecord(track) || track.trackId !== 1 || track.type !== "TEXT" || track.subtype !== "SUBTITLES" || track.trackContentId !== trackContentId || track.trackContentType !== "text/vtt") {
      return;
    }
    return {
      trackId: 1,
      type: "TEXT",
      subtype: "SUBTITLES",
      name: "Subtitles",
      trackContentId,
      trackContentType: "text/vtt"
    };
  }
  function parseNetworkTestUrl(raw) {
    if (typeof raw !== "string")
      return;
    try {
      const url = new URL(raw);
      if (url.protocol === "http:" && /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) && url.port && !url.username && !url.password && !url.search && !url.hash && SPEED_TEST_PATH.test(url.pathname)) {
        return url;
      }
    } catch {}
    return;
  }
  async function measureNetworkTransfer(url, expectedBytes, signal) {
    const start = performance.now();
    const response = await fetch(url, {
      signal,
      credentials: "omit",
      redirect: "error",
      cache: "no-store"
    });
    if (response.status !== 200 || response.headers.get("Content-Type") !== "application/octet-stream" || response.headers.get("Content-Length") !== String(expectedBytes) || !response.body) {
      throw new Error("Invalid speed test response");
    }
    const reader = response.body.getReader();
    let bytes = 0;
    for (;; ) {
      const chunk = await reader.read();
      if (chunk.done)
        break;
      bytes += chunk.value.byteLength;
      if (bytes > expectedBytes)
        throw new Error("Speed test response exceeded the expected size");
    }
    const elapsedMs = performance.now() - start;
    if (bytes !== expectedBytes || elapsedMs <= 0)
      throw new Error("Incomplete speed test transfer");
    return { bytes, elapsedMs };
  }
  function parseTrackSelection(payload) {
    if (payload.track === "audio" && nonnegativeInteger(payload.index)) {
      return { track: "audio", index: payload.index };
    }
    if (payload.track === "subtitle" && (payload.index === null || nonnegativeInteger(payload.index))) {
      return { track: "subtitle", index: payload.index };
    }
    return;
  }
  function isDelivery(value) {
    return value === "mp4" || value === "ts-hls" || value === "fmp4-hls" || value === "audio";
  }
  function isHlsEngine(value) {
    return value === "shaka" || value === "mpl" || value === "hlsjs";
  }
  function resolveBootStrategy(search) {
    let rawEngine = null;
    if (search !== "") {
      try {
        if (typeof URLSearchParams === "function") {
          rawEngine = new URLSearchParams(search).get("hls");
        } else {
          const normalizedSearch = search.startsWith("?") ? search : `?${search}`;
          rawEngine = new URL(`http://iris.local/${normalizedSearch}`).searchParams.get("hls");
        }
      } catch {
        rawEngine = null;
      }
    }
    if (isHlsEngine(rawEngine)) {
      return {
        engine: rawEngine,
        source: "query",
        useShakaForHls: rawEngine === "shaka",
        skipPlayersLoad: rawEngine === "hlsjs"
      };
    }
    return {
      engine: "shaka",
      source: "default",
      useShakaForHls: true,
      skipPlayersLoad: false
    };
  }
  function parseMediaUrl(raw, ios) {
    if (typeof raw !== "string" || raw.length > 512)
      return null;
    let url;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    const octets = url.hostname.split(".");
    if (octets.length !== 4 || octets.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) {
      return null;
    }
    const a = Number(octets[0]);
    const b = Number(octets[1]);
    const privateAddress = a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168;
    if (!privateAddress || url.protocol !== "http:" && url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.search !== "" && (!url.pathname.endsWith(".m3u8") || !/^\?irisEpoch=[1-9]\d{0,19}$/.test(url.search)) || url.hash !== "" || (ios ? !IOS_PATH.test(url.pathname) || !url.port || raw !== url.origin + url.pathname : !PATH_PATTERN.test(url.pathname))) {
      return null;
    }
    return url;
  }
  function mseType(type) {
    if (typeof MediaSource === "undefined" || typeof MediaSource.isTypeSupported !== "function") {
      return null;
    }
    try {
      const supported = MediaSource.isTypeSupported(type);
      return typeof supported === "boolean" ? supported : null;
    } catch {
      return null;
    }
  }
  async function queryMediaDecodingInfo(config) {
    if (typeof navigator === "undefined" || typeof navigator.mediaCapabilities?.decodingInfo !== "function") {
      return null;
    }
    let timer;
    try {
      const info = await Promise.race([
        navigator.mediaCapabilities.decodingInfo(config),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), 500);
        })
      ]);
      return typeof info?.supported === "boolean" ? info.supported : null;
    } catch {
      return null;
    } finally {
      if (timer !== undefined)
        clearTimeout(timer);
    }
  }
  function queryHdrDecoding(transferFunction) {
    return queryMediaDecodingInfo({
      type: "media-source",
      video: {
        contentType: 'video/mp4; codecs="hvc1.2.4.L153.B0"',
        width: 3840,
        height: 2160,
        bitrate: 25000000,
        framerate: 60,
        transferFunction,
        colorGamut: "rec2020"
      }
    });
  }
  async function queryMediaCapabilities() {
    const [hdr10, hlg, multichannelAac] = await Promise.all([
      queryHdrDecoding("pq"),
      queryHdrDecoding("hlg"),
      queryMediaDecodingInfo({
        type: "media-source",
        audio: {
          contentType: 'audio/mp4; codecs="mp4a.40.2"',
          channels: "5.1",
          bitrate: 384000,
          samplerate: 48000
        }
      })
    ]);
    return { hdr10, hlg, multichannelAac };
  }
  function probeCapabilities(context, mp4SidecarSubtitles, cachedMediaCaps) {
    const canDisplay = (mime, codecs, width, height, fps) => {
      if (typeof context.canDisplayType !== "function")
        return null;
      try {
        const supported = context.canDisplayType(mime, codecs, width, height, fps);
        return typeof supported === "boolean" ? supported : null;
      } catch {
        return null;
      }
    };
    const multichannelAac = cachedMediaCaps?.multichannelAac;
    const flags = cast.framework.system.DeviceCapabilities;
    let devices;
    try {
      devices = context.getDeviceCapabilities?.();
    } catch {}
    const flag = (key) => {
      const value = key && devices?.[key];
      return typeof value === "boolean" ? value : null;
    };
    return {
      nowPlaying: 1,
      mp4SidecarSubtitles,
      ...typeof multichannelAac === "boolean" ? { multichannelAac } : {},
      display: {
        avc: canDisplay("video/mp4", "avc1.640029"),
        hevcMain: canDisplay("video/mp4", "hvc1.1.6.L120.B0"),
        hevcMain10: canDisplay("video/mp4", "hvc1.2.4.L153.B0"),
        hevcHev1: canDisplay("video/mp4", "hev1.2.4.L153.B0"),
        eac3: canDisplay("audio/mp4", "ec-3"),
        avc4k60: canDisplay("video/mp4", "avc1.640033", 3840, 2160, 60),
        hevcMain4k60: canDisplay("video/mp4", "hvc1.1.6.L153.B0", 3840, 2160, 60),
        hevcMain10_4k60: canDisplay("video/mp4", "hvc1.2.4.L153.B0", 3840, 2160, 60),
        hdr: flag(flags?.IS_HDR_SUPPORTED),
        dolbyVision: flag(flags?.IS_DV_SUPPORTED),
        hdr10: null,
        hlg: null,
        aac: canDisplay("audio/mp4", "mp4a.40.2"),
        ac3: canDisplay("audio/mp4", "ac-3"),
        opus: canDisplay("audio/mp4", "opus"),
        atmos: flag(flags?.IS_DOLBY_ATMOS_SUPPORTED)
      },
      mse: {
        avc: mseType('video/mp4; codecs="avc1.640029"'),
        hvc1Main: mseType('video/mp4; codecs="hvc1.1.6.L120.B0"'),
        hvc1Main10: mseType('video/mp4; codecs="hvc1.2.4.L153.B0"'),
        hev1Main10: mseType('video/mp4; codecs="hev1.2.4.L153.B0"'),
        avc4k60: mseType('video/mp4; codecs="avc1.640033"'),
        hvc1Main4k60: mseType('video/mp4; codecs="hvc1.1.6.L153.B0"'),
        hvc1Main10_4k60: mseType('video/mp4; codecs="hvc1.2.4.L153.B0"'),
        hev1Main10_4k60: mseType('video/mp4; codecs="hev1.2.4.L153.B0"'),
        aac: mseType('audio/mp4; codecs="mp4a.40.2"'),
        ac3: mseType('audio/mp4; codecs="ac-3"'),
        eac3: mseType('audio/mp4; codecs="ec-3"'),
        opus: mseType('audio/mp4; codecs="opus"'),
        hdr10: cachedMediaCaps?.hdr10 ?? null,
        hlg: cachedMediaCaps?.hlg ?? null
      }
    };
  }
  function closeBuffering(active, now) {
    if (active.bufferingStartedAt === null)
      return;
    active.rebufferDurationMs += Math.max(0, now - active.bufferingStartedAt);
    active.bufferingStartedAt = null;
  }
  function bootstrapReceiver(bootstrap) {
    if (typeof cast === "undefined")
      return;
    const framework = cast.framework;
    const context = framework.CastReceiverContext.getInstance();
    const player = context.getPlayerManager();
    const messages = framework.messages;
    const event = framework.events.EventType;
    const search = bootstrap?.search ?? (typeof location !== "undefined" && typeof location.search === "string" ? location.search : "");
    const bootStrategy = resolveBootStrategy(search);
    let session;
    let overlay;
    const recentLoads = new Set;
    const closeOverlay = () => {
      overlay?.dispose();
      overlay = undefined;
    };
    const disconnect = framework.system.EventType?.SENDER_DISCONNECTED;
    if (disconnect)
      context.addEventListener?.(disconnect, ({ senderId }) => {
        if (senderId && senderId === overlay?.owner)
          closeOverlay();
      });
    const retiredMediaSessions = new Set;
    const retireMediaSession = () => {
      const id = session?.mediaSessionId;
      if (id === undefined)
        return;
      retiredMediaSessions.add(id);
      if (retiredMediaSessions.size > 32) {
        const oldest = retiredMediaSessions.values().next().value;
        if (oldest !== undefined)
          retiredMediaSessions.delete(oldest);
      }
    };
    let networkTest;
    let pendingTrack;
    let nextTrackId = 0;
    let activeHlsAdapter;
    let mediaCaps = { hdr10: null, hlg: null, multichannelAac: null };
    let mediaCapsReady = false;
    const mediaCapsPromise = typeof navigator !== "undefined" && typeof navigator.mediaCapabilities?.decodingInfo === "function" ? queryMediaCapabilities().then((result) => {
      mediaCaps = result;
      mediaCapsReady = true;
      return result;
    }) : undefined;
    const resolveHlsAdapter = () => {
      if (bootstrap?.hlsAdapter)
        return bootstrap.hlsAdapter;
      return typeof __irisHlsAdapter !== "undefined" ? __irisHlsAdapter : undefined;
    };
    const resolveMediaElement = () => {
      if (bootstrap?.mediaElement)
        return bootstrap.mediaElement;
      if (typeof player.getMediaElement === "function") {
        const element = player.getMediaElement();
        if (element)
          return element;
      }
      if (typeof document !== "undefined" && typeof document.querySelector === "function") {
        return document.querySelector("video");
      }
      return null;
    };
    const destroyActiveHlsAdapter = () => {
      if (!activeHlsAdapter)
        return;
      const adapter = activeHlsAdapter;
      activeHlsAdapter = undefined;
      adapter.destroy();
    };
    const takePendingTrack = () => {
      const pending = pendingTrack;
      pendingTrack = undefined;
      if (pending)
        clearTimeout(pending.timeout);
      return pending;
    };
    const clearPendingTrack = (error) => {
      const pending = takePendingTrack();
      if (!pending)
        return;
      send(pending.requester, {
        iris: 1,
        type: "trackResult",
        requestId: pending.requestId,
        ok: false,
        error
      });
    };
    const makeInvalidParamsError = () => {
      const failure = new messages.ErrorData(messages.ErrorType.LOAD_FAILED);
      failure.reason = messages.ErrorReason.INVALID_PARAMS;
      return failure;
    };
    const send = (senderId, data) => {
      try {
        context.sendCustomMessage(NAMESPACE, senderId, data);
        return true;
      } catch {
        return false;
      }
    };
    const report = (stage, now, eventData, hlsEngine) => {
      if (!session)
        return;
      const data = {
        iris: 1,
        stage,
        elapsedMs: Math.max(0, Math.round(now - session.started))
      };
      if (typeof eventData?.detailedErrorCode === "number" && Number.isInteger(eventData.detailedErrorCode)) {
        data.code = eventData.detailedErrorCode;
      }
      if (stage === "load") {
        const capabilities = probeCapabilities(context, !bootStrategy.skipPlayersLoad, mediaCaps);
        data.capabilities = capabilities;
        if (typeof capabilities.display.hevcMain10 === "boolean") {
          data.hevc = capabilities.display.hevcMain10;
        }
        if (typeof capabilities.display.avc === "boolean") {
          data.avc = capabilities.display.avc;
        }
        if (hlsEngine !== undefined) {
          data.hlsEngine = hlsEngine;
        }
      } else if (stage === "buffering") {
        data.rebufferCount = session.rebufferCount;
        data.rebufferDurationMs = Math.round(session.rebufferDurationMs);
        if (typeof eventData?.isBuffering === "boolean") {
          data.isBuffering = eventData.isBuffering;
        }
      } else if (stage === "playing" || stage === "error" || stage === "finished") {
        data.rebufferCount = session.rebufferCount;
        data.rebufferDurationMs = Math.round(session.rebufferDurationMs);
        if (session.pendingSeekToPlayingMs !== null) {
          data.seekToPlayingMs = session.pendingSeekToPlayingMs;
          session.pendingSeekToPlayingMs = null;
        }
      }
      if (session.senderId)
        send(session.senderId, data);
    };
    const interceptLoad = (request) => {
      const media = request?.media;
      const customData = media?.customData;
      const iris = isRecord(customData) && isRecord(customData.iris) ? customData.iris : null;
      const ios = iris?.loadId !== undefined;
      const loadId = typeof iris?.loadId === "string" && LOAD_ID.test(iris.loadId) ? iris.loadId : undefined;
      const url = parseMediaUrl(media?.contentId || (ios ? media?.contentUrl : undefined), ios);
      const isHls = url?.pathname.endsWith(".m3u8") ?? false;
      const isAudio = url ? isAudioPath(url.pathname) : false;
      const delivery = iris && isDelivery(iris.delivery) ? iris.delivery : null;
      const deliveryMatchesUrl = isHls ? delivery === "ts-hls" || delivery === "fmp4-hls" : isAudio ? delivery === "audio" : delivery === "mp4";
      if (!request || !url || iris?.version !== 1 || !delivery || ios && (!loadId || recentLoads.has(loadId) || delivery === "ts-hls" || iris.hlsEngine !== undefined || iris.movieOffset !== undefined || iris.seekRestart === true || media?.tracks !== undefined || media?.contentUrl !== undefined && media.contentUrl !== url.href) || !deliveryMatchesUrl) {
        return makeInvalidParamsError();
      }
      let audiobook;
      if (delivery === "audio") {
        audiobook = parseAudiobookInfo(url, iris.audiobook);
        if (!audiobook) {
          return makeInvalidParamsError();
        }
      }
      let requestedEngine;
      if ("hlsEngine" in iris && iris.hlsEngine !== undefined) {
        if (!isHlsEngine(iris.hlsEngine)) {
          return makeInvalidParamsError();
        }
        requestedEngine = iris.hlsEngine;
      }
      let effectiveHlsEngine;
      let hlsAdapterForLoad;
      let mediaElementForLoad = null;
      if (delivery === "mp4" || delivery === "audio") {
        if (bootStrategy.skipPlayersLoad) {
          return makeInvalidParamsError();
        }
      } else {
        effectiveHlsEngine = requestedEngine ?? bootStrategy.engine;
        if (effectiveHlsEngine === "hlsjs") {
          hlsAdapterForLoad = resolveHlsAdapter();
          mediaElementForLoad = resolveMediaElement();
          if (!hlsAdapterForLoad || !mediaElementForLoad) {
            return makeInvalidParamsError();
          }
        } else if (bootStrategy.skipPlayersLoad) {
          return makeInvalidParamsError();
        }
      }
      let subtitle;
      if (delivery === "mp4" && media?.tracks !== undefined) {
        subtitle = mp4SubtitleTrack(url, media.tracks);
        if (!subtitle)
          return makeInvalidParamsError();
      }
      const normalized = new messages.MediaInformation;
      normalized.contentId = url.href;
      normalized.contentUrl = url.href;
      normalized.contentType = isHls ? "application/x-mpegurl" : isAudio ? audioContentType(url.pathname) : "video/mp4";
      normalized.streamType = isHls && !ios ? messages.StreamType.LIVE : messages.StreamType.BUFFERED;
      const info = presentation(ios && !audiobook ? media?.metadata : undefined);
      if (audiobook) {
        const subtitleText = [audiobook.author, audiobook.narrator].filter(Boolean).join(" · ");
        normalized.metadata = {
          metadataType: 4,
          title: audiobook.title,
          ...subtitleText ? { subtitle: subtitleText } : {},
          ...audiobook.posterUrl ? { images: [{ url: audiobook.posterUrl }] } : {}
        };
      } else if (info.metadata) {
        normalized.metadata = info.metadata;
      }
      let validDuration;
      if (typeof media?.duration === "number" && Number.isFinite(media.duration) && media.duration > 0) {
        validDuration = media.duration;
        normalized.duration = validDuration;
      }
      if (delivery === "fmp4-hls") {
        if (messages.HlsSegmentFormat) {
          normalized.hlsSegmentFormat = messages.HlsSegmentFormat.FMP4;
        }
        if (messages.HlsVideoSegmentFormat) {
          normalized.hlsVideoSegmentFormat = messages.HlsVideoSegmentFormat.FMP4;
        }
      } else if (delivery === "ts-hls") {
        if (messages.HlsSegmentFormat?.TS) {
          normalized.hlsSegmentFormat = messages.HlsSegmentFormat.TS;
        }
        if (messages.HlsVideoSegmentFormat?.TS) {
          normalized.hlsVideoSegmentFormat = messages.HlsVideoSegmentFormat.TS;
        }
      }
      const senderId = typeof request.senderId === "string" && request.senderId ? request.senderId : undefined;
      const movieOffset = isHls && typeof iris.movieOffset === "number" && Number.isFinite(iris.movieOffset) && iris.movieOffset >= 0 ? iris.movieOffset : undefined;
      const restartableDuration = isHls && iris.seekRestart === true && senderId && messages.MessageType.SEEK && typeof player.getLiveSeekableRange === "function" ? validDuration : undefined;
      if (restartableDuration !== undefined) {
        normalized.customData = {
          iris: {
            version: 1,
            seekRestart: true,
            ...movieOffset === undefined ? {} : { movieOffset }
          }
        };
      }
      const nextAssetUrl = url.origin + url.pathname.slice(0, url.pathname.lastIndexOf("/"));
      if (pendingTrack && (pendingTrack.assetUrl !== nextAssetUrl || pendingTrack.owner !== senderId)) {
        clearPendingTrack("Playback changed during track selection");
      }
      networkTest?.abort();
      closeOverlay();
      dropRemoteIntent();
      destroyActiveHlsAdapter();
      if (delivery !== "mp4" && delivery !== "audio" && hlsAdapterForLoad && mediaElementForLoad) {
        player.setMediaElement?.(mediaElementForLoad);
        const adapterOptions = { delivery };
        if (validDuration !== undefined) {
          adapterOptions.duration = validDuration;
        }
        hlsAdapterForLoad.load(url.href, mediaElementForLoad, adapterOptions);
        activeHlsAdapter = hlsAdapterForLoad;
      }
      request.media = normalized;
      if (subtitle) {
        normalized.tracks = [subtitle];
        request.activeTrackIds = [subtitle.trackId];
      } else {
        delete request.activeTrackIds;
      }
      delete request.queueData;
      const now = performance.now();
      retireMediaSession();
      session = {
        senderId,
        assetUrl: nextAssetUrl,
        contentUrl: url.href,
        mediaSessionId: undefined,
        duration: validDuration,
        restartableDuration,
        movieOffset: movieOffset ?? 0,
        skipSegments: parseSkipSegments(iris.skipSegments),
        ...audiobook ? { audiobook } : {},
        started: now,
        hasStartedPlaying: false,
        isSeeking: false,
        isPaused: request.autoplay === false,
        seekStartedWhilePaused: false,
        bufferingStartedAt: null,
        seekStartedAt: null,
        rebufferCount: 0,
        rebufferDurationMs: 0,
        pendingSeekToPlayingMs: null
      };
      if (loadId) {
        recentLoads.add(loadId);
        if (recentLoads.size > 64) {
          const oldest = recentLoads.values().next().value;
          if (oldest)
            recentLoads.delete(oldest);
        }
        overlay = new NowPlaying(loadId, info.title, info.detail, senderId, () => {
          const paused = session?.isPaused === true;
          return {
            position: player.getCurrentTimeSec?.(),
            duration: filmDuration(),
            paused,
            waiting: !!session && (session.isSeeking || session.bufferingStartedAt !== null || !paused && !session.hasStartedPlaying)
          };
        }, (owner, trackReq) => {
          const movieTime = pendingSeekTarget() ?? seekIntentBase(trackReq.movieTime);
          flushPendingSeek();
          return send(owner, { ...trackReq, movieTime });
        });
      }
      report("load", now, undefined, effectiveHlsEngine);
      syncAudiobookStage();
      return request;
    };
    player.setMessageInterceptor(messages.MessageType.LOAD, interceptLoad);
    if (typeof event.MEDIA_STATUS === "string") {
      player.addEventListener(event.MEDIA_STATUS, (data) => {
        const status = data?.mediaStatus;
        if (!session || session.mediaSessionId !== undefined || !isRecord(status) || !isRecord(status.media))
          return;
        if (status.media.contentId === session.contentUrl && nonnegativeInteger(status.mediaSessionId) && !retiredMediaSessions.has(status.mediaSessionId)) {
          session.mediaSessionId = status.mediaSessionId;
        }
      });
    }
    if (messages.MessageType.SEEK) {
      player.setMessageInterceptor(messages.MessageType.SEEK, (request) => {
        if (!session)
          return request;
        const asked = request.mediaSessionId;
        const known = session.mediaSessionId;
        if (asked !== undefined && (known === undefined ? nonnegativeInteger(asked) && retiredMediaSessions.has(asked) : asked !== known)) {
          return request;
        }
        const range = player.getLiveSeekableRange?.();
        const current = player.getCurrentTimeSec?.();
        const nativeTarget = request.relativeTime !== undefined ? typeof request.relativeTime === "number" && current !== undefined ? current + request.relativeTime : undefined : request.currentTime;
        const data = request.customData;
        const iris = isRecord(data) && isRecord(data.iris) ? data.iris : undefined;
        const target = iris?.version === 1 && typeof iris.movieTime === "number" ? iris.movieTime - session.movieOffset : nativeTarget;
        if (session.restartableDuration !== undefined && typeof target === "number" && Number.isFinite(target) && target + session.movieOffset >= 0 && target < session.restartableDuration && (target < 0 || range && (target < range.start || target > range.end))) {
          const forwarded = send(session.senderId, {
            iris: 1,
            stage: "seekRequest",
            targetTime: target + session.movieOffset,
            movieTime: target + session.movieOffset
          });
          if (forwarded)
            supersedePendingSeek();
          if (forwarded && player.sendStatus && typeof request.senderId === "string" && typeof request.requestId === "number" && Number.isSafeInteger(request.requestId)) {
            player.sendStatus(request.senderId, request.requestId);
            return null;
          }
        } else if (typeof nativeTarget === "number" && Number.isFinite(nativeTarget) && nativeTarget >= 0 && (session.duration === undefined || nativeTarget < session.duration) && (!range || nativeTarget >= range.start && nativeTarget <= range.end)) {
          supersedePendingSeek();
        }
        return request;
      });
    }
    player.addEventListener(event.PLAYER_LOAD_COMPLETE, () => {
      report("loaded", performance.now());
    });
    if (typeof event.PAUSE === "string") {
      player.addEventListener(event.PAUSE, () => {
        if (!session || player.getPlayerState?.() === "PLAYING")
          return;
        session.isPaused = true;
        confirmToggle("pause");
        overlay?.refresh();
        if (session.seekStartedAt !== null) {
          session.seekStartedWhilePaused = true;
        }
        syncAudiobookStage();
      });
    }
    if (typeof event.SEEKING === "string") {
      player.addEventListener(event.SEEKING, () => {
        if (!session)
          return;
        const now = performance.now();
        closeBuffering(session, now);
        session.isSeeking = true;
        session.seekStartedAt = now;
        session.seekStartedWhilePaused = session.isPaused;
        session.pendingSeekToPlayingMs = null;
      });
    }
    if (typeof event.SEEKED === "string") {
      player.addEventListener(event.SEEKED, () => {
        if (!session)
          return;
        const now = performance.now();
        session.isSeeking = false;
        const nowAt = player.getCurrentTimeSec?.();
        if (nowAt !== undefined && Number.isFinite(nowAt))
          seekIntentBase(nowAt + session.movieOffset);
        if (session.isPaused && session.seekStartedAt !== null) {
          session.pendingSeekToPlayingMs = Math.max(0, Math.round(now - session.seekStartedAt));
          session.seekStartedAt = null;
          session.seekStartedWhilePaused = false;
        }
      });
    }
    player.addEventListener(event.BUFFERING, (data) => {
      if (!session)
        return;
      const now = performance.now();
      const explicitFlag = typeof data?.isBuffering === "boolean" ? data.isBuffering : undefined;
      const entering = explicitFlag ?? session.bufferingStartedAt === null;
      if (session.hasStartedPlaying && !session.isSeeking) {
        if (entering) {
          if (session.bufferingStartedAt === null) {
            session.rebufferCount += 1;
            session.bufferingStartedAt = now;
          }
        } else {
          closeBuffering(session, now);
        }
      }
      report("buffering", now, data);
    });
    player.addEventListener(event.PLAYING, () => {
      if (!session || player.getPlayerState?.() === "PAUSED")
        return;
      const now = performance.now();
      closeBuffering(session, now);
      session.hasStartedPlaying = true;
      session.isSeeking = false;
      session.isPaused = false;
      if (session.seekStartedAt !== null) {
        if (!session.seekStartedWhilePaused) {
          session.pendingSeekToPlayingMs = Math.max(0, Math.round(now - session.seekStartedAt));
        }
        session.seekStartedAt = null;
        session.seekStartedWhilePaused = false;
      }
      report("playing", now);
      confirmToggle("play");
      overlay?.refresh();
      syncAudiobookStage();
    });
    player.addEventListener(event.ERROR, (data) => {
      if (!session)
        return;
      const now = performance.now();
      closeBuffering(session, now);
      dropRemoteIntent();
      clearPendingTrack("Playback failed during track selection");
      closeOverlay();
      report("error", now, data);
      destroyActiveHlsAdapter();
    });
    player.addEventListener(event.MEDIA_FINISHED, (data) => {
      if (!session)
        return;
      const now = performance.now();
      closeBuffering(session, now);
      dropRemoteIntent();
      clearPendingTrack("Playback ended during track selection");
      closeOverlay();
      report("finished", now, data);
      retireMediaSession();
      session = undefined;
      syncAudiobookStage();
      destroyActiveHlsAdapter();
    });
    if (typeof context.addCustomMessageListener === "function") {
      context.addCustomMessageListener(NAMESPACE, (customEvent) => {
        const payload = customEvent.data;
        if (!isRecord(payload) || payload.iris !== 1)
          return;
        const senderId = typeof customEvent.senderId === "string" ? customEvent.senderId : undefined;
        if (payload.loadId !== undefined && payload.type !== "capabilities") {
          if (senderId)
            overlay?.receive(senderId, payload);
          return;
        }
        if (payload.type === "capabilities" && senderId) {
          if (payload.requestId !== undefined && !nonnegativeInteger(payload.requestId))
            return;
          const correlation = payload.requestId === undefined ? {} : { requestId: payload.requestId };
          const reply = () => {
            send(senderId, {
              iris: 1,
              stage: "capabilities",
              ...correlation,
              capabilities: probeCapabilities(context, !bootStrategy.skipPlayersLoad, mediaCaps)
            });
          };
          if (!mediaCapsPromise || mediaCapsReady)
            reply();
          else
            mediaCapsPromise.then(reply);
        } else if (payload.type === "networkSpeedTest" && senderId && nonnegativeInteger(payload.requestId)) {
          const requestId = payload.requestId;
          const fail = (error) => {
            send(senderId, { iris: 1, type: "networkSpeedResult", requestId, ok: false, error });
          };
          if (session || networkTest) {
            fail("The Iris receiver is in use");
            return;
          }
          const url = parseNetworkTestUrl(payload.url);
          const bytes = payload.bytes;
          if (!url || !nonnegativeInteger(bytes) || bytes === 0 || bytes > SPEED_TEST_MAX_BYTES) {
            fail("Invalid speed test request");
            return;
          }
          const controller = new AbortController;
          networkTest = controller;
          const timeout = setTimeout(() => controller.abort(), SPEED_TEST_TIMEOUT_MS);
          measureNetworkTransfer(url, bytes, controller.signal).then((measurement) => {
            send(senderId, {
              iris: 1,
              type: "networkSpeedResult",
              requestId,
              ok: true,
              ...measurement
            });
          }).catch(() => fail("Could not complete the HTTP transfer from Iris")).finally(() => {
            clearTimeout(timeout);
            controller.abort();
            if (networkTest === controller) {
              networkTest = undefined;
            }
          });
        } else if (payload.type === "selectTrack" && senderId && nonnegativeInteger(payload.requestId)) {
          const requestId = payload.requestId;
          const fail = (error) => {
            send(senderId, { iris: 1, type: "trackResult", requestId, ok: false, error });
          };
          const change = parseTrackSelection(payload);
          if (!change) {
            fail("Invalid track selection");
            return;
          }
          const current = player.getCurrentTimeSec?.();
          const owner = session?.senderId;
          const movieTime = current === undefined ? undefined : current + (session?.movieOffset ?? 0);
          if (!session || !owner || session.restartableDuration === undefined || movieTime === undefined || !Number.isFinite(movieTime) || movieTime < 0 || current === undefined || current < 0 || current >= session.restartableDuration) {
            fail("Track switching requires an active Iris HLS stream with a known playback position");
            return;
          }
          const now = performance.now();
          if (pendingTrack && pendingTrack.expiresAt <= now) {
            clearPendingTrack("Track selection timed out");
          }
          if (pendingTrack) {
            fail("A track change is already in progress");
            return;
          }
          nextTrackId = (nextTrackId + 1) % 4294967296;
          if (!send(owner, {
            iris: 1,
            stage: "trackRequest",
            requestId: nextTrackId,
            movieTime,
            ...change
          })) {
            fail("The Iris sender is disconnected");
            return;
          }
          const relayId = nextTrackId;
          pendingTrack = {
            requester: senderId,
            requestId,
            relayId,
            owner,
            assetUrl: session.assetUrl,
            expiresAt: now + TRACK_RELAY_TIMEOUT_MS,
            timeout: setTimeout(() => {
              if (pendingTrack?.relayId === relayId) {
                clearPendingTrack("Track selection timed out");
              }
            }, TRACK_RELAY_TIMEOUT_MS)
          };
        } else if (payload.type === "trackResult" && pendingTrack && senderId === pendingTrack.owner && payload.requestId === pendingTrack.relayId) {
          if (pendingTrack.expiresAt <= performance.now()) {
            clearPendingTrack("Track selection timed out");
            return;
          }
          const pending = takePendingTrack();
          if (!pending)
            return;
          const sameAsset = session?.assetUrl === pending.assetUrl && session.senderId === pending.owner;
          const outcome = sameAsset && payload.ok === true ? { iris: 1, type: "trackResult", requestId: pending.requestId, ok: true } : {
            iris: 1,
            type: "trackResult",
            requestId: pending.requestId,
            ok: false,
            error: sameAsset && typeof payload.error === "string" ? payload.error : "Playback changed during track selection"
          };
          send(pending.requester, outcome);
        }
      });
    }
    const seekMovieTime = (targetMovieSecs) => {
      if (!session || !Number.isFinite(targetMovieSecs))
        return;
      const clampedMovie = Math.max(0, targetMovieSecs);
      const localTarget = clampedMovie - session.movieOffset;
      if (session.restartableDuration !== undefined) {
        const range = player.getLiveSeekableRange?.();
        if (localTarget < session.restartableDuration && (localTarget < 0 || range && (localTarget < range.start || localTarget > range.end))) {
          const forwarded = send(session.senderId, {
            iris: 1,
            stage: "seekRequest",
            targetTime: clampedMovie,
            movieTime: clampedMovie
          });
          return forwarded ? clampedMovie : undefined;
        }
      }
      if (typeof player.seek === "function") {
        const effectiveLocal = Math.max(0, localTarget);
        const effectiveMovie = session.movieOffset + effectiveLocal;
        player.seek(effectiveLocal);
        return effectiveMovie;
      }
      return;
    };
    let lastBookStagePoster = "";
    const syncAudiobookStage = () => {
      if (typeof document === "undefined" || typeof document.getElementById !== "function")
        return;
      const stage = document.getElementById("iris-audiobook-stage");
      if (!stage)
        return;
      const book = session?.audiobook;
      if (!book || !session) {
        stage.classList.remove("visible");
        lastBookStagePoster = "";
        return;
      }
      stage.classList.add("visible");
      const titleEl = document.getElementById("iris-book-title");
      if (titleEl)
        titleEl.textContent = book.title;
      const authorEl = document.getElementById("iris-book-author");
      if (authorEl) {
        authorEl.textContent = [book.author, book.narrator].filter(Boolean).join(" · ");
      }
      const statusEl = document.getElementById("iris-book-status");
      if (statusEl) {
        statusEl.textContent = session.bufferingStartedAt !== null ? "Buffering" : session.isPaused ? "Paused" : "Playing";
      }
      const posterUrl = book.posterUrl ?? "";
      if (posterUrl !== lastBookStagePoster) {
        lastBookStagePoster = posterUrl;
        const posterEl = document.getElementById("iris-book-poster");
        const backdropEl = document.getElementById("iris-book-backdrop");
        const monogramEl = document.getElementById("iris-book-monogram");
        if (posterEl && backdropEl && monogramEl) {
          if (posterUrl) {
            posterEl.setAttribute("src", posterUrl);
            posterEl.classList.add("loaded");
            backdropEl.style.backgroundImage = `url("${posterUrl}")`;
            monogramEl.textContent = "";
          } else {
            posterEl.removeAttribute("src");
            posterEl.classList.remove("loaded");
            backdropEl.style.backgroundImage = "";
            monogramEl.textContent = book.title.slice(0, 1).toUpperCase();
          }
        }
      }
      const current = Math.max(0, player.getCurrentTimeSec?.() ?? 0);
      const chapterEl = document.getElementById("iris-book-chapter");
      if (chapterEl) {
        chapterEl.textContent = formatAudiobookChapterLine(book.chapters, current);
      }
      const duration = session.duration;
      const elapsedEl = document.getElementById("iris-book-elapsed");
      const remainingEl = document.getElementById("iris-book-remaining");
      const fillEl = document.getElementById("iris-book-progress-fill");
      if (elapsedEl)
        elapsedEl.textContent = formatClock(current);
      if (duration !== undefined && duration > 0) {
        const pct = Math.min(100, Math.max(0, current / duration * 100));
        if (fillEl)
          fillEl.style.width = `${pct.toFixed(2)}%`;
        if (remainingEl)
          remainingEl.textContent = `−${formatClock(Math.max(0, duration - current))}`;
      } else {
        if (fillEl)
          fillEl.style.width = "0%";
        if (remainingEl)
          remainingEl.textContent = "";
      }
    };
    let lastRenderedSkipKey = "";
    const syncSkipOverlay = () => {
      const current = player.getCurrentTimeSec?.();
      const seg = session && current !== undefined && session.skipSegments.length > 0 ? activeSkipSegment(session.skipSegments, current + session.movieOffset) : undefined;
      const key = seg ? `${seg.label}:${seg.start}:${seg.end}` : "";
      if (key !== lastRenderedSkipKey) {
        lastRenderedSkipKey = key;
        if (typeof document !== "undefined") {
          const pill = document.getElementById("iris-skip-pill");
          const label = document.getElementById("iris-skip-label");
          if (pill && label) {
            if (seg) {
              label.textContent = seg.label;
              pill.classList.add("visible");
            } else {
              pill.classList.remove("visible");
            }
          }
        }
      }
      return seg;
    };
    let osdHideTimer;
    let osdToggle;
    const hideOsd = () => {
      if (osdHideTimer !== undefined)
        clearTimeout(osdHideTimer);
      osdHideTimer = undefined;
      osdToggle = undefined;
      if (typeof document === "undefined")
        return;
      document.getElementById?.("iris-osd-pill")?.classList.remove("visible");
    };
    const showOsd = (message, durationMs = 1100) => {
      if (typeof document === "undefined" || typeof document.getElementById !== "function")
        return;
      const pill = document.getElementById("iris-osd-pill");
      if (!pill)
        return;
      pill.textContent = message;
      pill.classList.add("visible");
      if (osdHideTimer !== undefined)
        clearTimeout(osdHideTimer);
      osdHideTimer = setTimeout(hideOsd, durationMs);
      osdToggle = undefined;
    };
    let pendingSeek;
    let pendingToggle;
    let dispatchedSeek;
    const seekIntentBase = (currentMovieTime) => {
      if (!dispatchedSeek)
        return currentMovieTime;
      if (dispatchedSeek.owner !== session || performance.now() >= dispatchedSeek.deadline || Math.abs(currentMovieTime - dispatchedSeek.target) <= SEEK_ARRIVAL_SECONDS) {
        dispatchedSeek = undefined;
        return currentMovieTime;
      }
      return dispatchedSeek.target;
    };
    const dispatchRemoteSeek = (target) => {
      const owner = session;
      if (!owner)
        return false;
      const effective = seekMovieTime(target);
      if (effective === undefined)
        return false;
      if (session === owner) {
        dispatchedSeek = { owner, target: effective, deadline: performance.now() + SEEK_INTENT_MS };
      }
      return true;
    };
    const filmDuration = () => {
      const secs = session?.duration ?? (overlay ? player.getDurationSec?.() : undefined);
      return secs !== undefined && Number.isFinite(secs) && secs > 0 ? secs : undefined;
    };
    const pendingSeekTarget = () => pendingSeek && pendingSeek.target !== pendingSeek.base ? pendingSeek.target : undefined;
    const clearPendingSeek = () => {
      if (pendingSeek)
        clearTimeout(pendingSeek.timer);
      pendingSeek = undefined;
    };
    const supersedePendingSeek = () => {
      if ((pendingSeek || dispatchedSeek) && osdToggle === undefined)
        hideOsd();
      clearPendingSeek();
      dispatchedSeek = undefined;
    };
    const dropRemoteIntent = () => {
      clearPendingSeek();
      dispatchedSeek = undefined;
      pendingToggle = undefined;
      hideOsd();
    };
    const flushPendingSeek = () => {
      const target = pendingSeekTarget();
      clearPendingSeek();
      if (target === undefined)
        return false;
      if (!dispatchRemoteSeek(target))
        hideOsd();
      return true;
    };
    const queueRelativeSeek = (currentMovieTime, delta) => {
      const base = pendingSeek?.base ?? seekIntentBase(currentMovieTime);
      const from = pendingSeek?.target ?? base;
      const duration = filmDuration();
      const end = duration === undefined ? Infinity : (session?.movieOffset ?? 0) + duration;
      const target = Math.max(0, Math.min(from + delta, Math.max(end, base)));
      clearPendingSeek();
      const moved = target - base;
      const sign = moved > 0 ? "+" : "−";
      const change = moved === 0 ? "" : `${sign}${Math.round(Math.abs(moved))}s  ·  `;
      showOsd(change + formatClock(target), 1200);
      pendingSeek = { base, target, timer: setTimeout(flushPendingSeek, 280) };
      return true;
    };
    const togglePlayback = () => {
      if (!session)
        return;
      const now = performance.now();
      const paused = pendingToggle && now < pendingToggle.deadline ? pendingToggle.action === "pause" : session.isPaused;
      pendingToggle = { action: paused ? "play" : "pause", deadline: now + TOGGLE_CONFIRM_MS };
      if (paused)
        player.play?.();
      else
        player.pause?.();
    };
    const confirmToggle = (action) => {
      if (osdToggle && osdToggle !== action)
        hideOsd();
      const asked = pendingToggle;
      if (!asked || asked.action !== action)
        return;
      pendingToggle = undefined;
      if (performance.now() >= asked.deadline)
        return;
      showOsd(action === "play" ? "Playing" : "Paused", 800);
      osdToggle = action;
    };
    const handleRemoteKey = (key) => {
      if (!session)
        return false;
      const current = player.getCurrentTimeSec?.();
      const movieTime = current === undefined ? undefined : current + session.movieOffset;
      if (session.audiobook && session.audiobook.chapters.length > 0 && (key === "ArrowUp" || key === "ArrowDown")) {
        if (movieTime === undefined || !Number.isFinite(movieTime))
          return false;
        flushPendingSeek();
        const target = adjacentAudiobookChapter(session.audiobook.chapters, movieTime, key === "ArrowDown" ? 1 : -1);
        if (!target)
          return true;
        const ok = dispatchRemoteSeek(target.start);
        if (ok)
          showOsd(target.title, 1200);
        syncAudiobookStage();
        return ok;
      }
      if (overlay?.key(key))
        return true;
      if (key === "Enter" || key === "Select" || key === "MediaSkipForward") {
        if (flushPendingSeek())
          return true;
        const seg = movieTime !== undefined ? activeSkipSegment(session.skipSegments, movieTime) : undefined;
        if (seg) {
          if (movieTime !== undefined && seekIntentBase(movieTime) >= seg.end)
            return true;
          const ok = dispatchRemoteSeek(seg.end);
          if (ok)
            showOsd(seg.label, 900);
          syncSkipOverlay();
          return ok;
        }
        if (key === "MediaSkipForward")
          return false;
        togglePlayback();
        return true;
      }
      if (key === "MediaPlayPause" || key === " ") {
        flushPendingSeek();
        togglePlayback();
        return true;
      }
      if (key === "ArrowRight" || key === "MediaFastForward") {
        if (movieTime === undefined || !Number.isFinite(movieTime))
          return false;
        const step = session.audiobook ? 15 : key === "MediaFastForward" ? 30 : 10;
        return queueRelativeSeek(movieTime, step);
      }
      if (key === "ArrowLeft" || key === "MediaRewind") {
        if (movieTime === undefined || !Number.isFinite(movieTime))
          return false;
        const step = session.audiobook ? 15 : key === "MediaRewind" ? 30 : 10;
        return queueRelativeSeek(movieTime, -step);
      }
      return false;
    };
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("keydown", (ev) => {
        if (ev.defaultPrevented)
          return;
        if (session && ev.repeat && (ev.key === "Enter" || ev.key === "Select" || ev.key === "MediaPlayPause" || ev.key === " ")) {
          ev.preventDefault();
          return;
        }
        if (handleRemoteKey(ev.key)) {
          ev.preventDefault();
        }
      });
      window.setInterval(() => {
        overlay?.refresh();
        if (session && session.skipSegments.length > 0) {
          syncSkipOverlay();
        } else if (lastRenderedSkipKey !== "") {
          syncSkipOverlay();
        }
        if (session?.audiobook) {
          syncAudiobookStage();
        }
      }, 500);
    }
    const options = new framework.CastReceiverOptions;
    options.useShakaForHls = bootStrategy.useShakaForHls;
    options.skipPlayersLoad = bootStrategy.skipPlayersLoad;
    options.maxInactivity = 30;
    if (typeof framework.PlaybackConfig === "function") {
      const playbackConfig = new framework.PlaybackConfig;
      playbackConfig.autoResumeDuration = 1;
      playbackConfig.shakaConfiguration = {
        streaming: {
          retryParameters: {
            maxAttempts: 4,
            baseDelay: 250,
            backoffFactor: 1.5,
            timeout: 1e4
          },
          bufferingGoal: 12,
          rebufferingGoal: 1
        },
        manifest: {
          retryParameters: {
            maxAttempts: 4,
            baseDelay: 250,
            backoffFactor: 1.5,
            timeout: 1e4
          }
        }
      };
      options.playbackConfig = playbackConfig;
    }
    const bootMediaElement = resolveMediaElement();
    if (bootMediaElement) {
      options.mediaElement = bootMediaElement;
    }
    options.customNamespaces = { [NAMESPACE]: framework.system.MessageType.JSON };
    context.start(options);
  }
  if (typeof cast !== "undefined") {
    bootstrapReceiver();
  }
})();
