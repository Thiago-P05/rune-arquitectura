"""Isolated end-to-end check of the Canvas -> Arquitectura legacy import.

This is a host test, not a unit test: it launches the real Rune desktop binary in a
scratch RUNE_DIRS_ROOT under %LOCALAPPDATA%/Temp/opencode, with two REAL plugin folders
discovered from a parent --plugin-dir:

    <root>/plugins/rune-canvas        (copy of extra/rune-canvas/plugin)
    <root>/plugins/rune-arquitectura  (copy of extra/rune-arquitectura/plugin)

Only the canvas copy gets a test-only seed module that writes the legacy
Store.SessionValue("architectures", []) value for the fixture board in plugin setup
(the same key the old plugin used: "project:<absolute fixture directory>"). The
production files are never modified, no profile is installed, and the user's Rune
profile (%APPDATA%/rune-opencode) is never used: every launch gets its own
RUNE_DIRS_ROOT, TEMP and TMP under the scratch root.

Cases:
  fresh      a seeded legacy diagram appears once on the first panel render (2 nodes,
             1 edge, title "Legacy importado") and the Canvas data was only read
  reopen     close and reopen the panel: still exactly one diagram, no duplicate
  probe      an independent third plugin reads rune-canvas.legacyArchitectures after
             the import: state active, list length 1, same title (legacy intact)
  local      a non-empty local Arquitectura board is never overwritten by the import
  pending    the Canvas provider registers late: the first render is empty and the
             Changed signal imports it later WITHOUT closing/reopening the panel
  canvas     after the Arquitectura import runs, the Canvas panel still opens and a
             seeded drawing from its own "drawings" Store is still painted

Run:  python extra/rune-arquitectura/test/legacy-import-host.py
Exit 0 only if every case passed. Evidence stays in
%LOCALAPPDATA%/Temp/opencode/legacy-import-e2e (tree/screen/log/events per case).
"""
import json, os, pathlib, re, shutil, subprocess, sys, traceback
from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
EXTRA = HERE.parents[1]
CANVAS_PLUGIN = EXTRA / "rune-canvas" / "plugin"
ARCH_PLUGIN = EXTRA / "rune-arquitectura" / "plugin"
L = pathlib.Path(os.environ["LOCALAPPDATA"])
EXE = L / "Programs/OpenCode Rune/opencode-desktop.exe"
ROOT = L / "Temp/opencode/legacy-import-e2e"
PROJ = ROOT / "fixture-project"
SESSION = "ses_legacye2e"
KEY = "project:" + str(PROJ)

LEGACY = [{
    "kind": "diagram",
    "title": "Legacy importado",
    "spec": {
        "direction": "LR", "groups": [],
        "nodes": [
            {"id": "cli", "label": "Cliente legado", "kind": "client"},
            {"id": "svc", "label": "Servicio legado", "kind": "service"},
        ],
        "edges": [{"from": "cli", "to": "svc"}],
    },
}]
LOCAL = [{
    "kind": "diagram",
    "title": "Local propio",
    "spec": {"direction": "LR", "groups": [], "nodes": [{"id": "x", "label": "Solo local", "kind": "service"}], "edges": []},
}]
# One filled rectangle in the Canvas document format (values from canvas-style.shapeStyle("rect", DEFAULTS)).
DRAWING = [{"ink": "#e6a5cc", "width": 3, "opacity": 1, "fill": "#5a7d72", "fillStyle": "solid",
            "type": "rect", "p": [[60, 80], [360, 280]]}]
PAPER = (16, 12, 16)
TILE = {"client": (147, 186, 255), "service": (114, 215, 196)}
PINE = (90, 125, 114)
RESULTS = []


