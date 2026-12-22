#!/usr/bin/env python3
"""What the map calls a connection: api_map() against a made-up ~/Projects in a
temp dir. No server, no browser, no real project is read. Hub venv:

    .venv/bin/python tests/test_map_refs.py
"""
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HUB = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HUB))
import app  # noqa: E402

failures = []


def check(name, cond, detail=""):
    print(f"  {'PASS' if cond else 'FAIL'}  {name}{'' if cond else '  — ' + str(detail)}")
    if not cond:
        failures.append(name)


def git(path, *args, at=None):
    env = {**os.environ, "GIT_COMMITTER_DATE": f"@{int(at)} +0000"} if at else None
    subprocess.run(["git", "-C", str(path), "-c", "user.name=t", "-c", "user.email=t@t",
                    "-c", "commit.gpgsign=false", *args], check=True, capture_output=True, env=env)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    files = {
        "tidy-tools/README.md": "# tidy-tools\n\nIntro line.\n\nBuilt on the ideas in "
                                "[maker-map](../maker-map). It is separate on purpose.\n",
        "tidy-tools/CLAUDE.md": "maker-map, long-loop, research are siblings\n",
        "tidy-tools/.gitignore": "secret.md\n",
        "tidy-tools/secret.md": "long-loop is mentioned in an ignored file\n",
        "maker-map/README.md": "# maker-map\n\nSome research was done. See `research/` below.\n",
        "maker-map/research/notes.md": "our own notes\n",
        "maker-map/pages/a.html": '<a href="../research/notes.md">own folder</a>',
        "maker-map/docs/list-mockup.html": "<p>long-loop</p>",
        "long-loop/README.md": "# long-loop\n\n```sh\ncd ~/Projects/maker-map\n```\n\n"
                               "Grew out of `~/Projects/research/loops.md`, which has the numbers.\n",
        "long-loop/node_modules/x/README.md": "tidy-tools\n",
        "research/README.md": "# research\n\nNothing here names the others-at-all.\n",
        "lone-lamp/README.md": "# lone-lamp\n\nNamed by nobody.\n",
    }
    for rel, text in files.items():
        f = root / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    quiet = int(time.time()) - 60 * 86400
    for name in ("tidy-tools", "maker-map"):
        git(root / name, "init", "-q")
        git(root / name, "add", "-A")
        git(root / name, "commit", "-qm", "one", at=quiet if name == "tidy-tools" else None)
    git(root / "tidy-tools", "commit", "--allow-empty", "-qm", "Add a project icon")
    # the GitHub name differs from the folder's: both must lead home
    git(root / "maker-map", "remote", "add", "origin", "https://github.com/someone/cartograph-lab.git")
    (root / "research/links.md").write_text("The cartograph-lab repository keeps the maps we use.\n")
    # begun ten weeks before it was put under git; a second file from this week
    begun = time.time() - 10 * 604800
    os.utime(root / "maker-map/README.md", (begun, begun))
    mapfile = root / "map.json"
    mapfile.write_text(json.dumps({
        "rooms": [{"name": "the shed", "at": [.2, .5], "members": ["maker-map"]},
                  {"name": "the den", "members": ["research"]}],
        "kindred": [["lone-lamp", "research", "both quiet"], ["lone-lamp", "gone-goose", "x"]]}))
    app.PROJECTS_DIR, app.MAP_FILE = root, mapfile

    d = app.api_map()
    roads = {(r["a"], r["b"]): r for r in d["roads"]}
    by = {p["name"]: p for p in d["projects"]}
    room = {m: r["name"] for r in d["rooms"] for m in r["members"]}

    r = roads.get(("tidy-tools", "maker-map"), {})
    check("a named project is a road", bool(r), list(roads))
    check("the README's sentence explains it, markdown gone",
          r.get("quote") == "Built on the ideas in maker-map.", r.get("quote"))
    check("the quote says where it is from", r.get("from") == "README.md", r.get("from"))
    check("a single-word name written bare is just a word",
          ("tidy-tools", "research") not in roads and ("maker-map", "research") not in roads, list(roads))
    check("a project's own folder of that name is not a road", ("maker-map", "research") not in roads)
    check("a single-word name written as a path is a road", ("long-loop", "research") in roads)
    check("ignored, vendored and mockup files are not read",
          ("long-loop", "tidy-tools") not in roads and ("maker-map", "long-loop") not in roads
          and "secret.md" not in roads.get(("tidy-tools", "long-loop"), {}).get("where", []), list(roads))
    check("a shell line counts but never explains",
          roads.get(("long-loop", "maker-map"), {}).get("quote") == "", roads.get(("long-loop", "maker-map")))
    check("the GitHub name leads to the folder", ("research", "maker-map") in roads, list(roads))
    check("no project is a road to itself", all(a != b for a, b in roads))

    check("a project in no room joins its closest one", room["tidy-tools"] == "the shed", room)
    check("one with no roads waits in 'not placed yet'", room["lone-lamp"] == "not placed yet", room)
    check("every project is in exactly one room",
          sorted(m for r in d["rooms"] for m in r["members"]) == sorted(by))
    check("a kinship with a project that is gone is dropped", len(d["kindred"]) == 1, d["kindred"])

    check("commits are counted where there is history",
          by["tidy-tools"]["weeks"] == {by["tidy-tools"]["commits_from"]: 1}, by["tidy-tools"]["weeks"])
    check("file dates stand in where there is none",
          by["lone-lamp"]["commits_from"] is None and sum(by["lone-lamp"]["weeks"].values()) == 1)
    tidy = by["tidy-tools"]
    check("an icon commit does not make a quiet project look busy",
          tidy["touched"] == tidy["last_active"] == quiet and tidy["last_commit"].endswith(" one"),
          (tidy["touched"], tidy["last_active"], quiet, tidy["last_commit"]))
    late, w = by["maker-map"], (int(begun) // 86400 + 3) // 7
    check("work from before the first commit is dated by its files, and only that",
          late["weeks"] == {w: 1, late["commits_from"]: 1} and late["commits_from"] > w, late["weeks"])
    check("no local path leaves the server", all(not p["path"] for p in d["projects"]))

    (root / "lone-lamp/README.md").write_text("# lone-lamp\n\nNow it leans on tidy-tools for every switch.\n")
    again = {(r["a"], r["b"]) for r in app.api_map()["roads"]}
    check("an edited file is read again", ("lone-lamp", "tidy-tools") in again)

    git(root / "tidy-tools", "commit", "--allow-empty", "-qm", "Add a project icon to every page")
    check("a real commit that only sounds like one still counts",
          app.describe(root / "tidy-tools")["last_active"] > quiet)

    mapfile.write_text("{ not json")
    d = app.api_map()
    check("a broken or missing map.json still draws",
          len(d["rooms"]) == 1 and len(d["rooms"][0]["members"]) == 5, d["rooms"])

print("FAILED: " + ", ".join(failures) if failures else "all good")
sys.exit(1 if failures else 0)
