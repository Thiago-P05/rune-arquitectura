// Architecture layout: a native JavaScript port of Gentle Shell's diagram
// auto-layout (Sugiyama-style), for the Rune visual panel.
//
// Upstream (port source), pinned: Gentleman-Programming/gentle-shell-gpui
// tag v0.1.31, commit c8eb9c70baff1171da3e3542fdf7ffdbc9c70899:
//   crates/core/src/genui/layout.rs   (all geometry below)
//   crates/core/src/genui/diagram.rs  (doc model, via ./architecture-model.js)
// Original code: MIT (Cargo.toml line 10, README lines 375-381). See
// plugin/LICENSE-Gentle-Shell-MIT.txt. This is a JS translation, not the GPUI
// renderer: crates/app/src/features/genui/{diagram,paint,look,view,pointer}.rs
// were NOT ported, and no Rust/GPUI is run or loaded.
//
// Ported 1:1 from layout.rs (same constants, order and tie-breaks):
//   back_edges, longest_path_ranks, bands, place (dummy vertices, barycenter
//   sweeps, adjacent transpositions, crossing count), rank_gaps, routes,
//   spread_ports, channel_trail, channels, orthogonal (+ rounded cubics),
//   connect, self_loop, label_size, label_box, place_labels, end_direction,
//   crossings.
//
// Known differences, stated instead of claiming full parity:
//   1. Numbers are IEEE-754 doubles here, f32 upstream: coordinates may differ
//      in the last decimals; the topology/order is the same.
//   2. Crossings are counted with the same merge-sort inversions, but the
//      "pairs" sort uses JS number comparison over doubles.
//   3. No timing/motion/tween data, no hit-testing helpers (node_at/edge_at),
//      no animation pairing of segments for the GPUI painter: the panel owns
//      interaction and tweening. Edge segment counts are still 2k+1.
//   4. The renderer's minimap, node_card, ports and theming are not ported.
//   5. geometry() exposes raw orthogonal corner lists (points) plus the rounded
//      cubics, so a designer can choose either; no snapping to the 20px dot
//      grid (upstream never snapped either).
//   6. Only Sizing::DIAGRAM (208x88, gap 120) is ported; the STATES sizing
//      (200x64) belongs to state machines and is out of scope.
//
// Entry point for consumers: require("./architecture-layout.js") re-exports the
// model API (schema/create/validate/move/rename) plus geometry(doc).
"use strict";

const model = require("./architecture-model.js");

const NODE_W = 208;
const NODE_H = 88;
const RANK_GAP = 120;
const NODE_GAP = 32;
const GROUP_PAD = 20;
const GROUP_HEADER = 26;
const GROUP_GAP = 40;

const SIZING = { nodeW: NODE_W, nodeH: NODE_H, rankGap: RANK_GAP };

const ORDER_SWEEPS = 4;
const TRANSPOSE_PASSES = 4;
const DUMMY_SIZE = 8;
const CORNER = 10;
const KAPPA = 0.5523;
const ALIGNED = 1;
const CHANNEL_INSET = 8;
const CHANNEL_LEAD = GROUP_PAD + CHANNEL_INSET;
const LOOP_REACH = 24;
const LOOP_SPAN = 36;
const PORT_GAP = 24;
const PORT_INSET = 14;
const LABEL_CHAR = 6.2;
const LABEL_PADDING = 28;
const LABEL_MAX_W = 240;
const LABEL_H = 22;
const LABEL_LINE = 14;
const LABEL_CAPTION = 12;
const LABEL_PAD = 6;
const LABEL_STEP = 8;

// ---------------------------------------------------------------- geometry --

const point = (x, y) => ({ x, y });
const right = (r) => r.x + r.w;
const bottom = (r) => r.y + r.h;
const center = (r) => point(r.x + r.w / 2, r.y + r.h / 2);

function contains(r, p) {
  return p.x >= r.x && p.x <= right(r) && p.y >= r.y && p.y <= bottom(r);
}

function intersects(a, b) {
  return a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);
}

function union(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(right(a), right(b)) - x, h: Math.max(bottom(a), bottom(b)) - y };
}

function inflate(r, by) {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by };
}

// --------------------------------------------------------------- graph pass --

/**
 * Edges a DFS (in spec order) finds pointing back into the current path.
 * Ignoring them leaves a DAG. Self-loops are not marked; callers drop them.
 */
function backEdges(n, ends) {
  const out = Array.from({ length: n }, () => []);
  ends.forEach((e, i) => {
    if (e && e[0] !== e[1]) out[e[0]].push([i, e[1]]);
  });
  const NEW = 0;
  const OPEN = 1;
  const DONE = 2;
  const state = new Array(n).fill(NEW);
  const back = new Array(ends.length).fill(false);
  for (let root = 0; root < n; root += 1) {
    if (state[root] !== NEW) continue;
    state[root] = OPEN;
    const stack = [[root, 0]];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const v = top[0];
      if (top[1] < out[v].length) {
        const [edge, w] = out[v][top[1]];
        top[1] += 1;
        if (state[w] === NEW) {
          state[w] = OPEN;
          stack.push([w, 0]);
        } else if (state[w] === OPEN) {
          back[edge] = true;
        }
      } else {
        state[v] = DONE;
        stack.pop();
      }
    }
  }
  return back;
}

function longestPathRanks(n, forward) {
  const out = Array.from({ length: n }, () => []);
  const indegree = new Array(n).fill(0);
  for (const [a, b] of forward) {
    out[a].push(b);
    indegree[b] += 1;
  }
  const ranks = new Array(n).fill(0);
  const queue = [];
  for (let v = 0; v < n; v += 1) if (indegree[v] === 0) queue.push(v);
  let head = 0;
  while (head < queue.length) {
    const v = queue[head];
    head += 1;
    for (const w of out[v]) {
      ranks[w] = Math.max(ranks[w], ranks[v] + 1);
      indegree[w] -= 1;
      if (indegree[w] === 0) queue.push(w);
    }
  }
  return ranks;
}