def fixture():
    return {
        "now": 1792659400000, "home": str(PROJ), "agents": ["build"],
        "projects": [{"id": "e2e", "canonical": str(PROJ), "vcs": "git",
                      "time": {"created": 1, "updated": 1}, "sandboxes": []}],
        "sessions": [{"id": SESSION, "projectID": "e2e", "title": "E2E legacy",
                      "directory": str(PROJ), "location": {"directory": str(PROJ)},
                      "time": {"created": 1, "updated": 1}}],
        "open": SESSION, "tabs": [SESSION], "messages": {SESSION: []},
    }


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def plugins(case, legacy=True, delay=0, local=None, probe=False, store_probe=False):
    """A fresh plugin tree per case; only the copies are patched (never the source)."""
    tree = ROOT / case / "plugins"
    for name, src in (("rune-canvas", CANVAS_PLUGIN), ("rune-arquitectura", ARCH_PLUGIN)):
        shutil.copytree(src, tree / name)
    if legacy or delay:
        sets = []
        if legacy:
            sets.append('const a=st.SessionValue("architectures",[]);'
                        'if(!Array.isArray(a.Get(k))||a.Get(k).length===0)a.Set(k,%s);' % json.dumps(LEGACY))
        body = "".join(sets)
        write(tree / "rune-canvas" / "test-seed.js",
              'module.exports=function seed(ctx){const st=ctx.GetService("Store");const k=%s;%s};' % (json.dumps(KEY), body))
        init = (tree / "rune-canvas" / "init.js").read_text(encoding="utf-8")
        init = init.replace("legacyArchitectures(ctx);", "")
        if delay:
            call = 'require("./test-seed")(ctx);task.spawn(async()=>{await task.wait(%s);legacyArchitectures(ctx);});' % delay
        else:
            call = 'require("./test-seed")(ctx);legacyArchitectures(ctx);'
        write(tree / "rune-canvas" / "init.js", init.replace("window(ctx);", "window(ctx);" + call))
    if local is not None:
        write(tree / "rune-arquitectura" / "test-seed.js",
              'module.exports=function seed(ctx){ctx.GetService("Store").SessionValue("architectures",[]).Set(%s,%s);};'
              % (json.dumps(KEY), json.dumps(local)))
        init = (tree / "rune-arquitectura" / "init.js").read_text(encoding="utf-8")
        write(tree / "rune-arquitectura" / "init.js",
              init.replace("architecture(ctx);", 'require("./test-seed")(ctx);architecture(ctx);'))
    if store_probe:
        write(tree / "rune-arquitectura" / "store-probe.js", r'''const ui = require("@opencode/ui");
const KEY = %s;
module.exports = function storeProbe(ctx) {
  ctx.AddPanel({id: "store", title: "Store probe", launcher: true, width: 900, render: () => {
    let raw = null; try { raw = ctx.GetService("Store").SessionValue("architectures", []).Get(KEY); } catch (e) { raw = "error:" + e; }
    return ui.col({pad: 12}, [ui.text("STORE-PROBE " + JSON.stringify(raw), {key: "store-probe"})]);
  }});
};''' % json.dumps(KEY))
        init = (tree / "rune-arquitectura" / "init.js").read_text(encoding="utf-8")
        write(tree / "rune-arquitectura" / "init.js", init.replace("architecture(ctx);", 'architecture(ctx);require("./store-probe")(ctx);'))
    if probe:
        p = tree / "legacy-probe"
        write(p / "plugin.toml",
              'id = "legacy-probe"\nname = "Legacy probe"\nversion = "0.1.0"\ncontract = "1.14"\nentry = "init.js"\n'
              'description = "Test-only reader of the legacy contract."\n')
        write(p / "init.js", r'''const plugin = require("@opencode/plugin"), ui = require("@opencode/ui");
const KEY = %s;
module.exports = plugin.defineWindow(ctx => {
  ctx.AddPanel({id: "main", title: "Legacy probe", launcher: true, width: 640, render: () => {
    let text = "no-contracts";
    try {
      const c = ctx.GetService("Contracts");
      const l = c && c.Use && c.Use("rune-canvas.legacyArchitectures");
      if (l) {
        let st = "?"; try { st = l.State(); } catch (_) {}
        let obj = null; try { obj = l.Get && l.Get(); } catch (_) {}
        let list = null; try { list = obj && obj.get && obj.get(KEY); } catch (_) {}
        text = JSON.stringify({state: st, ok: Array.isArray(list),
          len: Array.isArray(list) ? list.length : -1,
          title: Array.isArray(list) && list[0] ? list[0].title : null});
      }
    } catch (e) { text = "error:" + e; }
    return ui.col({pad: 12}, [ui.text("LEGACY-PROBE " + text, {key: "legacy-probe"})]);
  }});
});''' % json.dumps(KEY))
    return tree


