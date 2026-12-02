/*
 * Cloud backup of videos and pose data (Motiq 1.7: "everything saves").
 *
 * Records (workouts, check-ins, form checks, notes, ...) already sync through sync.js. The big
 * files behind them live in IndexedDB on one device, so this copies every one of them to the
 * team's private Storage bucket as soon as there's a connection, and removes the cloud copy when
 * the thing it belongs to is deleted.
 *
 * Privacy: an athlete's form check that isn't shared with the coach goes under
 * team/athlete/private/..., which only that athlete's login can read (supabase/schema.sql).
 * Sharing it later moves the copy to the shared folder.
 *
 * Pure planning (plan, orphans) works in Node for tests. The browser runner is window.Backup.
 */
(function (root) {
  'use strict';

  // Supabase free plan caps a file at 50 MB; keep some headroom.
  const UPLOAD_LIMIT = 48e6;

  const extOf = (type) => (/mp4/.test(type || '') ? 'mp4' : /webm/.test(type || '') ? 'webm' : /quicktime|mov/.test(type || '') ? 'mov' : 'mp4');

  // A cloud path as stored on a record: a string, or a legacy `true` (path not kept), or nothing.
  const pathOf = (v) => (typeof v === 'string' && v.includes('/') ? v : null);

  /*
   * plan(state, { team, role, myAthleteId, solo }) -> [{ kind, id, key, athleteId, path, current, analysisId? }]
   * Every video and every analysis's pose data that should be in the cloud, at the path it should
   * have now. `current` is where it is (null = not uploaded yet). Items already at the right path are left out.
   */
  function plan(state, { team, role = 'athlete', myAthleteId = null, solo = false } = {}) {
    if (!team) return [];
    const analyses = state.analyses || [];
    const out = [];
    // Only the athlete's own login keeps things private; a coach's uploads always go to the shared folder.
    const isPrivate = (an) => !solo && role === 'athlete' && an.athleteId === myAthleteId && !an.sharedWithCoach;
    const writable = (athleteId) => role === 'coach' || athleteId === myAthleteId;
    const base = (athleteId, priv) => `${team}/${athleteId}/${priv ? 'private/' : ''}`;
    const usedInMessage = new Set((state.messages || []).map((m) => m.videoId).filter(Boolean));
    for (const v of state.videos || []) {
      if (!v || !v.athleteId || !writable(v.athleteId)) continue;
      if (v.cloudSkip === 'too-large' && !pathOf(v.cloud)) continue;
      const users = analyses.filter((a) => a.videoId === v.id);
      const priv = !v.workoutId && !usedInMessage.has(v.id) && users.length > 0 && users.every(isPrivate);
      const path = base(v.athleteId, priv) + `${v.id}.${extOf(v.type)}`;
      const current = pathOf(v.cloud) || legacyVideoPath(users);
      if (current !== path) out.push({ kind: 'video', id: v.id, key: `videos/${v.id}`, athleteId: v.athleteId, path, current, size: v.size || 0, analysisId: users[0] ? users[0].id : null });
    }
    for (const an of analyses) {
      if (!an || !an.athleteId || an.demo || !writable(an.athleteId)) continue;
      const path = base(an.athleteId, isPrivate(an)) + `${an.id}.poses.json`;
      const current = pathOf(an.cloud && an.cloud.poses);
      if (current !== path) out.push({ kind: 'poses', id: an.id, key: `analyses/${an.id}`, athleteId: an.athleteId, path, current });
    }
    return out;
  }

  // Older versions kept the video path on the analysis.
  function legacyVideoPath(users) {
    for (const a of users) if (a.cloud && pathOf(a.cloud.video)) return a.cloud.video;
    return null;
  }

  /*
   * orphans(state, known) -> [path]
   * known: { path: recordKey } for files this device knows are in the cloud. A file whose record
   * (video or analysis) is gone from the state was deleted, so its cloud copy goes too.
   * Never runs on an empty state (a fresh device or a reset), so nothing is removed by accident.
   */
  function orphans(state, known) {
    const vids = new Set((state.videos || []).map((v) => `videos/${v.id}`));
    const ans = new Set((state.analyses || []).map((a) => `analyses/${a.id}`));
    if (!(state.athletes || []).length || (!vids.size && !ans.size)) return [];
    return Object.entries(known || {})
      .filter(([, key]) => !(key.startsWith('videos/') ? vids.has(key) : ans.has(key)))
      .map(([p]) => p);
  }

  // Where a file lives in the cloud for this state: (kind, id) -> path | null.
  // team: rebuilds paths that older versions marked only as "uploaded" (true).
  function cloudPath(state, kind, id, team = null) {
    if (kind === 'video') {
      const v = (state.videos || []).find((x) => x.id === id);
      if (v && pathOf(v.cloud)) return v.cloud;
      const users = (state.analyses || []).filter((a) => a.videoId === id);
      const legacy = legacyVideoPath(users);
      if (legacy) return legacy;
      if (team && v && users.some((a) => a.cloud && a.cloud.video === true)) return `${team}/${v.athleteId}/${v.id}.${extOf(v.type)}`;
      return null;
    }
    const an = (state.analyses || []).find((x) => x.id === id);
    if (!an || !an.cloud) return null;
    if (pathOf(an.cloud.poses)) return an.cloud.poses;
    return team && an.cloud.poses === true ? `${team}/${an.athleteId}/${an.id}.poses.json` : null;
  }

  const Backup = { plan, orphans, cloudPath, extOf, UPLOAD_LIMIT };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Backup;
    return;
  }

  // ===================== browser runner =====================

  const KNOWN = 'motiq:cloud-files';
  let hooks = { getState: () => null, store: () => {}, changed: () => {} };
  let timer = null;
  let busy = false;
  let lastIssue = '';
  const failed = new Map(); // path -> tries this session

  function loadKnown(team) {
    try {
      const k = JSON.parse(localStorage.getItem(KNOWN) || 'null');
      return k && k.team === team ? k.files || {} : {};
    } catch {
      return {};
    }
  }
  function saveKnown(team, files) {
    try {
      localStorage.setItem(KNOWN, JSON.stringify({ team, files }));
    } catch {}
  }

  function ctx() {
    const Cloud = root.Cloud;
    const t = Cloud && Cloud.team && Cloud.team();
    if (!t || !Cloud.status().signedIn) return null;
    return { team: t.id, role: t.role === 'athlete' ? 'athlete' : 'coach', myAthleteId: t.athleteId || null, solo: !!t.solo };
  }

  function schedule(ms = 1200) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  }

  async function blobFor(item) {
    const M = root.Media;
    if (item.kind === 'video') {
      let b = await M.get(item.id).catch(() => null);
      if (!b && item.current) b = await root.Cloud.downloadMedia(item.current).catch(() => null);
      return b;
    }
    let p = await M.getPoses(item.id).catch(() => null);
    if (!p && item.current) {
      const b = await root.Cloud.downloadMedia(item.current).catch(() => null);
      if (b) return b;
    }
    if (!p) return null;
    // The cloud copy of a long video holds only the analysed part: line the poses up with it.
    const an = ((hooks.getState() || {}).analyses || []).find((a) => a.id === item.id);
    const shift = an && an.cloudShift;
    if (shift && p.frames) p = { ...p, frames: p.frames.filter((f) => f.t >= shift - 0.01).map((f) => ({ ...f, t: +(f.t - shift).toFixed(3) })) };
    return new Blob([JSON.stringify(p)], { type: 'application/json' });
  }

  async function run() {
    const c = ctx();
    if (!c || busy || !navigator.onLine || !root.Media) return;
    busy = true;
    const Cloud = root.Cloud;
    try {
      let state = hooks.getState();
      const known = loadKnown(c.team);
      let touched = false;
      let left = 0;
      for (const item of plan(state, c)) {
        if ((failed.get(item.path) || 0) >= 3) {
          left++;
          continue;
        }
        try {
          let blob = await blobFor(item);
          if (!blob) continue; // not on this device; the device that has it uploads it
          let shiftPoses = 0;
          if (item.kind === 'video' && blob.size > UPLOAD_LIMIT) {
            // Long clips: send only the analysed part (auto-trim), or skip and say so.
            const an = (state.analyses || []).find((a) => a.id === item.analysisId);
            const cut = an && an.trim && root.CamCheck && root.CamCheck.trimClip ? await root.CamCheck.trimClip(blob, an.trim.start, an.trim.end).catch(() => null) : null;
            if (cut && cut.size <= UPLOAD_LIMIT) (blob = cut), (shiftPoses = an.trim.start);
            else {
              const v = (state.videos || []).find((x) => x.id === item.id);
              if (v) (v.cloudSkip = 'too-large'), (touched = true);
              lastIssue = 'A video is over 48 MB, so it stays on this device only. Trim it or film a shorter clip to back it up.';
              continue;
            }
          }
          await Cloud.uploadMedia(item.path, blob, item.kind === 'video' ? blob.type || 'video/mp4' : 'application/json');
          state = hooks.getState();
          if (item.kind === 'video') {
            const v = (state.videos || []).find((x) => x.id === item.id);
            if (v) (v.cloud = item.path), delete v.cloudSkip;
            if (shiftPoses) for (const a of state.analyses || []) if (a.videoId === item.id) a.cloudShift = shiftPoses;
          } else {
            const a = (state.analyses || []).find((x) => x.id === item.id);
            if (a) a.cloud = { ...(a.cloud || {}), poses: item.path };
          }
          known[item.path] = item.key;
          touched = true;
          // Moved (shared or made private): remove the copy at the old place.
          if (item.current && item.current !== item.path) {
            await Cloud.removeMedia([item.current]).catch(() => {});
            delete known[item.current];
          }
        } catch (e) {
          left++;
          failed.set(item.path, (failed.get(item.path) || 0) + 1);
          setTimeout(() => schedule(0), 30000 * (failed.get(item.path) || 1)); // try again, a little later each time
          lastIssue = e && /schema\.sql/.test(e.message || '') ? 'Cloud video storage isn’t set up yet (run supabase/schema.sql).' : 'Some videos haven’t backed up yet. Motiq keeps trying.';
          if (/schema\.sql/.test(lastIssue)) break;
        }
      }
      // Files already in the cloud that this device didn't upload still count as known, so deleting them works anywhere.
      state = hooks.getState();
      for (const v of state.videos || []) if (pathOf(v.cloud)) known[v.cloud] = `videos/${v.id}`;
      for (const a of state.analyses || []) if (a.cloud && pathOf(a.cloud.poses)) known[a.cloud.poses] = `analyses/${a.id}`;
      const gone = orphans(state, known);
      if (gone.length) {
        // A coach can't remove an athlete's private copies; those go when the athlete's device catches up.
        await Cloud.removeMedia(gone).catch(() => {});
        for (const p of gone) delete known[p];
      }
      saveKnown(c.team, known);
      if (touched) {
        hooks.store();
        hooks.changed();
      }
      waiting = left;
      if (!left && !/48 MB/.test(lastIssue)) lastIssue = '';
    } finally {
      busy = false;
    }
  }

  // Files on this device that haven't backed up yet (for the sync pill and the Data card).
  let waiting = 0;
  const pending = () => (ctx() ? waiting : 0);

  function init(h) {
    hooks = { ...hooks, ...h };
    addEventListener('online', () => schedule(500));
    setInterval(() => document.visibilityState === 'visible' && schedule(0), 60000);
    schedule(3000);
  }

  root.Backup = { ...Backup, init, schedule, run, pending, issue: () => lastIssue, forget: () => localStorage.removeItem(KNOWN) };
})(typeof window !== 'undefined' ? window : globalThis);
