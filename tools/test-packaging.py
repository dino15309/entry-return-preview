#!/usr/bin/env python3
"""Regression tests: prior install failures must be rejected before release."""
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("checker", Path(__file__).with_name("check-packaging.py"))
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class PackagingTests(unittest.TestCase):
    def setUp(self):
        self.files = checker.source_files(checker.ROOT / "app")
        self.rel = "package/package.json"
        self.package = json.loads(self.files[self.rel])

    def assert_rejected(self, message):
        self.files[self.rel] = json.dumps(self.package).encode()
        with self.assertRaisesRegex(ValueError, message):
            checker.validate_source(self.files)

    def test_current_source(self):
        checker.validate_source(self.files)

    def test_missing_packer_files(self):
        self.package.pop("files")
        self.assert_rejected(r"package.json files")

    def test_missing_settings_individually(self):
        for key, value in checker.FIELDS.items():
            with self.subTest(key=key):
                del self.package["oapAppSettings"][key]
                self.assert_rejected(key)
                self.package["oapAppSettings"][key] = value

    def test_boolean_not_number(self):
        self.package["oapAppSettings"]["userLoginRequired"] = 0
        self.assert_rejected("userLoginRequired")

    def test_missing_resource(self):
        del self.files["package/rhmiData/variantGroups/Common/images/entry.png"]
        self.assert_rejected("Unlisted or missing source files")

    def test_extra_file(self):
        self.files["package/extra.js"] = b"not allowed"
        self.assert_rejected("Unlisted or missing source files")

    def test_stale_entrypoint_uuid(self):
        self.files["src/entry.js"] = b"// wrong tile UUID"
        self.assert_rejected("tile UUID")


if __name__ == "__main__":
    unittest.main()
