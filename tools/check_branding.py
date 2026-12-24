#!/usr/bin/env python3
"""Reject new noncanonical MHnet spellings in maintained text; preserve exact reviewed exceptions."""
import argparse
import collections
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TOKEN = re.compile(r"(?<![A-Za-z0-9_])(?i:mhnet)(?![A-Za-z0-9_])|(?<=MHFU_)(?i:mhnet)(?=_patched)")
EXT = {".md", ".py", ".cpp", ".hpp", ".h", ".mm", ".m", ".s", ".sh", ".swift",
       ".tsx", ".ts", ".mjs", ".json", ".txt", ".html", ".css", ".yml", ".yaml", ".js"}
SKIP = {".git", "node_modules", "__pycache__", ".venv", ".vite", ".agents", ".codex"}
EXCEPTIONS = "tools/branding_exceptions.json"


def paths(root):
    if (root / ".git").exists():
        output = subprocess.check_output(["git", "-C", str(root), "ls-files", "-co",
                                          "--exclude-standard", "-z"])
        return sorted(set(output.decode().split("\0")) - {""})
    result = []
    for directory, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP]
        result.extend(str((Path(directory) / name).relative_to(root)) for name in names)
    return sorted(result)


def scan(root):
    for name in paths(root):
        path = root / name
        if (name == EXCEPTIONS or path.suffix.lower() not in EXT or path.is_symlink()
                or name.startswith(("docs/logs/", "multiplayer/local/"))):
            continue
        if not path.is_file():
            continue
        try:
            data = path.read_text(encoding="utf-8")
        except (UnicodeError, OSError):
            continue
        for number, line in enumerate(data.splitlines(), 1):
            wrong = [m.group() for m in TOKEN.finditer(line)
                     if m.group() not in ("MHnet", "mhnet")]
            if wrong:
                yield name, number, hashlib.sha256(line.encode()).hexdigest(), wrong


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    root = parser.parse_args().root.resolve()
    rules = json.loads((root / EXCEPTIONS).read_text(encoding="utf-8"))
    approved = collections.Counter({(r["path"], r["line_sha256"]): r["occurrences"]
                                    for r in rules})
    seen = collections.Counter()
    errors = 0
    for name, number, digest, wrong in scan(root):
        key = name, digest
        seen[key] += len(wrong)
        if seen[key] > approved[key]:
            print(f"{name}:{number}: noncanonical spelling: {', '.join(wrong)}")
            errors += 1
    if errors:
        return 1
    print(f"Branding check passed ({sum(seen.values())} reviewed exception occurrences).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
