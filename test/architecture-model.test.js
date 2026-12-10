// Tests for the Rune architecture plugin: wire parser (architecture-model.js)
// and the ported Gentle Shell layout (architecture-layout.js).
//
// Run: node --test test/architecture-model.test.js
// Fixtures: test/architecture-example.json is this plugin's own 27-node,
// 36-edge example; the other specs below are structural cases adapted from
// layout.rs's own #[cfg(test)] fixtures (chain_with_groups, cyclic, platform,
// labelled), not third-party data.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const model = require("../plugin/architecture-model.js");
const layout = require("../plugin/architecture-layout.js");
const I = layout.__internals;

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, "architecture-example.json"), "utf8"));

// --------------------------------------------------------------- fixtures --

const diagram = (spec) => model.create(spec);

function chainWithGroups(direction) {
  return diagram({
    direction,
    groups: [{ id: "front" }, { id: "back" }, { id: "data" }],
    nodes: [
      { id: "web", group: "front" },
      { id: "mobile", group: "front" },
      { id: "api", group: "back" },
      { id: "worker", group: "back" },
      { id: "auth", group: "back" },
      { id: "db", group: "data" },
      { id: "cache", group: "data" },
      { id: "mail" },
      { id: "logs" },
    ],
    edges: [
      { from: "web", to: "api" },
      { from: "mobile", to: "api" },
      { from: "api", to: "auth" },
      { from: "api", to: "db" },
      { from: "api", to: "cache" },
      { from: "worker", to: "db" },
      { from: "worker", to: "mail" },
      { from: "api", to: "logs" },
      { from: "db", to: "worker" },
    ],
  });
}

function cyclic() {
  return diagram({
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }, { id: "e" }],
    edges: [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "c", to: "a" },
      { from: "c", to: "d" },
      { from: "d", to: "d" },
      { from: "d", to: "b" },
      { from: "a", to: "e" },
      { from: "e", to: "e" },
    ],
  });
}

function platform(direction) {
  return diagram({
    direction,
    groups: [{ id: "ui" }, { id: "data" }, { id: "ops" }, { id: "core" }],
    nodes: [
      { id: "user" }, { id: "admin" }, { id: "email" },
      { id: "web", group: "ui" }, { id: "app", group: "ui" }, { id: "console", group: "ui" },
      { id: "pg", group: "data" }, { id: "redis", group: "data" }, { id: "index", group: "data" }, { id: "s3", group: "data" },
      { id: "metrics", group: "ops" }, { id: "alerts", group: "ops" },
      { id: "gateway", group: "core" }, { id: "orders", group: "core" }, { id: "billing", group: "core" }, { id: "search", group: "core" },
    ],
    edges: [
      { from: "user", to: "web" }, { from: "user", to: "app" }, { from: "admin", to: "console" },
      { from: "web", to: "gateway" }, { from: "app", to: "gateway" }, { from: "console", to: "gateway" },
      { from: "gateway", to: "orders" }, { from: "gateway", to: "billing" }, { from: "gateway", to: "search" },
      { from: "orders", to: "pg" }, { from: "billing", to: "pg" }, { from: "orders", to: "redis" },
      { from: "search", to: "index" }, { from: "billing", to: "email" }, { from: "user", to: "search" },
      { from: "app", to: "s3" }, { from: "web", to: "metrics" }, { from: "gateway", to: "metrics" },
      { from: "pg", to: "metrics" }, { from: "metrics", to: "alerts" }, { from: "alerts", to: "admin" },
      { from: "console", to: "pg" },
    ],
  });
}

function labelled(direction) {
  return diagram({
    direction,
    nodes: [{ id: "work" }, { id: "blocked" }, { id: "review" }, { id: "done" }],
    edges: [
      { from: "work", to: "blocked", label: "asks" },
      { from: "blocked", to: "work", label: "you answer" },
      { from: "work", to: "review", label: "edits ready [review on]" },
      { from: "review", to: "work", label: "changes requested" },
      { from: "review", to: "done", label: "approved" },
      { from: "work", to: "done", label: "finishes", style: "async" },
      { from: "done", to: "review" },
    ],
  });
}

