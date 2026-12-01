"""Draw the side bar's animated agent figures as GIFs from their pixel grids.

The side bar (herdr-app/.config/herdr-app/mods/side-bar/) shows a working
agent's figure in place of its logo; README, "herdr app". 20 of the 21 are
GIFs of pixel grids, drawn here into the mod's figures/ folder: one per
figure, or one per theme (`-dark`, `-light`) where it uses a theme colour,
taken from the copper themes. Those that swing a part (LOOPS) are sampled
from the swing herdr's loop() runs. A grid pixel is SCALE GIF pixels; the
mod draws it at 2 px. opencode-o.svg is the O the mod pulses with loop().

Usage: uv run --no-project --with pillow python tests/herdr-app/side-bar-figures.py [--check]
       Without --check it writes the files. With --check it writes nothing:
       it compares the files in figures/ with what it would write, frame by
       frame and their durations, checks that no figure leaves its cell
       empty for more frames in a row than MAY_EMPTY allows (none but the
       waddle's 2), prints each problem as it finds it and exits 1 on one.
"""

import io
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageSequence

REPO = Path(__file__).resolve().parents[2]
APP = REPO / "herdr-app/.config/herdr-app"
OUT = APP / "mods/side-bar/figures"
SCALE = 4
STEP_MS = 120
SAMPLE_MS = 40


def E(w):
    return "." * w


def shift(g, dy):
    out = [E(len(g[0]))] * len(g)
    for i, r in enumerate(g):
        if 0 <= i + dy < len(g):
            out[i + dy] = r
    return out


def hshift(g, dx):
    return [E(dx) + r[: len(r) - dx] if dx >= 0 else r[-dx:] + E(-dx) for r in g]


def timed(grids, ms):
    return [(g, ms[i] if isinstance(ms, list) else ms) for i, g in enumerate(grids)]


def steps(pairs):
    return [(g, n * STEP_MS) for g, n in pairs]


# Clawd, after Claude Code's poses: 11 x 10.
CL = {
    "top": "..ooooooo..",
    "eD": "..o.ooo.o..",
    "eR": "..oo.oo.o..",
    "full": "..ooooooo..",
    "arms": "ooooooooooo",
    "legs": "..o.o.o.o..",
}


def clawd(eyes="eD", up=False, closed=False, wink=False, feet="both"):
    e = CL[eyes]
    raised = "o" + e[1:10] + "o"
    g = [
        E(11),
        E(11),
        CL["top"],
        CL["full"] if closed else raised if up else e,
        raised if up else e,
        CL["arms"],
        CL["full"],
        CL["legs"],
        CL["legs"],
        E(11),
    ]
    if wink:
        g[3] = ("o" if up else ".") + ".o.ooooo." + ("o" if up else ".")
    g[8] = {"left": "..o.o......", "right": "......o.o.."}.get(feet, CL["legs"])
    return g


def crouch(dust):
    g = shift(clawd(), 1)
    g[8] = CL["legs"]
    g[9] = dust
    return g


def span(x0, x1, holes=(), every=1):
    return "".join("o" if x0 <= x <= x1 and x not in holes and (x - x0) % every == 0 else "." for x in range(11))


def turned(x0, x1, eyes=()):
    a = 2 if x1 - x0 >= 4 else 1
    return [
        E(11),
        E(11),
        span(x0, x1),
        span(x0, x1, eyes),
        span(x0, x1, eyes),
        span(max(0, x0 - a), min(10, x1 + a)),
        span(x0, x1),
        span(x0, x1, (), 2),
        span(x0, x1, (), 2),
        E(11),
    ]


def air(g, shadow):
    s = shift(g, -1)
    s[9] = shadow
    return s


WIDE, NARROW = "...ggggg...", "....ggg...."

