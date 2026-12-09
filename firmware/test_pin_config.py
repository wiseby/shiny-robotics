"""Host-side checks for per-robot Pico wiring."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from pin_config import load_pin_config


class PinConfigTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.path = Path(directory) / "pins.json"

    def load(self, config):
        self.path.write_text(json.dumps(config), encoding="utf-8")
        return load_pin_config(self.path)

    def test_missing_and_partial_overrides_keep_defaults(self):
        self.assertEqual(load_pin_config(self.path), ((0, 0, 1), ((14, 15), (4, 5))))
        self.assertEqual(self.load({"uart": [1, 8, 21]}), ([1, 8, 21], ((14, 15), (4, 5))))
        self.assertEqual(self.load({"motors": [[2, 3], [4, 5]]}), ((0, 0, 1), [[2, 3], [4, 5]]))

    def test_override_can_replace_both_fields_or_omit_motors_entirely(self):
        self.assertEqual(self.load({"uart": [1, 8, 9], "motors": [[14, 15]]}), ([1, 8, 9], [[14, 15]]))
        self.assertEqual(self.load({"motors": []}), ((0, 0, 1), []))

    def test_invalid_assignments_raise(self):
        cases = [
            ({"uart": [1, 8, 1]}, "match the RP2040 UART controller"),
            ({"uart": [False, 0, 1]}, "must contain controller"),
            ({"motors": [[0, 3]]}, "assigned more than once"),
            ({"motors": [[2, 3], [2, 4]]}, "assigned more than once"),
            ({"motors": [[2, 3], [18, 19]]}, "shares a PWM channel"),
            ({"motors": [[23, 24]]}, "must use exposed Pico GPIOs"),
            ({"motors": [[2]]}, "needs two GPIOs"),
            ({"motor": [[2, 3]]}, "optional uart and motors keys"),
        ]
        for config, message in cases:
            with self.subTest(config=config):
                with self.assertRaisesRegex(ValueError, message):
                    self.load(config)

    def test_malformed_json_does_not_fall_back_to_default_pins(self):
        self.path.write_text('{"motors":', encoding="utf-8")
        with self.assertRaises(ValueError):
            load_pin_config(self.path)