const shapes = () => [
  chainWithGroups("LR"),
  chainWithGroups("TB"),
  cyclic(),
  platform("LR"),
  platform("TB"),
  model.create(FIXTURE),
];

function endsOf(d) {
  const index = new Map(d.nodes.map((n, i) => [n.id, i]));
  return d.edges.map((e) =>
    index.has(e.from) && index.has(e.to) ? [index.get(e.from), index.get(e.to)] : null);
}

const onBorder = (r, p) => {
  const EPS = 0.01;
  return r.x - EPS <= p.x && p.x <= r.x + r.w + EPS
    && r.y - EPS <= p.y && p.y <= r.y + r.h + EPS
    && [p.x - r.x, r.x + r.w - p.x, p.y - r.y, r.y + r.h - p.y].some((d) => Math.abs(d) < EPS);
};

const intersects = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function labelDistance(path, p) {
  let best = Infinity;
  for (const s of path.segments) {
    if (!I.isStraight(s)) continue;
    best = Math.min(best, I.segmentDistance(p, s.from, s.to));
  }
  return best;
}

// ----------------------------------------------------------------- parser --

test("envelope: real gentle_ui kind + spec, bare spec, and title", () => {
  const viaEnvelope = model.create(FIXTURE);
  assert.equal(viaEnvelope.nodes.length, 27);
  assert.equal(viaEnvelope.edges.length, 36);
  assert.equal(viaEnvelope.groups.length, 5);
  assert.equal(viaEnvelope.direction, "LR");
  assert.equal(viaEnvelope.title, FIXTURE.title);

  const checked = model.validate(FIXTURE);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.doc, viaEnvelope);

  const viaSpec = model.create(FIXTURE.spec);
  assert.equal(viaSpec.title, "");
  assert.deepEqual(model.create(viaSpec), viaSpec);

  const viaAlias = model.create({ type: "diagram", spec: FIXTURE.spec });
  assert.equal(viaAlias.nodes.length, 27);

  assert.throws(() => model.create({ kind: "table", spec: {} }), /not the diagram kind/);
  assert.throws(() => model.create({ kind: "diagram" }), /needs a "spec"/);
  assert.throws(() => model.create({ kind: "diagram", spec: [] }), /"spec" must be a JSON object/);
  assert.throws(() => model.create([]), /spec must be a JSON object/);
  assert.throws(() => model.create(null), /spec must be a JSON object/);
});

test("envelope bookkeeping fields are ignored; title is bounded", () => {
  const doc = model.create({
    id: "ui-7",
    version: 3,
    action: "show",
    closed: false,
    kind: "diagram",
    title: "x".repeat(400),
    spec: { nodes: [{ id: "a" }] },
  });
  assert.equal(doc.nodes.length, 1);
  assert.equal(Array.from(doc.title).length, model.MAX_TITLE);
  assert.ok(doc.title.endsWith("\u2026"));
  assert.equal(doc.id, undefined);
  assert.equal(doc.version, undefined);
});

test("rejects non-objects and bad nodes", () => {
  const errors = (payload) => {
    const result = model.validate(payload);
    assert.equal(result.ok, false);
    return result.errors;
  };
  assert.equal(errors([]).length, 1);
  assert.deepEqual(errors({ nodes: "a" }), ['"nodes" must be an array']);
  assert.deepEqual(errors({ nodes: [{ label: "x" }] }), ["node #1 has no id"]);
  assert.equal(model.create({ nodes: [] }).nodes.length, 0);
});

