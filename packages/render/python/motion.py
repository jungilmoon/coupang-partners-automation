"""Ad-style videos: product cut-outs and in-between frames (GitHub Actions, called by ad-prepare.ts).

usage: motion.py <images dir> <plan json>
  plan: [{"frames": 96, "motion": "loop"|"once", "skip": false}, ...] one entry per scene
  reads  ad-{i}-a.jpg, ad-{i}-b.jpg, product-{i}.jpg
  writes ad-{i}/000.jpg ... and cutout-{i}.png (only when the background came off cleanly)
"""
import json
import os
import sys

import cv2
import numpy as np

FPS = 30
MOVE = 7  # frames one movement takes


def read(path):
    if not os.path.exists(path):
        return None
    return cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)


def write(path, image, params=()):
    ok, data = cv2.imencode(os.path.splitext(path)[1], image, list(params))
    if not ok:
        raise RuntimeError("could not encode " + os.path.basename(path))
    data.tofile(path)


# --- Cut-out -------------------------------------------------------------------------------------


def cutout(photo):
    """The product without its white studio background (BGRA, cropped), or None when unsure."""
    h, w = photo.shape[:2]
    border = np.concatenate([photo[0], photo[-1], photo[:, 0], photo[:, -1]])
    if np.mean(border.min(axis=1) >= 245) < 0.9:
        return None  # not a plain white background
    near_white = (photo.min(axis=2) >= 252).astype(np.uint8)
    n, labels = cv2.connectedComponents(near_white, connectivity=4)
    edge = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    background = np.isin(labels, edge[edge != 0])
    mask = (~background).astype(np.uint8) * 255
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    if n < 2:
        return None
    areas = stats[1:, cv2.CC_STAT_AREA]
    # Everything of some size stays: a set can be several separate pieces.
    keep = [i + 1 for i, a in enumerate(areas) if a >= areas.max() * 0.04]
    mask = np.isin(labels, keep).astype(np.uint8) * 255
    ys, xs = np.nonzero(mask)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    box = (x1 - x0) * (y1 - y0)
    cover = np.count_nonzero(mask)
    # Too little of the box: the flood ate a white product. Almost the whole photo: nothing came off.
    if cover / box < 0.45 or cover / (h * w) < 0.05 or box / (h * w) > 0.97:
        return None
    # White parts of the product touch the white background and get eaten: fill the notches back in
    # (what comes back is the photo's own white, which reads as the sticker outline).
    r = max(9, int(max(x1 - x0, y1 - y0) * 0.16)) | 1
    pad = cv2.copyMakeBorder(mask, r, r, r, r, cv2.BORDER_CONSTANT, value=0)
    solid = cv2.morphologyEx(pad, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (r, r)))[r:-r, r:-r]
    if np.count_nonzero(solid) / cover > 1.2:
        return None  # too much was eaten to guess the outline
    mask = solid
    alpha = cv2.erode(mask, np.ones((3, 3), np.uint8))
    alpha = cv2.GaussianBlur(alpha, (3, 3), 0)
    return np.dstack([photo, alpha])[y0:y1, x0:x1]


# --- Movement ------------------------------------------------------------------------------------


def ease(t):
    t = float(np.clip(t, 0, 1))
    return t * t * (3 - 2 * t)


class Morph:
    """Optical-flow in-betweens of two pictures taken from the same spot."""

    def __init__(self, a, b):
        self.a, self.b = a, b
        h, w = a.shape[:2]
        self.y, self.x = np.mgrid[0:h, 0:w].astype(np.float32)
        gray = lambda im: cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
        dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        self.ab = dis.calc(gray(a), gray(b), None)
        self.ba = dis.calc(gray(b), gray(a), None)
        self.cache = {}

    def at(self, t):
        if t <= 0:
            return self.a
        if t >= 1:
            return self.b
        key = round(t, 3)
        if key not in self.cache:
            warp = lambda im, f, k: cv2.remap(
                im, self.x - f[..., 0] * k, self.y - f[..., 1] * k, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
            )
            self.cache[key] = cv2.addWeighted(warp(self.a, self.ab, t), 1 - t, warp(self.b, self.ba, 1 - t), t, 0)
        return self.cache[key]