# The Codex pet, drawn after the official one: 11 x 10.
EYES = {
    ">_": ["wkkkkkk", "kwkkkkk", "wkkkwwk"],
    "^^": ["kwkkkwk", "wkwkwkw", "kkkkkkk"],
    "--": ["kkkkkkk", "kwwkwwk", "kkkkkkk"],
    "||": ["kwkkkwk", "kwkkkwk", "kkkkkkk"],
    "..": ["kkkkkkk", "kkkkkkk", "kwkwkwk"],
    '"': ["kwkwkkk", "kwkwkkk", "kkkkkkk"],
}


def pet(eyes, laptop=False, hand=0):
    v = EYES.get(eyes, ["kkkkkkk"] * 3)
    g = [
        "...bbbbb...",
        "..bbbbbbb..",
        ".bbbbbbbbb.",
        ".b" + v[0] + "b.",
        ".b" + v[1] + "b.",
        ".b" + v[2] + "b.",
        ".bbbbbbbbb.",
        "..bbbbbbb..",
        "..BB...BB..",
        E(11),
    ]
    if laptop:
        g[7] = ("b" if hand == 1 else ".") + "lllllllll" + ("b" if hand == 2 else ".")
        g[6] = ("b" if hand == 2 else ".") + g[6][1:10] + ("b" if hand == 1 else ".")
        g[8] = ".lllllllll."
        g[9] = ".LLLLLLLLL."
    return g


def pet_run(legs, arm, bob):
    g = pet(">_")
    g[8] = legs
    if arm:
        g[6] = ("b" if arm == 1 else ".") + g[6][1:10] + ("b" if arm == 2 else ".")
    if not bob:
        return g
    s = shift(g, 1)
    s[9] = legs
    return s


def pet_think(eyes):
    g = pet(eyes)
    g[6] = ".bBBbbbbbb."
    g[7] = "..BBbbbbb.."
    return g


# Pi's logo, a P and an i of 4 x 4 blocks at 2 px: 8 x 10.
PI_BLOCKS = ["XXX.", "X.X.", "XX.X", "X..X"]
PI_PATH = [(0, 3), (0, 2), (0, 1), (0, 0), (1, 0), (2, 0), (2, 1), (1, 2), (3, 2), (3, 3)]
PI_CELLS = [(bx, by) for by, r in enumerate(PI_BLOCKS) for bx, c in enumerate(r) if c == "X"]
STACK = sorted(PI_CELLS, key=lambda c: (-c[1], c[0]))


def pi_grid(paint):
    g = [E(8), E(8)]
    for by, r in enumerate(PI_BLOCKS):
        row = "".join(paint(bx, by) * 2 if c == "X" else ".." for bx, c in enumerate(r))
        g += [row, row]
    return g


def pi_draw(cells):
    g = [list(E(8)) for _ in range(10)]
    for bx, by, ch, dy, dot in cells:
        for py in range(2):
            for px in range(2):
                if dot and (px or py):
                    continue
                y = 2 + 2 * by + py + dy
                if 0 <= y < 10:
                    g[y][2 * bx + px] = ch
    return ["".join(r) for r in g]


def block(cell, ch="f", dy=0, dot=False):
    return (cell[0], cell[1], ch, dy, dot)


# OpenCode's block O with a 5 x 7 hole: 9 x 11.
def oc(fill=None):
    fill = fill or {}
    return [
        "fffffffff" if y < 2 or y > 8 else "ff" + "".join(fill.get((x, y), ".") for x in range(2, 7)) + "ff"
        for y in range(11)
    ]


def bar(x, ch, f):
    for y in range(2, 9):
        f[(x, y)] = ch
    return f


def eyes2(dx, closed=False):
    f = {}
    for x in (3 + dx, 5 + dx):
        f[(x, 5)] = "f"
        if not closed:
            f[(x, 4)] = "f"
    return f


def oc_type(chars, cursor=None):
    f = {}
    for x, y in chars:
        f[(x, y)] = f[(x, y + 1)] = "m"
    if cursor:
        f[cursor] = f[(cursor[0], cursor[1] + 1)] = "a"
    return oc(f)


