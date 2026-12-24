#!/usr/bin/env python3
"""Which title belongs to which drawer chat: api_pty_titles() against made-up
title files and real hub_ptyd daemons holding `sleep` instead of claude. No
server, no systemd unit, no real chat or title is read. Hub venv:

    .venv/bin/python tests/test_pty_titles.py
"""
import json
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


def children(pid):
    out = subprocess.run(["pgrep", "-P", str(pid)], capture_output=True, text=True).stdout
    return [int(p) for p in out.split()]


def child(pid):
    for _ in range(100):
        if kids := children(pid):
            return kids[0]
        time.sleep(0.05)
    raise RuntimeError(f"{pid} started nothing")


with tempfile.TemporaryDirectory() as tmp:
    ptys, live, other = (Path(tmp) / d for d in ("ptys", "live", "other"))
    for d in (ptys, live, other):
        d.mkdir()
    app.PTY_DIR, app.CLAUDE_LIVE = ptys, live
    daemons = []

    def chat(sock, *cmd):
        p = subprocess.Popen([sys.executable, str(HUB / "tools/hub_ptyd.py"), str(sock), "--", *cmd])
        daemons.append(p)
        return child(p.pid)

    def title(pid, name, source="auto", **extra):
        (live / f"{pid}.json").write_text(json.dumps(
            {"pid": pid, "name": name, "nameSource": source, **extra}))

    try:
        check("no chats, no titles", app.api_pty_titles() == {})
        root = chat(ptys / "root__aaa.sock", "sleep", "60")
        proj = chat(ptys / "tidy-tools__bbb.sock", "sh", "-c", "sleep 60 & wait")
        new = chat(ptys / "root__ccc.sock", "sleep", "60")
        away = chat(other / "root__ddd.sock", "sleep", "60")
        title(root, "Plan the garden")
        title(proj, "Fix the shelf")
        title(new, "projects-8e", "derived")
        title(away, "Another hub's chat")
        loose = subprocess.Popen(["sleep", "60"])
        daemons.append(loose)
        title(loose.pid, "A claude in a plain terminal")
        (live / "half.json").write_text('{"pid": 1')
        (live / "odd.json").write_text("[]")
        (live / "gone.json").write_text(json.dumps({"pid": 2 ** 30, "name": "Ended"}))
        got = app.api_pty_titles()
        check("each chat gets its own title", got.get("aaa") == "Plan the garden"
              and got.get("bbb") == "Fix the shelf", got)
        check("the placeholder before a first message is not a title", "ccc" not in got, got)
        check("other terminals, other hubs, broken and dead files are left out",
              set(got) == {"aaa", "bbb"}, got)
        title(child(proj), "A claude run inside the chat")
        check("a claude run inside a chat does not rename it",
              app.api_pty_titles() == got, app.api_pty_titles())
    finally:
        for p in daemons:
            p.terminate()
        for p in daemons:
            p.wait(timeout=10)

print("FAILED: " + ", ".join(failures) if failures else "all good")
sys.exit(1 if failures else 0)