test("reports duplicates, missing endpoints and unknown groups", () => {
  const result = model.validate({
    groups: [{ id: "g" }, { id: "g" }],
    nodes: [{ id: "api", group: "core" }, { id: "api" }],
    edges: [
      { from: "api", to: "db" },
      { id: "e", from: "api", to: "api" },
      { id: "e", from: "api", to: "api" },
    ],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, [
    'duplicate group id "g"',
    'node "api": group "core" is not in groups',
    'duplicate node id "api"',
    'edge "api->db": node "db" does not exist',
    'duplicate edge id "e"',
  ]);
});

test("edges and groups of the wrong type are ignored, nodes are not", () => {
  const d = model.create({ nodes: [{ id: "a" }], edges: "nope", groups: {} });
  assert.deepEqual(d.edges, []);
  assert.deepEqual(d.groups, []);
  assert.equal(model.create({ nodes: null, edges: null, groups: null }).nodes.length, 0);
});

test("enforces limits and caps the error count", () => {
  const nodes = Array.from({ length: 250 }, (_, i) => ({ id: "n" + i }));
  assert.deepEqual(model.validate({ nodes }).errors, ["too many nodes (250, at most 200)"]);
  const edges = Array.from({ length: 30 }, (_, i) => ({ from: "a", to: i }));
  assert.equal(model.validate({ nodes: [{ id: "a" }], edges }).errors.length, model.MAX_ERRORS);
  const groups = Array.from({ length: 60 }, (_, i) => ({ id: "g" + i }));
  assert.deepEqual(model.validate({ groups }).errors, ["too many groups (60, at most 50)"]);
});

test("normalizes leniently like diagram.rs", () => {
  const long = "x".repeat(100);
  const d = model.create({
    direction: "tb",
    nodes: [
      { id: 1, label: "  ", kind: "spaceship", status: "meh", x: 10 },
      { id: "b", label: long, kind: "Database", x: 1.4, y: 2.6 },
    ],
    edges: [
      { from: 1, to: "b", style: "weird" },
      { from: "1", to: "b", label: "" },
      { id: "1->b#3", from: "b", to: "1", style: "async" },
      { from: "1", to: "b" },
    ],
  });
  assert.equal(d.direction, "TB");
  const a = d.nodes[0];
  assert.deepEqual([a.id, a.label, a.kind, a.status, a.x, a.y], ["1", "1", "service", undefined, undefined, undefined]);
  const b = d.nodes[1];
  assert.equal(b.kind, "database");
  assert.equal(Array.from(b.label).length, model.MAX_LABEL);
  assert.ok(b.label.endsWith("\u2026"));
  assert.deepEqual(d.edges.map((e) => e.id), ["1->b", "1->b#2", "1->b#3", "1->b#4"]);
  assert.equal(d.edges[0].style, "sync");
  assert.equal(d.edges[1].label, undefined);
  assert.equal(d.edges[2].style, "async");
});

test("keeps ids unique, bounded, and refs opaque without touching the disk", () => {
  const d = model.create({
    nodes: [
      { id: "api", ref: { path: "../outside.rs", line: 12 } },
      { id: "x".repeat(100), ref: "src/app.rs:9" },
    ],
  });
  assert.equal(Array.from(d.nodes[1].id).length, model.MAX_ID);
  assert.deepEqual(d.nodes[0].ref, { path: "../outside.rs", line: 12 });
  assert.deepEqual(d.nodes[1].ref, { path: "src/app.rs:9" });
  assert.deepEqual(model.create(d), d);
});

test("metadata is bounded and unknown root fields are ignored", () => {
  const d = model.create({
    nodes: [{ id: "a", color: "teal", icon: "database", description: "d", tech: "Node", extra: 1 }],
    edges: [{ from: "a", to: "a", color: "red" }],
    unknown: true,
  });
  assert.deepEqual(d.nodes[0], {
    id: "a",
    label: "a",
    kind: "service",
    description: "d",
    tech: "Node",
    color: "teal",
    icon: "database",
  });
  assert.equal(d.edges[0].color, "red");
  assert.equal(d.nodes[0].extra, undefined);
});

test("move and rename are immutable and validated", () => {
  const d = chainWithGroups("LR");
  const before = JSON.parse(JSON.stringify(d));
  const moved = model.move(d, "api", -500, 900);
  assert.deepEqual(d, before);
  assert.deepEqual([moved.nodes[2].x, moved.nodes[2].y], [-500, 900]);
  assert.notEqual(moved.nodes, d.nodes);

  assert.throws(() => model.move(d, "nope", 1, 2), /no node/);
  assert.throws(() => model.move(d, "api", NaN, 2), /finite/);
  assert.throws(() => model.move(d, "api", 1, Infinity), /finite/);

  const renamed = model.rename(d, "api", "  Gateway  ");
  assert.equal(renamed.nodes[2].label, "Gateway");
  assert.equal(d.nodes[2].label, "api");
  const long = model.rename(d, "api", "y".repeat(100));
  assert.equal(Array.from(long.nodes[2].label).length, model.MAX_LABEL);
  assert.throws(() => model.rename(d, "api", "   "), /non-empty/);
  assert.throws(() => model.rename(d, "nope", "x"), /no node or group/);
  assert.equal(model.rename(d, "front", "Front end").groups[0].label, "Front end");
});

test("schema documents the payload, doc and geometry", () => {
  const s = model.schema();
  assert.equal(s.limits.MAX_NODES, 200);
  assert.deepEqual(s.wire.spec.direction, '"LR" | "TB" (case-insensitive), default LR');
  assert.deepEqual(s.api.create, "(payload) => doc");
  assert.ok(s.geometry.edges.includes("labelAt"));
});

// ----------------------------------------------------------------- layout --

test("nodes never overlap", () => {
  for (const d of shapes()) {
    const g = layout.geometry(d);
    for (let i = 0; i < g.nodes.length; i += 1) {
      for (let j = i + 1; j < g.nodes.length; j += 1) {
        assert.equal(intersects(g.nodes[i], g.nodes[j]), false, i + " overlaps " + j);
      }
    }
  }
});

test("forward edges go to higher ranks", () => {
  for (const d of shapes()) {
    const l = I.diagramLayout(d);
    const ends = endsOf(d);
    const back = I.backEdges(d.nodes.length, ends);
    ends.forEach((e, i) => {
      const [a, b] = e;
      if (a !== b && !back[i]) assert.ok(l.ranks[b] > l.ranks[a]);
    });
  }
});

test("groups contain members, never overlap, and ungrouped go first", () => {
  for (const d of shapes()) {
    const l = I.diagramLayout(d);
    const byId = new Map(d.groups.map((gr, i) => [gr.id, l.groups[i]]));
    d.nodes.forEach((node, i) => {
      if (!node.group) return;
      const box = byId.get(node.group);
      assert.ok(box);
      assert.ok(box.x <= l.nodes[i].x && box.y + layout.GROUP_HEADER <= l.nodes[i].y);
      assert.ok(box.x + box.w >= l.nodes[i].x + l.nodes[i].w);
      assert.ok(box.y + box.h >= l.nodes[i].y + l.nodes[i].h);
    });
    const boxes = l.groups.filter(Boolean);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) assert.equal(intersects(boxes[i], boxes[j]), false);
      d.nodes.forEach((node, k) => {
        if (!node.group) assert.equal(intersects(boxes[i], l.nodes[k]), false);
      });
    }
  }
  for (const [direction, lr] of [["LR", true], ["TB", false]]) {
    const d = chainWithGroups(direction);
    const l = I.diagramLayout(d);
    const cross = (r) => (lr ? [r.y, r.y + r.h] : [r.x, r.x + r.w]);
    const firstGroup = Math.min(...l.groups.filter(Boolean).map((gr) => cross(gr)[0]));
    d.nodes.forEach((node, i) => {
      if (!node.group) assert.ok(cross(l.nodes[i])[1] <= firstGroup);
    });
  }
});

