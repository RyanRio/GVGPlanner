#!/usr/bin/env python3
"""Read a Pokémon Masters EX Gym Battle results screenshot.

Usage: python screenshot_reader.py <image> [--tesseract PATH] [--debug DIR]
Prints JSON: {isResultScreen, leaderName, tickets, baseScore, score, damageDealtPercent,
cleared, units: [{hpPercent, damagePercent}] (top→bottom), cheer, notes}.

No AI: the screen is located by colour (yellow header, teal score rows, orange score box,
HP bars), numbers are read with Tesseract on cropped, thresholded regions, and HP bars are
measured from pixel colours. Needs Pillow + numpy and the tesseract binary.
"""
import json, os, re, shutil, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageOps

TESSERACT = os.environ.get("TESSERACT_CMD") or shutil.which("tesseract") or (
    r"C:\Program Files\Tesseract-OCR\tesseract.exe" if os.name == "nt" else "tesseract")


def bands(mask, minfrac, merge=2, minh=3):
    """Row ranges where at least minfrac of the row is in mask."""
    rows = np.where(mask.mean(1) > minfrac)[0]
    out = []
    for y in rows:
        if out and y <= out[-1][1] + merge:
            out[-1][1] = y
        else:
            out.append([int(y), int(y)])
    return [(a, b) for a, b in out if b - a >= minh]


def ocr(img, psm=7, whitelist=None, lang="eng"):
    """Run tesseract on a PIL image; returns stripped text."""
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "crop.png")
        img.save(path)
        args = [TESSERACT, path, "-", "--psm", str(psm), "-l", lang]
        if whitelist:
            args += ["-c", f"tessedit_char_whitelist={whitelist}"]
        res = subprocess.run(args, capture_output=True, text=True, timeout=30)
        if res.returncode != 0:
            raise RuntimeError(f"tesseract failed: {res.stderr.strip()[:200]}")
        return res.stdout.strip()


def light_text(rgb, box, thr=200, scale=2):
    """Crop a region of light (white/cream) text and make it black-on-white for OCR."""
    crop = rgb.crop(box)
    gray = np.asarray(ImageOps.grayscale(crop))
    bw = np.where(gray > thr, 0, 255).astype("uint8")
    img = Image.fromarray(bw)
    return img.resize((img.width * scale, img.height * scale), Image.LANCZOS)


def _unslant(img, shear=-0.15, pad=30):
    """The game's numbers are italic; shear them upright and pad for Tesseract."""
    img = img.convert("L")
    w, h = img.size
    img = img.transform((w + int(abs(shear) * h), h), Image.AFFINE, (1, shear, -shear * h, 0, 1, 0), fillcolor=255)
    return ImageOps.expand(img, border=pad, fill=255)


def _glyphs(img):
    """Split black-on-white text into glyph column ranges."""
    ink = np.asarray(img.convert("L")) < 128
    cols = np.where(ink.any(0))[0]
    if not len(cols):
        return ink, []
    runs = [[cols[0], cols[0]]]
    for x in cols[1:]:
        if x - runs[-1][1] > 1:
            runs.append([x, x])
        else:
            runs[-1][1] = x
    return ink, runs


def _binarize(rgb, box, thr, scale):
    """Crop light text, upscale smoothly, threshold to black-on-white."""
    crop = ImageOps.grayscale(rgb.crop(box))
    crop = crop.resize((crop.width * scale, crop.height * scale), Image.LANCZOS)
    a = np.asarray(crop)
    return Image.fromarray(np.where(a > thr, 0, 255).astype("uint8"))


