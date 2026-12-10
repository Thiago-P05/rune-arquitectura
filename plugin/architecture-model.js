// Architecture model: the diagram spec parser/adaptor for the Rune port.
//
// Ported from Gentle Shell (Gentleman-Programming/gentle-shell-gpui), pinned at
// tag v0.1.31, commit c8eb9c70baff1171da3e3542fdf7ffdbc9c70899:
//   crates/core/src/genui/diagram.rs  (spec model + lenient, bounded parsing)
//   crates/core/src/genui/mod.rs      (wire: gentle_ui envelope {kind, title, spec})
//
// Original code: MIT, see plugin/LICENSE-Gentle-Shell-MIT.txt. This file is a
// native JavaScript adaptation, not a copy of the GPUI renderer: no GPUI, no
// Rust, no filesystem/network access. IDs are never resolved to files and
// "ref" is kept as opaque metadata (never read or validated).
//
// What this file does, and does not:
//   - Parses the real wire spec {direction?, groups?, nodes, edges?} with the
//     real enums, limits, lenient defaults and readable errors of diagram.rs.
//   - Accepts the real gentle_ui envelope {kind: "diagram", title?, spec} and a
//     bare spec. The envelope's id/version/closed/action fields are tool-level
//     bookkeeping and are ignored here.
//   - Does NOT reproduce diagram.ts' patch/update application, ChatGPT tool
//     plumbing, CodeRef path validation, or the upstream palette/icon allowlists
//     (color/icon are stored as opaque metadata).
//   - Does NOT port Diagram::to_value (wire re-serialization): the plain doc
//     returned here is the contract, and create(doc) accepts it again.
//   - RPC bound tradeoff: a list longer than its limit is truncated before
//     per-item validation (upstream walks every item and then rejects). The
//     rejection and the "too many ..." error are the same; only extra error
//     details from items past the limit can differ.
"use strict";

const MAX_NODES = 200;
const MAX_EDGES = 400;
const MAX_GROUPS = 50;
const MAX_ID = 64;
const MAX_LABEL = 80;
const MAX_TEXT = 1000;
const MAX_TITLE = 200;
const MAX_COLOR = 32;
const MAX_ICON = 64;
// The agent only needs enough errors to fix the spec (diagram.rs MAX_ERRORS).
const MAX_ERRORS = 10;

const NODE_KINDS = [
  "service",
  "database",
  "queue",
  "cache",
  "client",
  "external",
  "storage",
  "function",
  "note",
];
const STATUSES = ["planned", "existing", "deprecated", "risk"];
const EDGE_STYLES = ["sync", "async", "data", "dependency"];
const DIRECTIONS = ["LR", "TB"];

/** Case-insensitive wire enum lookup, mirroring wire_enum!. */
function wireEnum(all, raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const found = all.find((v) => v.toLowerCase() === s.toLowerCase());
  return found === undefined ? null : found;
}

/** Trimmed non-empty text, cut to max chars with a trailing ellipsis. */
function text(value, max) {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (s === "") return null;
  return truncate(s, max);
}

function truncate(s, max) {
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  return chars.slice(0, max - 1).join("") + "\u2026";
}

/** A non-empty string or a number (models number their nodes), cut to MAX_ID. */
function idOf(value) {
  let id;
  if (typeof value === "string") id = value.trim();
  else if (typeof value === "number" && Number.isFinite(value)) id = String(value);
  else return null;
  if (id === "") return null;
  return Array.from(id).slice(0, MAX_ID).join("");
}