test("empty diagram has an empty, finite layout", () => {
  const g = layout.geometry(model.create({ nodes: [] }));
  assert.deepEqual(g.nodes, []);
  assert.deepEqual(g.edges, []);
  assert.deepEqual(g.groups, []);
  assert.deepEqual(g.bounds, { x: 0, y: 0, w: 0, h: 0 });
});

test("edge endpoints lie on box borders (arrows kept on reversed back edges)", () => {
  for (const d of shapes()) {
    const l = I.diagramLayout(d);
    d.edges.forEach((edge, i) => {
      const a = l.nodes[d.nodes.findIndex((n) => n.id === edge.from)];
      const b = l.nodes[d.nodes.findIndex((n) => n.id === edge.to)];
      assert.ok(onBorder(a, l.edges[i].segments[0].from), edge.id + " start");
      assert.ok(onBorder(b, l.edges[i].segments[l.edges[i].segments.length - 1].to), edge.id + " end");
    });
  }
  const d = cyclic();
  const l = I.diagramLayout(d);
  const backEdge = d.edges.findIndex((e) => e.from === "c" && e.to === "a");
  assert.equal(I.backEdges(d.nodes.length, endsOf(d))[backEdge], true);
  const cIndex = d.nodes.findIndex((n) => n.id === "c");
  const aIndex = d.nodes.findIndex((n) => n.id === "a");
  assert.ok(onBorder(l.nodes[cIndex], l.edges[backEdge].segments[0].from));
  assert.ok(onBorder(l.nodes[aIndex], l.edges[backEdge].segments.at(-1).to));
});