def _read_variant(img, allow_x, drop_suffix, narrow_ones):
    upright = _unslant(img, pad=40)
    ink, runs = _glyphs(upright)
    if not runs:
        return None
    glyphs = []
    for x0, x1 in runs:
        if x1 - x0 > 0.4 * upright.width:
            continue  # background bleeding in at a low threshold, not a digit
        ys = np.where(ink[:, x0:x1 + 1].any(1))[0]
        if ys[0] <= 41 and ys[-1] >= upright.height - 42:
            continue  # spans the whole crop: the row's rounded end (narrow screens), not a digit
        glyphs.append((x0, x1, ys[-1] - ys[0] + 1))
    if not glyphs:
        return None
    height = max(g[2] for g in glyphs)  # digit height (crop edges may add stray rows)
    glyphs = [g for g in glyphs if g[2] >= 0.25 * height]
    if allow_x and glyphs and glyphs[0][2] < 0.75 * height:
        glyphs = glyphs[1:]  # the "x" before the ticket count
    glyphs = [g for g in glyphs if g[2] >= 0.6 * height]  # specks, dots
    if drop_suffix and len(glyphs) > 1:
        gaps = [glyphs[i + 1][0] - glyphs[i][1] for i in range(len(glyphs) - 1)]
        i = int(np.argmax(gaps))
        if gaps[i] > 0.25 * height:
            glyphs = glyphs[:i + 1]  # "30 %": drop the unit after the widest gap
    if not glyphs:
        return None
    raw = re.sub(r"[^0-9]", "", ocr(upright.crop((glyphs[0][0] - 25, 0, glyphs[-1][1] + 25, upright.height)),
                                     psm=7, whitelist="0123456789"))
    narrow = [(x1 - x0 + 1) < 0.42 * gh for x0, x1, gh in glyphs]
    if len(raw) != len(glyphs):
        if narrow_ones and all(narrow):
            return int("1" * len(glyphs))  # e.g. a lone "1" Tesseract won't read
        return None
    if narrow_ones:  # the row font's italic 1 is read as 7 or dropped; its narrow shape is reliable
        raw = "".join("1" if (x1 - x0 + 1) < 0.42 * gh else c for c, (x0, x1, gh) in zip(raw, glyphs))
    return int(raw)


def read_number(rgb, box, thr=210, allow_x=False, drop_suffix=False, narrow_ones=True):
    """Read an integer from the game's italic digits: several renderings, majority vote."""
    votes = []
    for scale, t in ((2, thr), (3, thr - 10), (4, thr - 20)):
        try:
            v = _read_variant(_binarize(rgb, box, t, scale), allow_x, drop_suffix, narrow_ones)
        except RuntimeError:
            v = None
        if v is not None:
            votes.append(v)
    if not votes:
        return None
    return max(set(votes), key=lambda v: (votes.count(v), -votes.index(v)))


def digits(text):
    d = re.sub(r"[^0-9]", "", text or "")
    return int(d) if d else None


def classify(arr):
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    green = (g > 170) & (r < 215) & (b < 110) & (g > r)
    # bar red (bright ~(222,80,60) to ~(235,116,74) on some phones, dimmed on defeated units ~(120,60,45))
    # card backgrounds are a similar red but bluer (b >= g); bar reds have b below g
    # Lighter bar red (g up to ~120) only when bright: orange hair (~(183,124,68)) is not a bar.
    red = (r > 100) & ((g < 112) | ((g < 125) & (r > 220) & (r - g > 100))) & (b < 90) & (r - g > 45) & (r - b > 50) & (g - b > 3)
    dark = (r < 90) & (g < 100) & (b < 100) & (abs(g - b) < 20)
    return green, red, dark