function number(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A bounded opaque string metadata field (color/icon). */
function metaString(value, max) {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (s === "") return null;
  return truncate(s, max);
}

/**
 * Opaque code reference metadata. Deliberately never normalized, opened or
 * validated against the filesystem: this port must stay side-effect free.
 */
function codeRef(value) {
  if (typeof value === "string") {
    const s = value.trim();
    return s === "" ? null : { path: truncate(s, 256) };
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const path = typeof value.path === "string" ? value.path.trim() : "";
    if (path === "") return null;
    const ref = { path: truncate(path, 256) };
    const line = Number.isInteger(value.line) && value.line > 0 ? value.line : null;
    const endLine = Number.isInteger(value.endLine) && value.endLine > 0 ? value.endLine : null;
    if (line !== null) ref.line = line;
    if (endLine !== null) ref.endLine = endLine;
    return ref;
  }
  return null;
}

function firstFreeEdgeId(from, to, taken) {
  const base = from + "->" + to;
  if (!taken(base)) return base;
  for (let n = 2; ; n += 1) {
    const id = base + "#" + n;
    if (!taken(id)) return id;
  }
}

/** "New node" -> "new-node", then -2, -3... until unused. */
function freshSlug(base, fallback, taken) {
  let slug = "";
  for (const c of Array.from(String(base)).flatMap((ch) => Array.from(ch.toLowerCase()))) {
    if (/[\p{L}\p{N}]/u.test(c) || c === "_") slug += c;
    else if (slug !== "" && !slug.endsWith("-")) slug += "-";
  }
  slug = slug.replace(/-+$/, "");
  slug = slug === "" ? fallback : Array.from(slug).slice(0, MAX_ID - 4).join("");
  if (!taken(slug)) return slug;
  for (let n = 2; ; n += 1) {
    const id = slug + "-" + n;
    if (!taken(id)) return id;
  }
}

class Errors {
  constructor() {
    this.list = [];
  }
  push(message) {
    if (this.list.length < MAX_ERRORS) this.list.push(message);
  }
}

/** Bounded read of a list field: excess items are not inspected (RPC bound). */
function boundedArray(value, what, max, errors) {
  if (!Array.isArray(value)) return [];
  if (value.length > max) {
    errors.push("too many " + what + " (" + value.length + ", at most " + max + ")");
    return value.slice(0, max);
  }
  return value;
}

/**
 * Resolve the gentle_ui envelope. The real wire is
 *   {kind: "diagram", title?: string, spec: {...}}
 * (mod.rs snapshot: kind defaults to "diagram", spec is the payload).
 * "type" is accepted only as a compatibility alias for older notes.
 */
function resolveSpec(payload, errors) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    errors.push("the spec must be a JSON object");
    return null;
  }
  if (!Object.prototype.hasOwnProperty.call(payload, "spec")) {
    if (payload.kind !== undefined || payload.type !== undefined) {
      const kind = payload.kind !== undefined ? payload.kind : payload.type;
      if (typeof kind !== "string" || kind.trim().toLowerCase() !== "diagram") {
        errors.push('kind "' + String(kind) + '" is not the diagram kind; only diagrams are ported');
        return null;
      }
      errors.push('envelope kind "diagram" needs a "spec" object');
      return null;
    }
    return { spec: payload, title: "" };
  }
  const kind = payload.kind !== undefined ? payload.kind : payload.type;
  if (kind !== undefined) {
    if (typeof kind !== "string" || kind.trim().toLowerCase() !== "diagram") {
      errors.push('kind "' + String(kind) + '" is not the diagram kind; only diagrams are ported');
      return null;
    }
  }
  const spec = payload.spec;
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    errors.push('"spec" must be a JSON object');
    return null;
  }
  const title = text(payload.title, MAX_TITLE) || "";
  return { spec, title };
}

/**
 * Parse a wire payload into a plain, immutable-by-convention document:
 *   {direction, title, groups[], nodes[], edges[]}
 * Returns {ok: true, doc} or {ok: false, errors[]}; never throws.
 */
