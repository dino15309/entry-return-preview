#!/usr/bin/env python3
"""Check an Entry Return source package and the existing Store catalog."""
import argparse
import hashlib
import io
import json
import re
import tarfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote
from uuid import UUID
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://raw.githubusercontent.com/dino15309/entry-return-preview/main/"
FIELDS = {
    "maxDiskUsage": 26214400,
    "cpuLimit": 30,
    "memoryThresholdKB": 131072,
    "userLoginRequired": False,
    "priority": "PRIO_MEDIUM",
}
INSTALL_FILES = {"manifest.json", "permissions.json", "npm-shrinkwrap.json", "config/base.json"}
PLATFORM_PREFIX = "de.bmw.infotainment."
UI_PROXIES = {
    "telematic.oapcontroller.OAPController",
    "hmi.remote.RemoteHmi", "hmi.remote.RemoteHmiApplication",
    "hmi.entrypoint.EntryPoint", "hmi.entrypoint.EntryPointManager",
    "hmi.resourcemanagement.ResourceManager", "hmi.resourcemanagement.ResourceBundle",
    "hmi.resourcemanagement.StringBundle", "hmi.hmicontext.HMIContext",
    "telematic.oap.PrivateEntryPoint", "certification.Certification",
}
ACCESS_INTERFACES = {
    "oapcontroller/OAPController", "appstatus/AppStatus", "appstart/AppStart",
    "privateentrypoint/PrivateEntryPoint",
}



def check(ok, message):
    if not ok:
        raise ValueError(message)


def json_at(files, name):
    check(name in files, f"Missing {name}")
    return json.loads(files[name])


def source_files(path):
    files = {}
    for file in sorted(path.rglob("*")):
        check(not file.is_symlink(), f"Unexpected symlink: {file}")
        if file.is_file():
            files[file.relative_to(path).as_posix()] = file.read_bytes()
    return files


def tar_files(data):
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        for member in archive:
            name = member.name
            path = PurePosixPath(name)
            check(member.isfile() and not path.is_absolute() and ".." not in path.parts
                  and path.as_posix() == name and name not in files,
                  f"Unexpected archive member: {name}")
            files[name] = archive.extractfile(member).read()
    return files


def check_package(pkg, app_id, version):
    check((pkg["name"], pkg["version"]) == (app_id, version), "package.json ID/version mismatch")
    expected = {"package.json", "javascript", "rhmiData", "manifest.json",
                "permissions.json", "npm-shrinkwrap.json", "config"}
    files = pkg.get("files")
    check(isinstance(files, list) and len(files) == len(expected) and set(files) == expected,
          "package.json files must pack all BMW metadata, javascript and rhmiData")
    check(pkg.get("mguHmi") == ["ID7"] and pkg.get("mguAppStartType") == "manually"
          and pkg.get("main") == "javascript/runner.js" and not pkg.get("mguInternet"),
          "Expected a manual-launch ID7 package, without internet access")
    settings = pkg.get("oapAppSettings", {})
    check(settings.get("someipManifest") == "manifest.json", "BMW SOME/IP manifest path is missing or wrong")
    for key, value in FIELDS.items():
        actual = settings.get(key)
        check(type(actual) is type(value) and actual == value, f"Invalid oapAppSettings.{key}")