def find_bars(arr, top):
    """HP bars below the score box: rows with a long run of green/red/dark bar pixels."""
    h, w, _ = arr.shape
    green, red, dark = classify(arr)
    barpx = green | red | dark
    rows = []
    gap_limit = int(0.11 * w)  # the printed "41%" sits on top of the bar and breaks runs
    lo, hi = int(0.3 * w), int(0.95 * w)  # bars sit right of the portraits
    for y in range(top, h):
        xs = np.where(barpx[y, lo:hi])[0] + lo
        if len(xs) < 0.2 * w:
            continue
        # longest run of bar pixels, tolerating short gaps
        best = (0, 0, 0)
        start = prev = xs[0]
        for x in xs[1:]:
            if x - prev > gap_limit:
                if prev - start > best[0]:
                    best = (prev - start, start, prev)
                start = x
            prev = x
        if prev - start > best[0]:
            best = (prev - start, start, prev)
        if best[0] > 0.35 * w:
            rows.append((y, int(best[1]), int(best[2])))
    groups = []
    for y, x0, x1 in rows:
        if groups and y <= groups[-1]["y1"] + 2:
            g = groups[-1]
            g["y1"] = y
            g["x0"] = min(g["x0"], x0)
            g["x1"] = max(g["x1"], x1)
        else:
            groups.append({"y0": y, "y1": y, "x0": x0, "x1": x1})
    units = []
    for g in groups:
        if g["y1"] - g["y0"] < 0.006 * h:
            continue
        x0, x1 = g["x0"], g["x1"]
        sl = slice(g["y0"] + 2, g["y1"] - 1)
        gc = green[sl, x0:x1 + 1].sum(0)
        rc = red[sl, x0:x1 + 1].sum(0)
        dc = dark[sl, x0:x1 + 1].sum(0)
        total = gc + rc + dc
        cls = np.where(total == 0, -1, np.argmax(np.stack([gc, rc, dc]), 0))
        known = cls >= 0
        width = int(known.sum()) or 1
        hp = 100.0 * (cls == 0).sum() / width
        dmg = 100.0 * (cls == 1).sum() / width
        # Empty defeated bars are all dark but teal-tinted (~(31,49,51)); a neutral grey line with
        # no green or red is the phone's home indicator (~(69,69,71)), not a bar.
        if (cls == 0).sum() + (cls == 1).sum() < 0.05 * width:
            px = arr[sl, x0:x1 + 1][dark[sl, x0:x1 + 1]]
            if not len(px) or np.abs(px[:, 1] - px[:, 0]).mean() < 8:
                continue
        units.append({"hpPercent": round(hp, 1), "damagePercent": round(dmg, 1),
                      "_box": [x0, g["y0"], x1, g["y1"]]})
    return units


def complete_banner(rgb, arr, top):
    """True when the dark teal "Complete" banner sits below the score box: the leader was cleared.
    (Uncleared results show the carried-over HP bars there instead.)"""
    h, w = arr.shape[:2]
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    teal = (r < 110) & (g > 100) & (g < 160) & (b > 120) & (b < 180) & (b - r > 40)
    for y0, y1 in bands(teal[top:int(0.9 * h)], 0.4):
        y0, y1 = y0 + top, y1 + top
        if not 0.015 * h <= y1 - y0 <= 0.07 * h:
            continue
        text = ocr(light_text(rgb, (int(0.2 * w), y0, int(0.85 * w), y1 + 1), thr=200), psm=7).lower()
        if "omplet" in text or "clear" in text:
            return True
    return False


def trim_black_sides(rgb):
    """Drop black columns at the sides (a phone screenshot cropped wider than the game, or
    letterboxing): every region below is placed as a fraction of the game's width."""
    a = np.asarray(rgb.convert("L"))
    content = np.where((a > 25).mean(0) > 0.2)[0]
    if not len(content):
        return rgb
    x0, x1 = int(content[0]), int(content[-1]) + 1
    if x0 == 0 and x1 == rgb.width:
        return rgb
    return rgb.crop((x0, 0, x1, rgb.height))