RING = [
    (x, y, (math.atan2(y - 5, x - 4) + math.pi * 2.5) % (math.pi * 2))
    for y, r in enumerate(oc())
    for x, c in enumerate(r)
    if c == "f"
]


def piece(angle):
    return math.floor(angle / (math.pi * 2) * 12)


def oc_pieces(show):
    """The O's ring in 12 pieces clockwise from the top; `show(piece)` gives each one's pixel."""
    at = {(x, y): show(piece(a)) for x, y, a in RING}
    return ["".join(at.get((x, y), ".") for x in range(9)) for y in range(11)]


def walk(dxs):
    return [(hshift(clawd("eR", feet="right" if i % 2 else "left"), dx), 2) for i, dx in enumerate(dxs)]


def waddle():
    """In from the left, a rest, out to the right until the cell is empty for a frame."""
    return steps(
        walk(range(-10, 0))
        + [(clawd("eR"), 3), (clawd(), 12), (clawd(closed=True), 1), (clawd(), 4), (clawd("eR"), 3)]
        + walk(range(1, 12))
    )


def pi_stack():
    out = []
    for k, cell in enumerate(STACK):
        done = [block(c) for c in STACK[:k]]
        out += [(pi_draw(done + [block(cell, "m", -2)]), 140), (pi_draw(done + [block(cell)]), 140)]
    out.append((pi_draw([block(c) for c in STACK]), 1800))
    # First placed, first taken off; the last stays until the next round places the first.
    for k in range(1, len(STACK)):
        out.append((pi_draw([block(c) for c in STACK[k:]]), 280 if k < len(STACK) - 1 else 400))
    return out


def oc_build():
    out = [(oc_pieces(lambda s, k=k: "f" if s < k else "a" if s == k else "."), 160) for k in range(12)]
    out.append((oc_pieces(lambda s: "f"), 1800))
    for k in range(1, 12):
        out.append((oc_pieces(lambda s, k=k: "f" if s >= k else "."), 160 if k < 11 else 320))
    return out


L1 = [(x, 3) for x in range(2, 6)]
L2 = [(x, 6) for x in range(2, 5)]
SCAN = [0, 1, 2, 3, 4, 3, 2, 1]


def scan(i, x):
    d = -1 if i < 4 else 1
    f = {}
    if 0 <= x + d <= 4:
        bar(x + d + 2, "A", f)
    if 0 <= x + 2 * d <= 4:
        bar(x + 2 * d + 2, "B", f)
    return oc(bar(x + 2, "a", f))


def swing(t, period, easing):
    """Where herdr's loop() is `t` ms in, 0 at its from, 1 at its to: there and back every `period` ms."""
    phase = t % period / period
    x = phase * 2 if phase < 0.5 else 2 - phase * 2
    if easing == "linear":
        return x
    return 4 * x**3 if x < 0.5 else 1 - (2 - 2 * x) ** 3 / 2


# A letter drawn at a share of its opacity over another: its own letter -> (top, under, eighths of top).
BLENDS = {}


def blend(top, under, share):
    eighths = math.floor(share * 8 + 0.5)
    if top == under or eighths <= 0:
        return under
    if eighths >= 8:
        return top
    key = (top, under, eighths)
    for letter, known in BLENDS.items():
        if known == key:
            return letter
    letter = chr(0xE000 + len(BLENDS))
    BLENDS[letter] = key
    return letter