/**
 * Band per node and whether each band is a group. Ungrouped nodes come first;
 * groups then chain greedily by how much they link to the bands just placed.
 */
function bands(groupCount, nodeGroup, links) {
  const k = groupCount + 1; // slot groupCount = ungrouped nodes
  const slot = (v) => (nodeGroup[v] === null ? groupCount : nodeGroup[v]);
  const weight = new Array(k * k).fill(0);
  for (const link of links) {
    if (!link) continue;
    const sa = slot(link[0]);
    const sb = slot(link[1]);
    if (sa !== sb) {
      weight[sa * k + sb] += 1;
      weight[sb * k + sa] += 1;
    }
  }
  const total = (s) => {
    let t = 0;
    for (let j = 0; j < k; j += 1) t += weight[s * k + j];
    return t;
  };

  const chain = [];
  if (nodeGroup.includes(null)) chain.push(groupCount);
  const left = [];
  for (let g = 0; g < groupCount; g += 1) if (nodeGroup.includes(g)) left.push(g);
  while (left.length > 0) {
    const pull = (s) => {
      let sum = 0;
      for (let d = 0; d < chain.length; d += 1) {
        const placed = chain[chain.length - 1 - d];
        sum += weight[s * k + placed] / (d + 1);
      }
      return sum;
    };
    let best = 0;
    let bestPull = pull(left[0]);
    let bestTotal = total(left[0]);
    for (let i = 1; i < left.length; i += 1) {
      const g = left[i];
      const p = pull(g);
      const t = total(g);
      if (p > bestPull || (p === bestPull && (t > bestTotal || (t === bestTotal && g < left[best])))) {
        best = i;
        bestPull = p;
        bestTotal = t;
      }
    }
    chain.push(left.splice(best, 1)[0]);
  }

  const bandOfSlot = new Array(k).fill(0);
  chain.forEach((s, band) => {
    bandOfSlot[s] = band;
  });
  return {
    bandOf: nodeGroup.map((_, v) => bandOfSlot[slot(v)]),
    bandGrouped: chain.map((s) => s !== groupCount),
  };
}

/** Cross-axis length of a cell's vertices laid end to end. */
function extent(cell, size) {
  let sum = 0;
  for (const v of cell) sum += size[v] + NODE_GAP;
  return sum - NODE_GAP;
}

/** Crossings among sorted values: pairs i<j with v[i]>v[j] (merge sort). */
function inversions(v) {
  if (v.length < 2) return 0;
  const mid = v.length >> 1;
  const left = v.slice(0, mid);
  const right = v.slice(mid);
  let count = inversions(left) + inversions(right);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < left.length && j < right.length) {
    if (right[j] < left[i]) {
      count += mid - i;
      v[k] = right[j];
      j += 1;
    } else {
      v[k] = left[i];
      i += 1;
    }
    k += 1;
  }
  while (i < left.length) {
    v[k] = left[i];
    i += 1;
    k += 1;
  }
  while (j < right.length) {
    v[k] = right[j];
    j += 1;
    k += 1;
  }
  return count;
}

class Layers {
  constructor(size, cells, up, down, content, contentStart) {
    this.size = size;
    this.cells = cells;
    this.up = up;
    this.down = down;
    this.content = content;
    this.contentStart = contentStart;
    this.cross = new Array(size.length).fill(0);
  }

  /** Barycenter sweeps + adjacent transpositions; keeps the fewest crossings. */
  order() {
    this.setAllCross();
    const rankCount = this.cells[0].length;
    let best = this.crossings();
    let bestCells = this.cells.map((row) => row.map((cell) => cell.slice()));
    for (let i = 0; i < 2 * ORDER_SWEEPS; i += 1) {
      if (best === 0) break;
      if (i % 2 === 0) {
        for (let r = 1; r < rankCount; r += 1) this.sweep(r, true);
      } else {
        for (let r = rankCount - 2; r >= 0; r -= 1) this.sweep(r, false);
      }
      this.transpose();
      const count = this.crossings();
      if (count < best) {
        best = count;
        bestCells = this.cells.map((row) => row.map((cell) => cell.slice()));
      }
    }
    this.cells = bestCells;
    this.setAllCross();
  }

  setAllCross() {
    for (let b = 0; b < this.cells.length; b += 1) {
      for (let r = 0; r < this.cells[b].length; r += 1) this.setCross(b, r);
    }
  }

  /** Centers the cell in its band and spaces its vertices by size. */
  setCross(b, r) {
    const cell = this.cells[b][r];
    let cursor = this.contentStart[b] + (this.content[b] - extent(cell, this.size)) / 2;
    for (const v of cell) {
      this.cross[v] = cursor + this.size[v] / 2;
      cursor += this.size[v] + NODE_GAP;
    }
  }

  /** Sorts each cell of rank r by the mean cross of its neighbors. */
  sweep(r, down) {
    for (let b = 0; b < this.cells.length; b += 1) {
      const cell = this.cells[b][r];
      if (cell.length < 2) continue;
      const adjacent = down ? this.up : this.down;
      const keyed = cell.map((v) => {
        const near = adjacent[v];
        const key = near.length === 0
          ? this.cross[v]
          : near.reduce((sum, w) => sum + this.cross[w], 0) / near.length;
        return [key, v];
      });
      keyed.sort((a, b2) => a[0] - b2[0]);
      for (let slot = 0; slot < cell.length; slot += 1) cell[slot] = keyed[slot][1];
      this.setCross(b, r);
    }
  }

