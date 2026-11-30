/*
 * On-device pose detection with MediaPipe Pose Landmarker (vendored under vendor/mediapipe).
 * Walks a video frame by frame and returns landmark frames for window.Movement.analyze().
 * Nothing leaves the device.
 */
(function (root) {
  'use strict';

  const BASE = 'vendor/mediapipe/';
  const MAX_SECONDS = 90;
  const landmarkerPromise = {};
  const modelPromise = {};

  const url = (p) => new URL(BASE + p, document.baseURI).href;

  // The model ships as a .task file; hosts that can't serve that type get a base64 text copy.
  // 'heavy' is the larger, more accurate model (idea 17), used for saved clips; it falls back to 'full'.
  function model(variant = 'full') {
    if (!modelPromise[variant]) {
      modelPromise[variant] = (async () => {
        const res = await fetch(url(`pose_landmarker_${variant}.task`)).catch(() => null);
        if (res && res.ok) return new Uint8Array(await res.arrayBuffer());
        if (variant !== 'full') throw new Error('heavy model not available');
        const txt = await fetch(url('pose_landmarker_full.task.b64.txt'));
        if (!txt.ok) throw new Error('pose model not found');
        const bin = atob((await txt.text()).trim());
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
      })();
      modelPromise[variant].catch(() => (modelPromise[variant] = null));
    }
    return modelPromise[variant];
  }

  async function create(delegate, variant = 'full') {
    const vision = await import(url('vision_bundle.mjs'));
    const fileset = { wasmLoaderPath: url('wasm/vision_wasm_internal.js'), wasmBinaryPath: url('wasm/vision_wasm_internal.wasm') };
    return vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: await model(variant), delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  }

  // Load once; try the GPU first and fall back to CPU. The heavy model falls back to the full one.
  function landmarker(variant = 'full') {
    if (!landmarkerPromise[variant]) {
      landmarkerPromise[variant] = create('GPU', variant)
        .catch(() => create('CPU', variant))
        .catch((err) => {
          landmarkerPromise[variant] = null;
          if (variant !== 'full') return landmarker('full');
          throw new Error('Could not start the pose model on this device (' + (err && err.message ? err.message : err) + ')');
        });
    }
    return landmarkerPromise[variant];
  }

  // Whether this phone can run the heavy model in reasonable time (about 4 GB of memory or more).
  function heavyOk() {
    const mem = navigator.deviceMemory || null;
    const cores = navigator.hardwareConcurrency || null;
    return !(mem != null && mem < 4) && !(cores != null && cores < 4);
  }

  // The frame actually on screen after a seek (idea 22): its real media time, or null if the browser can't say.
  function presented(video, ms = 120) {
    if (!video.requestVideoFrameCallback) return Promise.resolve(null);
    return new Promise((resolve) => {
      let done = false;
      const t = setTimeout(() => !done && ((done = true), resolve(null)), ms);
      video.requestVideoFrameCallback((now, meta) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        resolve(meta && meta.mediaTime != null ? meta.mediaTime : null);
      });
    });
  }

  // Sharpness of the frame on a small grayscale copy (idea 22: blur detection).
  let sharpCanvas = null;
  function frameSharpness(video) {
    const CP = root.CameraPlus;
    if (!CP || !video.videoWidth) return null;
    const w = 96, h = Math.max(8, Math.round((96 * video.videoHeight) / video.videoWidth));
    if (!sharpCanvas) sharpCanvas = document.createElement('canvas');
    sharpCanvas.width = w;
    sharpCanvas.height = h;
    const g = sharpCanvas.getContext('2d', { willReadFrequently: true });
    try {
      g.drawImage(video, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data;
      const gray = new Uint8ClampedArray(w * h);
      for (let i = 0, k = 0; i < w * h; i++, k += 4) gray[i] = (d[k] * 77 + d[k + 1] * 150 + d[k + 2] * 29) >> 8;
      return CP.sharpness(gray, w, h);
    } catch {
      return null;
    }
  }

  function once(el, ev) {
    return new Promise((resolve, reject) => {
      const ok = () => (cleanup(), resolve());
      const bad = () => (cleanup(), reject(new Error('Could not read this video. Try an MP4 or MOV file.')));
      const cleanup = () => {
        el.removeEventListener(ev, ok);
        el.removeEventListener('error', bad);
      };
      el.addEventListener(ev, ok);
      el.addEventListener('error', bad);
    });
  }

  /*
   * detect(src, { onProgress(fraction), signal, fps, maxSeconds }) ->
   * fps / maxSeconds override the sampling (jump tests want ~30 fps over a short clip). { frames, width, height, aspect, duration, fps }
   * src is an object URL (or any same-origin URL) for the video.
   */
  // Frames analysed per second. Short clips get up to 30 (60 in precise mode, which is slower but
  // catches fast movements like jumps and sprints); long clips get fewer so phones finish in about a minute.
  function sampleFps(duration, { precise = false } = {}) {
    if (precise) return duration > 30 ? 20 : duration > 15 ? 30 : 60;
    return duration > 60 ? 8 : duration > 30 ? 12 : duration > 15 ? 20 : 30;
  }

  async function detect(src, { onProgress = () => {}, signal, fps: wantFps, precise = false, maxSeconds = MAX_SECONDS, accurate = false, start = 0, end = null } = {}) {
    const variant = accurate && heavyOk() ? 'heavy' : 'full';
    const lm = await landmarker(variant);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.src = src;
    await once(video, 'loadeddata');
    const from = Math.max(0, Math.min(start || 0, (video.duration || 0) - 0.5));
    const duration = Math.min((end != null ? end : video.duration) || 0, from + maxSeconds);
    if (!duration || !isFinite(duration)) throw new Error('Could not read the video length.');
    // Fast mode (idea 17): older phones analyse half as many frames so a check finishes in time.
    // Auto mode starts at full rate and drops to half if the first frames are slow to track.
    const FP = root.FormPlus;
    const hw = { cores: navigator.hardwareConcurrency || null, memoryGb: navigator.deviceMemory || null };
    const adjustable = !wantFps && !precise && FP;
    let fast = adjustable ? FP.fastMode(fastSetting, hw) : { on: false, reason: '' };
    const full = wantFps || sampleFps(duration, { precise });
    let fps = fast.on ? Math.max(6, Math.round(full / 2)) : full;
    const frames = [];
    let lastTs = -1;
    let spent = 0, tracked = 0;
    let lastMedia = null, realTimes = 0, dupes = 0, rvfcMiss = 0;
    for (let t = from; t <= duration; t += 1 / fps) {
      if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      video.currentTime = Math.min(t, duration - 0.001);
      const shown = rvfcMiss < 3 ? presented(video) : null;
      await once(video, 'seeked');
      const media = shown ? await shown : null;
      if (shown) rvfcMiss = media == null ? rvfcMiss + 1 : 0;
      // Sampling faster than the clip was filmed lands on the same frame twice: skip the copy so speeds stay right.
      if (media != null && lastMedia != null && Math.abs(media - lastMedia) < 1e-4) {
        dupes++;
        continue;
      }
      if (media != null) (lastMedia = media), realTimes++;
      const ft = media != null ? media : t;
      const ts = Math.max(lastTs + 1, Math.round(ft * 1000));
      lastTs = ts;
      const t0 = performance.now();
      const res = lm.detectForVideo(video, ts);
      spent += performance.now() - t0;
      tracked++;
      if (adjustable && !fast.on && fastSetting === 'auto' && tracked === 8) {
        const check = FP.fastMode('auto', { ...hw, msPerFrame: spent / tracked });
        if (check.on) (fast = check), (fps = Math.max(6, Math.round(full / 2)));
      }
      const pose = res && res.landmarks && res.landmarks[0];
      const world = res && res.worldLandmarks && res.worldLandmarks[0];
      if (pose) {
        const b = frameSharpness(video);
        frames.push({
          t: +ft.toFixed(3),
          lm: pose.map((p) => [+p.x.toFixed(4), +p.y.toFixed(4), +(p.z || 0).toFixed(4), +(p.visibility ?? 1).toFixed(3)]),
          // 3D points in metres around the hips (idea 18).
          ...(world ? { w: world.map((p) => [+p.x.toFixed(4), +p.y.toFixed(4), +p.z.toFixed(4)]) } : {}),
          ...(b != null ? { b } : {}),
        });
      }
      onProgress(Math.min(1, (t - from) / Math.max(0.001, duration - from)), { video, lm: pose ? frames[frames.length - 1].lm : null });
    }
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    video.removeAttribute('src');
    video.load();
    lastFast = { on: fast.on, reason: fast.reason, msPerFrame: tracked ? Math.round(spent / tracked) : null };
    const CP = root.CameraPlus;
    const timing = CP ? CP.timing(frames.map((f) => f.t)) : null;
    return { frames, width, height, aspect: width / height, duration: duration - from, fps, fast: fast.on, model: variant, realTimes: realTimes > tracked * 0.8, dupes, timing, start: from };
  }

  let fastSetting = 'auto';
  let lastFast = null;
  const setFastMode = (v) => (fastSetting = ['on', 'off', 'auto'].includes(v) ? v : 'auto');

  root.Pose = { detect, sampleFps, landmarker, heavyOk, preload: (variant) => landmarker(variant).then(() => true), MAX_SECONDS, setFastMode, lastFast: () => lastFast };
})(window);