def looped(base, parts, cycle):
    """`parts` swung over `base` as loop() swings them, sampled every SAMPLE_MS for one `cycle` (ms).

    left and top move a part by whole grid pixels; "_" in a part cuts a hole.
    """
    out = []
    for t in range(0, cycle, SAMPLE_MS):
        g = [list(r) for r in base]
        for part in parts:
            v = part["from"] + (part["to"] - part["from"]) * swing(t, part["period"], part.get("easing", "ease-in-out"))
            step = math.floor(v + 0.5)
            dx, dy = {"left": (step, 0), "top": (0, step)}.get(part["prop"], (0, 0))
            for y, row in part["rows"].items():
                for x, ch in enumerate(row):
                    if ch == "." or not (0 <= y + dy < len(g) and 0 <= x + dx < len(g[0])):
                        continue
                    at = g[y + dy][x + dx]
                    g[y + dy][x + dx] = blend(ch, at, v) if part["prop"] == "opacity" else "." if ch == "_" else ch
        grid = ["".join(r) for r in g]
        if out and out[-1][0] == grid:
            out[-1] = (grid, out[-1][1] + SAMPLE_MS)
        else:
            out.append((grid, SAMPLE_MS))
    return out


# Figures whose base stands while parts of it swing: name -> (base, parts, ms of one round).
LOOPS = {
    "c-look": (
        [E(11), E(11), CL["top"], CL["full"], CL["full"], CL["arms"], CL["full"], CL["legs"], CL["legs"], E(11)],
        [{"rows": {3: "..._..._...", 4: "..._..._..."}, "prop": "left", "from": -1, "to": 1, "period": 4800}],
        4800,
    ),
    "x-face": (
        pet(""),
        [
            {"rows": {y: pet(">_")[y] for y in (3, 4, 5)}, "prop": "opacity", "from": 1, "to": 0, "period": 3600},
            {"rows": {y: pet("^^")[y] for y in (3, 4, 5)}, "prop": "opacity", "from": 0, "to": 1, "period": 3600},
        ],
        3600,
    ),
    "x-keys": (
        pet(">_", True, 0),
        [
            {"rows": {9: E(x) + "K"}, "prop": "opacity", "from": 0.1, "to": 1, "period": period, "easing": "linear"}
            for x, period in ((3, 480), (5, 600), (7, 800))
        ],
        2400,
    ),
    "p-hop": (
        pi_grid(lambda bx, by: "." if bx == 3 else "f"),
        [
            {
                "rows": {y: r for y, r in enumerate(pi_grid(lambda bx, by: "f" if bx == 3 else ".")) if "f" in r},
                "prop": "top",
                "from": 0,
                "to": -2,
                "period": 1040,
            }
        ],
        1040,
    ),
    "o-scan": (
        oc(),
        [{"rows": {y: "..a" for y in range(2, 9)}, "prop": "left", "from": 0, "to": 4, "period": 2200}],
        2200,
    ),
}

# Claude Code's spinner glyphs as pixels around one centre: 9 x 9.
STAR = {
    "·": [E(9), E(9), E(9), "....o....", "...ooo...", "....o....", E(9), E(9), E(9)],
    "✢": [E(9), "....o....", "....o....", "...ooo...", ".ooooooo.", "...ooo...", "....o....", "....o....", E(9)],
    "*": [E(9), "....o....", ".o..o..o.", "..o.o.o..", "...ooo...", "..o.o.o..", ".o..o..o.", "....o....", E(9)],
    "✶": ["....o....", "....o....", "oo.ooo.oo", ".ooooooo.", "..ooooo..", ".ooooooo.", "oo.ooo.oo", "....o....", "....o...."],
    "✻": ["....o....", "....o....", ".o..o..o.", "..o...o..", "oooo.oooo", "..o...o..", ".o..o..o.", "....o....", "....o...."],
    "✽": ["...ooo...", "....o....", "oo..o..oo", ".oo...oo.", "oooo.oooo", ".oo...oo.", "oo..o..oo", "....o....", "...ooo..."],
}

