"""Inventory agent text without following dependency trees or exposing credentials."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path

EXCLUDED = {".git", "node_modules", "dist", "build", "coverage", ".cache"}
NAMES = {"agents.md", "claude.md", "skill.md", ".cursorrules", ".cursorignore"}


def walk(root: Path):
    for base, directories, files in os.walk(root):
        directories[:] = sorted(d for d in directories if d not in EXCLUDED)
        for name in sorted(files):
            yield Path(base) / name


def is_text(path: Path):
    return path.name.lower() in NAMES or path.suffix.lower() in {".md", ".mdc", ".jsonc"} or path.name in {
        "opencode.json", "mem-exp-config.json", "scan-config.json", "package.json", "tsconfig.json"
    }


def record(path: Path, scope: str, root: Path):
    data = path.read_bytes()
    relative = path.relative_to(root).as_posix()
    return {"path": str(path), "relative": relative, "scope": scope, "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "kind": "skill" if path.name == "SKILL.md" else
                    "instruction" if path.name.lower() in NAMES else
                    "config" if path.suffix in {".json", ".jsonc"} else "document"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    root = Path.cwd()
    user = Path(os.environ["USERPROFILE"])
    candidates = [record(p, "repository", root) for p in walk(root) if is_text(p)]
    global_roots = [user / ".config/opencode", user / ".claude", user / ".agents", user / ".codex", user / ".cursor"]
    for directory in global_roots:
        if not directory.is_dir():
            continue
        for path in walk(directory):
            if path.name.lower() not in NAMES and path.suffix != ".mdc" and path.name not in {"opencode.json", "opencode.jsonc"}:
                continue
            relative = path.relative_to(directory)
            if any(part in relative.parts for part in {"sessions", "projects", "history", "debug", "log", "logs"}):
                continue
            active = directory.name == "opencode" or (directory.name in {".claude", ".agents"} and relative.parts[0] == "skills")
            candidates.append(record(path, "global-discoverable" if active else "other-tool-or-bundled", directory))
    for parent in root.parents:
        for name in ["AGENTS.md", "CLAUDE.md", "opencode.json", "opencode.jsonc", ".cursorrules"]:
            path = parent / name
            if path.is_file():
                candidates.append(record(path, "ancestor", parent))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"root": str(root), "files": candidates}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    summary = {}
    for item in candidates:
        bucket = summary.setdefault(item["scope"], {"files": 0, "bytes": 0})
        bucket["files"] += 1
        bucket["bytes"] += item["bytes"]
    print(json.dumps({"output": str(args.output), "summary": summary}, indent=2))


if __name__ == "__main__":
    main()