def read(path, debug_dir=None):
    rgb = trim_black_sides(Image.open(path).convert("RGB"))
    arr = np.asarray(rgb).astype(int)
    h, w, _ = arr.shape
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    # b up to ~70 on some phones (colour profile); g > 180 keeps the orange cheer box (g ~173) out
    yellow = (r > 235) & (g > 180) & (g < 215) & (b < 90)
    teal = (abs(r - 141) < 20) & (abs(g - 210) < 18) & (abs(b - 214) < 18)
    notes = []

    # Score Details: three stacked teal rows (tickets, base score, damage) with small gaps.
    trows = [t for t in bands(teal, 0.25, merge=2) if t[1] - t[0] > 0.015 * h]
    triple = next((trows[i:i + 3] for i in range(len(trows) - 2)
                   if all(trows[i + k + 1][0] - trows[i + k][1] < 0.01 * h for k in range(2))), None)
    ybands = bands(yellow, 0.55, merge=3)
    if not triple or not ybands:
        return {"isResultScreen": False, "notes": "Score Details rows not found."}
    tickets_row, base_row, damage_row = triple

    # Header: the first yellow band(s) above the score rows (text splits it into pieces).
    head = [bb for bb in ybands if bb[1] < tickets_row[0]]
    header_box = None
    if head:
        y0 = head[0][0]
        y1 = max(bb[1] for bb in head if bb[0] - y0 < 0.06 * h)
        header_box = (int(0.08 * w), max(0, y0 - 5), int(0.92 * w), min(h, y1 + 5))
    # Score box: yellow bands below the score rows; the score sits in the band between them.
    below = [bb for bb in ybands if bb[0] > damage_row[1]]
    score_box = None
    if len(below) >= 2:
        score_box = (int(0.45 * w), below[0][1] - 5, int(0.83 * w), below[1][0] + 5)
    elif below:
        score_box = (int(0.45 * w), below[0][1], int(0.83 * w), min(h, below[0][1] + int(0.04 * h)))

    def row_value(row, left=0.62, right=0.86):
        return (int(left * w), row[0] + 3, int(right * w), row[1] - 3)

    out = {"isResultScreen": True}
    leader_raw = ocr(light_text(rgb, header_box, thr=215), psm=7) if header_box else ""
    out["leaderName"] = clean_leader(leader_raw)
    out["headerText"] = leader_raw
    t = read_number(rgb, row_value(tickets_row, 0.78, 0.92), allow_x=True)
    out["tickets"] = t if t in (1, 2, 3) else None
    out["baseScore"] = read_number(rgb, row_value(base_row))
    out["damageDealtPercent"] = read_number(rgb, row_value(damage_row, 0.62, 0.93), drop_suffix=True)
    out["score"] = read_number(rgb, score_box, thr=200, narrow_ones=False) if score_box else None

    units = find_bars(arr, (score_box[3] if score_box else damage_row[1]) + 10)
    units = units[:3]
    for u in units:
        printed = bar_label(rgb, u["_box"], u["hpPercent"])
        if printed is not None and abs(printed - u["hpPercent"]) <= 6:
            u["hpPercent"] = printed  # the printed whole % is what players see; pixels confirm it
        elif printed is not None:
            notes.append(f"HP bar reads {u['hpPercent']}% but shows {printed}%; using the bar.")
    out["units"] = [{"hpPercent": u["hpPercent"], "damagePercent": u["damagePercent"], "effects": []} for u in units]
    base, score = out["baseScore"], out["score"]
    # Cleared: the "Complete" banner replaces the HP bars. The score can be just under the base
    # score when earlier runs already did some of the damage, so don't require score >= base.
    out["cleared"] = not units and (
        (base is not None and score is not None and score >= base)
        or complete_banner(rgb, arr, (score_box[3] if score_box else damage_row[1]) + 10)
    )
    if not units and not out["cleared"]:
        notes.append("HP bars not found.")
    elif units and len(units) < 3:
        notes.append(f"Only {len(units)} HP bar(s) visible.")
    if base and score is not None and out["damageDealtPercent"] is not None:
        if abs(100 * score / base - out["damageDealtPercent"]) > 1.5:
            notes.append("Score and damage % disagree; check the numbers.")
    out["cheer"] = cheer_name(rgb, arr, header_box, tickets_row)
    out["notes"] = " ".join(notes)
    if debug_dir:
        save_debug(rgb, debug_dir, path, header_box, [row_value(tickets_row, 0.78, 0.92), row_value(base_row), row_value(damage_row, 0.70, 0.86)], score_box, units)
    return out