def opener(width=950):
    return [dict(t=.25, type="tap", key="side-toggle"),
            dict(t=.7, type="tap", key="side-launch-rune-arquitectura-architecture"),
            dict(t=.96, type="down", x=612, y=430),
            dict(t=1.1, type="move", x=612 + 876 - width, y=430),
            dict(t=1.23, type="up", x=612 + 876 - width, y=430)]


def run(case, tree, events, at):
    out = ROOT / case / "out"
    out.mkdir(parents=True, exist_ok=True)
    write(out / "events.json", json.dumps({"events": events}))
    args = [str(EXE), "--harness-writes", "--fixture", str(ROOT / "fixture.json"), "--scene", "session",
            "--plugin-dir", str(tree), "--plugin-index", "--size", "1500x860", "--scale", "1",
            "--realtime", "--script", str(out / "events.json"), "--at", str(at),
            "--snap", str(out / "screen.png"), "--tree", str(out / "tree.json")]
    env = dict(os.environ, RUNE_DIRS_ROOT=str(out / "profile"), TEMP=str(out), TMP=str(out))
    with (out / "log.txt").open("wb") as log:
        p = subprocess.run(args, env=env, cwd=out, stdout=log, stderr=log, timeout=60)
    tree_path = out / "tree.json"
    if p.returncode != 0 or not tree_path.exists():
        raise RuntimeError("%s: exit %s, tree=%s; see %s" % (case, p.returncode, tree_path.exists(), out / "log.txt"))
    els = json.loads(tree_path.read_text(encoding="utf-8"))["elements"]
    r = dict(keys={e.get("key"): e for e in els if e.get("key")},
             texts=[e.get("text") for e in els if isinstance(e.get("text"), str)],
             log=(out / "log.txt").read_text(encoding="utf-8", errors="replace"),
             out=out, screen=Image.open(out / "screen.png").convert("RGB"))
    assert "script:" not in r["log"], r["log"][-500:]
    assert "task-error" not in r["log"] and "plugin index: error" not in r["log"], r["log"][-500:]
    return r


def tiles(r):
    """Top-left of the 4x4 service/client tile inside the board, as the other hosts do."""
    bx, by, bw, bh = r["keys"]["arch-board"]["rect"]
    found = {}
    for name, color in TILE.items():
        for y in range(int(by + 4), int(by + bh - 80)):
            for x in range(int(bx + 4), int(bx + bw - 4)):
                if r["screen"].getpixel((x, y)) == color and \
                        all(r["screen"].getpixel((x + i, y + j)) == color for i in range(4) for j in range(4)):
                    found[name] = (x, y)
                    break
            if name in found:
                break
    return found


def edge_ink(r, found):
    """Most ink pixels on one row between the two node tiles: the routed edge."""
    left, right = sorted([found["client"][0], found["service"][0]])
    x0, x1 = left + 230, right - 40
    y0 = found["client"][1] - 10
    best = 0
    for y in range(y0, y0 + 140):
        n = 0
        for x in range(x0, x1):
            p = r["screen"].getpixel((x, y))
            if sum(abs(p[c] - PAPER[c]) for c in range(3)) > 60:
                n += 1
        best = max(best, n)
    return best