def check_install_files(files, prefix, app_id, version):
    manifest = json_at(files, prefix + "manifest.json")
    expected_proxies = {PLATFORM_PREFIX + n: "*" for n in UI_PROXIES}
    expected_proxies[PLATFORM_PREFIX + "hmi.hmicontext.HMIContext"] = {
        "instances": ["HMI_CID"], "attributes": {"currentDisplayLanguage": "rs"},
    }
    expected_proxies[PLATFORM_PREFIX + "telematic.oap.PrivateEntryPoint"] = {
        "instances": ["${userId}"],
        "methods": ["registerEntryPoint", "unregisterEntryPoint", "setSelected", "setAvailability"],
    }
    services = {PLATFORM_PREFIX + "telematic.oap.AppStatus": {"instances": ["${userId}"]}}
    check(manifest == {"proxies": expected_proxies, "services": services},
          "BMW manifest must declare only the reviewed ID7 UI and app lifecycle interfaces")
    permissions = json_at(files, prefix + "permissions.json")
    standard = "de/bmw/infotainment/telematic/oap/"
    for table, names in (
        ("masterAccessTable", {standard + n for n in ACCESS_INTERFACES}
         - {standard + "oapcontroller/OAPController"} | {"de/bmw/infotainment/telematic/oapcontroller/OAPController"}),
        ("masterRegistrationTable", {standard + "heartbeat/HeartbeatMonitor"}),
    ):
        acl = permissions.get(table)
        check(isinstance(acl, list) and len(acl) == len(names)
              and {entry["interfaceName"] for entry in acl} == names
              and all(entry["uid"] == "${APPNAME}" and entry["defaultRequiredTrustLevel"] == "HIGH"
                      and entry["defaultRequiredControlEntryChangeTrustLevel"] == "HIGH"
                      for entry in acl), f"permissions.json {table} must only describe this app's normal lifecycle")
    check(set(permissions) == {
        "masterAccessTable", "masterRegistrationTable", "mediatorAccessTable", "ownerAccessTable",
        "mediatorRegistrationTable", "ownerRegistrationTable", "domainRoleTable",
    } and all(permissions[k] == [] for k in permissions
              if k not in {"masterAccessTable", "masterRegistrationTable"}),
          "Unexpected extra permission tables")
    lock = json_at(files, prefix + "npm-shrinkwrap.json")
    check(lock == {"name": app_id, "version": version, "lockfileVersion": 1, "requires": True, "dependencies": {}},
          "Invalid or wrong-version npm-shrinkwrap.json")
    config = json_at(files, prefix + "config/base.json")
    check(config == {"rhmiLoadingEnabled": True, "entryPointLoadingEnabled": True},
          "SDK config must only enable native UI and its entry point")


def validate_source(files):
    m = json_at(files, "mgu-app.json")
    app_id, version = m["id"], m["version"]
    check(type(m["schema"]) is int and m["schema"] == 1 and m["tree"] == "package"
          and re.fullmatch(r"[a-z][a-z0-9]+_[a-z0-9_]+", app_id)
          and re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", version),
          "Invalid schema, tree, namespaced ID or version")
    sdk = ["oap-sdk/src/core/OnlineApp.js"]
    if m["sdk"] == sdk + ["oap-sdk/src/logging/logging"]:
        sdk.append("oap-sdk/src/logging/logging")
    check(not m.get("internet") and m["sdk"] == sdk,
          "Unexpected preview SDK or internet setting; review any capability expansion separately")
    modules = m["modules"]
    check(isinstance(modules, list) and modules and len(set(modules)) == len(modules)
          and all(re.fullmatch(r"src/[a-zA-Z0-9_-]+\.js", f) and f in files for f in modules),
          "Missing, duplicate or invalid app module")
    check_package(json_at(files, "package/package.json"), app_id, version)
    check_install_files(files, "package/", app_id, version)
    rhmi = json_at(files, "package/rhmiData/application.json")["application"]
    check((rhmi["name"], rhmi["version"]) == (app_id, version), "RHMI application ID/version mismatch")
    entries = rhmi["entryPoints"]
    check(len(entries) == 1 and entries[0]["name"] == app_id, "Expected one matching native tile")
    ids = [rhmi["uuid"], rhmi["stringBundleUuid"], rhmi["resourceBundleUuid"], entries[0]["uuid"]]
    check(all(str(UUID(u, version=4)) == u for u in ids) and len(set(ids)) == len(ids)
          and (entries[0]["uuid"].encode() in files[modules[0]]
               or (app_id == "deano_entry_return_preview"
                   and entries[0]["uuid"] == "63951d22-ffd9-4afd-a10e-758e4e25ce82"
                   and b"const appId = 'deano_entry_return_preview';" in files[modules[0]]
                   and b"this.appDescription" in files[modules[0]])),
          "Invalid, duplicate or inconsistent application/bundle/tile UUID")
    expected = {"mgu-app.json", "package/package.json", "package/rhmiData/application.json", *modules}
    expected.update("package/" + name for name in INSTALL_FILES)
    prefix = "package/rhmiData/"
    for desc in rhmi["uiDescriptions"]:
        check(desc["hmi"] == ["ID7"], "RHMI must target ID7")
        for field in ("applicationFilePath", "uiDescriptionFilePath"):
            check(re.fullmatch(r"\./uiDescriptions/ID7/[\w.-]+\.(xml|json)", desc[field]), "Invalid UI path")
            expected.add(prefix + desc[field][2:])
        if app_id == "deano_entry_return_preview":
            xml = ElementTree.fromstring(files[prefix + desc["applicationFilePath"][2:]])
            layout = json_at(files, prefix + desc["uiDescriptionFilePath"][2:])
            nodes = [node for node in xml.iter() if node.tag in ("container", "component")]
            xml_types = {node.get("id"): node.get("type") for node in nodes}
            json_types = {}
            for state_id, state in layout["containers"].items():
                json_types[state_id] = state["type"]
                for key, component in state["components"].items():
                    check(key not in json_types, "Duplicate RHMI ID")
                    json_types[key] = component["type"]
            check(len(nodes) == len(xml_types) and xml_types == json_types,
                  "RHMI XML/JSON ID or type mismatch")
    for group in rhmi["variantGroups"]:
        for field, directory in (("stringsPath", "texts"), ("resourcesPath", "images")):
            check(group[field] == "./variantGroups/Common/" + directory, "Unexpected resource layout")
        required = [f"{prefix}variantGroups/Common/texts/{lang}.json" for lang in ("en_GB", "en_US")]
        for lang in required:
            check(bool(json_at(files, lang).get(entries[0]["textId"])), f"Missing tile label: {lang}")
        expected.update(required)
        icon = entries[0]["icon"]
        check(re.fullmatch(r"[\w-]+\.png", icon), "Invalid tile icon path")
        expected.add(f"{prefix}variantGroups/Common/images/{icon}")
        if app_id == "deano_entry_return_preview" and version == "0.1.10":
            expected.add(f"{prefix}variantGroups/Common/images/seat.png")
    check(bool(rhmi["uiDescriptions"]) and bool(rhmi["variantGroups"]), "Missing native UI descriptions or resources")
    check(set(files) == expected, f"Unlisted or missing source files: {sorted(set(files) ^ expected)}")
    return app_id, version


