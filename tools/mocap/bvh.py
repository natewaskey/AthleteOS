"""
Read a CMU motion capture BVH file and return Motiq joint positions.

  load(path) -> (fps, P) where P is {joint: array[frames, 3]} in Motiq units:
      x forward (the way the athlete faces on average), y up (floor = 0), z toward the camera (athlete's right).
      Leg length (thigh + shin) matches the 2D demo figure, so clips drop straight into exercise-demo.js.

Joints: hip, hipA/B, neck, shA/B, head, kneeA/B, ankleA/B, heelA/B, toeA/B, elbowA/B, wristA/B.
A = athlete's right side (near the camera in the side view), B = left side (far).
Needs only numpy. The CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu) is free for any use.
"""
import numpy as np

FIG_LEG = 0.245 + 0.235  # thigh + shin of the demo figure (exercise-demo.js L)


def _rot(axis, deg):
    a = np.radians(deg)
    c, s = np.cos(a), np.sin(a)
    if axis == 'X':
        return np.stack([np.ones_like(a), 0 * a, 0 * a, 0 * a, c, -s, 0 * a, s, c], -1).reshape(-1, 3, 3)
    if axis == 'Y':
        return np.stack([c, 0 * a, s, 0 * a, np.ones_like(a), 0 * a, -s, 0 * a, c], -1).reshape(-1, 3, 3)
    return np.stack([c, -s, 0 * a, s, c, 0 * a, 0 * a, 0 * a, np.ones_like(a)], -1).reshape(-1, 3, 3)


def parse(path):
    tok = open(path).read().split()
    i = 0
    joints = []  # (name, parent, offset, channels)
    stack = []
    ends = {}
    while tok[i] != 'MOTION':
        t = tok[i]
        if t in ('ROOT', 'JOINT'):
            name = tok[i + 1]
            parent = stack[-1] if stack else None
            joints.append([name, parent, None, []])
            stack.append(name)
            i += 2
        elif t == 'End':
            stack.append(stack[-1] + '_end')
            joints.append([stack[-1], stack[-2], None, []])
            i += 2
        elif t == 'OFFSET':
            joints[[j[0] for j in joints].index(stack[-1])][2] = np.array([float(x) for x in tok[i + 1:i + 4]])
            i += 4
        elif t == 'CHANNELS':
            n = int(tok[i + 1])
            joints[[j[0] for j in joints].index(stack[-1])][3] = tok[i + 2:i + 2 + n]
            i += 2 + n
        elif t == '}':
            stack.pop()
            i += 1
        else:
            i += 1
    i += 1
    nf = int(tok[i + 1])
    ft = float(tok[i + 4])
    nch = sum(len(j[3]) for j in joints)
    data = np.array(tok[i + 5:i + 5 + nf * nch], dtype=float).reshape(nf, nch)
    return joints, data, 1.0 / ft


def fk(joints, data):
    nf = data.shape[0]
    glob_R, glob_p = {}, {}
    col = 0
    for name, parent, off, ch in joints:
        R = np.repeat(np.eye(3)[None], nf, 0)
        pos = np.repeat(off[None], nf, 0).astype(float)
        for c in ch:
            v = data[:, col]
            col += 1
            if c.endswith('position'):
                pos[:, 'XYZ'.index(c[0])] = v + (0 if parent is None else off['XYZ'.index(c[0])])
            else:
                R = R @ _rot(c[0], v)
        if parent is None:
            glob_R[name], glob_p[name] = R, pos
        else:
            glob_p[name] = glob_p[parent] + np.einsum('fij,fj->fi', glob_R[parent], pos)
            glob_R[name] = glob_R[parent] @ R
    return glob_p


# Bone lengths of the demo figure (exercise-demo.js L), so recorded motion drives the same body.
BONE = {'thigh': 0.245, 'shin': 0.235, 'foot': 0.083, 'ua': 0.165, 'fa': 0.15, 'trunk': 0.29, 'head': 0.113}


def _unit(v):
    return v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-9)


