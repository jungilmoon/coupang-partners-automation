"""Ad-style videos: product cut-outs and the frames of each scene (GitHub Actions, called by ad-prepare.ts).

usage: motion.py <images dir> <plan json>
  plan: [{"frames": 96, "start": 1.2}, ...]   one entry per scene; start (seconds) is null without footage
  reads  stock-{i}.mp4, still-{i}.jpg (a drawn scene: the camera moves over it), product-{i}.jpg, other-photo-{n}.jpg
  writes ad-{i}/000.jpg ... (1080x1920), cutout-{i}.png and other-{n}.png (only when the background
         came off cleanly)
"""
import json
import os
import sys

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


def upright(image):
    """The middle of the picture at 9:16, 1080x1920."""
    h, w = image.shape[:2]
    cw = min(w, int(round(h * WIDTH / HEIGHT)))
    ch = min(h, int(round(cw * HEIGHT / WIDTH)))
    x, y = (w - cw) // 2, (h - ch) // 2
    small = cw > WIDTH
    return cv2.resize(image[y : y + ch, x : x + cw], (WIDTH, HEIGHT), interpolation=cv2.INTER_AREA if small else cv2.INTER_CUBIC)


def footage(folder, index, frames, start):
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
        at, picture = first, upright(image)
        for i in range(frames):
            want = first + int(i * speed * fps / FPS)
            fresh = False
            while at < want and clip.grab():
                at += 1
                fresh = True
            if fresh:
                ok, image = clip.retrieve()
                if ok:
                    picture = upright(image)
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
    for i, spec in enumerate(plan):
        try:
            cut = save_cutout(f"{folder}/product-{i}.jpg", f"{folder}/cutout-{i}.png")
            made = footage(folder, i, spec["frames"], spec["start"]) if spec["start"] is not None else still(folder, i, spec["frames"])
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