function validate(payload) {
  const errors = new Errors();
  const resolved = resolveSpec(payload, errors);
  if (resolved === null) return { ok: false, errors: errors.list };
  const spec = resolved.spec;

  const nodesRaw = (() => {
    const value = spec.nodes;
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      errors.push('"nodes" must be an array');
      return [];
    }
    return boundedArray(value, "nodes", MAX_NODES, errors);
  })();
  const edgesRaw = boundedArray(spec.edges, "edges", MAX_EDGES, errors);
  const groupsRaw = boundedArray(spec.groups, "groups", MAX_GROUPS, errors);

  const direction = wireEnum(DIRECTIONS, spec.direction) || "LR";

  const groups = [];
  const groupIds = new Set();
  for (let i = 0; i < groupsRaw.length; i += 1) {
    const raw = groupsRaw[i];
    const id = raw && typeof raw === "object" ? idOf(raw.id) : null;
    if (!id) {
      errors.push("group #" + (i + 1) + " has no id");
      continue;
    }
    if (groupIds.has(id)) {
      errors.push('duplicate group id "' + id + '"');
      continue;
    }
    groupIds.add(id);
    const group = { id, label: text(raw.label, MAX_LABEL) || id };
    const description = text(raw.description, MAX_TEXT);
    if (description) group.description = description;
    const color = metaString(raw.color, MAX_COLOR);
    if (color) group.color = color;
    groups.push(group);
  }

  const nodes = [];
  const nodeIds = new Set();
  for (let i = 0; i < nodesRaw.length; i += 1) {
    const raw = nodesRaw[i];
    const id = raw && typeof raw === "object" ? idOf(raw.id) : null;
    if (!id) {
      errors.push("node #" + (i + 1) + " has no id");
      continue;
    }
    if (nodeIds.has(id)) {
      errors.push('duplicate node id "' + id + '"');
      continue;
    }
    nodeIds.add(id);
    const group = raw.group === undefined ? null : idOf(raw.group);
    if (group && !groupIds.has(group)) {
      errors.push('node "' + id + '": group "' + group + '" is not in groups');
    }
    const x = number(raw.x);
    const y = number(raw.y);
    const node = {
      id,
      label: text(raw.label, MAX_LABEL) || id,
      kind: wireEnum(NODE_KINDS, raw.kind) || "service",
    };
    if (group) node.group = group;
    const description = text(raw.description, MAX_TEXT);
    if (description) node.description = description;
    const tech = text(raw.tech, MAX_LABEL);
    if (tech) node.tech = tech;
    const status = wireEnum(STATUSES, raw.status);
    if (status) node.status = status;
    if (x !== null && y !== null) {
      node.x = x;
      node.y = y;
    }
    const ref = codeRef(raw.ref);
    if (ref) node.ref = ref;
    const color = metaString(raw.color, MAX_COLOR);
    if (color) node.color = color;
    const icon = metaString(raw.icon, MAX_ICON);
    if (icon) node.icon = icon;
    nodes.push(node);
  }

  // Explicit ids are reserved first so a generated id never collides with a
  // later explicit one (diagram.rs parse).
  const explicit = new Set();
  for (const raw of edgesRaw) {
    const id = raw && typeof raw === "object" ? idOf(raw.id) : null;
    if (id) explicit.add(id);
  }
  const edges = [];
  const edgeIds = new Set();
  for (let i = 0; i < edgesRaw.length; i += 1) {
    const raw = edgesRaw[i];
    const from = raw && typeof raw === "object" ? idOf(raw.from) : null;
    const to = raw && typeof raw === "object" ? idOf(raw.to) : null;
    if (!from || !to) {
      errors.push("edge #" + (i + 1) + ' needs both "from" and "to"');
      continue;
    }
    let id;
    const explicitId = idOf(raw.id);
    if (explicitId) {
      if (edgeIds.has(explicitId)) {
        errors.push('duplicate edge id "' + explicitId + '"');
        continue;
      }
      id = explicitId;
    } else {
      id = firstFreeEdgeId(from, to, (candidate) => explicit.has(candidate) || edgeIds.has(candidate));
    }
    edgeIds.add(id);
    for (const end of [from, to]) {
      if (!nodeIds.has(end)) {
        errors.push('edge "' + id + '": node "' + end + '" does not exist');
      }
    }
    const edge = {
      id,
      from,
      to,
      style: wireEnum(EDGE_STYLES, raw.style) || "sync",
    };
    const label = text(raw.label, MAX_LABEL);
    if (label) edge.label = label;
    const color = metaString(raw.color, MAX_COLOR);
    if (color) edge.color = color;
    edges.push(edge);
  }

  if (errors.list.length > 0) return { ok: false, errors: errors.list };
  return {
    ok: true,
    doc: {
      direction,
      title: resolved.title,
      groups,
      nodes,
      edges,
    },
  };
}

class ArchitectureSpecError extends Error {
  constructor(errors) {
    super(errors.join("; "));
    this.name = "ArchitectureSpecError";
    this.code = "ARCH_SPEC_INVALID";
    this.errors = errors.slice();
  }
}

/** Parse or throw ArchitectureSpecError (errors capped like upstream). */
function create(payload) {
  const result = validate(payload);
  if (!result.ok) throw new ArchitectureSpecError(result.errors);
  return result.doc;
}

function cloneDoc(doc) {
  return {
    direction: doc.direction,
    title: doc.title,
    groups: doc.groups.map((g) => ({ ...g })),
    nodes: doc.nodes.map((n) => ({ ...n })),
    edges: doc.edges.map((e) => ({ ...e })),
  };
}

function findNode(doc, id) {
  return doc.nodes.find((n) => n.id === id) || null;
}

/**
 * Immutable move: pins one node at (x, y). The auto layout of every other
 * node is computed as if none were pinned, so moving one never reflows the
 * rest (same rule as layout.rs).
 */
