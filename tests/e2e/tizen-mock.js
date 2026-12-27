// Stands in for $WEBAPIS/webapis/webapis.js and the tizen object of a Samsung TV. AVPlay enforces the states that Samsung's
// AVPlay API reference documents, so a wrong call order throws here as it does on a TV. Time runs at the real speed.
(function (w) {
  var calls = [], errors = [], state = 'NONE', L = {}, url = '', pos = 0, at = 0, speed = 1, seeking = false, dur = 400000, tm = 0, sub = true;
  var log = function (n, a) { calls.push([n].concat([].slice.call(a || []))); if (calls.length > 3000) calls.splice(0, 1000); };
  function E(name, msg) { var e = new Error(name + ': ' + msg); e.name = name; errors.push(name + ': ' + msg); return e; }
  function need(n, list) { if (list.indexOf(state) < 0) throw E('PLAYER_ERROR_INVALID_STATE', n + ' in ' + state); if (seeking && n !== 'close' && n !== 'stop' && n !== 'getState') throw E('PLAYER_ERROR_INVALID_OPERATION', n + ' while a seek is pending'); }
  function now() { return state === 'PLAYING' && at ? Math.min(dur, pos + (Date.now() - at) * speed) : pos; }
  function set(s) { pos = now(); at = s === 'PLAYING' ? Date.now() : 0; state = s; }
  function loop() { clearInterval(tm); tm = setInterval(function () { if (state !== 'PLAYING') return; if (L.oncurrentplaytime) L.oncurrentplaytime(now()); if (!TV.live && now() >= dur) { set('PAUSED'); if (L.onstreamcompleted) L.onstreamcompleted(); } }, 250); }
  var ANY = ['NONE', 'IDLE', 'READY', 'PLAYING', 'PAUSED'], OPEN = ['IDLE', 'READY', 'PLAYING', 'PAUSED'], ON = ['READY', 'PLAYING', 'PAUSED'];
  function wrap(n, list, f) { return function () { log(n, arguments); need(n, list); return f.apply(null, arguments); }; }
  var av = {
    open: wrap('open', ['NONE', 'IDLE'], function (u) { if (!/^https?:/.test(u)) throw E('PLAYER_ERROR_INVALID_URI', u); url = u; pos = 0; speed = 1; state = 'IDLE'; TV.url = u; }),
    close: wrap('close', ANY, function () { seeking = false; state = 'NONE'; at = 0; clearInterval(tm); }),
    setListener: wrap('setListener', ANY, function (l) { L = l; }),
    prepareAsync: wrap('prepareAsync', ['IDLE', 'READY'], function (ok, no) {
      var u = url; if (L.onbufferingstart) L.onbufferingstart();
      var x = new XMLHttpRequest(); x.open('GET', u); x.setRequestHeader('Range', 'bytes=0-1');
      x.onload = function () { if (state !== 'IDLE' || url !== u) return; if (x.status >= 400) return no(E('PLAYER_ERROR_CONNECTION_FAILED', x.status)); setTimeout(function () { if (state !== 'IDLE' || url !== u) return; state = 'READY'; if (L.onbufferingcomplete) L.onbufferingcomplete(); ok(); }, 200); };
      x.onerror = function () { if (state === 'IDLE') no(E('PLAYER_ERROR_CONNECTION_FAILED', 'network')); }; x.send();
    }),
    play: wrap('play', ON, function () { set('PLAYING'); loop(); }), pause: wrap('pause', ['PLAYING', 'PAUSED'], function () { set('PAUSED'); }),
    stop: wrap('stop', ANY, function () { seeking = false; if (state !== 'NONE') state = 'IDLE'; at = 0; pos = 0; }),
    seekTo: wrap('seekTo', OPEN, function (ms, ok) { if (typeof ms !== 'number' || ms % 1) throw E('PLAYER_ERROR_INVALID_PARAMETER', 'seekTo ' + ms); pos = now(); if (at) at = Date.now(); seeking = true; setTimeout(function () { if (!seeking) return; seeking = false; pos = Math.min(ms, dur); if (at) at = Date.now(); if (ok) ok(); }, 250); }),
    getState: function () { return state; }, getDuration: wrap('getDuration', ANY, function () { return state === 'NONE' || state === 'IDLE' || TV.live ? 0 : dur; }), getCurrentTime: wrap('getCurrentTime', ANY, now),
    setDisplayRect: wrap('setDisplayRect', OPEN, function (x, y, W, H) { if (x < 0 || y < 0 || W < 0 || H < 0 || x + W > 1920 || y + H > 1080) throw E('InvalidValuesError', 'setDisplayRect ' + [x, y, W, H]); }),
    setDisplayMethod: wrap('setDisplayMethod', OPEN, function (m) { if (['PLAYER_DISPLAY_MODE_LETTER_BOX', 'PLAYER_DISPLAY_MODE_FULL_SCREEN', 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO'].indexOf(m) < 0) throw E('PLAYER_ERROR_INVALID_PARAMETER', m); TV.mode = m; }),
    setStreamingProperty: wrap('setStreamingProperty', ['IDLE'], function () {}), setTimeoutForBuffering: wrap('setTimeoutForBuffering', OPEN, function () {}),
    setBufferingParam: wrap('setBufferingParam', ['IDLE'], function (a, b, n) { if (b === 'PLAYER_BUFFER_SIZE_IN_SECOND' && n < 4) throw E('PLAYER_ERROR_INVALID_PARAMETER', 'buffer ' + n); }),
    setSpeed: wrap('setSpeed', ON, function (s) { pos = now(); if (at) at = Date.now(); speed = s; }), setSilentSubtitle: wrap('setSilentSubtitle', OPEN, function (v) { sub = v; }),
    getTotalTrackInfo: wrap('getTotalTrackInfo', ON, function () { return [{ index: 0, type: 'VIDEO', extra_info: '{"fourCC":"HEVC","Width":"1920","Height":"800","Bit_rate":"0"}' }, { index: 1, type: 'AUDIO', extra_info: '{"language":"rus","channels":"6","sample_rate":"48000","bit_rate":"0","fourCC":"AC3"}' }, { index: 2, type: 'AUDIO', extra_info: '{"language":"eng","channels":"2","fourCC":"AACL"}' }, { index: 3, type: 'TEXT', extra_info: '{"track_lang":"rus","subtitle_type":"-1"}' }]; }),
    getCurrentStreamInfo: wrap('getCurrentStreamInfo', ON, function () { return [{ index: 0, type: 'VIDEO', extra_info: '{}' }, { index: TV.audio, type: 'AUDIO', extra_info: '{}' }]; }),
    setSelectTrack: wrap('setSelectTrack', ['PLAYING', 'PAUSED'], function (t, i) { if (t === 'AUDIO') TV.audio = i; }),
    suspend: wrap('suspend', ON, function () { pos = now(); at = 0; TV.was = state; state = 'NONE'; }), restore: wrap('restore', ['NONE', 'PLAYING', 'PAUSED'], function (u, ms) { pos = ms || 0; state = 'PLAYING'; at = Date.now(); loop(); }),
  };
  var TV = w.__tv = { calls: calls, errors: errors, audio: 1, live: false, exited: false, launched: [], keys: [], mode: '', url: '', state: function () { return state; }, pos: function () { return now() / 1000; }, jump: function (s) { pos = s * 1000; if (at) at = Date.now(); },
    fail: function (n) { if (L.onerror) { set('IDLE'); L.onerror(n || 'PLAYER_ERROR_CONNECTION_FAILED'); } }, subtitle: function (t) { if (!sub && L.onsubtitlechange) L.onsubtitlechange(3000, t, '0'); } };
  w.webapis = { avplay: av, productinfo: { getRealModel: function () { return 'QE49Q67RAUXUA'; }, getModel: function () { return '19_MUSEM_QTV'; }, isUdPanelSupported: function () { return true; } }, network: { getIp: function () { return '192.168.77.2'; } },
    appcommon: { AppCommonScreenSaverState: { SCREEN_SAVER_OFF: 0, SCREEN_SAVER_ON: 1 }, setScreenSaver: function (s) { TV.saver = s; } } };
  w.tizen = { tvinputdevice: { registerKey: function (k) { TV.keys.push(k); } }, application: { getCurrentApplication: function () { return { exit: function () { TV.exited = true; } }; }, launchAppControl: function (c, id, ok) { TV.launched.push([id, c.uri, JSON.stringify(c.data)]); if (ok) ok(); } },
    ApplicationControl: function (op, uri, mime, cat, data) { this.uri = uri; this.data = data; }, ApplicationControlData: function (k, v) { this.key = k; this.value = v; }, systeminfo: { getPropertyValue: function (k, ok, no) { no(); } } };
  // What Chromium 63 does not have. Removed before any script of the app runs.
  ['queueMicrotask', 'globalThis', 'AbortController', 'AbortSignal', 'structuredClone', 'ResizeObserver', 'WeakRef', 'FinalizationRegistry', 'visualViewport', 'reportError'].forEach(function (k) { try { delete w[k]; } catch (e) { } });
  [[Array.prototype, 'at flat flatMap findLast findLastIndex toSorted toReversed toSpliced with'], [String.prototype, 'at replaceAll matchAll trimStart trimEnd isWellFormed'], [Object, 'fromEntries hasOwn groupBy'], [Promise, 'allSettled any withResolvers try'], [Element.prototype, 'replaceChildren toggleAttribute getHTML checkVisibility']].forEach(function (x) { x[1].split(' ').forEach(function (k) { try { delete x[0][k]; } catch (e) { } }); });
  // before Chromium 66 a grid reported its gaps only as grid-column-gap and grid-row-gap
  var gcs = w.getComputedStyle; w.getComputedStyle = function (e, x) { return new Proxy(gcs.call(w, e, x), { get: function (t, k) { if (k === 'columnGap') return 'normal'; if (k === 'rowGap') return undefined; var v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } }); };
  // focus({preventScroll}) arrived in Chromium 64; fetch ignored AbortSignal before 66
  var fo = HTMLElement.prototype.focus; HTMLElement.prototype.focus = function () { return fo.call(this); };
  w.__missing = function () { return ['AbortController', 'queueMicrotask', 'globalThis'].filter(function (k) { return !w[k]; }); };
})(window);