def validate_catalog():
    catalog = json.loads((ROOT / "catalog.json").read_bytes())
    check(catalog["schema"] == 2 and len(catalog["components"]) == 1, "Expected one schema-2 catalog entry")
    c, = catalog["components"]
    check(c["kind"] == "app" and c["mguHmi"] == ["ID7"] and c["build"] == "unit" and c["uninstallable"] is True,
          "Unexpected catalog target or build mode")
    a = c["artifact"]
    app_id, version = c["id"], c["version"]
    check(re.fullmatch(r"[a-z][a-z0-9]+_[a-z0-9_]+", app_id)
          and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "Invalid catalog app ID/version")
    rel = f"packages/{app_id}@{version}.src.tgz"
    check(a["name"] == f"{app_id}@{version}.tgz" and a["url"] == REPO + quote(rel),
          "Catalog must point to its exact versioned archive")
    data = (ROOT / rel).read_bytes()
    check(len(data) == a["size"] and hashlib.sha256(data).hexdigest() == a["sha256"],
          "Catalog size or SHA-256 mismatch")
    check(validate_source(tar_files(data)) == (app_id, version), "Catalog/archive ID or version mismatch")
    print(f"Store catalog points to verified {app_id}@{version}")
    return (app_id, version), ROOT / rel


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source", type=Path, default=ROOT / "app")
    p.add_argument("--archive", type=Path)
    p.add_argument("--linked", type=Path)
    p.add_argument("--catalog", action="store_true")
    p.add_argument("--published-source", type=Path, help="Write the matching immutable published archive path, if any")
    args = p.parse_args()
    source = source_files(args.source)
    app_id, version = validate_source(source)
    if args.archive:
        check(tar_files(args.archive.read_bytes()) == source, "Source archive does not exactly match authored files")
    if args.linked:
        linked = tar_files(args.linked.read_bytes())
        prefix = "package/" if "package/package.json" in linked else ""
        check_package(json_at(linked, prefix + "package.json"), app_id, version)
        check_install_files(linked, prefix, app_id, version)
        expected = {prefix + k.removeprefix("package/"): data for k, data in source.items()
                    if k.startswith("package/rhmiData/") or k.removeprefix("package/") in INSTALL_FILES}
        for name, data in expected.items():
            check(linked.get(name) == data, f"Linked archive lost or changed {name}")
        for name in ("javascript/runner.js", "javascript/app.js", "javascript/build.json"):
            check(bool(linked.get(prefix + name)), f"Linked archive missing {name}")
    if args.catalog or args.published_source:
        published, path = validate_catalog()
        if args.published_source:
            if (app_id, version) == published:
                check(tar_files(path.read_bytes()) == source,
                      "Published version already exists with different source; choose a new version")
                args.published_source.write_text(str(path) + "\n")
            else:
                args.published_source.write_text("")
    print(f"Source packaging passes: {app_id}@{version}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, OSError, tarfile.TarError) as error:
        raise SystemExit(f"Packaging check failed: {error}")