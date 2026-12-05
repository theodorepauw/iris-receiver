(() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  function __accessProp(key) {
    return this[key];
  }
  var __toCommonJS = (from) => {
    var entry = (__moduleCache ??= new WeakMap).get(from), desc;
    if (entry)
      return entry;
    entry = __defProp({}, "__esModule", { value: true });
    if (from && typeof from === "object" || typeof from === "function") {
      for (var key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(entry, key))
          __defProp(entry, key, {
            get: __accessProp.bind(from, key),
            enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
          });
    }
    __moduleCache.set(from, entry);
    return entry;
  };
  var __moduleCache;
  var __returnValue = (v) => v;
  function __exportSetter(name, newValue) {
    this[name] = __returnValue.bind(null, newValue);
  }
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, {
        get: all[name],
        enumerable: true,
        configurable: true,
        set: __exportSetter.bind(all, name)
      });
  };

  // receiver/receiver.ts
  var exports_receiver = {};
  __export(exports_receiver, {
    bootstrapReceiver: () => bootstrapReceiver
  });
  var NAMESPACE = "urn:x-cast:app.iris";
  var PATH_PATTERN = /^\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(master\.m3u8|video\.m3u8|video\.mp4)$/;
  var SPEED_TEST_PATH = /^\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/speed-test\.bin$/;
  var SPEED_TEST_MAX_BYTES = 8 * 1024 * 1024;
  var SPEED_TEST_TIMEOUT_MS = 20000;
  function isRecord(value) {
    return typeof value === "object" && value !== null;
  }
  function nonnegativeInteger(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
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
    return value === "mp4" || value === "ts-hls" || value === "fmp4-hls";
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
  function parseMediaUrl(raw) {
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
    if (!privateAddress || url.protocol !== "http:" && url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.search !== "" && (!url.pathname.endsWith(".m3u8") || !/^\?irisEpoch=[1-9]\d{0,19}$/.test(url.search)) || url.hash !== "" || !PATH_PATTERN.test(url.pathname)) {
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
    try {
      const info = await navigator.mediaCapabilities.decodingInfo(config);
      return typeof info.supported === "boolean" ? info.supported : null;
    } catch {
      return null;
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
    return {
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
        hdr10: canDisplay("video/mp4", "hvc1.2.4.L153.B0; eotf=smpte2084", 3840, 2160, 60),
        hlg: canDisplay("video/mp4", "hvc1.2.4.L153.B0; eotf=arib-std-b67", 3840, 2160, 60),
        aac: canDisplay("audio/mp4", "mp4a.40.2"),
        ac3: canDisplay("audio/mp4", "ac-3"),
        opus: canDisplay("audio/mp4", "opus"),
        atmos: canDisplay("audio/mp4", "ec-3; spatialRendering=true")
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
  async function probeCapabilitiesAsync(context, mp4SidecarSubtitles, warming) {
    const resolved = await (warming ?? queryMediaCapabilities());
    return probeCapabilities(context, mp4SidecarSubtitles, resolved);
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
      send(session.senderId, data);
    };
    const interceptLoad = (request) => {
      const media = request?.media;
      const customData = media?.customData;
      const iris = isRecord(customData) && isRecord(customData.iris) ? customData.iris : null;
      const url = parseMediaUrl(media?.contentId);
      const isHls = url?.pathname.endsWith(".m3u8") ?? false;
      const delivery = iris && isDelivery(iris.delivery) ? iris.delivery : null;
      if (!request || !url || iris?.version !== 1 || !delivery || (isHls ? delivery === "mp4" : delivery !== "mp4")) {
        return makeInvalidParamsError();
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
      if (delivery === "mp4") {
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
      normalized.contentType = isHls ? "application/x-mpegurl" : "video/mp4";
      normalized.streamType = isHls ? messages.StreamType.LIVE : messages.StreamType.BUFFERED;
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
      const senderId = typeof request.senderId === "string" ? request.senderId : undefined;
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
      networkTest?.abort();
      destroyActiveHlsAdapter();
      if (delivery !== "mp4" && hlsAdapterForLoad && mediaElementForLoad) {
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
      session = {
        senderId,
        assetUrl: url.origin + url.pathname.slice(0, url.pathname.lastIndexOf("/")),
        restartableDuration,
        movieOffset: movieOffset ?? 0,
        started: now,
        hasStartedPlaying: false,
        isSeeking: false,
        isPaused: false,
        seekStartedWhilePaused: false,
        bufferingStartedAt: null,
        seekStartedAt: null,
        rebufferCount: 0,
        rebufferDurationMs: 0,
        pendingSeekToPlayingMs: null
      };
      report("load", now, undefined, effectiveHlsEngine);
      return request;
    };
    player.setMessageInterceptor(messages.MessageType.LOAD, interceptLoad);
    if (messages.MessageType.SEEK) {
      player.setMessageInterceptor(messages.MessageType.SEEK, (request) => {
        if (session?.restartableDuration === undefined)
          return request;
        const range = player.getLiveSeekableRange?.();
        const current = player.getCurrentTimeSec?.();
        const data = request.customData;
        const iris = isRecord(data) && isRecord(data.iris) ? data.iris : undefined;
        const target = iris?.version === 1 && typeof iris.movieTime === "number" ? iris.movieTime - session.movieOffset : typeof request.relativeTime === "number" && current !== undefined ? current + request.relativeTime : request.currentTime;
        if (typeof target === "number" && Number.isFinite(target) && target + session.movieOffset >= 0 && target < session.restartableDuration && (target < 0 || range && (target < range.start || target > range.end))) {
          const forwarded = send(session.senderId, {
            iris: 1,
            stage: "seekRequest",
            targetTime: target + session.movieOffset,
            movieTime: target + session.movieOffset
          });
          if (forwarded && player.sendStatus && typeof request.senderId === "string" && typeof request.requestId === "number" && Number.isSafeInteger(request.requestId)) {
            player.sendStatus(request.senderId, request.requestId);
            return null;
          }
        }
        return request;
      });
    }
    player.addEventListener(event.PLAYER_LOAD_COMPLETE, () => {
      report("loaded", performance.now());
    });
    if (typeof event.PAUSE === "string") {
      player.addEventListener(event.PAUSE, () => {
        if (!session)
          return;
        session.isPaused = true;
        if (session.seekStartedAt !== null) {
          session.seekStartedWhilePaused = true;
        }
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
      if (!session)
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
    });
    player.addEventListener(event.ERROR, (data) => {
      if (!session)
        return;
      const now = performance.now();
      closeBuffering(session, now);
      report("error", now, data);
      destroyActiveHlsAdapter();
    });
    player.addEventListener(event.MEDIA_FINISHED, (data) => {
      if (!session)
        return;
      const now = performance.now();
      closeBuffering(session, now);
      report("finished", now, data);
      session = undefined;
      destroyActiveHlsAdapter();
    });
    if (typeof context.addCustomMessageListener === "function") {
      context.addCustomMessageListener(NAMESPACE, (customEvent) => {
        const payload = customEvent.data;
        if (!isRecord(payload) || payload.iris !== 1)
          return;
        const senderId = typeof customEvent.senderId === "string" ? customEvent.senderId : undefined;
        if (payload.type === "capabilities") {
          if (!mediaCapsPromise || mediaCapsReady) {
            send(senderId, {
              iris: 1,
              stage: "capabilities",
              capabilities: probeCapabilities(context, !bootStrategy.skipPlayersLoad, mediaCaps)
            });
          } else {
            probeCapabilitiesAsync(context, !bootStrategy.skipPlayersLoad, mediaCapsPromise).then((capabilities) => {
              send(senderId, {
                iris: 1,
                stage: "capabilities",
                capabilities
              });
            });
          }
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
            networkTest = undefined;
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
          if (pendingTrack && pendingTrack.expiresAt > now && pendingTrack.assetUrl === session.assetUrl) {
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
          pendingTrack = {
            requester: senderId,
            requestId,
            relayId: nextTrackId,
            owner,
            assetUrl: session.assetUrl,
            expiresAt: now + 60000
          };
        } else if (payload.type === "trackResult" && pendingTrack && senderId === pendingTrack.owner && payload.requestId === pendingTrack.relayId) {
          const pending = pendingTrack;
          pendingTrack = undefined;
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
    const options = new framework.CastReceiverOptions;
    options.useShakaForHls = bootStrategy.useShakaForHls;
    options.skipPlayersLoad = bootStrategy.skipPlayersLoad;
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