  /** Swaps neighbors within cells while that removes crossings. */
  transpose() {
    for (let pass = 0; pass < TRANSPOSE_PASSES; pass += 1) {
      let improved = false;
      for (let b = 0; b < this.cells.length; b += 1) {
        for (let r = 0; r < this.cells[b].length; r += 1) {
          const cell = this.cells[b][r];
          for (let i = 1; i < cell.length; i += 1) {
            const u = cell[i - 1];
            const v = cell[i];
            const [kept, swapped] = this.pairCrossings(u, v);
            if (swapped < kept) {
              cell[i - 1] = v;
              cell[i] = u;
              const start = this.cross[u] - this.size[u] / 2;
              this.cross[v] = start + this.size[v] / 2;
              this.cross[u] = start + this.size[v] + NODE_GAP + this.size[u] / 2;
              improved = true;
            }
          }
        }
      }
      if (!improved) break;
    }
  }

  pairCrossings(u, v) {
    const counts = [0, 0];
    for (const adjacent of [this.up, this.down]) {
      for (const a of adjacent[u]) {
        for (const b of adjacent[v]) {
          const ca = this.cross[a];
          const cb = this.cross[b];
          if (ca > cb) counts[0] += 1;
          else if (ca < cb) counts[1] += 1;
        }
      }
    }
    return counts;
  }

  /** Crossings between links of adjacent ranks (inversions, merge sort). */
  crossings() {
    const rankCount = this.cells[0].length;
    let total = 0;
    for (let r = 0; r < rankCount - 1; r += 1) {
      const pairs = [];
      for (const row of this.cells) {
        for (const u of row[r]) {
          for (const w of this.down[u]) pairs.push([this.cross[u], this.cross[w]]);
        }
      }
      pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      total += inversions(pairs.map((p) => p[1]));
    }
    return total;
  }
}

/**
 * Auto positions for every node, plus the cross-axis centers of each link's
 * dummies in rank order (empty for links spanning one rank).
 */
function place(doc, ranks, links, starts) {
  const n = doc.nodes.length;
  if (n === 0) return { nodes: [], waypoints: links.map(() => []) };
  const lr = doc.direction === "LR";
  const rankCount = Math.max(...ranks) + 1;

  const groupIndex = new Map(doc.groups.map((g, i) => [g.id, i]));
  const nodeGroup = doc.nodes.map((node) =>
    node.group !== undefined && groupIndex.has(node.group) ? groupIndex.get(node.group) : null,
  );
  const { bandOf, bandGrouped } = bands(doc.groups.length, nodeGroup, links);

  // Dummy vertices (indices from n) carry each link through the ranks it
  // skips, in the band of its higher-rank end.
  const rankOf = ranks.slice();
  const up = Array.from({ length: n }, () => []);
  const down = Array.from({ length: n }, () => []);
  const dummies = [];
  for (const link of links) {
    const start = rankOf.length;
    if (link) {
      const [lo, hi] = link;
      let prev = lo;
      for (let r = ranks[lo] + 1; r < ranks[hi]; r += 1) {
        const v = rankOf.length;
        rankOf.push(r);
        bandOf.push(bandOf[hi]);
        up.push([prev]);
        down.push([]);
        down[prev].push(v);
        prev = v;
      }
      down[prev].push(hi);
      up[hi].push(prev);
    }
    dummies.push([start, rankOf.length]);
  }

  const nodeCross = lr ? NODE_H : NODE_W;
  const size = rankOf.map((_, v) => (v < n ? nodeCross : DUMMY_SIZE));
  const cells = Array.from({ length: bandGrouped.length }, () =>
    Array.from({ length: rankCount }, () => []),
  );
  rankOf.forEach((r, v) => {
    cells[bandOf[v]][r].push(v);
  });

  // Cross-axis geometry is fixed by band sizes; only cell order changes.
  const [lead, trail] = lr ? [GROUP_HEADER + GROUP_PAD, GROUP_PAD] : [GROUP_PAD, GROUP_PAD];
  const content = [];
  const contentStart = [];
  let cursor = 0;
  bandGrouped.forEach((grouped, b) => {
    const cellsOfBand = cells[b];
    let bandExtent = 0;
    for (const cell of cellsOfBand) bandExtent = Math.max(bandExtent, extent(cell, size));
    const l = grouped ? lead : 0;
    const t = grouped ? trail : 0;
    content.push(bandExtent);
    contentStart.push(cursor + l);
    cursor += l + bandExtent + t + GROUP_GAP;
  });

  const layers = new Layers(size, cells, up, down, content, contentStart);
  layers.order();

  const nodes = [];
  for (let v = 0; v < n; v += 1) {
    const main = starts[ranks[v]];
    const cross = layers.cross[v] - nodeCross / 2;
    nodes.push(lr
      ? { x: main, y: cross, w: NODE_W, h: NODE_H }
      : { x: cross, y: main, w: NODE_W, h: NODE_H });
  }
  const waypoints = dummies.map(([start, end]) => layers.cross.slice(start, end));
  return { nodes, waypoints };
}

// ------------------------------------------------------------------ routing --

function spreadPorts(side, len, offsets) {
  if (side.length < 2) return;
  side.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const last = side.length - 1;
  const gap = Math.min(PORT_GAP, Math.max(len - 2 * PORT_INSET, 0) / last);
  side.forEach(([, i], k) => {
    offsets[i] = (k - last / 2) * gap;
  });
}

function channelTrail(lr) {
  return CHANNEL_LEAD + (lr ? 0 : GROUP_HEADER);
}

