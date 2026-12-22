#!/usr/bin/env python3
"""The map, in a browser: three arrangements, what lights up, the details
panel, time, dragging, and getting out again. Hermetic: /api/map, /api/notes,
/api/ptys and the icons are fixtures, and openDrawer is stubbed, so no real
project, note or chat is touched. Playwright venv:

    ~/.venvs/playwright/bin/python tests/test_map.py [http://localhost:7700/]
"""
import json
import sys
import time

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:7700/"
NOW = (int(time.time()) // 86400 + 3) // 7
EVIL = 'See ../beta-barn for <img src=x onerror="window.pwned=1"> the rest.'
failures = []


def check(name, cond, detail=""):
    print(f"  {'PASS' if cond else 'FAIL'}  {name}{'' if cond else '  — ' + str(detail)}")
    if not cond:
        failures.append(name)


def project(name, weeks, room, **k):
    return {"name": name, "excerpt": f"about {name}", "type": "site", "site": f"/sites/{name}/",
            "icon_file": "icon.svg", "weeks": {str(NOW - w): n for w, n in weeks.items()},
            "commits_from": NOW - max(weeks), "touched": time.time() - 604800 * min(weeks), "dirty": False, "ahead": 0, "room": room, **k}


PROJECTS = [
    project("alpha-attic", {30: 5, 2: 1}, 0),
    project("beta-barn", {28: 9, 27: 30}, 0),
    project("gamma-garden", {20: 2}, 1),
    project("delta-dock-with-a-rather-long-name", {12: 3, 0: 4}, 1, dirty=True, ahead=2),
    project("epsilon-engine", {8: 1}, 2, icon_file=None),
    project("zeta-zoo", {6: 2}, 2, commits_from=None, type="notes", site=None),
    project("old-oak", {260: 3, 25: 1}, 2),
    project("lonely-lamp", {4: 1}, 3),
    project("late-ledger", {18: 3, 3: 2}, 1, commits_from=NOW - 3),   # git came later
] + [project(f"filler-{i:02d}-project", {24 - i: 1}, i % 3) for i in range(14)]
ROADS = [
    {"a": "alpha-attic", "b": "beta-barn", "n": 12, "where": ["README.md"], "quote": EVIL, "from": "README.md"},
    {"a": "beta-barn", "b": "alpha-attic", "n": 1, "where": ["x.py"], "quote": "", "from": ""},
    {"a": "alpha-attic", "b": "gamma-garden", "n": 2, "where": ["a.html"], "quote": "", "from": ""},
]
ROOMS = [("the shed", [.1, .3]), ("the den", [.9, .3]), ("the loft", [.5, .9]), ("not placed yet", None)]
MAP = {"projects": PROJECTS, "roads": ROADS,
       "rooms": [{"name": n, "at": at, "members": [p["name"] for p in PROJECTS if p["room"] == i]}
                 for i, (n, at) in enumerate(ROOMS)],
       "kindred": [["alpha-attic", "old-oak", "both are dusty"]]}
NOTES = {"todos": [{"text": "sweep the attic", "done": False, "project": "alpha-attic"},
                   {"text": "already swept", "done": True, "project": "alpha-attic"}],
         "ideas": [], "favorites": [], "archived": []}
ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>'

POS = """() => Object.fromEntries([...document.querySelectorAll('#map .mn')].map(g =>
  [g.getAttribute('aria-label').split(':')[0], g.getAttribute('transform')]))"""


def visit(browser, w=1440, h=900, hashed=True, saved=None, **k):
    ctx = browser.new_context(viewport={"width": w, "height": h}, **k)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)))
    page.route("**/api/map", lambda r: r.fulfill(json=MAP))
    page.route("**/api/notes**", lambda r: r.fulfill(json=NOTES if r.request.method == "GET" else {"ok": True}))
    page.route("**/api/ptys", lambda r: r.fulfill(json=[]))
    page.route("**/api/projects/*/icon", lambda r: r.fulfill(body=ICON, content_type="image/svg+xml"))
    if saved:
        page.add_init_script(f"localStorage.setItem('hubMap', '{saved}')")
    page.goto(URL + ("#map" if hashed else ""), wait_until="load")
    page.evaluate("() => { window.opened = []; window.openDrawer = n => { window.opened.push(n); }; }")
    if hashed:
        rest(page)
    return page


def rest(page):
    """Wait until nothing moves: same positions on two looks 120 ms apart."""
    page.wait_for_selector("#map .mn")
    last = None
    for _ in range(40):
        cur = page.evaluate(POS)
        if cur == last:
            return cur
        last = cur
        page.wait_for_timeout(120)
    return last