def check_import(r, title="Legacy importado", nodes=2, edges=1):
    texts = [t for t in r["texts"] if t]
    checks = []
    assert "arch-board" in r["keys"], sorted(r["keys"])[:40]
    assert "panel-rune-arquitectura:architecture" in r["keys"], "the Arquitectura panel is not mounted"
    checks.append("panel visible")
    n = texts.count(title)
    assert n == 1, (title, n, texts)
    checks.append("title once: %s" % title)
    pat = re.compile(r"\b%d nodos\b.*\b%d conexiones\b" % (nodes, edges))
    assert any(pat.search(t) for t in texts), texts
    checks.append("counter: %d nodos / %d conexiones" % (nodes, edges))
    assert not any(re.fullmatch(r"\d+/\d+", t) for t in texts), [t for t in texts if "/" in t]
    checks.append("no second diagram / no pager")
    found = tiles(r)
    assert set(found) == {"client", "service"}, (found, texts)
    checks.append("node tiles: client %s service %s" % (found["client"], found["service"]))
    ink = edge_ink(r, found)
    assert ink >= 40, ("edge ink", ink)
    checks.append("edge ink pixels on one row: %d" % ink)
    return checks


def case_fresh():
    r = run("fresh", plugins("fresh"), opener(), 3.2)
    return check_import(r) + ["first render with the contract already active (no reopen)"]


def case_reopen():
    ev = opener() + [dict(t=3.2, type="tap", key="side-tab-close-rune-arquitectura-architecture"),
                     dict(t=3.5, type="tap", key="side-toggle"),
                     dict(t=3.8, type="tap", key="side-launch-rune-arquitectura-architecture")]
    r = run("reopen", plugins("reopen"), ev, 5.6)
    return check_import(r) + ["closed and reopened: still one diagram"]


def case_probe():
    ev = opener() + [dict(t=3.2, type="tap", key="side-tab-close-rune-arquitectura-architecture"),
                     dict(t=3.5, type="tap", key="side-toggle"),
                     dict(t=3.8, type="tap", key="side-launch-legacy-probe-main")]
    r = run("probe", plugins("probe", probe=True), ev, 5.4)
    lines = [t for t in r["texts"] if t and t.startswith("LEGACY-PROBE ")]
    assert len(lines) == 1, lines
    data = json.loads(lines[0][len("LEGACY-PROBE "):])
    assert data["state"] == "active", data
    assert data["ok"] is True and data["len"] == 1 and data["title"] == "Legacy importado", data
    return ["probe after import: %s" % json.dumps(data, sort_keys=True),
            "legacy Store still holds exactly the seeded list"]


def case_local():
    r = run("local", plugins("local", local=LOCAL), opener(), 3.2)
    texts = [t for t in r["texts"] if t]
    assert "arch-board" in r["keys"]
    assert texts.count("Local propio") == 1, texts
    assert "Legacy importado" not in texts, texts
    assert any(re.search(r"\b1 nodos\b.*\b0 conexiones\b", t) for t in texts), texts
    found = tiles(r)
    assert "service" in found and "client" not in found, found
    return ["local board kept: 'Local propio' 1 nodos / 0 conexiones",
            "legacy 'Legacy importado' was not imported (no overwrite)"]


def case_pending():
    tree = plugins("pending", delay=3.0)
    early = run("pending-early", tree, opener(), 2.2)
    texts = [t for t in early["texts"] if t]
    assert "panel-rune-arquitectura:architecture" in early["keys"], sorted(early["keys"])[:40]
    assert "Legacy importado" not in texts, texts
    assert any("primer nodo" in t for t in texts), texts
    assert "arch-board" not in early["keys"], "the empty board must not have a diagram yet"
    late = run("pending-late", tree, opener(), 6.2)
    return (["provider pending at 2.2s: panel open, empty board (no manual action)"] +
            check_import(late) +
            ["provider registered at 3.0s: Changed imported without closing/reopening"])