FIGURES = {
    "c-hop": timed(
        [
            crouch("g.........g"),
            crouch("gg.......gg"),
            shift(clawd(up=True), -1),
            shift(clawd(up=True), -1),
            clawd(up=True),
            clawd(),
            clawd(closed=True),
            clawd(),
        ],
        [200, 200, 200, 200, 200, 1000, 240, 800],
    ),
    "c-tap": steps(
        [
            (clawd(feet="left"), 2),
            (clawd(feet="right"), 2),
            (clawd(feet="left"), 2),
            (clawd(feet="right"), 2),
            (clawd(feet="left"), 1),
            (clawd(feet="right"), 1),
            (clawd(up=True), 3),
            (clawd(), 10),
            (clawd(closed=True), 1),
            (clawd(), 6),
        ]
    ),
    "c-coin": steps(
        [
            (crouch(E(11)), 2),
            (air(clawd(up=True), WIDE), 1),
            (air(turned(3, 7, [6]), NARROW), 1),
            (air(turned(4, 6), NARROW), 1),
            (air(turned(3, 7), NARROW), 1),
            (air(turned(2, 8), NARROW), 1),
            (air(turned(3, 7), NARROW), 1),
            (air(turned(4, 6), NARROW), 1),
            (air(turned(3, 7, [4]), NARROW), 1),
            (air(clawd(up=True), WIDE), 1),
            (crouch("g.........g"), 1),
            (crouch("gg.......gg"), 1),
            (clawd(), 12),
            (clawd(wink=True), 3),
            (clawd(), 6),
        ]
    ),
    "c-waddle": waddle(),
    "c-look": looped(*LOOPS["c-look"]),
    "c-star": [(STAR[glyph], 240) for glyph in "·✢*✶✻✽✽✻✶*✢·"],
    "x-type": timed(
        [
            pet(">_", True, 1),
            pet("^^", True, 2),
            pet("--", True, 1),
            pet("||", True, 2),
            pet(">_", True, 1),
            pet("^^", True, 2),
        ],
        [240] * 5 + [440],
    ),
    "x-run": timed(
        [
            pet_run(".BB....BB..", 1, False),
            pet_run("..BB...BB..", 0, True),
            pet_run("..BB....BB.", 2, False),
            pet_run("..BB...BB..", 0, True),
        ]
        * 2,
        [240] * 7 + [440],
    ),
    "x-face": looped(*LOOPS["x-face"]),
    "x-keys": looped(*LOOPS["x-keys"]),
    "x-think": timed([pet_think(e) for e in (">_", "||", '"', "..", ">_", "||")], [300] * 5 + [560]),
    "p-run": [
        (
            pi_grid(
                lambda bx, by, k=k: (
                    "f" if PI_PATH.index((bx, by)) == k else "m" if PI_PATH.index((bx, by)) == (k + 9) % 10 else "d"
                )
            ),
            160,
        )
        for k in range(10)
    ],
    "p-dots": [
        (pi_draw([block(c, dot=True) for i, c in enumerate(PI_PATH) if i not in (k, (k + 1) % 10)]), 160)
        for k in range(10)
    ],
    "p-stack": pi_stack(),
    "p-hop": looped(*LOOPS["p-hop"]),
    "o-trail": [(scan(i, x), 180) for i, x in enumerate(SCAN)],
    "o-eyes": timed(
        [
            oc(eyes2(0)),
            oc(eyes2(-1)),
            oc(eyes2(-1)),
            oc(eyes2(0)),
            oc(eyes2(1)),
            oc(eyes2(0)),
            oc(eyes2(0, True)),
            oc(eyes2(0)),
        ],
        [1200, 600, 600, 320, 800, 800, 240, 600],
    ),
    "o-type": timed(
        [oc_type([], (2, 3)), oc_type([]), oc_type([], (2, 3))]
        + [oc_type(L1[: i + 1], (3 + i, 3) if i < 3 else (2, 6)) for i in range(4)]
        + [oc_type(L1 + L2[: i + 1], (3 + i, 6)) for i in range(3)]
        + [oc_type(L1 + L2), oc_type(L1 + L2, (5, 6)), oc_type(L1 + L2)],
        [800, 600, 800, 220, 220, 220, 440, 220, 220, 220, 600, 800, 1000],
    ),
    "o-build": oc_build(),
    "o-scan": looped(*LOOPS["o-scan"]),
}