def node(name):
    return f'#map .mn[aria-label^="{name}:"]'


def lit(page):
    return set(page.evaluate("[...document.querySelectorAll('#map .mn.lit')]"
                             ".map(g => g.getAttribute('aria-label').split(':')[0])"))


def web(browser):
    page = visit(browser, hashed=False)
    check("the map costs the shelf nothing until asked", page.evaluate("typeof window.HubMap") == "undefined")
    page.click("#map-open")
    first = rest(page)
    check("every project is on it", len(first) == len(PROJECTS), len(first))
    names = page.locator("#map .room-name").all_text_contents()
    check("every room is named", names == [n for n, _ in ROOMS], names)
    check("a project without an icon gets its initials",
          page.locator(node("epsilon-engine") + " .mono-t").text_content() == "EE")

    # the click you aim at an icon or its label must land on that project
    stolen = page.evaluate("""() => [...document.querySelectorAll('#map .mn')].flatMap(g =>
      [g.querySelector('.ring'), ...g.querySelectorAll('.lb tspan')].map(p => {
        const b = p.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return hit && hit.closest('.mn') === g ? null : g.getAttribute('aria-label');
      })).filter(Boolean)""")
    check("no project covers another's icon or label", not stolen, stolen)

    page.hover(node("alpha-attic") + " image")
    want = {"alpha-attic", "beta-barn", "gamma-garden", "old-oak"}
    check("hovering lights a project and its ties, nothing else", lit(page) == want, lit(page))
    page.mouse.move(720, 890)
    check("and lets go again", not lit(page), lit(page))

    mid = page.evaluate("""() => { for (const p of document.querySelectorAll('#map .mh')) {
        const m = p.getScreenCTM();
        for (let f = .2; f < .85; f += .05) {
          const q = p.getPointAtLength(p.getTotalLength() * f), x = q.x * m.a + m.e, y = q.y * m.d + m.f;
          if (document.elementFromPoint(x, y) === p) return [x, y];
        } return null; } }""")
    page.mouse.move(*mid)
    tip = page.locator(".map-tip").inner_text()
    check("a road explains itself", "alpha-attic names beta-barn 12 times" in tip and "../beta-barn" in tip, tip)
    check("text from files stays text", "<img" in tip and not page.evaluate("window.pwned"), tip)

    # drag: the project follows, then everything returns to its place
    b = page.locator(node("alpha-attic") + " image").bounding_box()
    x, y = b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 90, y + 60, steps=5)
    page.wait_for_timeout(150)
    held = page.evaluate(POS)
    page.mouse.up()
    check("a dragged project moves and tugs its ties",
          held["alpha-attic"] != first["alpha-attic"] and held["beta-barn"] != first["beta-barn"])
    check("then all return: places on the map are fixed", rest(page) == first)
    check("a drag is not a click", page.locator(".map-side").is_hidden())

    page.click(node("alpha-attic") + " image")
    side = page.locator(".map-side")
    text = side.inner_text()
    check("a click opens its details", "alpha-attic" in text and "6 commits" in text, text[:200])
    check("ties are counted both ways", "named here 12 times, names this one once" in text, text)
    check("only open notes are listed", "sweep the attic" in text and "already swept" not in text)
    side.get_by_role("button", name="claude", exact=True).click()
    check("claude opens a chat for that project", page.evaluate("window.opened") == ["alpha-attic"])
    side.locator(".ms-link", has_text="gamma-garden").click()
    check("a tie leads on to the next project", side.locator("h3").text_content() == "gamma-garden")
    page.keyboard.press("Escape")
    check("Esc closes the details first", side.is_hidden() and page.evaluate("HubMap.isOpen()"))
    page.click(node("beta-barn") + " image")
    page.go_back()
    page.wait_for_timeout(100)
    check("so does the back button", side.is_hidden() and page.evaluate("HubMap.isOpen()"))
    page.go_back()
    page.wait_for_timeout(100)
    check("then it closes the map, not the hub",
          page.locator("#map").is_hidden() and page.url.startswith(URL) and not page.evaluate("shelf.inert"))
    check("web: no script errors", not page.errors, page.errors)


