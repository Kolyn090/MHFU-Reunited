"""Phase 18.5 coordinate references and guarded executable integration.

These tests do not package an IPA or execute a game entry point. The companion
focus_cursor_unicorn.cpp exercises the original ARM64 producer and renderer.
Private accepted-executable checks are optional outside the development machine.
"""

import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import unittest

from tools import build_ipad_patch as builder


ROOT = Path(__file__).resolve().parents[1]
ACCEPTED = Path(os.environ.get(
    "MHFU_PHASE17_ORDINARY_EXE",
    ROOT / "test-fixtures-private/phase17-ordinary-executable.bin",
))
ACCEPTED_SHA = builder.PHASE17_RESULT_SHA256


def float32(value):
    return struct.unpack("<f", struct.pack("<f", value))[0]


def coordinate(source, scale, anchor=0):
    """Original calculator operations, including its pre-store truncation."""
    return math.trunc(float32(float32(anchor) + float32(float32(scale) * source)))


def signed16(value):
    return ((value + 32768) & 65535) - 32768


def interpolation(primary, alternate, parameter):
    """LDRH/SUB/SCVTF/FMUL/FADD/FCVTZS followed by low-16-bit packing."""
    primary &= 65535
    alternate &= 65535
    difference = float32(primary - alternate)
    product = float32(difference * float32(parameter))
    result = math.trunc(float32(float32(alternate) + product))
    return signed16(result)


def normal_parameters():
    result = [0.0]
    for _ in range(7):
        result.append(min(1.0, float32(result[-1] + float32(1 / 7))))
    return result


def profile_parameters():
    manifest = json.loads((ROOT / "patches/mhfu-ios.json").read_text())
    steps = {step["id"]: step for step in manifest["binary_steps"]}
    result = {}
    for profile in manifest["profiles"]:
        overrides = {step["id"]: step for step in profile.get("overrides", [])}
        helper = bytes.fromhex(overrides.get("safe-area.34", steps["safe-area.34"])["replace"])
        scale = bytes.fromhex(overrides.get("ui-scale.36", steps["ui-scale.36"])["replace"])
        result[profile["id"]] = (*struct.unpack_from("<4f", helper, 0x68),
                                 struct.unpack("<f", scale)[0])
    return result


class FocusCoordinateReferenceTest(unittest.TestCase):
    def test_all_existing_profile_parameters(self):
        expected = {
            "iphone11-xr": (88, 88, 0, 42, float32(1)),
            "iphone11-pro": (132, 132, 0, 63, float32(1.6)),
            "iphone12-14": (141, 141, 0, 63, float32(1.6)),
            "iphone14pro-15": (177, 177, 0, 63, float32(1.6)),
            "iphone14-15-promax": (177, 177, 0, 63, float32(1.764)),
            "iphone16-17": (177, 177, 0, 63, float32(1.6)),
            "ipad-air-m2": (141, 141, 0, 63, float32(1.6)),
        }
        self.assertEqual(profile_parameters(), expected)

    def test_white_cursor_over_all_three_target_rectangles(self):
        # Source geometry 86/87/88 X = 24/76/124 and Y = 296. The white
        # cursor source offset is (-2,-2); only that relative offset loses L/T.
        expected = {
            "iphone11-xr": ((198, 250, 298), (110, 162, 210), 294, 80),
            "iphone11-pro": ((298, 381, 458), (167, 250, 327), 470, 128),
            "iphone12-14": ((316, 399, 476), (176, 259, 336), 470, 128),
            "iphone14pro-15": ((388, 471, 548), (212, 295, 372), 470, 128),
            "iphone14-15-promax": ((392, 484, 568), (216, 308, 392), 519, 141),
            "iphone16-17": ((388, 471, 548), (212, 295, 372), 470, 128),
            "ipad-air-m2": ((316, 399, 476), (176, 259, 336), 470, 128),
        }
        for name, (left, _, top, _, scale) in profile_parameters().items():
            with self.subTest(profile=name):
                icons = [coordinate(x, scale, left) for x in (24, 76, 124)]
                current = tuple(x + coordinate(-2, scale, left) for x in icons)
                proposed = tuple(x + coordinate(-2, scale) for x in icons)
                y = coordinate(296, scale, top) + coordinate(-2, scale)
                self.assertEqual((current, proposed, y, coordinate(80, scale)), expected[name])

    def test_zero_insets_original_semantics(self):
        self.assertEqual([coordinate(x, 1.6) + coordinate(-2, 1.6)
                          for x in (24, 76, 124)], [35, 118, 195])
        self.assertEqual(coordinate(296, 1.6) + coordinate(-2, 1.6), 470)
        self.assertEqual(coordinate(40, 1.6), 64)

    def test_actual_float32_normal_interpolation_sequence(self):
        self.assertEqual(normal_parameters(), [
            0.0, 0.1428571492433548, 0.2857142984867096,
            0.4285714626312256, 0.5714285969734192,
            0.7142857313156128, 0.8571428656578064, 1.0,
        ])

    def test_all_normal_red_interpolation_states(self):
        expected = [
            ((-115, 333), (-256, 192)),
            ((-9450, 305), (-229, 164)),
            ((-18785, 278), (-202, 137)),
            ((-28120, 250), (-174, 109)),
            ((28081, 223), (-147, 82)),
            ((18746, 195), (-119, 54)),
            ((9411, 168), (-92, 27)),
            ((77, 141), (-64, 0)),
        ]
        for parameter, (current, proposed) in zip(normal_parameters(), expected):
            with self.subTest(parameter=parameter):
                self.assertEqual(tuple(interpolation(coordinate(a, 1.6, 141),
                                                      coordinate(b, 1.6, 141), parameter)
                                       for a, b in ((-40, -160), (0, 120))), current)
                result = tuple(interpolation(coordinate(a, 1.6), coordinate(b, 1.6), parameter)
                               for a, b in ((-40, -160), (0, 120)))
                self.assertEqual(result, proposed)
                negative, positive = result
                quarters = ((negative, negative), (positive, negative),
                            (negative, positive), (positive, positive))
                self.assertEqual(quarters[0][0], quarters[2][0])
                self.assertEqual(quarters[1][1], quarters[0][1])
                self.assertEqual(quarters[3][1], quarters[2][1])

    def test_unsigned_negative_interpolation_rounding_is_retained(self):
        # Original unsigned representation rounds this negative fractional
        # offset differently from interpolating signed endpoints and truncating.
        parameter = normal_parameters()[1]
        self.assertEqual(interpolation(-256, -64, parameter), -92)
        self.assertEqual(interpolation(-64, -256, parameter), -229)
        self.assertEqual(math.trunc(float32(-256 + float32(192 * parameter))), -228)

    def test_recomputation_is_required_before_truncation(self):
        self.assertEqual(coordinate(-2, 1.6, 141), 137)
        self.assertEqual(coordinate(-2, 1.6), -3)
        self.assertNotEqual(coordinate(-2, 1.6, 141) - 141, coordinate(-2, 1.6))
        # Fractional top/asymmetric inset fixture exercises the same distinction.
        self.assertEqual(coordinate(-2, 1.6, 17.75), 14)
        self.assertEqual(coordinate(-2, 1.6, 31.25), 28)
        self.assertEqual(coordinate(-2, 1.6), -3)


