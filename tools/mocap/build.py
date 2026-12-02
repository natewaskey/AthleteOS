"""
Build src/mocap-data.js from CMU motion capture clips (free for any use: mocap.cs.cmu.edu).

  python3 tools/mocap/build.py <folder with the .bvh files>

The .bvh files are not kept in the repo (about 1 MB each). Get them from the CMU database, or the BVH copy at
github.com/una-dinosauria/cmu-mocap (data/<subject>/<subject>_<trial>.bvh).

Each clip below is cut from a recorded trial and turned into one seamless loop:
  cycle  - a repeating movement (running, shuffling). The period is found from the motion itself; travel is
           taken out (treadmill style) and the tiny end-to-start mismatch is spread over the loop.
  action - a one-off movement (a jump, a start, a stop). It plays, holds, then blends back to the first pose.
The stored data is 19 joints x (x, y, z) per frame at 40 fps, in the 2D figure's units (x forward, y up,
z toward the camera on the athlete's right), packed as base64 int16.
"""
import base64
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import bvh  # noqa: E402

JOINTS = ['hip', 'hipA', 'hipB', 'neck', 'shA', 'shB', 'head', 'kneeA', 'kneeB', 'ankleA', 'ankleB',
          'heelA', 'heelB', 'toeA', 'toeB', 'elbowA', 'elbowB', 'wristA', 'wristB']
FPS = 40
Q = 2000.0  # int16 units per figure unit

# key: (CMU trial, start s, end s, mode, options)
CLIPS = {
    'jog': ('16_35', 0.25, 1.4, 'cycle', {}),
    'run': ('35_22', 0.25, 1.4, 'cycle', {}),
    'tempo': ('16_45', 0.2, 1.2, 'cycle', {}),
    'sprint': ('143_01', 0.1, 0.8, 'cycle', {}),
    'backward': ('76_11', 1.0, 3.2, 'cycle', {}),
    'slide': ('102_27', 0.15, 1.4, 'cycle', {'view': 'front'}),
    'accel': ('104_55', 1.75, 4.2, 'action', {'hold': 0.3}),
    'standing-start': ('104_53', 0.85, 2.5, 'action', {'hold': 0.3}),
    'decel': ('104_56', 0.2, 2.1, 'action', {'hold': 0.4}),
    'cmj': ('118_05', 1.0, 3.6, 'action', {'hold': 0.3, 'inplace': True}),
    'broad': ('83_43', 1.9, 3.3, 'action', {'hold': 0.6}),
    'sl-hop': ('132_23', 2.3, 3.35, 'action', {'hold': 0.3}),
    'drop': ('82_02', 9.8, 11.4, 'action', {'hold': 0.5}),
    'squat': ('13_30', 13.95, 16.3, 'action', {'hold': 0.2, 'inplace': True}),
    'box': ('14_01', 4.0, 8.0, 'action', {'hold': 0.0, 'inplace': True}),
}


def resample(P, fps, n_out, t0, dur):
    ts = t0 + np.arange(n_out) * dur / n_out
    src = np.arange(len(P['hip'])) / fps
    return {k: np.stack([np.interp(ts, src, v[:, d]) for d in range(3)], -1) for k, v in P.items()}


def find_period(P, fps, a, b):
    rel = np.concatenate([P[k] - P['hip'] for k in JOINTS if k != 'hip'], 1)
    best, bl = None, 1e9
    for lag in range(int(0.3 * fps), min(int(1.6 * fps), b - a - 1)):
        d = np.mean(np.linalg.norm(rel[a:b - lag] - rel[a + lag:b], axis=1))
        if d < bl - 1e-9:
            bl, best = d, lag
        # take the first clear minimum (the true period, not a multiple of it)
        if best and lag > best * 1.4 and bl < 0.03:
            break
    return best