test("arrow direction points into the target after back-edge reversal", () => {
  const d = diagram({ nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }] });
  const g = layout.geometry(d);
  assert.deepEqual(g.edges[0].endDirection.map((v) => Math.round(v)), [1, 0]);
  const cyc = cyclic();
  const back = cyc.edges.findIndex((e) => e.from === "c" && e.to === "a");
  const cg = layout.geometry(cyc);
  const [dx, dy] = cg.edges[back].endDirection;
  assert.ok(Math.hypot(dx, dy) > 0.99);
  // The arrow must point toward a's box, not away from it.
  const a = cg.nodes[cg.nodes.findIndex((n) => n.id === "a")];
  const end = cg.edges[back].points[cg.edges[back].points.length - 1];
  const aCenter = [a.x + a.w / 2, a.y + a.h / 2];
  assert.ok((aCenter[0] - end[0]) * dx + (aCenter[1] - end[1]) * dy > 0);
});

test("labels sit on their edges, clear of nodes and each other; gaps widen in LR", () => {
  for (const [direction, lr] of [["LR", true], ["TB", false]]) {
    const d = labelled(direction);
    const l = I.diagramLayout(d);
    const boxes = [];
    d.edges.forEach((edge, i) => {
      if (!edge.label) {
        assert.equal(l.labels[i], null);
        return;
      }
      const p = l.labels[i];
      assert.ok(p, edge.label);
      assert.ok(labelDistance(l.edges[i], p) < 0.01, direction + " " + edge.label);
      const [w, h] = I.labelSize(edge.label, edge.style !== "sync");
      const box = I.labelBox(p, w, h);
      for (const node of l.nodes) assert.equal(intersects(node, box), false, edge.label + " on a node");
      boxes.push([edge.label, box]);
    });
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        assert.equal(intersects(boxes[i][1], boxes[j][1]), false, boxes[i][0] + " overlaps " + boxes[j][0]);
      }
    }
    const [work, blocked] = [l.nodes[0], l.nodes[1]];
    const gap = lr ? blocked.x - (work.x + work.w) : blocked.y - (work.y + work.h);
    const widest = I.labelSize("edits ready [review on]", false)[0];
    if (lr) assert.ok(gap > widest, String(gap));
    else assert.equal(gap, layout.RANK_GAP);
  }
});