/**
 * Orthogonal paths for links between auto-placed nodes; each link turning in
 * a gap gets its own channel there. Returns {path, points} or null.
 */
function routes(lr, nodes, ranks, links, crosses, starts) {
  const at = (main, cross) => (lr ? point(main, cross) : point(cross, main));
  const crossOf = (r) => (lr ? center(r).y : center(r).x);

  const outs = nodes.map(() => []);
  const ins = nodes.map(() => []);
  links.forEach((link, i) => {
    if (!link) return;
    const [lo, hi] = link;
    const dummies = crosses[i];
    const next = dummies.length > 0 ? dummies[0] : crossOf(nodes[hi]);
    const prev = dummies.length > 0 ? dummies[dummies.length - 1] : crossOf(nodes[lo]);
    outs[lo].push([next, i]);
    ins[hi].push([prev, i]);
  });

  const outPort = new Array(links.length).fill(0);
  const inPort = new Array(links.length).fill(0);
  nodes.forEach((rect, v) => {
    const side = lr ? rect.h : rect.w;
    spreadPorts(outs[v], side, outPort);
    spreadPorts(ins[v], side, inPort);
  });

  // The cross position at every rank a link spans; near-aligned ends stay
  // straight (ALIGNED).
  const steps = links.map((link, i) => {
    if (!link) return [];
    const [lo, hi] = link;
    const ends = [crossOf(nodes[lo]) + outPort[i], crossOf(nodes[hi]) + inPort[i]];
    const seq = [ends[0], ...crosses[i], ends[1]];
    const out = [];
    for (const c of seq) {
      const prev = out[out.length - 1];
      out.push(prev !== undefined && Math.abs(c - prev) < ALIGNED ? prev : c);
    }
    return out;
  });

  const rankCount = ranks.length > 0 ? Math.max(...ranks) + 1 : 0;
  const gaps = Array.from({ length: rankCount }, () => []);
  links.forEach((link, i) => {
    if (!link) return;
    const lo = link[0];
    for (let step = 0; step + 1 < steps[i].length; step += 1) {
      const a = steps[i][step];
      const b = steps[i][step + 1];
      if (a !== b) gaps[ranks[lo] + step].push([[i, step], a, b]);
    }
  });

  const mainSize = lr ? NODE_W : NODE_H;
  const channel = steps.map((cross) => new Array(Math.max(cross.length - 1, 0)).fill(0));
  gaps.forEach((jogs, g) => {
    if (jogs.length === 0) return;
    const start = starts[g] + mainSize;
    const lo = start + CHANNEL_LEAD;
    const hi = Math.max(start + RANK_GAP - channelTrail(lr), lo);
    for (const [key, main] of channels(jogs, lo, hi)) channel[key[0]][key[1]] = main;
  });

  return links.map((link, i) => {
    if (!link) return null;
    const [lo, hi] = link;
    const from = nodes[lo];
    const to = nodes[hi];
    const mainStart = lr ? right(from) : bottom(from);
    const mainEnd = lr ? to.x : to.y;
    const cross = steps[i];
    const points = [at(mainStart, cross[0])];
    for (let step = 0; step + 1 < cross.length; step += 1) {
      const a = cross[step];
      const b = cross[step + 1];
      if (a !== b) {
        const main = channel[i][step];
        points.push(at(main, a));
        points.push(at(main, b));
      }
    }
    points.push(at(mainEnd, cross[cross.length - 1]));
    return { path: orthogonal(points), points: points.map((p) => [p.x, p.y]) };
  });
}

/** Main-axis positions for the cross runs of jogs sharing one gap. */
function channels(jogs, lo, hi) {
  const ahead = (j) => j[2] > j[1];
  const sorted = jogs.slice();
  sorted.sort((p, q) => {
    const aq = ahead(q) ? 1 : 0;
    const ap = ahead(p) ? 1 : 0;
    if (aq !== ap) return aq - ap;
    let order = p[1] - q[1] || p[2] - q[2];
    if (ahead(p)) order = -order;
    if (order !== 0) return order;
    return p[0] - q[0];
  });
  const slots = sorted.length + 1;
  return sorted.map((j, k) => [j[0], lo + (hi - lo) * ((k + 1) / slots)]);
}

/** The gap after every rank, widened where an edge label would not fit. */
function rankGaps(rankCount, ranks, links, sizes, lr) {
  const gaps = new Array(rankCount).fill(RANK_GAP);
  const channelsEnd = RANK_GAP - channelTrail(lr);
  links.forEach((link, i) => {
    if (!link || !sizes[i]) return;
    const [lo, hi] = link;
    if (ranks[hi] !== ranks[lo] + 1) return;
    const [w, h] = sizes[i];
    const along = lr ? w : h;
    gaps[ranks[lo]] = Math.max(gaps[ranks[lo]], channelsEnd + CORNER + along + 2 * LABEL_PAD);
  });
  return gaps;
}

// ------------------------------------------------------------------- labels --

/** A label pill's estimated (width, height); caption adds a line. */
function labelSize(text, caption) {
  const w = Array.from(text).length * LABEL_CHAR + LABEL_PADDING;
  let h = LABEL_H;
  if (w > LABEL_MAX_W) h += LABEL_LINE;
  if (caption) h += LABEL_CAPTION;
  return [Math.min(w, LABEL_MAX_W), h];
}

function labelBox(p, w, h) {
  return { x: p.x - w / 2, y: p.y - h / 2, w, h };
}

/**
 * Each labelled edge's label center: candidates on its straight runs
 * (main-axis long runs first), middle then slid step by step, first clear of
 * nodes and previously placed labels, else the one clashing least.
 */