def cycle(P, fps, s, e):
    a, b = int(s * fps), min(int(e * fps), len(P['hip']))
    per = find_period(P, fps, a, b)
    seg = {k: v[a:a + per + 1].copy() for k, v in P.items()}
    hip = seg['hip'].copy()
    trend = hip[-1] - hip[0]
    speed = float(np.hypot(trend[0], trend[2]) / (per / fps))
    n = per + 1
    w = np.linspace(0, 1, n)[:, None]
    # take travel out (x and z), keep vertical bob
    for k in seg:
        seg[k][:, 0] -= w[:, 0] * trend[0] + hip[0, 0]
        seg[k][:, 2] -= w[:, 0] * trend[2] + hip[0, 2]
    # close the loop: spread the remaining end-to-start mismatch over the loop
    for k in seg:
        miss = seg[k][-1] - seg[k][0]
        seg[k] -= w * miss
    dur = per / fps
    n_out = max(8, round(dur * FPS))
    return resample({k: v[:-1] if False else v for k, v in seg.items()}, fps, n_out, 0, dur), dur, speed


def action(P, fps, s, e, hold=0.3, inplace=False, blend=0.45):
    a, b = int(s * fps), min(int(e * fps), len(P['hip']))
    seg = {k: v[a:b].copy() for k, v in P.items()}
    x0 = seg['hip'][0].copy()
    for k in seg:
        seg[k][:, 0] -= x0[0]
        seg[k][:, 2] -= x0[2]
        if inplace:
            seg[k][:, 2] -= 0  # lateral stays
    dur = (b - a) / fps
    n_main = round(dur * FPS)
    out = resample(seg, fps, n_main, 0, dur)
    last = {k: v[-1] for k, v in out.items()}
    first = {k: v[0] for k, v in out.items()}
    nh, nb = round(hold * FPS), round(blend * FPS)
    tail = {k: [] for k in out}
    for i in range(nh):
        for k in out:
            tail[k].append(last[k])
    for i in range(1, nb + 1):
        t = i / (nb + 1)
        t = t * t * (3 - 2 * t)
        for k in out:
            tail[k].append(last[k] * (1 - t) + first[k] * t)
    for k in out:
        if tail[k]:
            out[k] = np.concatenate([out[k], np.array(tail[k])], 0)
    return out, len(out['hip']) / FPS, 0.0


def pack(P):
    arr = np.stack([P[k] for k in JOINTS], 1)  # frames, joints, 3
    q = np.clip(np.round(arr * Q), -32768, 32767).astype('<i2')
    return base64.b64encode(q.tobytes()).decode('ascii'), arr.shape[0]


def main(folder):
    out = {}
    for key, (trial, s, e, mode, opt) in CLIPS.items():
        path = os.path.join(folder, trial + '.bvh')
        fps0, _ = bvh.load(path)
        fps, P = bvh.load(path, win=(int(s * fps0), int(e * fps0)))
        if mode == 'cycle':
            R, dur, speed = cycle(P, fps, s, e)
        else:
            R, dur, speed = action(P, fps, s, e, hold=opt.get('hold', 0.3), inplace=opt.get('inplace', False))
        data, n = pack(R)
        out[key] = {'src': 'CMU ' + trial, 'mode': mode, 'view': opt.get('view', 'side'), 'n': n,
                    'sec': round(dur, 3), 'speed': round(speed, 3), 'd': data}
        print(f'{key:16s} {trial:7s} {mode:6s} {n:4d} frames {dur:5.2f}s speed {speed:.2f}')
    js = ('/*\n * Real recorded motion for the exercise demos, from the CMU Graphics Lab Motion Capture Database\n'
          ' * (mocap.cs.cmu.edu, free for any use). Generated by tools/mocap/build.py; do not edit by hand.\n'
          ' * Each clip: n frames at ' + str(FPS) + ' fps of ' + str(len(JOINTS)) + ' joints x (x forward, y up, z toward the camera),\n'
          ' * int16 / ' + str(int(Q)) + ', base64. Joint order: ' + ', '.join(JOINTS) + '.\n */\n'
          '(function (root) {\n  \'use strict\';\n  const MOCAP = { fps: ' + str(FPS) + ', scale: ' + str(int(Q)) + ', joints: '
          + json.dumps(JOINTS) + ', clips: ' + json.dumps(out, indent=1) + ' };\n'
          '  if (typeof module !== \'undefined\' && module.exports) module.exports = MOCAP;\n  else root.MotiqMocap = MOCAP;\n'
          '})(typeof window !== \'undefined\' ? window : globalThis);\n')
    dst = os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'mocap-data.js')
    open(dst, 'w').write(js)
    print('wrote', os.path.normpath(dst), len(js) // 1024, 'KB')


if __name__ == '__main__':
    main(sys.argv[1])