# The most frames in a row a figure may leave the logo cell empty, its loop's end and start joined.
MAY_EMPTY = {"c-waddle": 2}

CLAWD = {"o": "#D77757"}
PET = {"b": "#5B74F6", "B": "#3D52C9", "k": "#1B2140", "w": "#DDE4FF", "l": "#2A2F4F", "L": "#7F8FD8", "K": "#F5F7FF"}


def rgb(hex_color):
    return tuple(int(hex_color[i : i + 2], 16) for i in (1, 3, 5))


def over(a, b, share):
    """Colour `a` over colour `b` at `share` of its opacity."""
    return tuple(round(x * share + y * (1 - share)) for x, y in zip(a, b, strict=True))


def mix(a, b, share):
    """`a` over `b` at `share`: a translucent colour as it shows on the sidebar's chrome."""
    return over(rgb(a), rgb(b), share)


def palette(name, theme):
    """The colours of a figure (by its agent's letter) in a theme, None for that theme."""
    c = json.loads((APP / f"themes/copper-{theme or 'dark'}.json").read_text())["colors"]
    fg, accent, chrome = c["foreground"], c["accent"], c["chrome"]
    colours = {
        "c": {**{k: rgb(v) for k, v in CLAWD.items()}, "g": rgb(c["dim"])},
        "x": {k: rgb(v) for k, v in PET.items()},
        "p": {"f": rgb(fg), "m": mix(fg, chrome, 0.6), "d": mix(fg, chrome, 0.28)},
        "o": {
            "f": rgb(fg),
            "m": mix(fg, chrome, 0.6),
            "a": rgb(accent),
            "A": mix(accent, chrome, 0.55),
            "B": mix(accent, chrome, 0.25),
        },
    }[name[0]]
    for letter, (top, under, eighths) in BLENDS.items():
        if top in colours and under in colours:
            colours[letter] = over(colours[top], colours[under], eighths / 8)
    return colours


def themed(name, frames):
    fixed = set({"c": CLAWD, "x": PET}.get(name[0], {}))
    for letter, (top, under, _) in BLENDS.items():
        if top in fixed and under in fixed:
            fixed.add(letter)
    return any(ch != "." and ch not in fixed for grid, _ in frames for row in grid for ch in row)


def rgba_frame(grid, colours):
    w, h = len(grid[0]), len(grid)
    im = Image.new("RGBA", (w * SCALE, h * SCALE), (0, 0, 0, 0))
    for y, row in enumerate(grid):
        for x, ch in enumerate(row):
            if ch != ".":
                im.paste((*colours[ch], 255), (x * SCALE, y * SCALE, (x + 1) * SCALE, (y + 1) * SCALE))
    return im


def gif_bytes(frames, colours):
    used = sorted({colours[ch] for grid, _ in frames for row in grid for ch in row if ch != "."})
    index = {c: i + 1 for i, c in enumerate(used)}
    flat = [0, 0, 0] + [v for c in used for v in c]
    images = []
    for grid, _ in frames:
        im = Image.new("P", (len(grid[0]) * SCALE, len(grid) * SCALE), 0)
        im.putpalette(flat)
        for y, row in enumerate(grid):
            for x, ch in enumerate(row):
                if ch != ".":
                    im.paste(index[colours[ch]], (x * SCALE, y * SCALE, (x + 1) * SCALE, (y + 1) * SCALE))
        im.info["transparency"] = 0
        if not im.getbbox():
            # Pillow writes a frame equal to the background as a second GIF header:
            # fill it with a colour this frame alone makes transparent.
            im.paste(1, (0, 0, *im.size))
            im.info["transparency"] = 1
        images.append(im)
    out = io.BytesIO()
    images[0].save(
        out,
        "GIF",
        save_all=True,
        append_images=images[1:],
        duration=[ms for _, ms in frames],
        loop=0,
        disposal=2,
        optimize=False,
    )
    return out.getvalue()