test("edges leaving one side take their own ports", () => {
  const d = labelled("LR");
  const l = I.diagramLayout(d);
  const work = l.nodes[0];
  const starts = d.edges
    .map((e, i) => (e.from === "work" ? l.edges[i].segments[0].from.y : null))
    .filter((y) => y !== null);
  assert.equal(starts.length, 3);
  for (let i = 0; i < starts.length; i += 1) {
    assert.ok(starts[i] > work.y && starts[i] < work.y + work.h);
    for (let j = i + 1; j < starts.length; j += 1) assert.ok(Math.abs(starts[i] - starts[j]) > 1);
  }
});

test("channels order jogs to avoid crossings (exact upstream values)", () => {
  assert.deepEqual(I.channels([[0, 0, 100], [1, 50, 150]], 0, 30), [[1, 10], [0, 20]]);
  assert.deepEqual(I.channels([[0, 150, 50], [1, 100, 0]], 0, 30), [[1, 10], [0, 20]]);
});

test("self-loops leave and return on the free side, above/right of the card", () => {
  for (const [direction, lr] of [["LR", true], ["TB", false]]) {
    const d = diagram({ direction, nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "a" }, { from: "a", to: "b" }] });
    const g = layout.geometry(d);
    const node = g.nodes[0];
    const loop = g.edges[0];
    assert.ok(loop.points.length >= 4);
    const start = loop.points[0];
    const end = loop.points[loop.points.length - 1];
    if (lr) {
      assert.equal(start[1], node.y);
      assert.equal(end[1], node.y);
      assert.ok(loop.points.every((p) => p[1] <= node.y + 0.001));
      assert.ok(loop.points.some((p) => p[1] < node.y));
    } else {
      assert.equal(start[0], node.x + node.w);
      assert.equal(end[0], node.x + node.w);
      assert.ok(loop.points.every((p) => p[0] >= node.x + node.w - 0.001));
      assert.ok(loop.points.some((p) => p[0] > node.x + node.w));
    }
  }
});

test("pinning one node keeps every other node where it was", () => {
  const d = chainWithGroups("LR");
  const before = layout.geometry(d);
  const pinned = model.move(d, "api", -500, 900);
  const after = layout.geometry(pinned);
  const apiIndex = pinned.nodes.findIndex((n) => n.id === "api");
  assert.deepEqual([after.nodes[apiIndex].x, after.nodes[apiIndex].y], [-500, 900]);
  assert.equal(after.nodes[apiIndex].w, layout.NODE_W);
  assert.equal(after.nodes[apiIndex].h, layout.NODE_H);
  pinned.nodes.forEach((node, i) => {
    if (i === apiIndex) return;
    assert.deepEqual([after.nodes[i].x, after.nodes[i].y], [before.nodes[i].x, before.nodes[i].y]);
  });
  const back = after.groups.find((gr) => gr.id === "back");
  assert.ok(back.x <= -500 && back.y <= 900 && back.x + back.w >= -500 + layout.NODE_W && back.y + back.h >= 900 + layout.NODE_H);
  assert.ok(after.bounds.x <= -500 && after.bounds.y <= 900 && after.bounds.x + after.bounds.w >= -500 + layout.NODE_W);
});

test("groups without members stay in the doc but get no box", () => {
  const d = model.create({
    groups: [{ id: "empty", label: "Empty" }, { id: "used" }],
    nodes: [{ id: "a", group: "used" }],
  });
  const g = layout.geometry(d);
  assert.deepEqual(d.groups.map((gr) => gr.id), ["empty", "used"]);
  assert.deepEqual(g.groups.map((gr) => gr.id), ["used"]);
});