function move(doc, id, x, y) {
  if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
    throw new TypeError("move(doc, id, x, y) needs two finite numbers");
  }
  if (!findNode(doc, id)) throw new Error('no node with id "' + id + '"');
  const next = cloneDoc(doc);
  for (const node of next.nodes) {
    if (node.id === id) {
      node.x = x;
      node.y = y;
    }
  }
  return next;
}

/** Immutable rename of a node (or a group, as a documented extension). */
function rename(doc, id, label) {
  const cleaned = typeof label === "string" ? label.trim() : "";
  if (cleaned === "") throw new TypeError("rename(doc, id, label) needs a non-empty label");
  const next = cloneDoc(doc);
  const node = next.nodes.find((n) => n.id === id);
  if (node) {
    node.label = truncate(cleaned, MAX_LABEL);
    return next;
  }
  const group = next.groups.find((g) => g.id === id);
  if (group) {
    group.label = truncate(cleaned, MAX_LABEL);
    return next;
  }
  throw new Error('no node or group with id "' + id + '"');
}

/** The payload/doc contract, plus the geometry shape produced by layout.js. */
function schema() {
  return {
    name: "rune-architecture-model",
    origin:
      "Port of crates/core/src/genui/diagram.rs at Gentleman-Programming/gentle-shell-gpui c8eb9c70baff1171da3e3542fdf7ffdbc9c70899 (MIT)",
    wire: {
      envelope: {
        kind: "\"diagram\" (required if envelope is used; \"type\" accepted as a legacy alias)",
        title: "optional string, capped at " + MAX_TITLE + " chars",
        spec: { direction: "LR|TB", groups: [], nodes: [], edges: [] },
      },
      spec: {
        direction: "\"LR\" | \"TB\" (case-insensitive), default LR",
        groups: [{ id: "unique string", label: "optional", description: "optional", color: "optional metadata" }],
        nodes: [
          {
            id: "unique string or number",
            label: "optional, defaults to id",
            kind: NODE_KINDS.join("|"),
            group: "optional group id",
            description: "optional",
            tech: "optional",
            status: STATUSES.join("|"),
            ref: "opaque metadata; never resolved or read",
            color: "opaque metadata",
            icon: "opaque metadata",
            x: "number; with y, pins the node",
            y: "number; with x, pins the node",
          },
        ],
        edges: [
          {
            id: "optional; generated as from->to[#n]",
            from: "node id",
            to: "node id",
            label: "optional",
            style: EDGE_STYLES.join("|"),
            color: "opaque metadata",
          },
        ],
      },
    },
    limits: { MAX_NODES, MAX_EDGES, MAX_GROUPS, MAX_ID, MAX_LABEL, MAX_TEXT, MAX_TITLE, MAX_ERRORS },
    api: {
      schema: "() => contract",
      create: "(payload) => doc",
      validate: "(payload) => {ok, errors?, doc?}",
      geometry: "(doc) => {direction, nodes, groups, edges, bounds}",
      move: "(doc, id, x, y) => doc",
      rename: "(doc, id, label) => doc",
    },
    doc: {
      direction: "LR|TB",
      title: "string",
      groups: [{ id: "string", label: "string" }],
      nodes: [{ id: "string", label: "string", kind: "string", x: "optional pinned", y: "optional pinned" }],
      edges: [{ id: "string", from: "string", to: "string", style: "string" }],
    },
    geometry: {
      nodes: "[{...node, x, y, w, h}]",
      groups: "[{...group, x, y, w, h}] (groups with members only)",
      edges: "[{...edge, points: [[x, y], ...], segments: [cubic], labelAt: [x, y]|null, endDirection: [x, y], path: \"M...C...\"}]",
      bounds: "{x, y, w, h}",
    },
  };
}

module.exports = {
  MAX_NODES,
  MAX_EDGES,
  MAX_GROUPS,
  MAX_ID,
  MAX_LABEL,
  MAX_TEXT,
  MAX_TITLE,
  MAX_ERRORS,
  NODE_KINDS,
  STATUSES,
  EDGE_STYLES,
  DIRECTIONS,
  ArchitectureSpecError,
  schema,
  validate,
  create,
  move,
  rename,
  // Internals shared with the layout port and tests; not part of the wire.
  __internals: { truncate, idOf, text, firstFreeEdgeId, freshSlug, wireEnum, metaString, codeRef },
};