@unittest.skipUnless(shutil.which("xcrun"), "requires Xcode assembler")
class FocusBinaryIntegrationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.helper = builder.assemble(builder.ASM_DIR / "focus_cursor_hook.s")
        cls.steps = builder.build_focus_steps(cls.helper)

    def test_deterministic_guarded_two_range_patch(self):
        self.assertEqual(self.helper, builder.assemble(builder.ASM_DIR / "focus_cursor_hook.s"))
        self.assertEqual(len(self.steps), 2)
        self.assertEqual([step["id"] for step in self.steps],
                         ["ipad.focus_cursor.hook", "ipad.focus_cursor.cave"])
        self.assertEqual(int(self.steps[0]["vaddr"], 0), 0x1003698BC)
        self.assertEqual(self.steps[0]["expect"], "f7c20191")
        self.assertEqual(int(self.steps[1]["vaddr"], 0), 0x10049ED00)
        self.assertEqual(bytes.fromhex(self.steps[1]["expect"]), bytes(len(self.helper)))
        self.assertEqual(bytes.fromhex(self.steps[1]["replace"]), self.helper)
        self.assertEqual(len(self.helper), builder.FOCUS_SIZE)
        self.assertLessEqual(0x10049ED00 + len(self.helper), 0x10049F000)

    def test_branch_reachability_and_displaced_instruction(self):
        def branch_target(source, instruction):
            self.assertEqual(instruction >> 26, 0b000101)
            immediate = instruction & 0x3FFFFFF
            if immediate & 0x2000000:
                immediate -= 0x4000000
            return source + immediate * 4

        instruction = struct.unpack("<I", bytes.fromhex(self.steps[0]["replace"]))[0]
        self.assertEqual(branch_target(0x1003698BC, instruction), 0x10049ED00)
        self.assertEqual(self.helper[-8:-4], bytes.fromhex("f7c20191"))
        self.assertEqual(branch_target(0x10049ED00 + len(self.helper) - 4,
                                      struct.unpack_from("<I", self.helper, len(self.helper) - 4)[0]),
                         0x1003698C0)

    def test_guards_reject_corrupted_hook_or_cave(self):
        for step in self.steps:
            start = int(step["vaddr"], 0) - builder.BASE
            expected = bytes.fromhex(step["expect"])
            source = bytearray(start + len(expected))
            source[start:] = expected
            builder.apply_steps(source, [step])
            for index in (0, len(expected) - 1):
                with self.subTest(step=step["id"], index=index):
                    corrupt = source.copy()
                    corrupt[start + index] ^= 1
                    with self.assertRaisesRegex(builder.BuildError, "Original bytes mismatch"):
                        builder.apply_steps(corrupt, [step])

    def test_profile_applicability_and_no_overlap(self):
        manifest = json.loads((ROOT / "patches/mhfu-ios.json").read_text())
        for profile in manifest["profiles"]:
            focus = [step for step in profile["steps"]
                     if step["id"].startswith("ipad.focus_cursor.")]
            with self.subTest(profile=profile["id"]):
                self.assertEqual(len(focus), 2 if profile["id"] == "ipad-air-m2" else 0)
                if not focus:
                    continue
                for actual, generated in zip(focus, self.steps):
                    size, actual = len(generated["replace"]), dict(actual)
                    if len(actual["replace"]) > size:  # later corrected; the helper of this builder still upgrades
                        self.assertEqual(actual["expect_alternatives"][0][:size], generated["replace"])
                        self.assertFalse(int(actual["expect_alternatives"][0][size:], 16) or int(actual["expect"], 16))
                        actual.update(expect=generated["expect"], replace=generated["replace"])
                    for key in ("id", "vaddr", "expect", "replace"):
                        self.assertEqual(actual[key], generated[key])
                spans = sorted((int(s["vaddr"], 0), int(s["vaddr"], 0) + len(s["expect"]) // 2)
                               for s in manifest["binary_steps"] + profile["steps"])
                for previous, current in zip(spans, spans[1:]):
                    self.assertLessEqual(previous[1], current[0])

    @unittest.skipUnless(ACCEPTED.is_file(), "requires preserved Phase17 accepted executable")
    def test_full_image_delta_and_baseline_preservation(self):
        before = ACCEPTED.read_bytes()
        self.assertEqual(hashlib.sha256(before).hexdigest(), ACCEPTED_SHA)
        after, steps = builder.build_focus_patch(before)
        self.assertEqual(steps, self.steps)
        self.assertEqual(len(before), len(after))
        spans = sorted((int(s["vaddr"], 0) - builder.BASE,
                        int(s["vaddr"], 0) - builder.BASE + len(s["expect"]) // 2)
                       for s in steps)
        cursor = 0
        for start, end in spans:
            self.assertEqual(before[cursor:start], after[cursor:start])
            self.assertNotEqual(before[start:end], after[start:end])
            cursor = end
        self.assertEqual(before[cursor:], after[cursor:])
        self.assertEqual(hashlib.sha256(after).hexdigest(), builder.RESULT_SHA256)
        self.assertEqual(ACCEPTED.read_bytes(), before)
        from tests.test_chat_layout import BASELINE
        if BASELINE.is_file():
            complete, _ = builder.build_patch(BASELINE.read_bytes())
            phase17 = bytearray(complete)
            for step in steps:
                offset = int(step['vaddr'], 0) - builder.BASE
                phase17[offset:offset+len(step['expect'])//2] = bytes.fromhex(step['expect'])
            self.assertEqual(hashlib.sha256(phase17).hexdigest(), builder.PHASE17_RESULT_SHA256)
            upgraded, incremental = builder.build_focus_patch(bytes(phase17))
            self.assertEqual(upgraded, complete)
            self.assertEqual(incremental, steps)

    def test_bad_helper_control_flow_and_source_rejected(self):
        for payload in (self.helper[:-4], self.helper[:-4] + bytes(4),
                        self.helper[:-8] + bytes(4) + self.helper[-4:]):
            with self.assertRaises(builder.BuildError):
                builder.build_focus_steps(payload)
        with self.assertRaisesRegex(builder.BuildError, "Unsupported Phase17"):
            builder.build_focus_patch(b"unrecognized baseline")

    def test_isolated_arm64_producer_renderer_and_machine_state(self):
        from tests.test_chat_layout import BASELINE, UNICORN
        if not BASELINE.is_file() or not (UNICORN / 'lib/libunicorn.dylib').is_file():
            self.skipTest('requires private common baseline and Unicorn')
        with tempfile.TemporaryDirectory(prefix='mhfu-focus-test-') as directory:
            directory = Path(directory)
            binary, payload = directory / 'focus-check', directory / 'helper.bin'
            payload.write_bytes(self.helper)
            subprocess.run(['xcrun', 'clang++', '-std=c++17', '-O2', '-ffp-contract=off',
                            '-Wall', '-Wextra', '-Werror', '-I'+str(UNICORN/'include'),
                            '-L'+str(UNICORN/'lib'), '-Wl,-rpath,'+str(UNICORN/'lib'),
                            '-lunicorn', str(ROOT/'tests/focus_cursor_unicorn.cpp'),
                            '-o', str(binary)], check=True)
            result = subprocess.run([str(binary), str(BASELINE), str(payload)],
                                    capture_output=True, text=True, timeout=60)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn('isolated ARM64 checks PASS', result.stdout)
            print(result.stdout.strip())


if __name__ == "__main__":
    unittest.main()