def case_canvas():
    ev = opener() + [dict(t=3.2, type="tap", key="side-tab-close-rune-arquitectura-architecture"),
                     dict(t=3.5, type="tap", key="side-toggle"),
                     dict(t=3.8, type="tap", key="side-launch-rune-canvas-main")]
    r = run("canvas", plugins_canvas(), ev, 5.6)
    keys = r["keys"]
    assert "paper" in keys and "tool-pen" in keys, sorted(keys)[:50]
    px, py, pw, ph = map(int, keys["paper"]["rect"])
    n = 0
    for y in range(py, py + ph):
        for x in range(px, px + pw):
            if r["screen"].getpixel((x, y)) == PINE:
                n += 1
    assert n > 50000, ("seeded Canvas rectangle not painted", n)
    assert "arch-board" not in keys, "the Canvas tab should be the visible one"
    return ["Canvas panel opens after the import: paper + toolbar present",
            "seeded drawings rect still painted: %d pine pixels" % n]


def plugins_canvas():
    tree = plugins("canvas", legacy=True)
    # add the Canvas drawing to the same test-only seed
    seed = tree / "rune-canvas" / "test-seed.js"
    src = seed.read_text(encoding="utf-8")
    src = src.replace('const st=ctx.GetService("Store");const k=',
                      'const st=ctx.GetService("Store");const g=st.SessionValue("drawings",[]);const k=')
    src = src.replace('a.Set(k,%s);' % json.dumps(LEGACY),
                      'a.Set(k,%s);if(!Array.isArray(g.Get(k))||g.Get(k).length===0)g.Set(k,%s);'
                      % (json.dumps(LEGACY), json.dumps(DRAWING)))
    seed.write_text(src, encoding="utf-8")
    return tree


def case_store():
    ev = opener() + [dict(t=3.0, type="tap", key="side-tab-close-rune-arquitectura-architecture"),
                     dict(t=3.3, type="tap", key="side-toggle"),
                     dict(t=3.6, type="tap", key="side-launch-rune-arquitectura-architecture"),
                     dict(t=5.0, type="tap", key="side-tab-close-rune-arquitectura-architecture"),
                     dict(t=5.3, type="tap", key="side-toggle"),
                     dict(t=5.6, type="tap", key="side-launch-rune-arquitectura-store")]
    r = run("store-value", plugins("store-value", store_probe=True), ev, 7.2)
    lines = [t for t in r["texts"] if t and t.startswith("STORE-PROBE ")]
    assert len(lines) == 1, lines
    raw = json.loads(lines[0][len("STORE-PROBE "):])
    assert isinstance(raw, list) and len(raw) == 1, raw
    assert raw == LEGACY, raw
    assert "arch-board" not in r["keys"], "the store probe tab should be visible"
    return ["local Store after close/reopen: exactly the imported legacy list",
            "key project:<fixture> has 1 entry, 2 nodes, 1 edge (raw equality)"]


CASES = [("fresh", case_fresh), ("reopen", case_reopen), ("probe", case_probe), ("store-value", case_store),
         ("local", case_local), ("pending", case_pending), ("canvas", case_canvas)]


def main():
    if not EXE.exists():
        sys.exit("OpenCode Rune not found at %s: nothing was launched" % EXE)
    if ROOT.exists():
        shutil.rmtree(ROOT)
    PROJ.mkdir(parents=True)
    write(ROOT / "fixture.json", json.dumps(fixture()))
    print("scratch root:", ROOT, flush=True)
    for name, fn in CASES:
        try:
            checks = fn()
            RESULTS.append({"case": name, "pass": True, "checks": checks})
            print("PASS %-8s %s" % (name, " | ".join(checks)), flush=True)
        except Exception as e:
            RESULTS.append({"case": name, "pass": False, "error": "%s: %s" % (type(e).__name__, e),
                            "trace": traceback.format_exc()})
            print("FAIL %-8s %s" % (name, e), flush=True)
    write(ROOT / "SUMMARY.json", json.dumps({"overall": "PASS" if all(r["pass"] for r in RESULTS) else "FAIL",
                                              "cases": RESULTS, "legacy": LEGACY, "key": KEY}, indent=2))
    print("SUMMARY", ROOT / "SUMMARY.json", flush=True)
    sys.exit(0 if all(r["pass"] for r in RESULTS) else 1)


if __name__ == "__main__":
    main()