def same_camera(a, b):
    """True when the picture edges (the room) match, so only the person moved."""
    d = cv2.GaussianBlur(cv2.absdiff(a, b).max(axis=2), (9, 9), 0)
    h, w = d.shape
    edges = np.concatenate([d[: h // 8].ravel(), d[: h // 2, : w // 8].ravel(), d[: h // 2, -w // 8 :].ravel()])
    return float(np.mean(edges > 40)) < 0.25


def same_outfit(a, b):
    """False when large blocks around the body changed colour: the model drew other clothes or props."""
    small = lambda im: cv2.resize(cv2.cvtColor(im, cv2.COLOR_BGR2LAB), (9, 16), interpolation=cv2.INTER_AREA).astype(np.float32)
    d = np.abs(small(a) - small(b)).max(axis=2)[4:12, 1:7]
    return float(np.mean(d > 25)) < 0.31  # measured: good pairs up to 0.23, a changed outfit 0.38


def moving_part(a, b):
    """Centre and size of what changes between the two pictures (the person's body and hands)."""
    d = cv2.GaussianBlur(cv2.absdiff(a, b).max(axis=2), (15, 15), 0)
    ys, xs = np.nonzero(d > 30)
    h, w = d.shape
    if len(xs) < h * w * 0.005:
        return w / 2, h * 0.45, w * 0.3, h * 0.25
    return float(xs.mean()), float(ys.mean()), max(60.0, float(xs.std()) * 1.6), max(60.0, float(ys.std()) * 1.6)


def sway(image, part, frame, grid):
    """A small living movement around the moving part, so a held pose never looks frozen."""
    cx, cy, sx, sy = part
    y, x = grid
    g = np.exp(-(((x - cx) / sx) ** 2) - ((y - cy) / sy) ** 2)
    t = frame / FPS
    dx = g * np.float32(5 * np.sin(t * 5.1))
    dy = g * np.float32(6 * np.sin(t * 6.7 + 1))
    return cv2.remap(image, x - dx, y - dy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def positions(frames, motion):
    """How far between the two pictures each frame is (0 = first, 1 = second)."""
    if motion == "loop":
        hold = 6
        out, side = [], 0
        while len(out) < frames:
            out += [float(side)] * hold
            out += [ease((k + 1) / MOVE) if side == 0 else 1 - ease((k + 1) / MOVE) for k in range(MOVE)]
            side = 1 - side
        return out[:frames]
    start = max(4, int(frames * 0.35))
    return [ease((i - start) / MOVE) for i in range(frames)]


def scene(folder, index, spec):
    a, b = read(f"{folder}/ad-{index}-a.jpg"), read(f"{folder}/ad-{index}-b.jpg")
    if a is None or spec["skip"]:
        return 0
    if b is not None and a.shape != b.shape:
        b = cv2.resize(b, (a.shape[1], a.shape[0]))
    if b is not None and not same_outfit(a, b):
        b = None
    out = f"{folder}/ad-{index}"
    os.makedirs(out, exist_ok=True)
    match = b is not None and same_camera(a, b)
    morph = Morph(a, b) if match else None
    part = moving_part(a, b) if match else (a.shape[1] / 2, a.shape[0] * 0.45, a.shape[1] * 0.3, a.shape[0] * 0.25)
    grid = np.mgrid[0 : a.shape[0], 0 : a.shape[1]].astype(np.float32)
    # The camera jumped between the pictures: one straight cut instead of a melting morph.
    motion = spec["motion"] if match else "once"
    for i, t in enumerate(positions(spec["frames"], motion)):
        image = morph.at(t) if morph else (a if b is None or t < 0.5 else b)
        write(f"{out}/{i:03d}.jpg", sway(image, part, i, grid), (cv2.IMWRITE_JPEG_QUALITY, 90))
    return spec["frames"]


def main():
    folder, plan = sys.argv[1], json.loads(sys.argv[2])
    for i, spec in enumerate(plan):
        try:
            photo = read(f"{folder}/product-{i}.jpg")
            cut = cutout(photo) if photo is not None else None
            if cut is not None:
                write(f"{folder}/cutout-{i}.png", cut)
            made = scene(folder, i, spec)
            print(f"scene {i + 1}: {made} frames, cut-out {'yes' if cut is not None else 'no'}")
        except (cv2.error, ValueError, RuntimeError) as e:
            print(f"scene {i + 1}: skipped ({type(e).__name__})")


if __name__ == "__main__":
    main()