def outputs():
    """{file name: (frames, colours) or SVG text} for every file figures/ holds."""
    files = {}
    for name, frames in FIGURES.items():
        if themed(name, frames):
            for theme in ("dark", "light"):
                files[f"{name}-{theme}.gif"] = (frames, palette(name, theme))
        else:
            files[f"{name}.gif"] = (frames, palette(name, None))
    rects = "".join(
        f'<rect x="{x}" y="{y}" width="1" height="1"/>'
        for y, row in enumerate(oc())
        for x, ch in enumerate(row)
        if ch == "f"
    )
    svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 11" shape-rendering="crispEdges" fill="currentColor">'
    files["opencode-o.svg"] = f"{svg}{rects}</svg>\n"
    return files


def timeline(images):
    """(RGBA bytes, ms) per shown picture, a picture held over frames counted once."""
    out = []
    for im, ms in images:
        raw = im.tobytes()
        px = b"".join(raw[i : i + 4] if raw[i + 3] else bytes(4) for i in range(0, len(raw), 4))
        if out and out[-1][0] == px:
            out[-1] = (px, out[-1][1] + ms)
        else:
            out.append((px, ms))
    return out


def read_gif(path):
    with Image.open(path) as im:
        frames = []
        for frame in ImageSequence.Iterator(im):
            frames.append((frame.convert("RGBA"), frame.info.get("duration", 0)))
        return frames, im.info.get("loop")


def empty_run(frames):
    """The most frames in a row that draw nothing, the last frame followed by the first."""
    empty = [not any(ch != "." for row in grid for ch in row) for grid, _ in frames]
    if all(empty):
        return len(empty)
    run = longest = 0
    for e in empty + empty:
        run = run + 1 if e else 0
        longest = max(longest, run)
    return longest


def check(out=OUT):
    problems = []

    def fail(problem):
        problems.append(problem)
        print(f"FAIL {problem}", flush=True)

    for name, frames in FIGURES.items():
        empty = [i for i, (grid, _) in enumerate(frames) if not any(ch != "." for row in grid for ch in row)]
        if empty_run(frames) > MAY_EMPTY.get(name, 0):
            fail(f"{name}: frames {empty} leave the logo cell empty")
    expected = outputs()
    there = {p.name for p in out.iterdir()} if out.is_dir() else set()
    for name in sorted(there - set(expected)):
        fail(f"{name}: not drawn by this script")
    for name, want in sorted(expected.items()):
        path = out / name
        if name not in there:
            fail(f"{name}: missing")
        elif isinstance(want, str):
            if path.read_text() != want:
                fail(f"{name}: differs")
        else:
            frames, colours = want
            try:
                got, loop = read_gif(path)
            except (OSError, ValueError, EOFError, SyntaxError, Image.DecompressionBombError) as e:
                fail(f"{name}: cannot be read ({e})")
                continue
            if loop != 0:
                fail(f"{name}: does not loop for ever (loop {loop})")
            if timeline(got) != timeline([(rgba_frame(g, colours), ms) for g, ms in frames]):
                fail(f"{name}: its frames or durations differ")
    if not problems:
        print(f"PASS {len(expected)} files in {out.relative_to(REPO) if out.is_relative_to(REPO) else out}")
    return 1 if problems else 0


def write():
    OUT.mkdir(exist_ok=True)
    for name, want in outputs().items():
        data = want.encode() if isinstance(want, str) else gif_bytes(*want)
        (OUT / name).write_bytes(data)
        print(f"wrote {(OUT / name).relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(check() if sys.argv[1:] == ["--check"] else write() if not sys.argv[1:] else print(__doc__) or 2)