function placeLabels(edges, sizes, nodes, lr) {
  const runs = edges.map((path) =>
    path.segments
      .filter((s) => isStraight(s))
      .map((s) => [s.from, s.to]),
  );
  const under = ([a, b], r) => {
    if (Math.abs(a.y - b.y) < 1e-3) {
      return a.y > r.y && a.y < bottom(r) && Math.min(a.x, b.x) < right(r) && Math.max(a.x, b.x) > r.x;
    }
    if (Math.abs(a.x - b.x) < 1e-3) {
      return a.x > r.x && a.x < right(r) && Math.min(a.y, b.y) < bottom(r) && Math.max(a.y, b.y) > r.y;
    }
    return false;
  };

  const placed = [];
  return edges.map((path, i) => {
    const size = sizes[i];
    if (!size) return null;
    const [w, h] = size;
    const order = runs[i].map(([a, b]) => {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
      const along = horizontal ? w : h;
      const fits = len >= along + 2 * LABEL_PAD;
      const preference = fits ? (horizontal === lr ? 0 : 1) : 2;
      return { preference, len, a, b };
    });
    order.sort((p, q) => p.preference - q.preference || q.len - p.len);

    let best = null;
    outer: for (const { len, a, b } of order) {
      const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
      const alongRun = horizontal ? w : h;
      const dir = point((b.x - a.x) / len, (b.y - a.y) / len);
      const mid = point((a.x + b.x) / 2, (a.y + b.y) / 2);
      const room = Math.max((len - alongRun) / 2 - LABEL_PAD, 0);
      const tries = Math.floor(room / LABEL_STEP);
      for (let k = 0; k <= 2 * tries; k += 1) {
        const step = Math.ceil(k / 2) * LABEL_STEP;
        const p = alongPoint(mid, dir, k % 2 === 1 ? step : -step);
        const r = labelBox(p, w, h);
        const hard = placed.filter((o) => intersects(o, r)).length
          + nodes.filter((n) => intersects(n, r)).length;
        let soft = 0;
        if (hard === 0) {
          for (let j = 0; j < runs.length; j += 1) {
            if (j === i) continue;
            for (const run of runs[j]) if (under(run, r)) soft += 1;
          }
        }
        if (!best || hard < best.hard || (hard === best.hard && soft < best.soft)) best = { hard, soft, p };
        if (hard === 0 && soft === 0) break outer;
      }
    }
    const p = best ? best.p : pathLabelAt(path);
    placed.push(labelBox(p, w, h));
    return p;
  });
}

// -------------------------------------------------------------- edge paths --

function cubic(from, c1, c2, to) {
  return { from, c1, c2, to };
}

function alongPoint(p, dir, by) {
  return point(p.x + dir.x * by, p.y + dir.y * by);
}

/** A straight cubic from a to b, moving at constant speed. */
function run(a, b) {
  const third = (k) => point(a.x + ((b.x - a.x) * k) / 3, a.y + ((b.y - a.y) * k) / 3);
  return cubic(a, third(1), third(2), b);
}

function isStraight(s) {
  const dx = s.to.x - s.from.x;
  const dy = s.to.y - s.from.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-3) return false;
  return [s.c1, s.c2].every((c) =>
    Math.abs((c.x - s.from.x) * dy - (c.y - s.from.y) * dx) / len < 1e-2);
}

function pathStart(path) {
  return path.segments[0].from;
}

function pathEnd(path) {
  return path.segments[path.segments.length - 1].to;
}

function pathLabelAt(path) {
  const TIE = 0.5;
  const horizontal = (s) => Math.abs(s.to.x - s.from.x) >= Math.abs(s.to.y - s.from.y);
  const main = horizontal(path.segments[0]);
  let best = null;
  for (const s of path.segments) {
    if (!isStraight(s)) continue;
    const len = Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y);
    const along = horizontal(s) === main;
    if (best === null || len > best.len + TIE || (len > best.len - TIE && along && !best.along)) {
      best = { len, along, s };
    }
  }
  if (!best) return pathPointAt(path, 0.5);
  return point((best.s.from.x + best.s.to.x) / 2, (best.s.from.y + best.s.to.y) / 2);
}

function pathPointAt(path, t) {
  const count = path.segments.length;
  const s = Math.min(Math.max(t, 0), 1) * count;
  const i = Math.min(Math.floor(s), count - 1);
  return cubicPointAt(path.segments[i], s - i);
}

function cubicPointAt(s, t) {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return point(
    a * s.from.x + b * s.c1.x + c * s.c2.x + d * s.to.x,
    a * s.from.y + b * s.c1.y + c * s.c2.y + d * s.to.y,
  );
}

/** Unit vector of travel at the end, for the arrowhead (end_direction). */
function endDirection(path) {
  const to = pathEnd(path);
  const segments = path.segments.slice().reverse();
  for (const s of segments) {
    for (const p of [s.c2, s.c1, s.from]) {
      const vx = to.x - p.x;
      const vy = to.y - p.y;
      const len = Math.hypot(vx, vy);
      if (len > 1e-3) return [vx / len, vy / len];
    }
  }
  return [1, 0];
}

function reversePath(path) {
  return {
    segments: path.segments
      .slice()
      .reverse()
      .map((s) => cubic(s.to, s.c2, s.c1, s.from)),
  };
}

function pathBounds(path) {
  let box = null;
  for (const s of path.segments) {
    for (const p of [s.from, s.c1, s.c2, s.to]) {
      box = box ? union(box, { x: p.x, y: p.y, w: 0, h: 0 }) : { x: p.x, y: p.y, w: 0, h: 0 };
    }
  }
  return box || { x: 0, y: 0, w: 0, h: 0 };
}

