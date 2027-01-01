"""Ad-style videos: product cut-outs and the frames of each scene (GitHub Actions, called by ad-prepare.ts).

usage: motion.py <images dir> <plan json>
  plan: [{"frames": 96, "start": 1.2, "clip": "https://...", "free": true}, ...]   one entry per scene;
         start (seconds) is null without footage; free = nobody chose the start, so a lively part is used
  reads  stock-{i}.mp4, still-{i}.jpg (a drawn scene: the camera moves over it), product-{i}.jpg, other-photo-{n}.jpg
  writes ad-{i}/000.jpg ... (1080x1920), cutout-{i}.png and other-{n}.png (only when the background
         came off cleanly)
"""
import json
import os
import sys
import time

import cv2
import numpy as np

FPS = 30
WIDTH, HEIGHT = 1080, 1920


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


# --- Footage -------------------------------------------------------------------------------------


SURVEY_SEC = 0.2
SURVEY_MAX_SEC = 45
# All clips together: the whole preparation is stopped after six minutes.
SURVEY_BUDGET_SEC = 90
# Only the preview was looked at for children and brands, so the start stays near where it was.
MOVE_MAX_SEC = 10
# Half of the picture changed this much at once: a cut to another shot.
CUT = 22
PIECE_GAP_SEC = 0.4


