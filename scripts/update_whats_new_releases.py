#!/usr/bin/env python3
"""Records which release added each admin setting, in Configuration/whats-new-releases.json.

The configuration page's What's New notice labels a new setting with the release it came in. The plugin cannot work
that out while running: a development build still carries the last release's version number, and a server that skips
releases sees several of them at once. So the release build runs this first, and it files every setting id no earlier
release has under the version being built. A setting not recorded yet shows as unreleased. A version that is already
out takes no more settings: they belong to the next one, so the script stops and asks for a new version.

    python3 scripts/update_whats_new_releases.py 12.21.0.0   # build.sh does this before building
    python3 scripts/update_whats_new_releases.py             # list the settings not in a release yet

The id patterns mirror Features/Admin/Services/WhatsNewService.cs (ExtractSettingIds); CoreWhatsNewTests fails when they differ.
"""
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "Jellyfin.Plugin.JellyfinEnhanced"
SEED = ROOT / "Configuration" / "whats-new-seed.json"
OUT = ROOT / "Configuration" / "whats-new-releases.json"

CONTROL_ID = re.compile(r'<(?:input|select|textarea|button)\b[^>]*\bid="([^"]+)"', re.I)
TYPES = r"'(?:toggle|text|password|number|textarea|select|position|button)'"
SCHEMA_ID = re.compile(
    r"\bid:\s*'([^']+)'(?=[^{}]*\btype:\s*" + TYPES + ")"
    r"|\btype:\s*" + TYPES + r"[^{}]*?\bid:\s*'([^']+)'"
    r"|\b(?:tog|sel|pos|T)\('([^']+)'")
SECTION_ID = re.compile(r"^\s*\{ id: '(\w+)', key: '\w+'", re.M)


def setting_ids():
    """Every setting control id the configuration page declares, sorted."""
    config = ROOT / "Configuration"

    def read(paths):
        return [p.read_text(encoding="utf-8-sig") for p in sorted(paths)]

    ids = set(CONTROL_ID.findall("".join(read([config / "configPage.html"]) + read(config.glob("page/*.js")))))
    for text in read(config.glob("admin/*.js")):
        ids |= {a or b or c for a, b, c in SCHEMA_ID.findall(text)}
    for text in read(ROOT.glob("js/enhanced/admintags/sections/*.js")):
        ids |= set(SECTION_ID.findall(text))
    return sorted(ids)


def is_published(version):
    """Whether the version's tag exists, here or on GitHub (publishing the release creates it there)."""
    tag = "refs/tags/" + version
    local = subprocess.run(["git", "show-ref", "--verify", "--quiet", tag], cwd=ROOT)
    if local.returncode == 0:
        return True
    remote = subprocess.run(["git", "ls-remote", "--tags", "origin", tag], cwd=ROOT, capture_output=True, text=True)
    if remote.returncode != 0:
        sys.exit(f"Could not check whether {version} is already released: {remote.stderr.strip()}")
    return bool(remote.stdout.strip())


def main(argv):
    version = argv[0] if argv else None
    if len(argv) > 1 or (version and not re.fullmatch(r"\d+(\.\d+){3}", version)):
        sys.exit(__doc__)
    releases = json.loads(OUT.read_text(encoding="utf-8"))
    known = set(json.loads(SEED.read_text(encoding="utf-8-sig"))["SettingIds"])
    for release in releases:
        known.update(release["Settings"])
    pending = [i for i in setting_ids() if i not in known]
    if version is None:
        print("\n".join(pending) if pending else "No unreleased settings.")
        return
    if is_published(version):
        if pending:
            sys.exit(f"{version} is already released without these settings, so build a new version: {', '.join(pending)}")
        print(f"{version} is already released; nothing to record.")
        return
    entry = next((r for r in releases if r["Version"] == version), None)
    if entry is None:
        entry = {"Version": version, "Date": "", "Settings": []}
        releases.append(entry)
        releases.sort(key=lambda r: [int(n) for n in r["Version"].split(".")], reverse=True)
    entry["Date"] = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    entry["Settings"] = sorted(entry["Settings"] + pending)
    OUT.write_text(json.dumps(releases, indent=2) + "\n", encoding="utf-8")
    print(f"{version}: {len(pending)} new setting(s) recorded in {OUT.name}")


if __name__ == "__main__":
    main(sys.argv[1:])