function polyline(path, perSegment, fn) {
  let prev = pathStart(path);
  for (const s of path.segments) {
    for (let i = 1; i <= perSegment; i += 1) {
      const next = cubicPointAt(s, i / perSegment);
      fn(prev, next);
      prev = next;
    }
  }
}

/**
 * A path along an orthogonal polyline: a straight run per leg and, at every
 * bend, a quarter circle of up to CORNER, shrunk to half its shorter leg.
 */
function orthogonal(points) {
  const EPS = 1e-3;
  const legs = [];
  for (const p of points) {
    const q = legs[legs.length - 1];
    if (q && Math.abs(q.x - p.x) < EPS && Math.abs(q.y - p.y) < EPS) continue;
    if (legs.length >= 2) {
      const a = legs[legs.length - 2];
      const b = legs[legs.length - 1];
      const level = (u, v, w) => Math.abs(u - v) < EPS && Math.abs(v - w) < EPS;
      const inside = (u, v, w) => (v - u) * (w - v) > 0;
      if ((level(a.x, b.x, p.x) && inside(a.y, b.y, p.y))
        || (level(a.y, b.y, p.y) && inside(a.x, b.x, p.x))) {
        legs.pop();
      }
    }
    legs.push(p);
  }
  const first = legs.length > 0 ? legs[0] : point(0, 0);
  if (legs.length <= 1) return { segments: [run(first, first)] };
  const last = legs[legs.length - 1];
  const unit = (a, b) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return [point((b.x - a.x) / len, (b.y - a.y) / len), len];
  };
  const segments = [];
  let from = first;
  for (let i = 1; i < legs.length - 1; i += 1) {
    const [into, before] = unit(legs[i - 1], legs[i]);
    const [out, after] = unit(legs[i], legs[i + 1]);
    const r = Math.min(CORNER, before / 2, after / 2);
    let enter = alongPoint(legs[i], into, -r);
    if (Math.abs(enter.x - from.x) < EPS && Math.abs(enter.y - from.y) < EPS) enter = from;
    const leave = alongPoint(legs[i], out, r);
    segments.push(run(from, enter));
    segments.push(cubic(
      enter,
      alongPoint(enter, into, KAPPA * r),
      alongPoint(leave, out, -KAPPA * r),
      leave,
    ));
    from = leave;
  }
  segments.push(run(from, last));
  return { segments };
}