def survey(path, until):
    """Where something moves by itself: (seconds of each step, maps of 54x96, cuts, clip length). Camera moves are taken off."""
    clip = cv2.VideoCapture(path)
    try:
        fps, total = clip.get(cv2.CAP_PROP_FPS), clip.get(cv2.CAP_PROP_FRAME_COUNT)
        if not fps or fps > 240 or total < 2:
            return None
        step = max(1, int(round(fps * SURVEY_SEC)))
        last, times, maps, cuts = None, [], [], []
        for i in range(int(min(total, SURVEY_MAX_SEC * fps))):
            if time.monotonic() > until or not clip.grab():
                break
            if i % step:
                continue
            ok, image = clip.retrieve()
            if not ok:
                break
            small = cv2.cvtColor(cv2.resize(image, (96, 54), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
            if last is not None:
                moved = np.abs(small - last)
                still = float(np.median(moved))
                times.append(i / fps)
                cuts.append(still > CUT)
                maps.append(np.zeros_like(moved) if still > CUT else np.clip(moved - still - 6, 0, 80))
            last = small
        return (np.array(times), np.array(maps), np.array(cuts), total / fps) if maps else None
    finally:
        clip.release()


def crop_shift(heat):
    """-1 (left) ... 1 (right): the upright part of a sideways picture centred on the action (spread out evenly = the middle)."""
    columns = heat.sum(axis=0)
    w, cw = len(columns), 54 * WIDTH / HEIGHT
    if columns.sum() <= 0:
        return 0.0
    centre = float((columns * (np.arange(w) + 0.5)).sum() / columns.sum())
    return float(np.clip((centre - w / 2) / ((w - cw) / 2), -1, 1))


def find_action(folder, plan):
    """Moves the scenes of a clip nobody chose the start of to its first lively stretch, in order, and aims the crop.

    The first, not the liveliest: later the job is half done, and these scenes show how it begins."""
    groups = {}
    for i, spec in enumerate(plan):
        if spec["start"] is not None and spec.get("free") and os.path.exists(f"{folder}/stock-{i}.mp4"):
            groups.setdefault(spec.get("clip") or i, []).append(i)
    until = time.monotonic() + SURVEY_BUDGET_SEC
    for scenes in groups.values():
        seen = survey(f"{folder}/stock-{scenes[0]}.mp4", until)
        if seen is None:
            continue
        times, maps, cuts, length = seen
        energy = maps.mean(axis=(1, 2))
        part = lambda at, sec: (times >= at) & (times < at + sec)
        mean = lambda at, sec: float(energy[part(at, sec)].mean()) if part(at, sec).any() else 0.0
        secs = [plan[i]["frames"] / FPS for i in scenes]
        block = sum(secs) + PIECE_GAP_SEC * (len(secs) - 1)
        now = np.mean([mean(plan[i]["start"], s) for i, s in zip(scenes, secs)])
        first = plan[scenes[0]]["start"]
        end = min(length, times[-1] + SURVEY_SEC) - block - 0.2
        starts = [t for t in np.arange(0.2, end, SURVEY_SEC) if abs(t - first) <= MOVE_MAX_SEC and not cuts[part(t, block + SURVEY_SEC)].any()]
        lively = [mean(t, block) for t in starts]
        most = max(lively, default=0.0)
        if most > max(0.05, 1.5 * now):
            at = float(next(t for t, x in zip(starts, lively) if x >= 0.6 * most))
            for i, s in zip(scenes, secs):
                plan[i]["start"] = at
                at += s + PIECE_GAP_SEC
        for i, s in zip(scenes, secs):
            here = part(plan[i]["start"], s)
            plan[i]["shift"] = crop_shift(maps[here].sum(axis=0)) if here.any() else 0.0
            print(f"scene {i + 1}: from {plan[i]['start']:.1f}s, crop {plan[i]['shift']:+.2f}")


def upright(image, shift=0.0):
    """A 9:16 part of the picture, 1080x1920: the middle, or moved sideways by `shift` (-1 ... 1)."""
    h, w = image.shape[:2]
    cw = min(w, int(round(h * WIDTH / HEIGHT)))
    ch = min(h, int(round(cw * HEIGHT / WIDTH)))
    x, y = int(round((w - cw) / 2 * (1 + shift))), (h - ch) // 2
    small = cw > WIDTH
    return cv2.resize(image[y : y + ch, x : x + cw], (WIDTH, HEIGHT), interpolation=cv2.INTER_AREA if small else cv2.INTER_CUBIC)


def footage(folder, index, frames, start, shift=0.0):
    """`frames` pictures at 30 a second from `start`. A clip that is too short is slowed down to fit."""
    clip = cv2.VideoCapture(f"{folder}/stock-{index}.mp4")
    try:
        fps = clip.get(cv2.CAP_PROP_FPS)
        total = clip.get(cv2.CAP_PROP_FRAME_COUNT)
        if not fps or fps > 240 or total < 2:
            return 0
        first = min(int(start * fps), max(0, int(total - fps)))
        speed = min(1.0, (total - 2 - first) / (frames * fps / FPS))
        clip.set(cv2.CAP_PROP_POS_FRAMES, first)
        ok, image = clip.read()
        if not ok:
            return 0
        out = f"{folder}/ad-{index}"
        os.makedirs(out, exist_ok=True)
        at, picture = first, upright(image, shift)
        for i in range(frames):
            want = first + int(i * speed * fps / FPS)
            fresh = False
            while at < want and clip.grab():
                at += 1
                fresh = True
            if fresh:
                ok, image = clip.retrieve()
                if ok:
                    picture = upright(image, shift)
            write(f"{out}/{i:03d}.jpg", picture, (cv2.IMWRITE_JPEG_QUALITY, 91))
        return frames
    finally:
        clip.release()


def still(folder, index, frames):
    """A slow camera move over a drawn scene: across the picture and closer, a different way each scene."""
    image = read(f"{folder}/still-{index}.jpg")
    if image is None:
        return 0
    h, w = image.shape[:2]
    # Sharpen a little: the picture is enlarged about twice.
    image = cv2.addWeighted(image, 1.35, cv2.GaussianBlur(image, (0, 0), 1.6), -0.35, 0)
    side = min(h, w * HEIGHT / WIDTH)
    way = 1 if index % 2 == 0 else -1
    out = f"{folder}/ad-{index}"
    os.makedirs(out, exist_ok=True)
    for i in range(frames):
        t = i / max(1, frames - 1)
        near = t if index % 3 != 2 else 1 - t
        ch = side * (0.97 - 0.13 * near)
        cw = ch * WIDTH / HEIGHT
        roam = max(0.0, min((w - cw) / 2, w * 0.07))
        cx = w / 2 + way * roam * (2 * t - 1)
        cy = h / 2 + (h - ch) / 2 * 0.6 * near
        k = HEIGHT / ch
        # Sub-pixel, so the slow move does not jitter.
        move = np.float32([[k, 0, WIDTH / 2 - k * cx], [0, k, HEIGHT / 2 - k * cy]])
        write(f"{out}/{i:03d}.jpg", cv2.warpAffine(image, move, (WIDTH, HEIGHT), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE), (cv2.IMWRITE_JPEG_QUALITY, 91))
    return frames


def save_cutout(source, target):
    photo = read(source)
    cut = cutout(photo) if photo is not None else None
    if cut is not None:
        write(target, cut)
    return cut is not None


def main():
    folder, plan = sys.argv[1], json.loads(sys.argv[2])
    try:
        find_action(folder, plan)
    except (cv2.error, ValueError, IndexError) as e:
        print(f"the action was not looked for ({type(e).__name__})")
    for i, spec in enumerate(plan):
        try:
            cut = save_cutout(f"{folder}/product-{i}.jpg", f"{folder}/cutout-{i}.png")
            made = footage(folder, i, spec["frames"], spec["start"], spec.get("shift", 0.0)) if spec["start"] is not None else still(folder, i, spec["frames"])
            print(f"scene {i + 1}: {made} frames, cut-out {'yes' if cut else 'no'}")
        except (cv2.error, ValueError, RuntimeError) as e:
            print(f"scene {i + 1}: skipped ({type(e).__name__})")
    for n in range(3):
        try:
            save_cutout(f"{folder}/other-photo-{n}.jpg", f"{folder}/other-{n}.png")
        except (cv2.error, ValueError, RuntimeError) as e:
            print(f"other product {n + 1}: skipped ({type(e).__name__})")


if __name__ == "__main__":
    main()