test("the dense fixture keeps its labels clear of nodes and of each other", () => {
  const d = model.create(FIXTURE);
  const g = layout.geometry(d);
  const boxes = [];
  d.edges.forEach((edge, i) => {
    if (!edge.label) return;
    const p = g.edges[i].labelAt;
    assert.ok(p, edge.id);
    const [w, h] = I.labelSize(edge.label, edge.style !== "sync");
    const box = I.labelBox({ x: p[0], y: p[1] }, w, h);
    for (const node of g.nodes) assert.equal(intersects(node, box), false, edge.id + " on " + node.id);
    boxes.push([edge.id, box]);
  });
  assert.equal(boxes.length, 34);
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      assert.equal(intersects(boxes[i][1], boxes[j][1]), false, boxes[i][0] + " overlaps " + boxes[j][0]);
    }
  }
});

test("the dense fixture (27 nodes / 36 edges) lays out completely and deterministically", () => {
  const d = model.create(FIXTURE);
  assert.equal(d.nodes.length, 27);
  assert.equal(d.edges.length, 36);
  const g = layout.geometry(d);
  assert.equal(g.nodes.length, 27);
  assert.equal(g.edges.length, 36);
  assert.equal(g.groups.length, 5);
  assert.ok(Number.isFinite(g.bounds.x) && Number.isFinite(g.bounds.y));
  assert.ok(g.bounds.w > 0 && g.bounds.h > 0);
  g.edges.forEach((edge, i) => {
    assert.ok(edge.points.length >= 2, edge.id);
    assert.ok(edge.segments.length >= 1, edge.id);
    assert.equal(typeof edge.path, "string");
    if (d.edges[i].label) {
      assert.ok(edge.labelAt, edge.id);
    } else {
      assert.equal(edge.labelAt, null);
    }
  });
  for (let i = 0; i < g.nodes.length; i += 1) {
    for (let j = i + 1; j < g.nodes.length; j += 1) assert.equal(intersects(g.nodes[i], g.nodes[j]), false);
  }
  assert.deepEqual(layout.geometry(d), g);
});

test("layout beats plain layering on the platform fixture", () => {
  for (const [direction, before] of [["LR", 19], ["TB", 23]]) {
    const d = platform(direction);
    const l = I.diagramLayout(d);
    const after = layout.crossings(d, l);
    assert.ok(after < before, direction + ": " + after + " crossings");
    assert.deepEqual(I.diagramLayout(d), l);
  }
});

test("segments join smoothly and alternate runs with quarter-circle corners", () => {
  const EPS = 1e-2;
  const unit = (from, to) => {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    return [(to.x - from.x) / len, (to.y - from.y) / len];
  };
  for (const d of shapes()) {
    for (const path of I.diagramLayout(d).edges) {
      for (let i = 1; i < path.segments.length; i += 1) {
        assert.deepEqual(path.segments[i - 1].to, path.segments[i].from);
      }
      const moving = path.segments.filter((s) => s.from.x !== s.to.x || s.from.y !== s.to.y);
      for (let i = 1; i < moving.length; i += 1) {
        const [ix, iy] = unit(moving[i - 1].c2, moving[i - 1].to);
        const [ox, oy] = unit(moving[i].from, moving[i].c1);
        assert.ok(Math.abs(ix - ox) < 1e-3 && Math.abs(iy - oy) < 1e-3);
      }
      for (const s of moving) {
        const level = (a, b) => Math.abs(a.x - b.x) < EPS || Math.abs(a.y - b.y) < EPS;
        if (level(s.from, s.to)) {
          assert.ok(I.isStraight(s));
        } else {
          const dx = Math.abs(s.to.x - s.from.x);
          const dy = Math.abs(s.to.y - s.from.y);
          assert.ok(Math.abs(dx - dy) < EPS, "quarter circle");
        }
      }
    }
  }
});

test("label size matches the upstream estimate", () => {
  assert.deepEqual(I.labelSize("x", false), [34.2, 22]);
  assert.deepEqual(I.labelSize("x", true), [34.2, 34]);
  const wide = I.labelSize("z".repeat(100), false);
  assert.deepEqual(wide, [240, 36]);
  assert.deepEqual(I.labelSize("z".repeat(100), true), [240, 48]);
});
