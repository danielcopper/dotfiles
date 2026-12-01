"""Tests for side-bar-figures.py: the frames of the figures that take
blocks off, walk out, swing a part or turn through the star's glyphs, and
each figure's round, written out here rather than drawn with the script's
own helpers, and what --check says about a figure that empties its cell and
about a GIF it cannot read.

Usage: uv run --no-project --with pillow python -I tests/herdr-app/side-bar-figures-test.py
       (mise run herdr-side-bar-test runs it)
"""

import contextlib
import importlib.util
import io
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().with_name("side-bar-figures.py")
# Loading the script would leave a __pycache__ in the repo.
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("side_bar_figures", SCRIPT)
assert spec and spec.loader
fig = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fig)


def filled(grid, ch=None):
    """The (x, y) of every pixel drawn, or drawn in `ch`."""
    return {(x, y) for y, row in enumerate(grid) for x, c in enumerate(row) if (c == ch if ch else c != ".")}


def columns(grid):
    """The first and the last column drawn, None for an empty frame."""
    xs = {x for x, _ in filled(grid)}
    return (min(xs), max(xs)) if xs else None


def pi_blocks(grid):
    """Pi's 4 x 4 blocks drawn in place ('f'), as (block x, block y)."""
    return {(x // 2, (y - 2) // 2) for x, y in filled(grid, "f") if x % 2 == 0 and y % 2 == 0}


class Waddle(unittest.TestCase):
    def test_clawd_walks_in_from_the_left_rests_and_walks_out_to_the_right_until_the_cell_is_empty_for_one_frame(self):
        frames = fig.FIGURES["c-waddle"]
        walk_in = [(0, x) for x in range(10)]
        rest = [(0, 10)] * 5
        walk_out = [(x, 10) for x in range(1, 11)]
        self.assertEqual([columns(g) for g, _ in frames], walk_in + rest + walk_out + [None])
        self.assertEqual([ms for _, ms in frames], [120] * 10 + [180, 720, 60, 240, 180] + [120] * 11)

    def test_only_the_waddle_leaves_the_cell_empty(self):
        empty = {name: sum(1 for g, _ in frames if not filled(g)) for name, frames in fig.FIGURES.items()}
        self.assertEqual({name: n for name, n in empty.items() if n}, {"c-waddle": 1})


def shown_at(frames, t):
    """The frame on show `t` ms into a round."""
    for grid, ms in frames:
        if t < ms:
            return grid
        t -= ms
    raise AssertionError("past the round")


class Rounds(unittest.TestCase):
    def test_each_figure_s_round_lasts_twice_the_mockup_s(self):
        # x-keys: the mockup's 220, 300 and 380 ms swings, set to 240, 300 and 400 so they meet every 1.2 s; its round is that 1.2 s.
        mockup = {
            "c-hop": 1520, "c-tap": 1800, "c-coin": 2040, "c-waddle": 3900, "c-look": 2400, "c-star": 1440,
            "x-type": 820, "x-run": 1060, "x-face": 1800, "x-keys": 1200, "x-think": 1030,
            "p-run": 800, "p-dots": 800, "p-stack": 3620, "p-hop": 520,
            "o-trail": 720, "o-eyes": 2580, "o-type": 3180, "o-build": 2820, "o-scan": 1100,
        }
        self.assertEqual({name: sum(ms for _, ms in frames) for name, frames in fig.FIGURES.items()}, mockup)
        written = {name: sum(ms for _, ms in want[0]) for name, want in fig.outputs().items() if not isinstance(want, str)}
        figure = lambda file: file.removesuffix(".gif").removesuffix("-dark").removesuffix("-light")
        self.assertEqual(written, {file: 2 * mockup[figure(file)] for file in written})


class Swings(unittest.TestCase):
    def test_clawd_looks_left_and_right_through_two_holes_in_his_face(self):
        frames = fig.FIGURES["c-look"]
        body = filled(["", "", "..ooooooo..", "..ooooooo..", "..ooooooo..", "ooooooooooo", "..ooooooo..", "..o.o.o.o..", "..o.o.o.o..", ""])
        eyes = [[(x, 3), (x + 4, 3), (x, 4), (x + 4, 4)] for x in (2, 3, 4, 3, 2)]
        self.assertEqual([body - filled(g) for g, _ in frames], [set(e) for e in eyes])
        self.assertEqual([ms for _, ms in frames], [480, 260, 940, 260, 460])

    def test_the_scanner_s_bar_swings_across_the_o_s_hole_and_back(self):
        frames = fig.FIGURES["o-scan"]
        self.assertEqual([{x for x, _ in filled(g, "a")} for g, _ in frames], [{x} for x in (2, 3, 4, 5, 6, 5, 4, 3, 2)])
        self.assertEqual([{y for _, y in filled(g, "a")} for g, _ in frames], [set(range(2, 9))] * 9)
        self.assertEqual([ms for _, ms in frames], [180, 80, 60, 60, 360, 60, 60, 80, 160])

    def test_pi_s_i_hops_two_pixels_and_lands_while_the_p_stands(self):
        frames = fig.FIGURES["p-hop"]
        self.assertEqual([sorted({y for x, y in filled(g) if x >= 6}) for g, _ in frames], [list(range(top, top + 4)) for top in (6, 5, 4, 5, 6)])
        p = filled(["", "", "ffffff..", "ffffff..", "ff..ff..", "ff..ff..", "ffff....", "ffff....", "ff......", "ff......"])
        self.assertEqual([{(x, y) for x, y in filled(g) if x < 6} for g, _ in frames], [p] * 5)
        self.assertEqual([ms for _, ms in frames], [120, 40, 220, 40, 100])

    def test_the_codex_pet_s_visor_fades_from_one_face_to_the_other_and_back(self):
        frames = fig.FIGURES["x-face"]
        visor = lambda g: [row[2:9] for row in g[3:6]]
        self.assertEqual(visor(shown_at(frames, 0)), ["wkkkkkk", "kwkkkkk", "wkkkwwk"], ">_ at first")
        self.assertEqual(visor(shown_at(frames, 900)), ["kwkkkwk", "wkwkwkw", "kkkkkkk"], "^^ half a round in")
        between = {ch for g, _ in frames for row in visor(g) for ch in row} - {"w", "k"}
        self.assertTrue(between, "faded, not cut")
        rest = ["...bbbbb...", "..bbbbbbb..", ".bbbbbbbbb.", ".bbbbbbbbb.", "..bbbbbbb..", "..BB...BB..", "..........."]
        self.assertEqual([g[:3] + g[6:] for g, _ in frames], [rest] * len(frames), "the rest stands")

    def test_three_keys_glow_up_one_after_another_each_on_its_own_swing(self):
        frames = fig.FIGURES["x-keys"]
        keys = lambda t: "".join(shown_at(frames, t)[9][x] for x in (3, 5, 7))
        self.assertEqual(keys(120)[0] + keys(150)[1] + keys(200)[2], "KKK", "each key full at half its swing: 120, 150, 200 ms")
        self.assertNotIn("K", keys(0), "dim at the round's start")
        rest = ["...bbbbb...", "..bbbbbbb..", ".bbbbbbbbb.", ".bwkkkkkkb.", ".bkwkkkkkb.", ".bwkkkwwkb.", ".bbbbbbbbb.", ".lllllllll.", ".lllllllll."]
        self.assertEqual([g[:9] for g, _ in frames], [rest] * len(frames), "the rest stands")
        self.assertEqual({g[9][:3] + g[9][4] + g[9][6] + g[9][8:] for g, _ in frames}, {".LLLLLL."}, "the other keys stand")


class Star(unittest.TestCase):
    def test_the_star_turns_through_claude_code_s_glyphs_and_back_each_around_one_centre_in_clawd_s_colour(self):
        frames = fig.FIGURES["c-star"]
        grids = [g for g, _ in frames]
        self.assertEqual([ms for _, ms in frames], [120] * 12)
        self.assertEqual(grids, [fig.STAR[c] for c in "·✢*✶✻✽✽✻✶*✢·"], "through the glyphs and back")
        self.assertEqual(len({tuple(g) for g in grids}), 6, "six glyphs")
        self.assertEqual(filled(fig.STAR["·"]), {(4, 3), (3, 4), (4, 4), (5, 4), (4, 5)}, "· a cross on the centre pixel")
        for g in grids:
            self.assertEqual((len(g), {len(row) for row in g}), (9, {9}))
            self.assertEqual(filled(g, "o"), filled(g), "Clawd's colour alone")
            self.assertEqual({(8 - x, 8 - y) for x, y in filled(g)}, filled(g), "around the centre pixel")


class TakingOff(unittest.TestCase):
    def test_pi_takes_its_blocks_off_in_the_order_it_placed_them_and_the_last_placed_stays(self):
        placed = [(0, 3), (3, 3), (0, 2), (1, 2), (3, 2), (0, 1), (2, 1), (0, 0), (1, 0), (2, 0)]
        frames = [g for g, _ in fig.FIGURES["p-stack"]]
        self.assertEqual([pi_blocks(frames[2 * k + 1]) for k in range(10)], [set(placed[: k + 1]) for k in range(10)])
        self.assertEqual(pi_blocks(frames[20]), set(placed), "the whole logo")
        self.assertEqual([pi_blocks(g) for g in frames[21:]], [set(placed[k:]) for k in range(1, 10)])

    def test_the_o_takes_its_top_piece_off_first_and_keeps_the_piece_left_of_it_last(self):
        frames = [g for g, _ in fig.FIGURES["o-build"]]
        whole = filled(frames[12], "f")
        o = ["fffffffff"] * 2 + ["ff.....ff"] * 7 + ["fffffffff"] * 2
        self.assertEqual(whole, filled(o, "f"), "the whole O")
        self.assertEqual(whole - filled(frames[13], "f"), {(4, 0), (5, 0), (6, 0), (4, 1), (5, 1), (6, 1)})
        self.assertEqual(filled(frames[-1], "f"), {(2, 0), (3, 0), (2, 1), (3, 1)})
        for before, after in zip(frames[12:], frames[13:]):
            self.assertLess(filled(after, "f"), filled(before, "f"), "only taken off")


class Check(unittest.TestCase):
    def run_check(self, mutate):
        """--check over a copy of figures/ that `mutate(folder)` changed; returns (exit, FAIL lines)."""
        kept = dict(fig.FIGURES)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "figures"
            shutil.copytree(fig.OUT, out)
            mutate(out)
            printed = io.StringIO()
            try:
                with contextlib.redirect_stdout(printed):
                    code = fig.check(out)
            finally:
                fig.FIGURES.clear()
                fig.FIGURES.update(kept)
        return code, [line for line in printed.getvalue().splitlines() if line.startswith("FAIL ")]

    def test_the_figures_as_committed_pass(self):
        self.assertEqual(self.run_check(lambda _out: None), (0, []))

    def test_an_empty_frame_fails_any_figure_but_the_waddle_and_the_waddle_past_two_in_a_row(self):
        def empty_frames(_out):
            blank = [fig.E(11)] * 10
            fig.FIGURES["c-tap"] = [*fig.FIGURES["c-tap"], (blank, 60)]
            fig.FIGURES["c-waddle"] = [*fig.FIGURES["c-waddle"], (blank, 60), (blank, 60)]

        code, fails = self.run_check(empty_frames)
        self.assertEqual(code, 1)
        guard = [line for line in fails if "leave the logo cell empty" in line]
        self.assertEqual(guard, ["FAIL c-tap: frames [10] leave the logo cell empty", "FAIL c-waddle: frames [25, 26, 27] leave the logo cell empty"])

    def test_the_waddle_s_empty_frames_at_its_end_and_its_start_count_as_one_run(self):
        def empty_at_both_ends(_out):
            blank = [fig.E(11)] * 10
            fig.FIGURES["c-waddle"] = [(blank, 60), *fig.FIGURES["c-waddle"], (blank, 60)]

        code, fails = self.run_check(empty_at_both_ends)
        self.assertEqual(code, 1)
        guard = [line for line in fails if "leave the logo cell empty" in line]
        self.assertEqual(guard, ["FAIL c-waddle: frames [0, 26, 27] leave the logo cell empty"])

    def test_a_gif_it_cannot_read_is_one_fail_line_and_the_rest_is_still_checked(self):
        def broken(out):
            (out / "x-run.gif").write_bytes(b"GIF89a not a picture")
            (out / "x-type.gif").unlink()
            fig.FIGURES["c-tap"] = [*fig.FIGURES["c-tap"], ([fig.E(11)] * 10, 60)]

        code, fails = self.run_check(broken)
        self.assertEqual(code, 1)
        self.assertIn("FAIL c-tap: frames [10] leave the logo cell empty", fails)
        unread = [line for line in fails if line.startswith("FAIL x-run.gif: ")]
        self.assertEqual(len(unread), 1, fails)
        self.assertTrue(unread[0].startswith("FAIL x-run.gif: cannot be read ("), unread[0])
        self.assertIn("FAIL x-type.gif: missing", fails, "checked on after it")


if __name__ == "__main__":
    unittest.main()