/** Pinned ends: out of facing sides across the axis the centers spread over. */
function connect(a, b) {
  const ca = center(a);
  const cb = center(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const gapX = Math.max(b.x - right(a), a.x - right(b));
  const gapY = Math.max(b.y - bottom(a), a.y - bottom(b));
  const acrossX = Math.abs(dx) >= Math.abs(dy) ? gapX > 0 || gapY <= 0 : gapX > 0 && gapY <= 0;
  let points;
  if (acrossX) {
    const fromX = dx >= 0 ? right(a) : a.x;
    const toX = dx >= 0 ? b.x : right(b);
    const mid = (fromX + toX) / 2;
    points = [point(fromX, ca.y), point(mid, ca.y), point(mid, cb.y), point(toX, cb.y)];
  } else {
    const fromY = dy >= 0 ? bottom(a) : a.y;
    const toY = dy >= 0 ? b.y : bottom(b);
    const mid = (fromY + toY) / 2;
    points = [point(ca.x, fromY), point(ca.x, mid), point(cb.x, mid), point(cb.x, toY)];
  }
  const jog = Math.abs(points[1].x - points[2].x) + Math.abs(points[1].y - points[2].y);
  const used = jog < ALIGNED ? [points[0], points[3]] : points;
  return { ...orthogonal(used), points: used.map((p) => [p.x, p.y]) };
}

/** A rounded rectangle out of the middle of the free side and back. */
function selfLoop(r, lr) {
  const c = center(r);
  const half = LOOP_SPAN / 2;
  let points;
  if (lr) {
    const top = r.y - LOOP_REACH;
    points = [
      point(c.x + half, r.y),
      point(c.x + half, top),
      point(c.x - half, top),
      point(c.x - half, r.y),
    ];
  } else {
    const out = right(r) + LOOP_REACH;
    points = [
      point(right(r), c.y - half),
      point(out, c.y - half),
      point(out, c.y + half),
      point(right(r), c.y + half),
    ];
  }
  return { ...orthogonal(points), points: points.map((p) => [p.x, p.y]) };
}

function degeneratePath() {
  const p = point(0, 0);
  return { segments: [cubic(p, p, p, p)] };
}

// -------------------------------------------------------------- main layout --

// One geometry per immutable document. The view, the panel's size/coordinate validator and
// the renderer can all ask for the same doc; a tiny FIFO keeps the promise across those calls
// without retaining every document in the per-diagram history. Four entries cover a confirm
// (validator + view) and a load; eight leaves room for a reload in the same frame.
const GEOMETRY_CACHE = 8;
const geometries = new Map();
let layoutRuns = 0;

/** The full layout pass: nodes/ranks/groups/edge paths/labels/bounds. */
function diagramLayout(doc) {
  layoutRuns += 1;
  const n = doc.nodes.length;
  const index = new Map(doc.nodes.map((node, i) => [node.id, i]));
  const ends = doc.edges.map((e) => {
    const a = index.get(e.from);
    const b = index.get(e.to);
    return a === undefined || b === undefined ? null : [a, b];
  });
  const back = backEdges(n, ends);
  const forward = [];
  ends.forEach((e, i) => {
    if (e && !back[i] && e[0] !== e[1]) forward.push(e);
  });
  const ranks = longestPathRanks(n, forward);
  const links = ends.map((e, i) => (e && e[0] !== e[1] ? (back[i] ? [e[1], e[0]] : [e[0], e[1]]) : null));

  const lr = doc.direction === "LR";
  const sizes = doc.edges.map((e) => (e.label ? labelSize(e.label, e.style !== "sync") : null));
  const rankCount = ranks.length > 0 ? Math.max(...ranks) + 1 : 0;
  const gaps = rankGaps(rankCount, ranks, links, sizes, lr);
  const mainSize = lr ? NODE_W : NODE_H;
  const starts = [];
  let cursor = 0;
  for (const gap of gaps) {
    starts.push(cursor);
    cursor += mainSize + gap;
  }

  const { nodes, waypoints } = place(doc, ranks, links, starts);
  const pinned = doc.nodes.map((node) => node.x !== undefined && node.y !== undefined);
  nodes.forEach((rect, i) => {
    if (pinned[i]) {
      rect.x = doc.nodes[i].x;
      rect.y = doc.nodes[i].y;
    }
  });

  const groups = doc.groups.map((g) => {
    let box = null;
    doc.nodes.forEach((node, i) => {
      if (node.group === g.id) box = box ? union(box, nodes[i]) : { ...nodes[i] };
    });
    if (!box) return null;
    let r = inflate(box, GROUP_PAD);
    r.y -= GROUP_HEADER;
    r.h += GROUP_HEADER;
    return r;
  });

  // Links between auto-placed nodes route through their dummies; edges
  // touching a pinned node connect directly.
  const routed = links.map((link) => (link && !pinned[link[0]] && !pinned[link[1]] ? link : null));
  const routedPaths = routes(lr, nodes, ranks, routed, waypoints, starts);

  const edges = [];
  const points = [];
  doc.edges.forEach((e, i) => {
    const end = ends[i];
    if (end && end[0] === end[1]) {
      const p = selfLoop(nodes[end[0]], lr);
      edges.push(p);
      points.push(p.points);
      return;
    }
    const rp = routedPaths[i];
    if (end && rp) {
      if (links[i] && links[i][0] === end[0]) {
        edges.push(rp.path);
        points.push(rp.points);
      } else {
        edges.push(reversePath(rp.path));
        points.push(rp.points.slice().reverse());
      }
      return;
    }
    if (end) {
      const p = connect(nodes[end[0]], nodes[end[1]]);
      edges.push(p);
      points.push(p.points);
      return;
    }
    edges.push(degeneratePath());
    points.push([[0, 0], [0, 0]]);
  });

  const labels = placeLabels(edges, sizes, nodes, lr);

  let bounds = null;
  for (const r of nodes) bounds = bounds ? union(bounds, r) : { ...r };
  for (const g of groups) if (g) bounds = bounds ? union(bounds, g) : { ...g };
  for (const path of edges) {
    const b = pathBounds(path);
    bounds = bounds ? union(bounds, b) : b;
  }
  labels.forEach((p, i) => {
    if (!p || !sizes[i]) return;
    const b = labelBox(p, sizes[i][0], sizes[i][1]);
    bounds = bounds ? union(bounds, b) : b;
  });
  if (!bounds) bounds = { x: 0, y: 0, w: 0, h: 0 };

  return { nodes, ranks, groups, edges, labels, bounds, points };
}

function formatNumber(v) {
  const rounded = Math.round(v * 1000) / 1000;
  return String(rounded === 0 ? 0 : rounded);
}

function pathD(segments) {
  if (segments.length === 0) return "";
  const first = segments[0].from;
  let d = "M" + formatNumber(first.x) + " " + formatNumber(first.y);
  for (const s of segments) {
    d += " C" + formatNumber(s.c1.x) + " " + formatNumber(s.c1.y)
      + " " + formatNumber(s.c2.x) + " " + formatNumber(s.c2.y)
      + " " + formatNumber(s.to.x) + " " + formatNumber(s.to.y);
  }
  return d;
}

function mapPoint(p) {
  return [p.x, p.y];
}

/**
 * Interaction preview: the geometry that would follow from pinning one node at
 * (x, y), without running the Sugiyama pass.
 *
 * The document is immutable, so every other node keeps the exact box of `base`
 * and every edge that does not touch the moved node reuses its existing path.
 * The moved card, its group rectangle and its incident edges are recomputed with
 * the same primitives the full layout uses once a node is pinned (`connect`,
 * `selfLoop`, group union), so confirming the gesture still produces one exact
 * layout of the document; only label placement is provisional here.
 *
 * `bounds` stays the base bounds during the gesture: the camera and the minimap
 * are coarse views and must not rescale on every pointer event.
 */
function preview(doc, base, id, x, y) {
  if (!doc || !base) throw new TypeError("preview(doc, geometry, id, x, y) needs a document and its geometry");
  if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
    throw new TypeError("preview(doc, geometry, id, x, y) needs two finite numbers");
  }
  if (!doc.nodes.some((node) => node.id === id)) throw new Error('no node with id "' + id + '"');
  if (!base.nodes.some((node) => node.id === id)) throw new Error('geometry has no node with id "' + id + '"');
  const lr = doc.direction === "LR";
  const nodes = base.nodes.map((node) => (node.id === id ? { ...node, x, y } : node));
  const at = new Map(nodes.map((node) => [node.id, node]));
  const groups = base.groups.map((group) => {
    const owned = doc.nodes.filter((node) => node.group === group.id);
    if (!owned.some((node) => node.id === id)) return group;
    const members = owned.map((node) => at.get(node.id));
    let box = { x: members[0].x, y: members[0].y, w: members[0].w, h: members[0].h };
    for (let i = 1; i < members.length; i += 1) box = union(box, members[i]);
    const r = inflate(box, GROUP_PAD);
    r.y -= GROUP_HEADER;
    r.h += GROUP_HEADER;
    return { ...group, x: r.x, y: r.y, w: r.w, h: r.h };
  });
  const edges = base.edges.map((edge) => {
    if (edge.from !== id && edge.to !== id) return edge;
    const from = at.get(edge.from);
    const to = at.get(edge.to);
    if (!from || !to) return edge;
    const routed = edge.from === edge.to ? selfLoop(from, lr) : connect(from, to);
    const label = edge.label ? pathLabelAt(routed) : null;
    return {
      ...edge,
      points: routed.points.map((p) => [p[0], p[1]]),
      segments: routed.segments.map((s) => ({
        from: mapPoint(s.from),
        c1: mapPoint(s.c1),
        c2: mapPoint(s.c2),
        to: mapPoint(s.to),
      })),
      labelAt: label ? [label.x, label.y] : null,
      endDirection: endDirection(routed),
      path: pathD(routed.segments),
    };
  });
  return { direction: doc.direction, bounds: base.bounds, nodes, groups, edges };
}

