"""Ad-style videos: product cut-outs and in-between frames (GitHub Actions, called by ad-prepare.ts).

usage: motion.py <images dir> <plan json>
  plan: [{"frames": 96, "pictures": ["oldWay", "pick"], "loop": false, "from": 120, "delay": 3, "skip": false}, ...]
        one entry per scene; a scene starts on the picture the last one ended on
  reads  ad-{picture}.jpg, product-{i}.jpg
  writes ad-{i}/000.jpg ... and cutout-{i}.png (only when the background came off cleanly)
"""
import json
import os
import sys

import cv2
import numpy as np

FPS = 30
MOVE = 10  # frames one movement takes
LONG_MOVE = 22  # frames of a movement that takes a while (wiping)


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


SWITCH = 0.3  # share of a movement in which the two pictures are seen on top of each other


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

    def at(self, t, gradual=False):
        """`gradual`: the surface in front (what is being wiped away) changes over the whole movement."""
        if t <= 0:
            return self.a
        if t >= 1:
            return self.b
        # The shapes move all the way, but one picture takes over from the other quickly in the middle:
        # a slow blend shows two faces at once.
        mix = ease((t - 0.5) / SWITCH + 0.5)
        key = (round(t, 3), gradual)
        if key not in self.cache:
            warp = lambda im, f, k: cv2.remap(
                im, self.x - f[..., 0] * k, self.y - f[..., 1] * k, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
            )
            a, b = warp(self.a, self.ab, t), warp(self.b, self.ba, 1 - t)
            out = cv2.addWeighted(a, 1 - mix, b, mix, 0)
            if gradual:
                top = int(len(a) * 0.7)
                low = np.clip((self.y[top:] - top) / (len(a) * 0.08), 0, 1)
                slow = cv2.addWeighted(a[top:], 1 - ease(t), b[top:], ease(t), 0)
                out[top:] = cv2.blendLinear(slow, out[top:], low, 1 - low)
            self.cache[key] = out
        return self.cache[key]


