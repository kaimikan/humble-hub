// --- the map ----------------------------------------------------------------
// Every project as its own icon, in three arrangements of the SAME icons:
//   web      how they connect: roads read from the projects' own files
//   seasons  when each one was alive: a lane per project, a dot per week
//   rooms    everything at a glance, grouped, with what state it is in
// Switching moves the icons, so your eye can follow one from view to view.
//
// Loaded by hub.js on first use (classic script: it reads hub.js globals such
// as `notes`, `openDrawer`, `act`, `openService`). Data: GET /api/map. Colour
// carries no meaning here except the live-chat dot: rooms are told apart by
// place and name, roads by line style, so the map survives every theme.
window.HubMap = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const MODES = {
    web: "how the projects connect",
    seasons: "when each project was alive",
    rooms: "everything at a glance",
  };
  const LENSES = {
    commits: ["commits", n => n.commits],
    links: ["links", n => n.links.length],
    notes: ["open notes", n => n.todos.length + n.ideas.length],
  };
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const coarse = matchMedia("(pointer: coarse)");

  // ---- small helpers
  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const div = (cls, text, parent, tag = "div") => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  };
  const weekDate = w => new Date((w * 7 - 3) * 864e5);
  const weekOf = ms => Math.floor((Math.floor(ms / 864e5) + 3) / 7);
  const fmt = (d, o) => d.toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
  const dayMonth = w => fmt(weekDate(w), { day: "numeric", month: "short" });
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  const ago = t => {
    const d = Math.floor((Date.now() / 1000 - t) / 86400);
    if (d < 1) return "today";
    if (d < 14) return plural(d, "day") + " ago";
    if (d < 60) return plural(Math.round(d / 7), "week") + " ago";
    if (d < 700) return plural(Math.round(d / 30.4), "month") + " ago";
    return plural(Math.round(d / 365), "year") + " ago";
  };
  // break a kebab-case name at its hyphens into lines of about `max` letters
  const wrap = (name, max) => {
    const out = [""];
    name.split(/(?<=-)/).forEach(part => {
      if (out[out.length - 1] && (out[out.length - 1] + part).length > max) out.push("");
      out[out.length - 1] += part;
    });
    return out;
  };

  // ---- state
  let data = null, fetching = null;
  let nodes = [], byName = {}, links = [], rooms = [];
  let mode = "web", lens = "commits";
  let sel = null, hover = null, query = "", week = null;   // week null = now
  let now = 0, first = 0;                                   // weeks on the time axis
  let view = { x: 0, y: 0, k: 1 };                          // web only
  let raf = 0, playing = 0, opened = false, returnFocus = null;

  // ---- chrome
  const css = document.createElement("style");
  css.textContent = `
    #map { position:fixed; inset:0; z-index:30; background:var(--parchment); color:var(--ink);
      transition:right .22s ease; overflow:hidden; }
    #map[hidden] { display:none; }
    /* in the Windows worlds --parchment is the wallpaper; a map is a window */
    body[data-theme="winxp"] #map, body[data-theme="win95"] #map { --parchment:var(--paper); }
    body[data-theme="winxp"] .room-land, body[data-theme="win95"] .room-land { fill:rgba(255,255,255,.5); }
    body.drawer-open #map { right:var(--drawer-w); }
    .map-bar { position:absolute; top:0; left:0; right:0; z-index:3; box-sizing:border-box;
      display:flex; align-items:center; gap:.45rem; flex-wrap:wrap;
      padding:.75rem 4.4rem .6rem 1.2rem; background:var(--parchment);
      border-bottom:1px solid var(--ink-faint); }
    .map-bar h2 { margin:0 .5rem 0 0; font-size:1.05rem; font-weight:600;
      font-variant:small-caps; letter-spacing:.16em; }
    .map-bar .map-gap { flex:1; }
    .map-bar .map-lab { font-size:.76rem; font-style:italic; color:var(--ink-faint); }
    #map-find { background:var(--input-bg); border:1px solid var(--ink-soft); border-radius:2px;
      color:var(--ink); font:inherit; font-size:.85rem; padding:.2rem .6rem; width:150px; }
    #map-find::placeholder { color:var(--ink-faint); font-style:italic; }
    #map .map-lens { display:inline-flex; align-items:center; gap:.35rem; margin-left:.6rem; }
    #map:not(.m-web) .map-lens { display:none; }
    .map-stage { position:absolute; left:0; right:0; bottom:0; overflow-x:hidden;
      scrollbar-width:thin; scrollbar-color:var(--ink-faint) transparent; }
    #map.m-web .map-stage { overflow:hidden; touch-action:none; cursor:grab; }
    #map.m-web .map-stage.panning { cursor:grabbing; }
    #map:not(.m-web) .map-stage { overflow-y:auto; overscroll-behavior:contain; }
    .map-stage svg { display:block; width:100%; }
    #map svg text { font-family:var(--font-family); fill:var(--ink); user-select:none; }
    .map-msg { position:absolute; inset:0; display:flex; align-items:center;
      justify-content:center; font-style:italic; color:var(--ink-soft); text-align:center; }

    .mn { cursor:pointer; outline:none; transition:opacity .18s; }
    .mn .lb, .mn .ls, .mn .lw { paint-order:stroke; stroke:var(--parchment); stroke-width:4px;
      stroke-linejoin:round; transition:opacity .2s; }
    .mn .lb { font-size:12.5px; text-anchor:middle; }
    .mn .ls { font-size:13px; text-anchor:end; opacity:0; }
    #map svg .mn .lw { font-size:11px; font-style:italic; text-anchor:middle;
      fill:var(--ink-soft); opacity:0; }
    #map svg .mn .ls .since { fill:var(--ink-faint); font-style:italic; }
    /* a hidden label must not catch the click meant for its neighbour */
    .mn .ls, .mn .lw, .m-seasons .mn .lb { pointer-events:none; }
    .m-seasons .mn .lb { opacity:0; } .m-seasons .mn .ls { opacity:1; pointer-events:auto; }
    #map.m-rooms svg .mn .lw { opacity:1; }
    .m-web.far .mn:not(.lit) .lb { opacity:0; }
    .mn .ring { fill:none; stroke:var(--ink); stroke-width:3; opacity:0; }
    .mn:focus-visible .ring, .mn.sel .ring { opacity:1; }
    .mn .live { fill:var(--verdigris); stroke:var(--parchment); stroke-width:3; }
    .mn .plate { fill:var(--paper); stroke:var(--ink-soft); stroke-width:2; }
    #map svg .mn .mono-t { font-size:24px; font-weight:700; text-anchor:middle; fill:var(--ink-soft); }
    .mn.dim { opacity:.16; } .mn.asleep { opacity:.34; }
    .mn.unborn { opacity:0; pointer-events:none; }

    .mr { fill:none; stroke:var(--ink-soft); opacity:.34; transition:opacity .18s; pointer-events:none; }
    .mr.kin { stroke-dasharray:.1 6; stroke-linecap:round; opacity:.6; }
    .mr.lit { opacity:.95; stroke:var(--ink); }
    .mr.dim { opacity:.05; } .mr.unborn { opacity:0; }
    .mh { fill:none; stroke:transparent; stroke-width:16; pointer-events:stroke; cursor:help; }
    .mh.unborn { pointer-events:none; }
    #map:not(.m-web) .mr:not(.lit), #map:not(.m-web) .mh { opacity:0; pointer-events:none; }

    .room-land { fill:var(--card-bg); stroke:var(--ink-faint); stroke-width:1; transition:opacity .3s; }
    #map:not(.m-web) .room-land { opacity:0; }
    #map svg .room-name { font-size:15px; font-variant:small-caps; letter-spacing:.16em;
      fill:var(--ink-soft); text-anchor:middle; pointer-events:none;
      paint-order:stroke; stroke:var(--parchment); stroke-width:5px; stroke-linejoin:round; }
    #map.m-rooms svg .room-name { text-anchor:start; }
    .m-seasons .room-name { opacity:0; }
    .room-rule { stroke:var(--ink-faint); opacity:0; }
    .m-rooms .room-rule { opacity:.6; }

    .lane { opacity:0; pointer-events:none; transition:opacity .25s; }
    .m-seasons .lane { opacity:1; pointer-events:auto; }
    .m-seasons .lane.dim { opacity:.14; }
    .lane line { stroke:var(--ink-faint); opacity:.7; }
    .lane .wk { fill:var(--ink-soft); }
    .lane .wk.filed { fill:var(--parchment); stroke:var(--ink-soft); stroke-width:1.5; }
    .lane .hit { fill:transparent; }
    .lane .hit:hover + .wk { fill:var(--ink); }
    .month { stroke:var(--ink-faint); opacity:0; } .m-seasons .month { opacity:.22; }
    .m-seasons .month.season { opacity:.6; }
    .map-axis { position:absolute; left:0; right:0; z-index:2; height:44px; pointer-events:none;
      background:var(--parchment); display:none; border-bottom:1px solid var(--ink-faint); }
    .m-seasons .map-axis { display:block; }
    #map svg .ax-s { font-size:13px; font-variant:small-caps; letter-spacing:.14em; fill:var(--ink); }
    #map svg .ax-m { font-size:11px; fill:var(--ink-faint); }

    .map-foot { position:absolute; left:1.2rem; bottom:1rem; z-index:3; width:min(560px, calc(100% - 2.4rem));
      font-size:.78rem; color:var(--ink-soft); }
    #map:not(.m-web) .map-foot { display:none; }
    .map-key { display:flex; gap:1.1rem; margin-bottom:.35rem; font-style:italic; flex-wrap:wrap;
      text-shadow:0 0 4px var(--parchment), 0 0 2px var(--parchment); }
    .map-key svg { width:30px; height:8px; vertical-align:.12em; margin-right:.35rem; }
    .map-time { display:flex; align-items:center; gap:.7rem; background:var(--parchment);
      border:1px solid var(--ink-faint); border-radius:2px; padding:.35rem .7rem; }
    #map .map-time button { padding:.2rem .5rem; min-width:2rem; justify-content:center; }
    .map-bars { position:relative; flex:1; height:38px; }
    .map-bars svg { position:absolute; inset:0; width:100%; height:100%; }
    .map-bars rect { fill:var(--ink-faint); } .map-bars rect.past { fill:var(--ink-soft); }
    .map-bars .knob { stroke:var(--ink); stroke-width:2; }
    .map-bars input { position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; cursor:ew-resize; }
    .map-bars:focus-within { outline:1.5px solid var(--ink); outline-offset:3px; }
    .map-when { width:10.5rem; line-height:1.25; } .map-when b { display:block; color:var(--ink); }

    .map-side { position:absolute; left:1.2rem; z-index:4; width:330px; box-sizing:border-box;
      overflow-y:auto; background:var(--paper); border:1.5px solid var(--ink-soft); border-radius:2px;
      box-shadow:3px 5px 18px rgba(40,30,15,.35); padding:1rem 1.1rem; overscroll-behavior:contain;
      scrollbar-width:thin; scrollbar-color:var(--ink-faint) transparent; }
    .map-side[hidden] { display:none; }
    .ms-head { display:flex; gap:.7rem; align-items:center; }
    .ms-head img, .ms-head .mono { width:46px; height:46px; flex:none; box-sizing:border-box; }
    .ms-head h3 { margin:0; font-size:1.08rem; font-weight:600; font-variant:small-caps;
      letter-spacing:.04em; line-height:1.15; overflow-wrap:anywhere; }
    .ms-head small { color:var(--ink-faint); font-style:italic; font-size:.8rem; }
    .ms-head .ms-x { margin-left:auto; align-self:flex-start; border:0; padding:.2rem; color:var(--ink-faint); }
    .map-side p { margin:.7rem 0 0; font-size:.88rem; line-height:1.42; color:var(--ink-soft); }
    .map-side .ms-facts { font-size:.8rem; color:var(--ink-soft); }
    .ms-acts { display:flex; flex-wrap:wrap; gap:.4rem; margin-top:.8rem; }
    .ms-spark { display:block; width:100%; height:26px; margin-top:.7rem; }
    .ms-spark rect { fill:var(--ink-soft); } .ms-spark line { stroke:var(--ink-faint); }
    .map-side h4 { margin:1.1rem 0 .1rem; font-size:.84rem; font-weight:600; font-variant:small-caps;
      letter-spacing:.12em; color:var(--ink-soft); }
    #map .ms-link { display:grid; grid-template-columns:26px 1fr; column-gap:.6rem; width:100%;
      text-align:left; border:0; border-top:1px solid color-mix(in srgb, var(--ink-faint) 40%, transparent);
      padding:.5rem .1rem; font-variant:normal; letter-spacing:0; align-items:start;
      background:transparent; color:var(--ink); border-radius:0; box-shadow:none; }
    #map .ms-link:hover { background:var(--card-hot); color:var(--ink); }
    .ms-link img, .ms-link .mono { width:26px; height:26px; box-sizing:border-box; font-size:.62rem; }
    .ms-link b { font-weight:600; font-size:.9rem; overflow-wrap:anywhere; }
    .ms-link i { display:block; font-size:.76rem; color:var(--ink-faint); }
    .ms-link q { display:block; quotes:none; font-size:.8rem; line-height:1.38; color:var(--ink-soft);
      margin-top:.15rem; overflow-wrap:anywhere; }
    .ms-note { font-size:.82rem; line-height:1.38; color:var(--ink-soft); padding:.35rem 0;
      border-top:1px solid color-mix(in srgb, var(--ink-faint) 40%, transparent); overflow-wrap:anywhere; }

    .map-tip { position:absolute; z-index:5; max-width:300px; pointer-events:none; background:var(--ink);
      color:var(--parchment); font-size:.8rem; line-height:1.38; padding:.45rem .65rem; border-radius:2px; }
    .map-tip[hidden] { display:none; } .map-tip b { display:block; font-weight:600; }
    .map-tip span { display:block; opacity:.85; overflow-wrap:anywhere; }

    /* narrow = a phone, or a window whose chat drawer leaves little of it */
    #map.narrow .map-bar { padding:.7rem 4rem .5rem .8rem; }
    #map.narrow .map-bar h2, #map.narrow .map-lens { display:none; }
    #map.narrow #map-find { width:7.5rem; }
    #map.narrow .map-side { left:0; right:0; width:auto; top:auto !important; bottom:0;
      max-height:58% !important; border-width:1.5px 0 0; }
    /* the bottom of a phone belongs to the chat pills and the microphones */
    #map.narrow .map-foot { left:.8rem; bottom:auto; width:calc(100% - 1.6rem); }
    #map.narrow .map-key { gap:.2rem .9rem; font-size:.7rem; }
    #map.narrow .map-when { width:6.6rem; }
    #map.narrow .mn .ls { font-size:11px; }
    #map.narrow .ls .since { display:none; }
    #map.narrow svg .ax-s { font-size:11px; letter-spacing:.04em; }
    #map.detail:not(.narrow) .map-foot { left:calc(330px + 2.4rem); width:min(520px, calc(100% - 330px - 3.6rem)); }
    @media (prefers-reduced-motion: reduce) { #map, #map * { transition:none !important; } }`;
  document.head.appendChild(css);

  const root = div("", null, document.body);
  root.id = "map";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "map of all projects");

  const bar = div("map-bar", null, root);
  div("", "the map", bar, "h2");
  const modeChips = {};
  for (const m in MODES) {
    const b = modeChips[m] = div("chip", m, bar, "button");
    b.title = MODES[m];
    b.onclick = () => setMode(m);
  }
  const lensBox = div("map-lens", null, bar, "span");
  div("map-lab", "size by", lensBox, "span");
  const lensChips = {};
  for (const l in LENSES) {
    const b = lensChips[l] = div("chip", LENSES[l][0], lensBox, "button");
    b.onclick = () => { lens = l; syncChips(); layout(); };
  }
  div("map-gap", null, bar, "span");
  const find = div("", null, bar, "input");
  find.id = "map-find";
  find.type = "search";
  find.placeholder = "find…";
  find.autocomplete = "off";
  find.setAttribute("aria-label", "find a project on the map");
  find.oninput = () => { query = find.value.trim().toLowerCase(); light(); };
  find.onkeydown = e => {
    if (e.key !== "Enter") return;
    const hit = nodes.find(matches);
    if (hit) { find.value = query = ""; select(hit); }
  };
  const shut = div("", "back to the shelf", bar, "button");
  shut.id = "map-close";
  shut.onclick = () => close();

  const stage = div("map-stage", null, root);
  const svg = el("svg", { role: "group", "aria-label": "projects" }, stage);
  const gMonths = el("g", {}, svg);
  const world = el("g", {}, svg);
  const gLand = el("g", {}, world), gRules = el("g", {}, world), gLanes = el("g", {}, world),
        gRoads = el("g", {}, world), gHits = el("g", {}, world),
        gNames = el("g", {}, world), gNodes = el("g", {}, world);
  const msg = div("map-msg", "", stage);
  const axis = div("map-axis", null, root);
  const axisSvg = el("svg", { width: "100%", height: 44 }, axis);

  const foot = div("map-foot", null, root);
  const key = div("map-key", null, foot);
  [["one names the other in its files", {}],
   ["kindred, though neither says so", { "stroke-dasharray": ".1 6", "stroke-linecap": "round" }]]
    .forEach(([text, dash]) => {
      const s = div("", null, key, "span");
      const k = el("svg", { viewBox: "0 0 30 8", "aria-hidden": "true" }, s);
      el("line", { x1: 2, x2: 28, y1: 4, y2: 4, "stroke-width": 2.2, style: "stroke:var(--ink-soft)", ...dash }, k);
      s.append(text);
      div("then", " today", s, "span").hidden = true;     // shown while scrubbing the past
    });
  const timeBox = div("map-time", null, foot);
  const playBtn = div("", "▶", timeBox, "button");
  playBtn.title = "replay: watch the projects appear, week by week";
  playBtn.setAttribute("aria-label", playBtn.title);
  const bars = div("map-bars", null, timeBox);
  const barSvg = el("svg", { preserveAspectRatio: "none", "aria-hidden": "true" }, bars);
  const slider = div("", null, bars, "input");
  slider.type = "range";
  slider.setAttribute("aria-label", "show the map as of a week");
  const when = div("map-when", null, timeBox);

  const side = div("map-side", null, root);
  side.hidden = true;
  side.setAttribute("aria-label", "project details");
  const tip = div("map-tip", null, root);
  tip.hidden = true;

  // ---- data → nodes, links, rooms
  function build() {
    [gMonths, gLand, gRules, gLanes, gRoads, gHits, gNames, gNodes].forEach(g => g.replaceChildren());
    now = weekOf(Date.now());
    const open = (kind, name) => ((typeof notes !== "undefined" && notes[kind]) || [])
      .filter(i => i.project === name && !i.done);
    const alive = new Set([
      ...(typeof sessions !== "undefined" ? [...sessions.values()].map(s => s.project) : []),
      ...(typeof detachedPtys !== "undefined" ? detachedPtys.map(p => p.project) : [])]);
    nodes = data.projects.map(p => {
      const wk = Object.entries(p.weeks).map(([w, n]) => [+w, n]).sort((a, b) => a[0] - b[0]);
      const last = wk.length ? wk[wk.length - 1][0] : now;
      const from = p.commits_from ?? Infinity;   // earlier weeks are file dates, not commits
      return { name: p.name, p, wk, from, born: wk.length ? wk[0][0] : now, last,
        touched: p.touched,
        commits: wk.reduce((a, [w, n]) => a + (w >= from ? n : 0), 0),
        todos: open("todos", p.name), ideas: open("ideas", p.name),
        live: alive.has(p.name), links: [], room: p.room,
        x: 0, y: 0, s: 0, vx: 0, vy: 0, vs: 0, tx: 0, ty: 0, ts: 0, ox: 0, oy: 0 };
    });
    byName = Object.fromEntries(nodes.map(n => [n.name, n]));

    // one road per pair, whichever way (or both ways) the naming goes
    const pair = {};
    const road = (a, b) => {
      const id = [a, b].sort().join("\n");
      return pair[id] || (pair[id] = { a: byName[a], b: byName[b], says: {}, kin: "", n: 0 });
    };
    data.roads.forEach(r => {
      const l = road(r.a, r.b);
      l.says[r.a] = r;
      l.n += r.n;
    });
    data.kindred.forEach(([a, b, why]) => { road(a, b).kin = why; });
    links = Object.values(pair);
    links.forEach(l => { l.a.links.push(l); l.b.links.push(l); });
    nodes.forEach(n => n.links.sort((p, q) => q.n - p.n));

    // The axis starts where the crowd does: the oldest tenth of the projects
    // wait at its left edge, marked "since", instead of buying years of blank.
    const births = nodes.map(n => n.born).sort((a, b) => a - b);
    first = births[Math.floor(births.length / 10)] || now;
    if (now - first < 12) first = now - 12;

    rooms = data.rooms.map((r, i) => ({ ...r, i, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0,
      nodes: nodes.filter(n => n.room === i) })).filter(r => r.nodes.length);
    rooms.forEach(r => {
      r.land = el("path", { class: "room-land" }, gLand);
      r.rule = el("line", { class: "room-rule" }, gRules);
      r.label = el("text", { class: "room-name" }, gNames);
      r.label.textContent = r.name;
    });
    links.forEach(l => {
      l.path = el("path", { class: "mr" + (l.n ? "" : " kin"),
        "stroke-width": (l.n ? 1 + Math.log2(l.n) * .62 : 2.4).toFixed(2) }, gRoads);
      l.hit = el("path", { class: "mh" }, gHits);
      l.hit.addEventListener("pointermove", e => { if (e.pointerType === "mouse") roadTip(l, e); });
      l.hit.addEventListener("pointerleave", () => { tip.hidden = true; });
    });
    nodes.forEach(buildNode);
    buildBars();
  }

  function mark(n, size) {        // the project's icon, or its initials
    if (n.p.icon_file) {
      const i = document.createElement("img");
      i.src = iconUrl(n);
      i.alt = "";
      return i;
    }
    const m = div("mono", initials(n.name), null, "span");
    m.style.color = "var(--ink-soft)";
    return m;
  }
  const iconUrl = n => `/api/projects/${encodeURIComponent(n.name)}/icon`;
  const initials = name => {      // same rule as monogram() in app.py
    const w = name.split("-").filter(Boolean);
    return (w.length === 1 ? w[0].slice(0, 2) : w.slice(0, 3).map(x => x[0]).join("")).toUpperCase();
  };

  function buildNode(n) {
    n.lane = el("g", { class: "lane" }, gLanes);
    n.g = el("g", { class: "mn", tabindex: 0, role: "button",
      "aria-label": `${n.name}: ${plural(n.links.length, "link")}, last touched ${ago(n.touched)}` }, gNodes);
    n.ic = el("g", {}, n.g);
    el("rect", { class: "ring", x: -36, y: -36, width: 72, height: 72, rx: 18 }, n.ic);
    if (n.p.icon_file) {
      el("image", { href: iconUrl(n), x: -32, y: -32, width: 64, height: 64 }, n.ic);
    } else {
      el("rect", { class: "plate", x: -29, y: -29, width: 58, height: 58, rx: 13 }, n.ic);
      el("text", { class: "mono-t", y: 8 }, n.ic).textContent = initials(n.name);
    }
    if (n.live) el("circle", { class: "live", cx: 27, cy: -27, r: 8 }, n.ic);
    n.lb = el("text", { class: "lb" }, n.g);
    n.ls = el("text", { class: "ls" }, n.g);
    n.ls.textContent = n.name;
    if (n.born < first) {
      el("tspan", { class: "since", dx: 6 }, n.ls).textContent = "since " + (d => d.getUTCFullYear() === new Date().getFullYear()
        ? fmt(d, { month: "short" }) : d.getUTCFullYear())(weekDate(n.born));
    }
    n.lw = el("text", { class: "lw" }, n.g);
    n.lw.textContent = [ago(n.touched).replace(/ days? /, " d ").replace(/ weeks? /, " wk ")
      .replace(/ months? /, " mo ").replace(/ years? /, " yr "), n.p.dirty && "✱", n.p.ahead && `↑${n.p.ahead}`].filter(Boolean).join(" ");

    n.g.addEventListener("pointerenter", e => { if (e.pointerType === "mouse" && !drag) setHover(n); });
    n.g.addEventListener("pointerleave", () => { if (!drag) setHover(null); });
    n.g.addEventListener("focus", () => { if (n.g.matches(":focus-visible")) setHover(n); });
    n.g.addEventListener("blur", () => setHover(null));
    n.g.addEventListener("click", () => {
      if (moved) return;          // that was a drag
      select(sel === n ? null : n);
    });
    n.g.addEventListener("dblclick", () => launch(n));
    n.g.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(n); }
    });
  }

  // ---- arrangements: each sets every node's target (tx, ty, ts)
  const size = () => ({ w: stage.clientWidth, h: stage.clientHeight });

  const pen = document.createElement("canvas").getContext("2d");
  function measure() {        // a theme brings its own font, so wrap to that font's width
    pen.font = `12.5px ${getComputedStyle(document.body).fontFamily}`;
    const max = Math.max(9, Math.min(16, Math.floor(98 / (pen.measureText("the-average-project-name").width / 24))));
    nodes.forEach(n => {
      const lines = wrap(n.name, max);
      if (n.lines && n.lines.join() === lines.join()) return;
      n.lines = lines;
      n.lb.replaceChildren();
      lines.forEach((t, i) => { el("tspan", { x: 0, dy: i ? 13 : 0 }, n.lb).textContent = t; });
    });
    nodes.forEach(n => { n.lwid = Math.max(...n.lines.map(t => pen.measureText(t).width)); });
  }

  function layWeb() {
    const { w, h } = size(), narrow = w < 700;
    const pad = narrow ? { l: 12, r: 12, t: 34 + foot.offsetHeight, b: 70 } : { l: 26, r: 26, t: 34, b: 96 };
    // constant area, the window's own proportions; tall windows turn the canvas
    const aspect = Math.min(2.3, Math.max(.5, (w - pad.l - pad.r) / Math.max(200, h - pad.t - pad.b)));
    const W = Math.sqrt(1.5e6 * aspect), H = 1.5e6 / W;
    const val = LENSES[lens][1], max = Math.max(1, ...nodes.map(val));
    nodes.forEach(n => {
      n.ws = 36 + 38 * Math.sqrt(val(n) / max);
      n.bw = Math.max(n.ws, n.lwid) + 16;
      n.bh = n.ws + 13 * n.lines.length + 20;
    });
    const loose = rooms.filter(r => !r.at);
    rooms.forEach(r => {
      let [ax, ay] = r.at || [.5 + .42 * Math.cos(loose.indexOf(r) * 2.4), .5 + .42 * Math.sin(loose.indexOf(r) * 2.4)];
      if (aspect < 1) [ax, ay] = [ay, ax];
      r.ax = W * (.06 + .88 * ax);
      r.ay = H * (.06 + .88 * ay);
      // start on a spiral, best connected in the middle: the same data always
      // settles into the same map, so places can be remembered
      [...r.nodes].sort((a, b) => b.links.length - a.links.length || a.name.localeCompare(b.name))
        .forEach((n, i) => {
          const rad = 62 * Math.sqrt(i), a = i * 2.4 + r.i;
          n.px = r.ax + rad * 1.2 * Math.cos(a);
          n.py = r.ay + rad * Math.sin(a);
        });
    });
    const roomBy = Object.fromEntries(rooms.map(r => [r.i, r]));
    const STEPS = 420;
    for (let t = 0; t < STEPS; t++) {
      const cool = 1 - t / STEPS;
      nodes.forEach(n => {
        const r = roomBy[n.room];
        n.px += (r.ax - n.px) * .035 * cool;
        n.py += (r.ay - n.py) * .045 * cool;
      });
      links.forEach(({ a, b, n }) => {
        const dx = b.px - a.px, dy = b.py - a.py, d = Math.hypot(dx, dy) || 1;
        const same = a.room === b.room;
        const f = (d - (same ? 120 : 250)) / d * (same ? .02 : .006) * (1 + Math.log2(1 + n) * .25) * cool;
        if (f > 0) { a.px += dx * f; a.py += dy * f; b.px -= dx * f; b.py -= dy * f; }
      });
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        // rooms keep a gap between them, wide enough for a coastline and a name
        const apart = a.room === b.room ? 0 : 44;
        const dx = b.px - a.px || .01, dy = b.py - a.py || .01;
        const ox = (a.bw + b.bw) / 2 + apart - Math.abs(dx), oy = (a.bh + b.bh) / 2 + apart - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        if (ox < oy) { const p = Math.sign(dx) * ox * .26; a.px -= p; b.px += p; }
        else { const p = Math.sign(dy) * oy * .26; a.py -= p; b.py += p; }
      }
      nodes.forEach(n => {
        n.px = Math.max(n.bw / 2, Math.min(W - n.bw / 2, n.px));
        n.py = Math.max(n.bh / 2, Math.min(H - n.bh / 2, n.py));
      });
    }
    // icon sits above its label inside the box
    nodes.forEach(n => { n.tx = n.px; n.ty = n.py - n.bh / 2 + n.ws / 2 + 4; n.ts = n.ws; });
    rooms.forEach(r => {
      const pts = [];
      r.nodes.forEach(n => {
        const hw = n.bw / 2 + 4, hh = n.bh / 2 + 4, c = 16;
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
          for (let q = 0; q <= 3; q++) {
            const a = q / 3 * Math.PI / 2;
            pts.push([n.px + sx * (hw - c + c * Math.cos(a)), n.py + sy * (hh - c + c * Math.sin(a))]);
          }
        });
      });
      const edge = hull(pts);
      r.land.setAttribute("d", "M" + edge.map(p => p.map(v => v.toFixed(1)).join(" ")).join("L") + "Z");
      const top = Math.min(...edge.map(p => p[1]));
      const crown = edge.filter(p => p[1] < top + 6).map(p => p[0]);
      r.edge = edge;
      r.tx = (Math.min(...crown) + Math.max(...crown)) / 2;
      r.ty = top - 9;
    });
    const xs = rooms.flatMap(r => r.edge.map(p => p[0])), ys = rooms.flatMap(r => r.edge.map(p => p[1]));
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys) - 26, y1: Math.max(...ys) };
    const k = Math.min((w - pad.l - pad.r) / (box.x1 - box.x0), (h - pad.t - pad.b) / (box.y1 - box.y0), 1.5);
    return { height: h, view: { k,
      x: pad.l + (w - pad.l - pad.r - k * (box.x1 - box.x0)) / 2 - k * box.x0,
      y: pad.t - 17 + (h - pad.t + 17 - pad.b - k * (box.y1 - box.y0)) / 2 - k * box.y0 } };
  }

  // Andrew's monotone chain
  function hull(pts) {
    pts = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = list => {
      const h = [];
      list.forEach(p => {
        while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
        h.push(p);
      });
      h.pop();
      return h;
    };
    return [...half(pts), ...half(pts.reverse())];
  }

  function laySeasons() {
    const { w, h } = size(), narrow = w < 700;
    const left = narrow ? 168 : 236, right = narrow ? 18 : 40, row = narrow ? 24 : 27, top = 44 + 22;
    const X = wk => left + (Math.max(wk, first) - first + .5) / (now - first + 1) * (w - left - right);
    const step = (w - left - right) / (now - first + 1);
    const order = [...nodes].sort((a, b) => a.born - b.born || a.last - b.last || a.name.localeCompare(b.name));
    const height = Math.max(h, top + order.length * row + 30);
    const cap = Math.min(row / 2 - 2, narrow ? 7 : 11);
    order.forEach((n, i) => {
      const y = top + i * row;
      n.lane.replaceChildren();
      n.tx = X(n.born) - (narrow ? 14 : 19);
      n.ty = y;
      n.ts = narrow ? 16 : 22;
      el("line", { x1: X(n.born), x2: X(n.last), y1: y, y2: y }, n.lane);
      const shown = {};
      n.wk.forEach(([wk, c]) => {   // everything older than the axis shares its first week
        const at = Math.max(wk, first), filed = wk < n.from, s = shown[at];
        shown[at] = { c: s && s.filed === filed ? s.c + c : c, filed };
      });
      Object.entries(shown).forEach(([wk, { c, filed }]) => {
        wk = +wk;
        const hit = el("rect", { class: "hit", x: X(wk) - Math.max(step, 12) / 2, y: y - row / 2,
          width: Math.max(step, 12), height: row }, n.lane);
        el("circle", { class: "wk" + (filed ? " filed" : ""), cx: X(wk), cy: y,
          r: Math.min(cap, 1.6 + 1.5 * Math.sqrt(c)).toFixed(1), "pointer-events": "none" }, n.lane);
        const what = !filed ? plural(c, "commit")
          : `${plural(c, "file")} dated then (${n.commits ? "before its first commit" : "no git history"})`;
        const label = n.born < first && wk === first
          ? `${fmt(weekDate(n.born), { month: "short", year: "numeric" })} to ${dayMonth(first)}` : `week of ${dayMonth(wk)}`;
        hit.addEventListener("pointermove", e => showTip(e, what, `${n.name}, ${label}`));
        hit.addEventListener("pointerleave", () => { tip.hidden = true; });
      });
    });
    gMonths.replaceChildren();
    axisSvg.replaceChildren();
    const seasonOf = m => ["winter", "spring", "summer", "autumn"][Math.floor(((m + 1) % 12) / 3)];
    let prev = "";
    const start = weekDate(first), d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    for (; d <= Date.now(); d.setUTCMonth(d.getUTCMonth() + 1)) {
      const at = (d / 864e5 + 3) / 7;               // fractional week of the 1st
      const x = Math.max(left, left + (at - first) / (now - first + 1) * (w - left - right));
      const season = seasonOf(d.getUTCMonth());
      el("line", { class: "month" + (season !== prev ? " season" : ""), x1: x, x2: x, y1: 0, y2: height }, gMonths);
      const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      if ((next / 864e5 + 3) / 7 - first > .8 * 30 / step) {     // room for the word
        el("text", { class: "ax-m", x: x + 4, y: 36 }, axisSvg).textContent =
          fmt(d, { month: narrow ? "narrow" : "short" });
      }
      if (season !== prev && !(narrow && w - right - x < 40)) {
        el("text", { class: "ax-s", x: x + 4, y: 18 }, axisSvg).textContent = season;
      }
      prev = season;
    }
    rooms.forEach(r => { r.tx = r.x; r.ty = r.y; });
    return { height, view: { x: 0, y: 0, k: 1 } };
  }

  function layRooms() {
    const { w, h } = size(), narrow = w < 700;
    const pad = narrow ? 14 : 30, gap = narrow ? 0 : 34;
    const cols = w >= 1180 ? 4 : w >= 860 ? 3 : w >= 600 ? 2 : 1;
    const bw = (w - 2 * pad - gap * (cols - 1)) / cols;
    const per = Math.max(3, Math.floor(bw / 100)), cw = bw / per, ch = narrow ? 104 : 116, s = narrow ? 46 : 54;
    const depth = Array(cols).fill(26);
    rooms.forEach(r => {
      const c = depth.indexOf(Math.min(...depth)), x0 = pad + c * (bw + gap), y0 = depth[c];
      r.tx = x0;
      r.ty = y0 + 14;
      [["x1", x0], ["x2", x0 + bw], ["y1", y0 + 24], ["y2", y0 + 24]].forEach(([k, v]) => r.rule.setAttribute(k, v));
      [...r.nodes].sort((a, b) => b.touched - a.touched).forEach((n, i) => {
        n.tx = x0 + cw * (i % per + .5);
        n.ty = y0 + 40 + s / 2 + Math.floor(i / per) * ch;
        n.ts = s;
      });
      depth[c] = y0 + 40 + Math.ceil(r.nodes.length / per) * ch + 22;
    });
    return { height: Math.max(h, Math.max(...depth) + 60), view: { x: 0, y: 0, k: 1 } };
  }

  // ---- switching: carry every icon across in SCREEN space, then let it travel
  function layout(jump) {
    if (!data || !opened) return;
    root.classList.toggle("narrow", root.clientWidth < 700);
    stage.style.top = bar.offsetHeight + "px";
    axis.style.top = bar.offsetHeight + "px";
    foot.style.top = root.clientWidth < 700 ? bar.offsetHeight + 8 + "px" : "";
    side.style.top = bar.offsetHeight + 14 + "px";
    side.style.maxHeight = `calc(100% - ${bar.offsetHeight + 28}px)`;
    measure();
    const was = { ...view }, scroll = stage.scrollTop;
    const plan = { web: layWeb, seasons: laySeasons, rooms: layRooms }[mode]();
    view = plan.view;
    svg.setAttribute("height", plan.height);
    if (jump) stage.scrollTop = 0;
    const dy = scroll - stage.scrollTop;
    [...nodes, ...rooms].forEach(o => {
      o.x = (o.x * was.k + was.x - view.x) / view.k;
      o.y = (o.y * was.k + was.y - dy - view.y) / view.k;
      if (o.s) o.s *= was.k / view.k;
    });
    applyView();
    light();
    move();
  }

  function applyView() {
    world.setAttribute("transform", `translate(${view.x.toFixed(2)} ${view.y.toFixed(2)}) scale(${view.k.toFixed(4)})`);
    root.classList.toggle("far", mode === "web" && view.k < .55);
  }

  // critically damped springs; nothing runs once everything is at rest
  let clock = 0;
  function move() {
    if (still.matches) { nodes.concat(rooms).forEach(settle); draw(); return; }
    if (!raf) { clock = performance.now(); raf = requestAnimationFrame(frame); }
  }
  function settle(o) {
    o.x = o.tx + (o.ox || 0); o.y = o.ty + (o.oy || 0);
    if ("ts" in o) o.s = goal(o);
    o.vx = o.vy = o.vs = 0;
  }
  const goal = n => (week !== null && n.born > week ? 0 : n.ts);
  function frame(t) {
    const dt = Math.min(.032, (t - clock) / 1000) || .016;
    clock = t;
    let busy = false;
    const K = 95, C = 2 * Math.sqrt(K);
    const pull = (o, p, v, to) => {
      const d = to - o[p];
      o[v] += (d * K - o[v] * C) * dt;
      o[p] += o[v] * dt;
      if (Math.abs(d) > .15 || Math.abs(o[v]) > 1) busy = true;
    };
    nodes.forEach(n => {
      pull(n, "x", "vx", n.tx + n.ox); pull(n, "y", "vy", n.ty + n.oy); pull(n, "s", "vs", goal(n));
    });
    rooms.forEach(r => { pull(r, "x", "vx", r.tx); pull(r, "y", "vy", r.ty); });
    if (!busy) nodes.concat(rooms).forEach(settle);
    draw();
    raf = busy && opened ? requestAnimationFrame(frame) : 0;
  }

  function draw() {
    nodes.forEach(n => {
      const s = Math.max(0, n.s);
      n.g.setAttribute("transform", `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
      n.ic.setAttribute("transform", `scale(${(s / 64).toFixed(3)})`);
      n.lb.setAttribute("y", (s / 2 + 13).toFixed(1));
      n.ls.setAttribute("x", (-s / 2 - 7).toFixed(1));
      n.ls.setAttribute("y", 4);
      n.lw.setAttribute("y", (s / 2 + 13 + 13 * n.lines.length + 1).toFixed(1));
    });
    rooms.forEach(r => { r.label.setAttribute("x", r.x.toFixed(1)); r.label.setAttribute("y", r.y.toFixed(1)); });
    links.forEach(l => {
      const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y;
      const d = `M${l.a.x.toFixed(1)} ${l.a.y.toFixed(1)}Q${((l.a.x + l.b.x) / 2 - dy * .09).toFixed(1)} `
        + `${((l.a.y + l.b.y) / 2 + dx * .09).toFixed(1)} ${l.b.x.toFixed(1)} ${l.b.y.toFixed(1)}`;
      l.path.setAttribute("d", d);
      l.hit.setAttribute("d", d);
    });
  }

  // ---- what is lit: a search beats a hover beats the selection
  const matches = n => query && `${n.name} ${n.p.excerpt || ""} ${rooms.find(r => r.i === n.room).name}`
    .toLowerCase().includes(query);
  function light() {
    const at = week === null ? Infinity : week;
    const focus = query ? null : hover || sel;
    const near = focus && new Set([focus, ...focus.links.flatMap(l => [l.a, l.b])]);
    nodes.forEach(n => {
      const c = n.g.classList, on = query ? matches(n) : near && near.has(n);
      c.toggle("dim", !!(query || near) && !on);
      c.toggle("lit", !!on);
      c.toggle("sel", n === sel);
      c.toggle("unborn", mode === "web" && n.born > at);
      c.toggle("asleep", mode === "web" && week !== null && !on
        && !n.wk.some(([w]) => w <= at && w > at - 4));
      n.lane.classList.toggle("dim", c.contains("dim"));
    });
    links.forEach(l => {
      const lit = !!focus && (l.a === focus || l.b === focus);
      const unborn = mode === "web" && Math.max(l.a.born, l.b.born) > at;
      [l.path, l.hit].forEach(p => p.classList.toggle("unborn", unborn));
      l.path.classList.toggle("lit", lit);
      l.path.classList.toggle("dim", !!(focus || query) && !lit);
    });
    rooms.forEach(r => {
      const gone = mode === "web" && r.nodes.every(n => n.born > at);
      r.land.style.opacity = r.label.style.opacity = gone ? 0 : "";
    });
  }
  function setHover(n) {
    if (hover === n) return;
    hover = n;
    light();
  }

  // ---- tooltips (text only: names and quotes come from files)
  function showTip(e, strong, ...rest) {
    tip.replaceChildren();
    div("", strong, tip, "b");
    rest.filter(Boolean).forEach(t => div("", t, tip, "span"));
    tip.hidden = false;
    const b = root.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    tip.style.left = Math.max(8, Math.min(x + 14, b.width - tip.offsetWidth - 8)) + "px";
    tip.style.top = (y + 18 + tip.offsetHeight > b.height ? y - tip.offsetHeight - 12 : y + 18) + "px";
  }
  const count = n => n === 1 ? "once" : n === 2 ? "twice" : `${n} times`;
  function roadTip(l, e) {
    const said = Object.values(l.says).sort((a, b) => !a.quote - !b.quote || b.n - a.n);
    if (!said.length) { showTip(e, `${l.a.name} and ${l.b.name}`, l.kin); return; }
    showTip(e, `${said[0].a} names ${said[0].b} ${count(said[0].n)}`, said[0].quote || `in ${said[0].where[0]}`,
      said[1] && `and is named back ${count(said[1].n)}`);
  }

  // ---- the side panel
  const inFront = n => {
    if (n.p.site) window.open(n.p.site, "_blank", "noopener");
    else if (n.p.serve) openService(n.name);
    else if (n.p.type === "app") act(n.name, "launch");
    else return false;
    return true;
  };
  function launch(n) { if (!inFront(n)) openDrawer(n.name); }

  function select(n) {
    sel = n;
    hover = null;
    side.hidden = !n;
    root.classList.toggle("detail", !!n);
    if (n) {
      query = find.value = "";
      if (week !== null && n.born > week) setWeek(null);
      fillSide(n);
      reveal(n);
    }
    light();
  }

  function reveal(n) {        // bring a chosen project out from under the panel
    const { w, h } = size(), narrow = w < 700;
    if (mode !== "web") {
      if (n.ty < stage.scrollTop + 70 || n.ty > stage.scrollTop + h * (narrow ? .4 : .9))
        stage.scrollTo({ top: n.ty - h * (narrow ? .2 : .4), behavior: still.matches ? "auto" : "smooth" });
      return;
    }
    const x = n.tx * view.k + view.x, y = n.ty * view.k + view.y;
    const lo = narrow ? 50 : 420, bottom = narrow ? h * .36 : h - 110;
    const dx = x < lo ? lo - x : x > w - 60 ? w - 60 - x : 0, dy = y < 60 ? 60 - y : y > bottom ? bottom - y : 0;
    if (dx || dy) glide(view.x + dx, view.y + dy);
  }
  let gliding = 0;
  function glide(x, y) {
    cancelAnimationFrame(gliding);
    const from = { ...view }, t0 = performance.now(), T = still.matches ? 1 : 320;
    const step = t => {
      const p = Math.min(1, (t - t0) / T), e = 1 - (1 - p) ** 3;
      view.x = from.x + (x - from.x) * e;
      view.y = from.y + (y - from.y) * e;
      applyView();
      if (p < 1) gliding = requestAnimationFrame(step);
    };
    gliding = requestAnimationFrame(step);
  }

  function fillSide(n) {
    const p = n.p;
    side.replaceChildren();
    side.scrollTop = 0;
    const head = div("ms-head", null, side);
    head.appendChild(mark(n));
    const t = div("", null, head);
    div("", n.name, t, "h3");
    div("", `${rooms.find(r => r.i === n.room).name}, ${p.type}`, t, "small");
    const x = div("ms-x", null, head, "button");
    x.innerHTML = ICON_CLOSE;
    x.title = "close";
    x.setAttribute("aria-label", "close details");
    x.onclick = () => select(null);

    if (p.excerpt) {
      const plain = p.excerpt.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "");
      div("", plain.length > 260 ? plain.slice(0, 257).replace(/\s+\S*$/, "") + "…" : plain, side, "p");
    }
    const month = w => fmt(weekDate(w), { month: "short", year: "numeric" });
    div("ms-facts", [
      n.commits ? `${plural(n.commits, "commit")} since ${month(n.from)}` : "no commits yet",
      n.born < n.from && `files from ${month(n.born)}`,
      `last touched ${ago(n.touched)}`,
      p.dirty && "uncommitted changes", p.ahead && `${p.ahead} unpushed`, n.live && "a chat is open",
    ].filter(Boolean).join(", ") + ".", side, "p");

    const span = now - first + 1, top = Math.max(1, ...n.wk.map(([, c]) => c));
    const spark = el("svg", { class: "ms-spark", viewBox: `0 0 ${span * 4} 26`, preserveAspectRatio: "none",
      role: "img", "aria-label": "activity per week" }, side);
    el("line", { x1: 0, x2: span * 4, y1: 25.5, y2: 25.5 }, spark);
    n.wk.filter(([w]) => w >= first).forEach(([w, c]) => {
      const h = 3 + 22 * Math.sqrt(c / top);
      el("rect", { x: (w - first) * 4 + .5, y: 25 - h, width: 3, height: h }, spark);
    });

    const acts = div("ms-acts", null, side);
    const button = (label, cls, fn) => { div(cls, label, acts, "button").onclick = fn; };
    if (p.site || p.serve || p.type === "app")
      button(p.type === "app" ? "launch" : p.serve && !p.site ? "open" : "open site", "b-go", () => inFront(n));
    button("claude", "b-claude", () => openDrawer(n.name));
    button("files", "b-files", () => act(n.name, "folder"));
    if (p.github) {
      const a = div("btn", "github", acts, "a");
      a.href = p.github;
      a.target = "_blank";
      a.rel = "noopener";
    }

    div("", n.links.length ? `connected to ${n.links.length}` : "connected to nothing yet", side, "h4");
    n.links.forEach(l => {
      const o = l.a === n ? l.b : l.a, out = l.says[n.name], back = l.says[o.name];
      const b = div("ms-link", null, side, "button");
      b.appendChild(mark(o));
      const c = div("", null, b, "span");
      div("", o.name, c, "b");
      div("", [out && `named here ${count(out.n)}`, back && `names this one ${count(back.n)}`,
               !out && !back && "kindred"].filter(Boolean).join(", "), c, "i");
      const best = [out, back].find(r => r && r.quote);
      const text = best ? best.quote : l.kin || (out || back) && `in ${(out || back).where[0]}`;
      if (text) div("", text, c, "q").title = best ? `${best.a}/${best.from}` : "";
      b.onclick = () => select(o);
      b.onpointerenter = () => o.g.classList.add("sel");
      b.onpointerleave = () => o.g.classList.toggle("sel", o === sel);
    });

    [["todos", "open to-dos"], ["ideas", "ideas"]].forEach(([kind, title]) => {
      if (!n[kind].length) return;
      div("", `${title}, ${n[kind].length}`, side, "h4");
      n[kind].slice(0, 3).forEach(i => {
        const s = i.text.replace(/\s+/g, " ");
        div("ms-note", s.length > 130 ? s.slice(0, 127).replace(/\s+\S*$/, "") + "…" : s, side);
      });
      const more = div("", n[kind].length > 3 ? `all ${n[kind].length}` : "open the list", div("ms-acts", null, side), "button");
      more.onclick = async () => { await openJot(kind); jotProject = n.name; renderNotes(); refreshProjectFilter(); };
    });
  }

  // ---- time: scrub or replay
  function buildBars() {
    const span = now - first + 1, total = Array(span).fill(0);
    nodes.forEach(n => n.wk.forEach(([w, c]) => { if (w >= Math.max(first, n.from)) total[w - first] += c; }));
    const top = Math.max(1, ...total);
    barSvg.replaceChildren();
    barSvg.setAttribute("viewBox", `0 0 ${span * 10} 38`);
    total.forEach((c, i) => {
      const h = c ? 2 + 34 * Math.sqrt(c / top) : 1;
      el("rect", { x: i * 10 + 1, y: 38 - h, width: 8, height: h }, barSvg);
    });
    el("line", { class: "knob", y1: 0, y2: 38, "vector-effect": "non-scaling-stroke" }, barSvg);
    slider.min = first;
    slider.max = now;
    buildBars.total = total;
    setWeek(null);
  }
  function setWeek(w) {
    week = w === null || w >= now ? null : w;
    const at = week === null ? now : week;
    slider.value = at;
    barSvg.querySelectorAll("rect").forEach((r, i) => r.classList.toggle("past", i <= at - first));
    const x = (at - first + .5) * 10, k = barSvg.querySelector(".knob");
    k.setAttribute("x1", x);
    k.setAttribute("x2", x);
    const alive = nodes.filter(n => n.born <= at).length;
    when.replaceChildren();
    div("", week === null ? "now" : `week of ${dayMonth(at)}`, when, "b");
    when.append(`${plural(alive, "project")}, ${plural(buildBars.total[at - first] || 0, "commit")}`);
    slider.setAttribute("aria-valuetext", when.textContent);
    key.querySelector(".then").hidden = week === null;      // files say what they say NOW
    light();
    move();
  }
  function stop() { clearInterval(playing); playing = 0; playBtn.textContent = "▶"; }
  slider.oninput = () => { stop(); setWeek(+slider.value); };
  playBtn.onclick = () => {
    if (playing) { stop(); return; }
    if (week === null) setWeek(first);
    select(null);
    playBtn.textContent = "❚❚";
    playing = setInterval(() => {
      setWeek((week === null ? now : week) + 1);
      if (week === null) stop();
    }, 300);
  };

  // ---- hands on the web: pan, zoom, pinch, and tug a project to feel its ties
  const fingers = new Map();
  let drag = null, moved = false, pinch = null;
  stage.addEventListener("pointerdown", e => {
    moved = false;
    if (mode !== "web" || !data || e.button) return;
    cancelAnimationFrame(gliding);
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const g = e.target.closest(".mn");
    if (fingers.size === 1) {
      drag = { id: e.pointerId, node: g && nodes.find(n => n.g === g), x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    } else {
      release();
      pinch = null;
    }
  });
  window.addEventListener("pointermove", e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) {
      const [[x1, y1], [x2, y2]] = [...fingers.values()];
      const d = Math.hypot(x2 - x1, y2 - y1), cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      if (pinch) {
        zoom(d / pinch.d, cx, cy);
        view.x += cx - pinch.cx;
        view.y += cy - pinch.cy;
        applyView();
      }
      pinch = { d, cx, cy };
      moved = true;
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < (coarse.matches ? 9 : 4)) return;
    moved = true;
    tip.hidden = true;
    if (drag.node) {
      const n = drag.node;
      setHover(n);
      n.ox = dx / view.k;
      n.oy = dy / view.k;
      n.links.forEach(l => {
        const o = l.a === n ? l.b : l.a, give = l.n ? Math.min(.45, .16 + .05 * Math.log2(1 + l.n)) : .1;
        o.ox = n.ox * give;
        o.oy = n.oy * give;
      });
      move();
    } else {
      stage.classList.add("panning");
      view.x = drag.vx + dx;
      view.y = drag.vy + dy;
      applyView();
    }
  });
  function release() {
    if (drag && drag.node) {
      nodes.forEach(n => { n.ox = n.oy = 0; });
      setHover(null);
      move();
    }
    drag = null;
    stage.classList.remove("panning");
  }
  const lift = e => {
    if (!fingers.delete(e.pointerId)) return;
    pinch = null;
    release();
  };
  window.addEventListener("pointerup", lift);
  window.addEventListener("pointercancel", lift);
  stage.addEventListener("click", e => {
    if (!moved && sel && !e.target.closest(".mn")) select(null);
  });
  stage.addEventListener("wheel", e => {
    if (mode !== "web") return;
    e.preventDefault();
    cancelAnimationFrame(gliding);
    zoom(Math.exp(-e.deltaY * (e.deltaMode ? .05 : .0016)), e.clientX, e.clientY);
  }, { passive: false });
  function zoom(f, cx, cy) {
    const b = stage.getBoundingClientRect(), x = cx - b.left, y = cy - b.top;
    const k = Math.max(.25, Math.min(4, view.k * f));
    view.x = x - (x - view.x) * k / view.k;
    view.y = y - (y - view.y) * k / view.k;
    view.k = k;
    applyView();
  }

  // ---- open, close, switch
  function syncChips() {
    for (const m in modeChips) {
      modeChips[m].classList.toggle("active", m === mode);
      modeChips[m].setAttribute("aria-pressed", m === mode);
      root.classList.toggle("m-" + m, m === mode);
    }
    for (const l in lensChips) {
      lensChips[l].classList.toggle("active", l === lens);
      lensChips[l].setAttribute("aria-pressed", l === lens);
    }
  }
  function setMode(m) {
    if (m === mode) return;
    stop();
    if (week !== null) setWeek(null);
    mode = m;
    localStorage.setItem("hubMap", m);
    tip.hidden = true;
    syncChips();
    layout(true);
    if (sel) reveal(sel);
  }

  function load() {
    return fetching || (fetching = fetch("/api/map").then(r => {
      if (!r.ok) throw new Error(r.status === 404 ? "the hub needs a restart to serve the map" : `the hub answered ${r.status}`);
      return r.json();
    }).finally(() => { fetching = null; }));
  }

  async function open() {
    if (opened) return;
    opened = true;
    returnFocus = document.activeElement;
    const saved = localStorage.getItem("hubMap");
    // the web wants room to spread; a phone starts with the rooms
    mode = saved in MODES ? saved : innerWidth < 700 ? "rooms" : "web";
    syncChips();
    root.hidden = false;
    document.getElementById("shelf").inert = true;
    stage.style.top = bar.offsetHeight + "px";
    if (data) layout();
    else msg.textContent = "reading every project…";
    try {
      const fresh = await load();
      const same = JSON.stringify(fresh) === JSON.stringify(data);
      if (same && nodes.length) { return; }
      const keep = sel && sel.name, again = !!data;
      data = fresh;
      build();
      msg.textContent = data.projects.length ? "" : "no projects yet";
      msg.style.display = data.projects.length ? "none" : "";
      sel = null;
      if (!opened) return;
      layout();
      // the first time, icons grow where they stand instead of flying in
      nodes.concat(rooms).forEach(o => { o.x = o.tx; o.y = o.ty; if (again) o.s = o.ts; });
      move();
      if (keep && byName[keep]) select(byName[keep]);
    } catch (e) {
      if (!data) { msg.style.display = ""; msg.textContent = `could not draw the map: ${e.message}`; }
    }
  }

  function close() {
    if (!opened) return;
    stop();
    select(null);
    find.value = query = "";
    if (data) setWeek(null);
    opened = false;
    root.hidden = true;
    tip.hidden = true;
    document.getElementById("shelf").inert = false;
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  }
  function back() { if (sel) select(null); else close(); }   // one step at a time

  document.addEventListener("keydown", e => {
    if (!opened || e.target.closest("#drawer")) return;       // the terminal's own Esc
    if (document.querySelector("#overlay:not([hidden]), #lightbox:not([hidden]), .theme-overlay:not([hidden]),"
      + " .act-overlay:not([hidden]), .sess-overlay:not([hidden]), .row-menu")) return;
    if (e.key === "Escape") {
      if (query) { find.value = query = ""; light(); } else back();
    } else if (e.key === "/" && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) {
      e.preventDefault();
      find.focus();
    }
  });

  let resized = 0;
  new ResizeObserver(() => {
    clearTimeout(resized);
    resized = setTimeout(() => layout(), 120);
  }).observe(root);
  // a theme brings its own font, and labels are measured
  new MutationObserver(() => layout()).observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });

  return { open, close, back, isOpen: () => opened, prefetch: () => { if (!data) load().catch(() => {}); } };
})();