/**
 * Coordinates for a designer: nodes and groups as boxes, edges as an
 * orthogonal corner list plus rounded cubics and an SVG path, labels at
 * [x, y], and the overall bounds.
 *
 * The result belongs to the document (docs are immutable by convention), so
 * asking twice returns the same object: the panel's validator and the view
 * share one pass per edit instead of running the layout twice.
 */
function geometry(doc) {
  const cached = geometries.get(doc);
  if (cached) return cached;
  const built = buildGeometry(doc);
  if (geometries.size >= GEOMETRY_CACHE) geometries.delete(geometries.keys().next().value);
  geometries.set(doc, built);
  return built;
}

function buildGeometry(doc) {
  const l = diagramLayout(doc);
  return {
    direction: doc.direction,
    bounds: l.bounds,
    nodes: doc.nodes.map((node, i) => ({
      ...node,
      x: l.nodes[i].x,
      y: l.nodes[i].y,
      w: l.nodes[i].w,
      h: l.nodes[i].h,
    })),
    groups: doc.groups.flatMap((group, i) => {
      const r = l.groups[i];
      if (!r) return [];
      return [{ ...group, x: r.x, y: r.y, w: r.w, h: r.h }];
    }),
    edges: doc.edges.map((edge, i) => ({
      ...edge,
      points: l.points[i] ? l.points[i].map((p) => [p[0], p[1]]) : [],
      segments: l.edges[i].segments.map((s) => ({
        from: mapPoint(s.from),
        c1: mapPoint(s.c1),
        c2: mapPoint(s.c2),
        to: mapPoint(s.to),
      })),
      labelAt: l.labels[i] ? [l.labels[i].x, l.labels[i].y] : null,
      endDirection: endDirection(l.edges[i]),
      path: pathD(l.edges[i].segments),
    })),
  };
}

// ---------------------------------------------------------------- utilities --

/**
 * Where a new link leaves a card and where it would arrive, in document points. Pure and
 * layout-free: the view uses them to paint and hit-test its connect handle, so neither the
 * Sugiyama pass nor `preview` runs while a link is being dragged. LR leaves by the right
 * edge and arrives at the left one; TB leaves by the bottom edge and arrives at the top.
 */
function portOf(node, direction) {
  return direction === "TB"
    ? { x: node.x + node.w / 2, y: node.y + node.h }
    : { x: node.x + node.w, y: node.y + node.h / 2 };
}

function entryOf(node, direction) {
  return direction === "TB"
    ? { x: node.x + node.w / 2, y: node.y }
    : { x: node.x, y: node.y + node.h / 2 };
}

function segmentDistance(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : Math.min(Math.max(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0), 1);
  return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy);
}

function properCross(a, b, c, d) {
  const side = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Pairwise crossings between edge paths (8 pieces per segment; shared ends skip). */
function crossings(doc, l) {
  const PIECES = 8;
  const index = new Map(doc.nodes.map((node, i) => [node.id, i]));
  const samples = [];
  doc.edges.forEach((e, i) => {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined || b === undefined) return;
    const path = l.edges[i];
    const pieces = [];
    polyline(path, PIECES, (p, q) => pieces.push([p, q]));
    samples.push({ ends: [a, b], box: pathBounds(path), pieces });
  });
  let count = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s1 = samples[i];
    for (let j = i + 1; j < samples.length; j += 1) {
      const s2 = samples[j];
      const [a1, b1] = s1.ends;
      const [a2, b2] = s2.ends;
      if (a1 === a2 || a1 === b2 || b1 === a2 || b1 === b2) continue;
      if (!intersects(s1.box, s2.box)) continue;
      for (const [p, q] of s1.pieces) {
        for (const [r, s] of s2.pieces) {
          if (properCross(p, q, r, s)) count += 1;
        }
      }
    }
  }
  return count;
}

module.exports = {
  ...model,
  NODE_W,
  NODE_H,
  RANK_GAP,
  NODE_GAP,
  GROUP_PAD,
  GROUP_HEADER,
  GROUP_GAP,
  SIZING,
  geometry,
  preview,
  portOf,
  entryOf,
  crossings,
  // Internals shared with tests, mirroring layout.rs's cfg(test) helpers.
  __internals: {
    ...model.__internals,
    backEdges,
    longestPathRanks,
    bands,
    place,
    routes,
    spreadPorts,
    rankGaps,
    channels,
    labelSize,
    labelBox,
    placeLabels,
    orthogonal,
    connect,
    selfLoop,
    endDirection,
    diagramLayout,
    layoutRuns: () => layoutRuns,
    pathBounds,
    pathLabelAt,
    pathPointAt,
    segmentDistance,
    properCross,
    inversions,
    Layers,
    extent,
    isStraight,
  },
};