def same_camera(a, b):
    """True when the picture edges (the room) match, so only the person moved."""
    d = cv2.GaussianBlur(cv2.absdiff(a, b).max(axis=2), (9, 9), 0)
    h, w = d.shape
    edges = np.concatenate([d[: h // 8].ravel(), d[: h // 2, : w // 8].ravel(), d[: h // 2, -w // 8 :].ravel()])
    return float(np.mean(edges > 40)) < 0.25


def same_outfit(a, b):
    """False when the colour of the clothes in the first picture is mostly gone: other clothes were drawn.
    A towel or a sheet held in front hides part of them, so only a small share has to be left."""
    lab = lambda im: cv2.cvtColor(cv2.resize(im, (108, 192), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2LAB).astype(np.float32)
    la, lb = lab(a), lab(b)
    cloth = np.median(la[84:118, 34:74].reshape(-1, 3), axis=0)
    share = lambda im: float(np.mean(np.linalg.norm((im - cloth)[70:140, 8:100] * (0.5, 1, 1), axis=2) < 16))
    return share(lb) >= 0.35 * share(la)


def split_screen(first, image):
    """True when a straight line runs down the whole picture that the first one does not have: two photos side by side."""
    jump = lambda im: np.abs(np.diff(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32), axis=1)) > 25
    # A door frame drawn a few pixels off is still the same line.
    known = cv2.dilate(jump(first).astype(np.uint8), np.ones((1, 25), np.uint8)) > 0
    return float((jump(image) & ~known).mean(axis=0).max()) > 0.6


def sway(image, frame, grid):
    """A small living movement of the body, so a held pose never looks frozen. `frame` counts from the
    start of the video: the movement runs on through a scene change."""
    h, w = image.shape[:2]
    y, x = grid
    g = np.exp(-(((x - w / 2) / (w * 0.32)) ** 2) - ((y - h * 0.48) / (h * 0.26)) ** 2)
    t = frame / FPS
    dx = g * np.float32(5 * np.sin(t * 4.3))
    dy = g * np.float32(6 * np.sin(t * 5.7 + 1))
    return cv2.remap(image, x - dx, y - dy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def timeline(frames, pictures, loop, delay):
    """Per frame: (from picture, to picture, how far). Always ends resting on the last picture."""
    steps = [(k, k + 1) for k in range(pictures - 1)]
    if not steps:
        return [(0, 0, 0.0)] * frames
    delay = max(0, min(delay, frames - MOVE * len(steps)))
    gap = (frames - delay) / len(steps)
    # Never back again: what has been wiped away must not return.
    last = LONG_MOVE if loop else MOVE
    out = []
    for i in range(frames):
        k = min(len(steps) - 1, max(0, int((i - delay) / gap))) if i >= delay else 0
        begin = delay + k * gap
        out.append((*steps[k], ease((i - begin + 1) / min(last if k == len(steps) - 1 else MOVE, gap)) if i >= delay else 0.0))
    return out


def load_pictures(folder, names):
    """The pictures by name. A missing one, or one with other clothes, is replaced by the one before it."""
    first = read(f"{folder}/ad-{names[0]}.jpg")
    out, last = {}, first
    for name in names:
        image = read(f"{folder}/ad-{name}.jpg")
        if image is not None and image.shape != first.shape:
            image = cv2.resize(image, (first.shape[1], first.shape[0]))
        wrong = "missing" if image is None else "split screen" if split_screen(first, image) else None if same_outfit(first, image) else "other clothes"
        if wrong:
            print(f"picture {name}: {wrong}, staying on the one before")
            # The template takes the thumbnail and the stills from these files too.
            if os.path.exists(f"{folder}/ad-{name}.jpg"):
                os.remove(f"{folder}/ad-{name}.jpg")
            image = last if name != "cover" else first
        out[name] = image
        if name != "cover":
            last = image
    return out


def scene(folder, index, spec, pictures, grid):
    names = spec["pictures"]
    if not names or spec["skip"]:
        return 0
    out = f"{folder}/ad-{index}"
    os.makedirs(out, exist_ok=True)
    morphs = {}
    for i, (p, q, t) in enumerate(timeline(spec["frames"], len(names), spec["loop"], spec["delay"])):
        a, b = pictures[names[p]], pictures[names[q]]
        if t <= 0 or a is b:
            image = a
        elif t >= 1:
            image = b
        elif not same_camera(a, b):
            image = cv2.addWeighted(a, 1 - t, b, t, 0)  # the camera moved: a soft dissolve, no melting
        else:
            pair = (min(p, q), max(p, q))
            if pair not in morphs:
                morphs[pair] = Morph(pictures[names[pair[0]]], pictures[names[pair[1]]])
            image = morphs[pair].at(t if p < q else 1 - t, spec["loop"] and q == len(names) - 1)
        write(f"{out}/{i:03d}.jpg", sway(image, spec["from"] + i, grid), (cv2.IMWRITE_JPEG_QUALITY, 90))
    return spec["frames"]


def main():
    folder, plan = sys.argv[1], json.loads(sys.argv[2])
    # In story order: every name once, the cover last.
    names = [n for n in dict.fromkeys(n for spec in plan for n in spec["pictures"]) if n != "cover"] + ["cover"]
    pictures = load_pictures(folder, names)
    h, w = pictures[names[0]].shape[:2]
    grid = np.mgrid[0:h, 0:w].astype(np.float32)
    for i, spec in enumerate(plan):
        try:
            photo = read(f"{folder}/product-{i}.jpg")
            cut = cutout(photo) if photo is not None else None
            if cut is not None:
                write(f"{folder}/cutout-{i}.png", cut)
            made = scene(folder, i, spec, pictures, grid)
            print(f"scene {i + 1}: {made} frames, cut-out {'yes' if cut is not None else 'no'}")
        except (cv2.error, ValueError, RuntimeError) as e:
            print(f"scene {i + 1}: skipped ({type(e).__name__})")


if __name__ == "__main__":
    main()
