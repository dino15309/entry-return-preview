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

    def test_mismatched_rhmi_ids(self):
        path = "package/rhmiData/uiDescriptions/ID7/application.xml"
        self.files[path] = self.files[path].replace(b'id="6123"', b'id="6124"')
        self.assert_rejected("RHMI XML/JSON ID")

    def test_current_source(self):
        checker.validate_source(self.files)

    def test_drive_routines_display_names(self):
        prefix = "package/rhmiData/"
        app = checker.json_at(self.files, prefix + "application.json")["application"]
        tile_key = app["entryPoints"][0]["textId"]
        ui_path = app["uiDescriptions"][0]["uiDescriptionFilePath"].removeprefix("./")
        layout = checker.json_at(self.files, prefix + ui_path)
        headings = [
            component["rows"][0]["Text"]["value"]
            for screen in layout["containers"].values()
            for component in screen["components"].values()
            if component["type"] == "title"
        ]
        self.assertEqual(headings, [tile_key])
        for locale in ("en_GB", "en_US"):
            words = checker.json_at(self.files, prefix + f"variantGroups/Common/texts/{locale}.json")
            self.assertEqual(words[tile_key], "Drive Routines")
        catalog = json.loads((checker.ROOT / "catalog.json").read_bytes())
        self.assertEqual(catalog["components"][0]["title"], "Drive Routines")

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

    def test_missing_install_files(self):
        for name in checker.INSTALL_FILES:
            with self.subTest(name=name):
                key = f"package/{name}"
                original = self.files.pop(key)
                self.assert_rejected(name)
                self.files[key] = original

    def test_manifest_not_packed(self):
        self.package["files"].remove("manifest.json")
        self.assert_rejected("package.json files")

    def test_manifest_path_missing(self):
        del self.package["oapAppSettings"]["someipManifest"]
        self.assert_rejected("SOME/IP manifest path")

    def test_manifest_scope(self):
        path = "package/manifest.json"
        manifest = json.loads(self.files[path])
        manifest["proxies"]["de.bmw.infotainment.vehicle.Vehicle"] = "*"
        self.files[path] = json.dumps(manifest).encode()
        self.assert_rejected("only the reviewed ID7 UI")

    def test_incomplete_permissions(self):
        path = "package/permissions.json"
        acl = json.loads(self.files[path])
        del acl["masterRegistrationTable"]
        self.files[path] = json.dumps(acl).encode()
        self.assert_rejected("masterRegistrationTable")

    def test_mismatched_install_lock(self):
        path = "package/npm-shrinkwrap.json"
        lock = json.loads(self.files[path])
        lock["version"] = "0.0.9"
        self.files[path] = json.dumps(lock).encode()
        self.assert_rejected("wrong-version npm-shrinkwrap")

    def test_stale_entrypoint_uuid(self):
        self.files["src/entry.js"] = b"// wrong tile UUID"
        self.assert_rejected("tile UUID")


if __name__ == "__main__":
    unittest.main()