def retarget(P):
    """Keep every bone's direction from the recording, give it the figure's length (in place)."""
    o = {k: v.copy() for k, v in P.items()}
    neck = P['hip'] + _unit(o['neck'] - o['hip']) * BONE['trunk']
    d = neck - o['neck']
    P['neck'] = neck
    P['head'] = neck + _unit(o['head'] - o['neck']) * BONE['head']
    for s in 'AB':
        P['knee' + s] = P['hip' + s] + _unit(o['knee' + s] - o['hip' + s]) * BONE['thigh']
        P['ankle' + s] = P['knee' + s] + _unit(o['ankle' + s] - o['knee' + s]) * BONE['shin']
        P['toe' + s] = P['ankle' + s] + _unit(o['toe' + s] - o['ankle' + s]) * BONE['foot']
        P['sh' + s] = o['sh' + s] + d
        P['elbow' + s] = P['sh' + s] + _unit(o['elbow' + s] - o['sh' + s]) * BONE['ua']
        P['wrist' + s] = P['elbow' + s] + _unit(o['wrist' + s] - o['elbow' + s]) * BONE['fa']


def load(path, face=None, win=None):
    joints, data, fps = parse(path)
    G = fk(joints, data)
    g = lambda k: G[k].copy()
    rh, lh = g('RightUpLeg'), g('LeftUpLeg')
    P = {
        'hipA': rh, 'hipB': lh,
        'kneeA': g('RightLeg'), 'kneeB': g('LeftLeg'),
        'ankleA': g('RightFoot'), 'ankleB': g('LeftFoot'),
        'toeA': g('RightToeBase_end') if 'RightToeBase_end' in G else g('RightToeBase'),
        'toeB': g('LeftToeBase_end') if 'LeftToeBase_end' in G else g('LeftToeBase'),
        'shA': g('RightArm'), 'shB': g('LeftArm'),
        'elbowA': g('RightForeArm'), 'elbowB': g('LeftForeArm'),
        'wristA': g('RightHand'), 'wristB': g('LeftHand'),
    }
    head0, head1 = g('Head'), G.get('Head_end', g('Head'))
    P['head'] = (head0 + head1) / 2
    P['hip'] = (rh + lh) / 2
    P['neck'] = (P['shA'] + P['shB']) / 2
    # Facing: the hips' right-to-left axis turned 90° about vertical (y up in CMU files).
    w = slice(*win) if win else slice(None)
    lat = (rh - lh)[w][:, [0, 2]].mean(0) if face is None else np.array(face, float)
    lat /= np.linalg.norm(lat)
    fwd = np.array([-lat[1], lat[0]])  # right × up → forward, in the floor plane (x, z)
    # Check the sign with the toes: they point forward.
    toe_dir = ((P['toeA'] - P['ankleA'])[w][:, [0, 2]].mean(0) + (P['toeB'] - P['ankleB'])[w][:, [0, 2]].mean(0))
    if np.dot(toe_dir, fwd) < 0:
        fwd = -fwd
    right = np.array([fwd[1], -fwd[0]])
    if np.dot(right, lat) < 0:
        right = -right
    scale = FIG_LEG / np.median(
        np.linalg.norm(P['kneeA'] - P['hipA'], axis=1) + np.linalg.norm(P['ankleA'] - P['kneeA'], axis=1))
    out = {}
    for k, v in P.items():
        xz = v[:, [0, 2]]
        out[k] = np.stack([xz @ fwd, v[:, 1], xz @ right], -1) * scale
    retarget(out)
    # Heels: behind the ankle along the foot and down toward the sole, turning with the foot.
    for s in 'AB':
        a, t = out['ankle' + s], out['toe' + s]
        f = _unit(t - a)
        down = np.array([0.0, -1.0, 0.0])
        n = _unit(down - (f @ down)[:, None] * f)
        out['heel' + s] = a - f * 0.03 + n * 0.03
    floor = np.percentile(np.concatenate([out[k][w][:, 1] for k in ('toeA', 'toeB', 'heelA', 'heelB')]), 0.3)
    for k in out:
        out[k][:, 1] -= floor
    return fps, out