def still_same(browser):
    a, b = visit(browser), visit(browser)
    check("the same projects always settle into the same map", rest(a) == rest(b))
    a.fill("#map-find", "zeta")
    check("find lights the match", lit(a) == {"zeta-zoo"}, lit(a))
    a.keyboard.press("Enter")
    check("Enter opens it", a.locator(".map-side h3").text_content() == "zeta-zoo")
    text = a.locator(".map-side").inner_text()
    check("a project without history says so", "no commits yet" in text and "OPEN SITE" not in text.upper(), text)
    a.keyboard.press("Escape")

    a.evaluate(f"""() => {{ const s = document.querySelector('.map-bars input');
        s.value = {NOW - 15}; s.dispatchEvent(new Event('input')); }}""")
    gone = set(a.evaluate("[...document.querySelectorAll('#map .mn.unborn')]"
                          ".map(g => g.getAttribute('aria-label').split(':')[0])"))
    want = {p["name"] for p in PROJECTS if min(NOW - int(w) for w in p["weeks"]) < 99
            and max(NOW - int(w) for w in p["weeks"]) < 15}
    check("an earlier week hides what did not exist yet", gone == want, gone ^ want)
    check("and says the links are today's", a.locator(".map-key .then").first.is_visible())
    a.evaluate("() => { const s = document.querySelector('.map-bars input'); s.value = s.max; s.dispatchEvent(new Event('input')); }")
    check("now brings all of it back", a.locator("#map .mn.unborn").count() == 0)
    check("find and time: no script errors", not a.errors, a.errors)


def others(browser):
    page = visit(browser, saved="seasons")
    ys = page.evaluate("""() => [...document.querySelectorAll('#map .mn')].map(g => [g.getAttribute('aria-label').split(':')[0],
        +g.getAttribute('transform').match(/ ([\\d.]+)\\)/)[1]]).sort((a, b) => a[1] - b[1]).map(p => p[0])""")
    born = {p["name"]: min(int(w) for w in p["weeks"]) for p in PROJECTS}
    check("seasons: oldest first, one lane each", [born[n] for n in ys] == sorted(born.values()), ys)
    check("one older than the axis says since when", "since" in page.locator(node("old-oak") + " .ls").text_content())
    page.locator("#map .lane .hit").nth(0).hover()
    check("a week answers with its count", "commit" in page.locator(".map-tip").inner_text())
    dots = page.evaluate("""() => [...document.querySelectorAll('#map .lane')].map(l =>
        [...l.querySelectorAll('.wk')].map(c => c.classList.contains('filed'))).filter(d => d.includes(true))""")
    check("only weeks known from file dates are hollow", sorted(dots) == [[True], [True, False]], dots)
    page.click(node("late-ledger") + " image")
    text = page.locator(".map-side").inner_text()
    check("files from before git are not called commits", "2 commits since" in text and "files from" in text, text)
    page.keyboard.press("Escape")
    page.locator(".map-bar .chip", has_text="rooms").click()
    rest(page)
    out = page.evaluate("""() => [...document.querySelectorAll('#map .mn .ring, #map .mn .lb, #map .mn .lw, #map .room-name')].filter(g => {
        const b = g.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth; }).length""")
    check("rooms: nothing runs off the edge", out == 0, out)
    line = page.locator(node("delta-dock-with-a-rather-long-name") + " .lw").text_content()
    check("rooms: state at a glance", line == "today ✱ ↑2", line)
    check("the choice of view is remembered", page.evaluate("localStorage.hubMap") == "rooms")
    check("seasons and rooms: no script errors", not page.errors, page.errors)


def phone(browser):
    page = visit(browser, 390, 844, is_mobile=True, has_touch=True)
    check("phone: opens on rooms", page.evaluate("document.getElementById('map').classList.contains('m-rooms')"))
    page.tap(node("beta-barn") + " image")
    b = page.locator(".map-side").bounding_box()
    check("phone: details come up as a sheet", b["x"] == 0 and b["width"] == 390 and b["y"] > 300, b)
    page.locator(".ms-x").tap()
    for m in ("web", "seasons"):
        page.locator(".map-bar .chip", has_text=m).tap()
        rest(page)
        wide = page.evaluate("document.querySelector('.map-stage').scrollWidth")
        check(f"phone: {m} fits the width", wide <= 390, wide)
    check("phone: no script errors", not page.errors, page.errors)


PARTS = {"web": web, "same": still_same, "others": others, "phone": phone}
with sync_playwright() as p:
    br = p.chromium.launch()
    for part in PARTS.values():
        try:
            part(br)
        except Exception as e:  # noqa: BLE001 — one broken part must not hide the rest
            check(part.__name__ + " ran to the end", False, str(e).splitlines()[0])
    br.close()
print("FAILED: " + ", ".join(failures) if failures else "all good")
sys.exit(1 if failures else 0)