def bar_label(rgb, box, near=None):
    """The "41%" printed over an HP bar (white; grey on defeated units).

    Tesseract sometimes drops a digit ("27%" -> "7%") depending on threshold and padding, so
    several reads are tried and the one closest to the measured bar (`near`) wins."""
    x0, y0, x1, y1 = box
    bw, bh = x1 - x0, y1 - y0
    region = (int(x0 + 0.36 * bw), int(y0 - 0.7 * bh), int(x0 + 0.64 * bw), int(y1 - 0.2 * bh))
    reads = []
    for thr in (225, 170):
        img = light_text(rgb, region, thr=thr, scale=3)
        for pad in (0, 20):
            text = ocr(ImageOps.expand(img, border=pad, fill=255), psm=7, whitelist="0123456789%")
            m = re.match(r"^(\d{1,3})%?$", text.strip())
            if m and int(m.group(1)) <= 100:
                value = int(m.group(1))
                if near is None or abs(value - near) <= 2:
                    return value
                reads.append(value)
    if not reads:
        return None
    return min(reads, key=lambda v: abs(v - near)) if near is not None else reads[0]


LEADER_NOISE = re.compile(r"^(challenge|vs\.?|desaf[ií]o|d[ée]fi|herausforderung|sfida)\s+", re.I)


def clean_leader(text):
    t = " ".join((text or "").split())
    t = LEADER_NOISE.sub("", t)
    t = re.sub(r"[:：]\s*(part|parte|partie|teil)\s*\d+\s*$", "", t, flags=re.I)
    t = re.sub(r"\((ultra )?hard\)\s*$", "", t, flags=re.I)
    return t.strip(" .:-") or None


def cheer_name(rgb, arr, header_box, tickets_row):
    """A cheer adds an orange player box between the header and Score Details."""
    if not header_box:
        return None
    top, bottom = header_box[3] + 10, tickets_row[0] - 10
    region = arr[top:bottom]
    if region.size == 0:
        return None
    r, g, b = region[..., 0], region[..., 1], region[..., 2]
    orange = (r > 235) & (g > 140) & (g < 200) & (b < 120)
    found = [bb for bb in bands(orange, 0.15, merge=4) if bb[1] - bb[0] > 0.02 * arr.shape[0]]
    if not found:
        return None
    y0, y1 = max(found, key=lambda bb: bb[1] - bb[0])
    y0, y1 = top + y0, top + y1
    w = arr.shape[1]
    # Names are cream with a white rim: only the brightest pixels give clean letters.
    reads = [re.sub(r"[^\w .\-]", "", ocr(light_text(rgb, (int(0.15 * w), y0, int(0.45 * w), y1), thr=t), psm=7)).strip()
             for t in (245, 240)]
    return max(reads, key=len) or None  # the bot fuzzy-matches this to a roster name


def save_debug(rgb, folder, path, header, rows, score, units):
    from PIL import ImageDraw
    os.makedirs(folder, exist_ok=True)
    im = rgb.copy()
    d = ImageDraw.Draw(im)
    for box in [header, score, *rows] + [u["_box"] for u in units]:
        if box:
            d.rectangle(box, outline=(255, 0, 255), width=4)
    im.save(os.path.join(folder, os.path.basename(path)))


def main(argv):
    global TESSERACT
    args = list(argv)
    debug = None
    if "--tesseract" in args:
        i = args.index("--tesseract"); TESSERACT = args[i + 1]; del args[i:i + 2]
    if "--debug" in args:
        i = args.index("--debug"); debug = args[i + 1]; del args[i:i + 2]
    if len(args) != 1:
        print(json.dumps({"error": "usage: screenshot_reader.py <image>"}))
        return 2
    try:
        result = read(args[0], debug)
    except Exception as exc:  # report, don't crash the bot
        print(json.dumps({"error": str(exc)[:300]}))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
