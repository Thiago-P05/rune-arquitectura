// Architecture panel: integration wrapper for the ported Gentle Shell diagram.
//
// The view (architecture-view.js/art.js) and the model/layout (architecture-model.js/
// architecture-layout.js) are a native JavaScript port of Gentle Shell v0.1.31
// (Gentleman-Programming/gentle-shell-gpui, commit c8eb9c70baff1171da3e3542fdf7ffdbc9c70899,
// MIT). This file only integrates them with Rune: a separate panel, a separate Store
// ("architectures") with its own per-board read-only lock ("architectureLocks"),
// per-diagram history, session/server guards and the architecture_diagram MCP tool. No GPUI, Rust, filesystem or network access runs here;
// color/icon/ref values stay opaque metadata and are never read or resolved.
"use strict";
const arch = require("./architecture-layout");
const art = require("./architecture-art");
const { createArchitectureView } = require("./architecture-view");
const { sameDoc } = require("./draw");
const m = require("./model");
const nodeOps = require("./architecture-actions");
const legacyImport = require("./legacy-import");

const LIMITS = {
    documents: 24,          // diagrams kept per board
    documentBytes: 128 * 1024,
    listBytes: 512 * 1024,
    coordinate: 1e6,        // a pinned node must be within +-1e6 document points
    geometry: 1e7,          // any derived layout coordinate must stay finite and bounded
    history: 40,
};
const TOOL = "architecture_diagram";
const DESCRIPTION = [
    "Append one architecture diagram to this session's Arquitectura panel in OpenCode (Rune):",
    "the side panel next to the chat, not the transcript. Each call adds a NEW diagram to the",
    "board's list (it never replaces or edits an existing one) and selects it. It uses the",
    "Gentle Shell diagram envelope {kind:'diagram', title?, spec:{direction, groups, nodes,",
    "edges}} with the real enums; positions x/y are optional pins. If the panel is not open and",
    "visible for the calling session, it fails without changing anything; open it with",
    "/arquitectura. Colors, icons and refs are opaque metadata: they are stored, never opened."
].join(" ");

function fail(path, message) {
    throw new Error(TOOL + ": " + path + ": " + message);
}
function plain(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function only(value, path, allowed) {
    if (!plain(value)) fail(path, "expected a JSON object");
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) fail(path + "." + key, "unsupported key");
    }
    return value;
}
function utf8(value) {
    let n = 0;
    for (const ch of value) {
        const cp = ch.codePointAt(0);
        n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    }
    return n;
}
function bytesOf(value) {
    return utf8(JSON.stringify(value));
}

const GROUP_KEYS = ["id", "label", "description", "color"];
const NODE_KEYS = ["id", "label", "kind", "group", "description", "tech", "status", "ref", "color", "icon", "x", "y"];
const EDGE_KEYS = ["id", "from", "to", "label", "style", "color"];
const REF_KEYS = ["path", "line", "endLine"];

function string(value, path, max) {
    if (typeof value !== "string") fail(path, "expected a string");
    if (Array.from(value).length > max) fail(path, "at most " + max + " characters");
    return value;
}
function identifier(value, path) {
    if (typeof value === "string") return string(value, path, 64);
    if (typeof value === "number" && Number.isFinite(value)) return value;
    fail(path, "expected a string or a finite number");
}
function member(value, path, list) {
    if (!list.includes(value)) fail(path, "expected one of " + list.join(", "));
    return value;
}
function ref(value, path) {
    if (typeof value === "string") return string(value, path, 256);
    if (!plain(value)) fail(path, "expected a string or an object");
    only(value, path, REF_KEYS);
    string(value.path, path + ".path", 256);
    for (const key of ["line", "endLine"]) {
        if (value[key] !== undefined && (!Number.isInteger(value[key]) || value[key] < 1)) {
            fail(path + "." + key, "expected a positive integer");
        }
    }
    return value;
}

/** Rejects keys/types/enums outside the narrow tool contract before the model normalizes. */
function inspectSpec(spec) {
    only(spec, "spec", ["direction", "groups", "nodes", "edges"]);
    if (spec.direction !== undefined) member(spec.direction, "spec.direction", arch.DIRECTIONS);
    for (const field of ["groups", "nodes", "edges"]) {
        if (spec[field] !== undefined && !Array.isArray(spec[field])) fail("spec." + field, "expected an array");
    }
    if (spec.groups !== undefined && Array.isArray(spec.groups)) {
        spec.groups.forEach((group, i) => {
            if (!plain(group)) return;
            const path = "spec.groups[" + i + "]";
            only(group, path, GROUP_KEYS);
            if ("id" in group) identifier(group.id, path + ".id");
            if (group.label !== undefined) string(group.label, path + ".label", 80);
            if (group.description !== undefined) string(group.description, path + ".description", 1000);
            if (group.color !== undefined) string(group.color, path + ".color", 32);
        });
    }
    if (spec.nodes !== undefined && Array.isArray(spec.nodes)) {
        spec.nodes.forEach((node, i) => {
            if (!plain(node)) return;
            const path = "spec.nodes[" + i + "]";
            only(node, path, NODE_KEYS);
            if ("id" in node) identifier(node.id, path + ".id");
            if (node.label !== undefined) string(node.label, path + ".label", 80);
            if (node.kind !== undefined) member(node.kind, path + ".kind", arch.NODE_KINDS);
            if (node.group !== undefined) identifier(node.group, path + ".group");
            if (node.description !== undefined) string(node.description, path + ".description", 1000);
            if (node.tech !== undefined) string(node.tech, path + ".tech", 80);
            if (node.status !== undefined) member(node.status, path + ".status", arch.STATUSES);
            if (node.ref !== undefined) ref(node.ref, path + ".ref");
            if (node.color !== undefined) string(node.color, path + ".color", 32);
            if (node.icon !== undefined) string(node.icon, path + ".icon", 64);
            for (const axis of ["x", "y"]) {
                if (node[axis] !== undefined) {
                    if (typeof node[axis] !== "number" || !Number.isFinite(node[axis])) {
                        fail(path + "." + axis, "expected a finite number");
                    }
                    if (Math.abs(node[axis]) > LIMITS.coordinate) {
                        fail(path + "." + axis, "must be within +-" + LIMITS.coordinate + " document points");
                    }
                }
            }
        });
    }
    if (spec.edges !== undefined && Array.isArray(spec.edges)) {
        spec.edges.forEach((edge, i) => {
            if (!plain(edge)) return;
            const path = "spec.edges[" + i + "]";
            only(edge, path, EDGE_KEYS);
            if (edge.id !== undefined) string(edge.id, path + ".id", 64);
            if ("from" in edge) identifier(edge.from, path + ".from");
            if ("to" in edge) identifier(edge.to, path + ".to");
            if (edge.label !== undefined) string(edge.label, path + ".label", 80);
            if (edge.style !== undefined) member(edge.style, path + ".style", arch.EDGE_STYLES);
            if (edge.color !== undefined) string(edge.color, path + ".color", 32);
        });
    }
}

/** The real wire envelope for the cleaned document. Deterministic for Store comparison. */
function wire(doc) {
    return {
        kind: "diagram",
        title: doc.title || "",
        spec: {
            direction: doc.direction,
            groups: doc.groups.map((g) => ({ ...g })),
            nodes: doc.nodes.map((n) => ({ ...n })),
            edges: doc.edges.map((e) => ({ ...e })),
        },
    };
}

function checkGeometry(doc) {
    const g = arch.geometry(doc);
    const number = (value, path) => {
        if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > LIMITS.geometry) {
            fail(path, "the layout produced a coordinate outside the supported range");
        }
    };
    for (const n of g.nodes) {
        number(n.x, 'node "' + n.id + '" x');
        number(n.y, 'node "' + n.id + '" y');
        number(n.w, 'node "' + n.id + '" width');
        number(n.h, 'node "' + n.id + '" height');
    }
    for (const group of g.groups) {
        number(group.x, 'group "' + group.id + '" x');
        number(group.y, 'group "' + group.id + '" y');
        number(group.w, 'group "' + group.id + '" width');
        number(group.h, 'group "' + group.id + '" height');
    }
    for (const e of g.edges) {
        for (const [x, y] of e.points) {
            number(x, 'edge "' + e.id + '" x');
            number(y, 'edge "' + e.id + '" y');
        }
        number(e.endDirection[0], 'edge "' + e.id + '" direction');
        number(e.endDirection[1], 'edge "' + e.id + '" direction');
    }
    number(g.bounds.x, "bounds x");
    number(g.bounds.y, "bounds y");
    number(g.bounds.w, "bounds width");
    number(g.bounds.h, "bounds height");
    return g;
}

/** Validates one tool document: unknown keys, real enums/limits, sane coords and size. */
function checkDoc(doc) {
    for (const node of doc.nodes) {
        if (node.x !== undefined && node.y !== undefined) {
            if (Math.abs(node.x) > LIMITS.coordinate || Math.abs(node.y) > LIMITS.coordinate) {
                fail('node "' + node.id + '"', "the pinned position must be within +-" + LIMITS.coordinate + " document points");
            }
        }
    }
    const bytes = bytesOf(wire(doc));
    if (bytes > LIMITS.documentBytes) {
        fail("document", "too large (" + bytes + " bytes, at most " + LIMITS.documentBytes + ")");
    }
    checkGeometry(doc);
    return doc;
}

/** Strict tool payload: envelope {kind?, title?, spec} with no selectors or actions. */
function parseInput(payload) {
    only(payload, "payload", ["kind", "title", "spec"]);
    if (payload.kind !== undefined && payload.kind !== "diagram") {
        fail("payload.kind", 'only the "diagram" kind is supported');
    }
    if (!Object.prototype.hasOwnProperty.call(payload, "spec")) {
        fail("payload", 'expected a "spec" object (the gentle_ui envelope)');
    }
    if (payload.title !== undefined) string(payload.title, "payload.title", 200);
    if (!plain(payload.spec)) fail("payload.spec", "expected a JSON object");
    inspectSpec(payload.spec);
    const result = arch.validate(payload);
    if (!result.ok) throw new Error(TOOL + ": " + result.errors.join("; "));
    return checkDoc(result.doc);
}

/**
 * Store value -> documents. Invalid entries are ignored (and left untouched until an edit).
 * The original entry is kept for content comparison so a Store key reorder is not a change.
 */
function loadList(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const blocked = raw !== undefined && raw !== null && !Array.isArray(raw);
    const docs = [];
    const stored = [];
    const rawIndex = [];
    // Keep the most recent diagrams; the scan is bounded even for a corrupted Store.
    // The original list is returned untouched so append/edit can preserve unknown entries.
    let scanned = 0;
    for (let i = list.length - 1; i >= 0 && docs.length < LIMITS.documents && scanned < 1024; i -= 1, scanned += 1) {
        const entry = list[i];
        const result = arch.validate(entry);
        if (!result.ok) continue;
        try {
            checkDoc(result.doc);
        } catch (_) {
            continue;
        }
        docs.unshift(result.doc);
        stored.unshift(entry);
        rawIndex.unshift(i);
    }
    return { docs, stored, rawIndex, raw: list, blocked };
}

const PANEL = "architecture";

function schema() {
    const id = { anyOf: [{ type: "string", minLength: 1, maxLength: 64 }, { type: "number" }] };
    const color = { type: "string", minLength: 1, maxLength: 32, description: "Opaque color metadata; stored, never resolved." };
    const title = { type: "string", maxLength: 200, description: "Optional diagram title." };
    const position = { type: "number", minimum: -LIMITS.coordinate, maximum: LIMITS.coordinate, description: "Optional pin in document points; x and y together pin the node." };
    const group = {
        type: "object", additionalProperties: false, required: ["id"],
        properties: {
            id, label: { type: "string", maxLength: 80 }, description: { type: "string", maxLength: 1000 },
            color,
        },
    };
    const ref = {
        anyOf: [
            { type: "string", maxLength: 256, description: "Opaque code reference; never read or opened." },
            {
                type: "object", additionalProperties: false, required: ["path"],
                properties: {
                    path: { type: "string", minLength: 1, maxLength: 256 },
                    line: { type: "integer", minimum: 1 },
                    endLine: { type: "integer", minimum: 1 },
                },
            },
        ],
        description: "Opaque metadata kept by the parser; it is never evaluated, resolved or opened.",
    };
    const node = {
        type: "object", additionalProperties: false, required: ["id"],
        properties: {
            id, label: { type: "string", maxLength: 80 },
            kind: { type: "string", enum: arch.NODE_KINDS, description: "Node kind. Default service." },
            group: { ...id, description: "Optional group id that must exist in groups." },
            description: { type: "string", maxLength: 1000 },
            tech: { type: "string", maxLength: 80 },
            status: { type: "string", enum: arch.STATUSES },
            ref,
            color,
            icon: { type: "string", minLength: 1, maxLength: 64, description: "Opaque icon metadata; never loaded." },
            x: position, y: position,
        },
    };
    const edge = {
        type: "object", additionalProperties: false, required: ["from", "to"],
        properties: {
            id: { type: "string", minLength: 1, maxLength: 64 },
            from: id, to: id,
            label: { type: "string", maxLength: 80 },
            style: { type: "string", enum: arch.EDGE_STYLES, description: "Edge style. Default sync." },
            color,
        },
    };
    return {
        type: "object", additionalProperties: false, required: ["spec"],
        properties: {
            kind: { const: "diagram", description: 'Optional; if present it must be "diagram".' },
            title,
            spec: {
                type: "object", additionalProperties: false,
                properties: {
                    direction: { type: "string", enum: arch.DIRECTIONS, description: "Layout direction. Default LR." },
                    groups: { type: "array", maxItems: arch.MAX_GROUPS, items: group },
                    nodes: { type: "array", maxItems: arch.MAX_NODES, items: node },
                    edges: { type: "array", maxItems: arch.MAX_EDGES, items: edge },
                },
            },
        },
    };
}

module.exports = function create(ctx) {
    const layout = ctx.GetService("Layout");
    const servers = ctx.GetService("Servers");
    const store = ctx.GetService("Store").SessionValue("architectures", []);
    // Marks one legacy import per board so a second render never repeats it. Its own
    // session Store: no lock, diagram or free-canvas data is touched.
    let legacyMarks = null;
    try { legacyMarks = ctx.GetService("Store").SessionValue("legacyImports", false); } catch (_) { legacyMarks = null; }
    // One lock per board (project + server, which the host scopes on its own). Acquired on the
    // first render, not during setup, so setup registers only the stores it had before; the
    // manifest's [[stores]] line lands in a final serial step (documentation for the host,
    // which keeps the value either way). An older host that refuses the name falls back to an
    // in-memory lock instead of a button that does nothing.
    let lockStore = null, lockResolved = false, lockAvailable = false;
    const signal = ctx.CreateSignal();
    const view = createArchitectureView(ctx, {
        onEdit(next) { edit(next); },
        onUndo() { undo(); },
        onRedo() { redo(); },
        onPrev() { go(-1); },
        onNext() { go(1); },
        onCreateNode(fields) { return createNode(fields); },
        onPatchNode(id, fields) { return patchNode(id, fields); },
        onConnect(fromId, toId) { return connectNodes(fromId, toId); },
        onDeleteNode(id) { return deleteNode(id); },
        onToggleLock() { return toggleLock(); },
        onDelete(mode) { return deleteDiagram(mode); },
        onAsk(id) { return ask(id); },
        onExport(options) { return share(options); },
    });
    const refresh = () => signal.Fire();
    let active = null, s = null, stamp = 0, rev = 0, sharePending = null;
    let rendered = null; // {identity, index, doc} of the last successful render
    const panel = { open: false, state: "closed", sessionId: "", directory: "", key: null, w: 1, h: 1, server: "" };
    // Reads the diagrams the old Canvas plugin kept in "architectures" through the
    // "rune-canvas.legacyArchitectures" contract. It writes only into an empty local
    // Store, never overwrites, and retries on the next render while the contract is
    // not active (Changed wakes the open panel, no timers or polling).
    const legacy = legacyImport({
        store, marks: legacyMarks,
        contracts: () => service("Contracts"),
        refresh: () => refresh(),
        open: () => panel.open,
    });

    function dirty() { rev++; refresh(); }
    function errorText(error) { return String(error && error.message || error); }
    function service(name) {
        try { return ctx.GetService(name) || null; } catch (_) { return null; }
    }
    function toast(kind, title, text) {
        const toasts = service("Toast");
        const show = toasts && toasts[kind];
        if (typeof show !== "function") return false;
        try { show.call(toasts, title, text); return true; } catch (_) { return false; }
    }
    // The lock can change from another window. The subscription fires only for this board's key
    // and the Store read in every render keeps the value current without a reload.
    function lockService() {
        if (lockResolved) return lockStore;
        lockResolved = true;
        try {
            lockStore = ctx.GetService("Store").SessionValue("architectureLocks", false);
            lockAvailable = !!(lockStore && typeof lockStore.Get === "function" && typeof lockStore.Set === "function");
        } catch (_) { lockStore = null; lockAvailable = false; }
        if (lockStore && lockStore.Changed && typeof lockStore.Changed.Connect === "function") {
            try {
                lockStore.Changed.Connect((id) => {
                    if (panel.open && (!id || id === panel.key)) refresh();
                });
            } catch (_) { /* older host: every render still reads the value */ }
        }
        return lockStore;
    }
    // Fresh read, also right before any write: another window may have locked the board while
    // a gesture was in progress. The default is the in-memory fallback for an undeclared store.
    function lockedNow() {
        const service = lockService();
        if (!panel.key || !service || !lockAvailable) return !!(s && s.lock);
        try {
            const value = !!service.Get(panel.key);
            if (s) s.lock = value;
            return value;
        } catch (_) {
            lockAvailable = false;
            return !!(s && s.lock);
        }
    }
    // Persist the board lock. A host that refuses the undeclared store (until the manifest's
    // [[stores]] line lands) keeps working in memory: a write that does not read back makes
    // the store untrusted instead of leaving a button that silently does nothing.
    function saveLock(value) {
        if (s) s.lock = !!value;
        const service = lockService();
        if (!service || !lockAvailable || !panel.key) return;
        try {
            service.Set(panel.key, !!value);
            if (!!service.Get(panel.key) !== !!value) lockAvailable = false;
        } catch (_) { lockAvailable = false; }
    }
    // Manual edits never throw into the host: they leave a notice and let the panel refresh.
    function reject(message) {
        if (s) s.notice = message;
        if (panel.open) refresh();
        return false;
    }
    // The same destination and the same rendered document must still be current. This is the
    // manual-edit equivalent of call()'s server/session/Store guards. It allows an empty board
    // so the first node can be created with the same guards.
    function boardGuard() {
        const server = servers.Current() || "";
        if (server !== panel.server) return reject("the window's server changed since the panel rendered; the change was discarded");
        if (!panel.open) return reject("the Arquitectura panel is not open; the change was discarded");
        if (panelState() !== "visible") return reject("the Arquitectura panel is not on screen for this session; the change was discarded");
        if (s && s.blocked) return reject("the architectures Store value is not a list; nothing was written");
        if (!s) return reject("the Arquitectura board has no state; nothing was written");
        const id = m.key(panel.directory, panel.sessionId);
        if (active !== JSON.stringify([server, id]) || s.key !== panel.key || id !== panel.key) {
            return reject("the Arquitectura panel identity changed; the change was discarded");
        }
        const shown = s.docs[s.index] || null;
        if (!rendered || rendered.identity !== active || rendered.index !== s.index || shown !== rendered.doc) {
            return reject("the visible diagram changed since it was rendered; the change was discarded");
        }
        return true;
    }
    // Every write (drag, rename, patch, add, undo/redo) passes the lock and the board guards.
    function editable() {
        if (lockedNow()) return reject("the board is locked (read-only); unlock it in the panel to edit");
        if (!boardGuard()) return false;
        if (!s.docs.length) return reject("the Arquitectura board has no diagram to edit; nothing was written");
        return true;
    }
    function newState(key) {
        return { key, docs: [], stored: [], rawIndex: [], raw: [], history: [], index: 0, notice: "", blocked: false, lock: false };
    }
    function clampIndex() {
        if (!s) return;
        if (s.docs.length === 0) s.index = 0;
        else if (s.index >= s.docs.length) s.index = s.docs.length - 1;
        else if (s.index < 0) s.index = 0;
    }
    function history() {
        if (!s || !s.docs.length) return null;
        return s.history[s.index] || { past: [], future: [] };
    }
    // The raw list reaches the Store only here, after the lock is read again: a board locked in
    // another window while a gesture ran is never overwritten.
    function writeRaw(raw) {
        if (!panel.key) return false;
        if (lockedNow()) {
            if (s) s.notice = "the board was locked in another window; the change was discarded";
            return false;
        }
        store.Set(panel.key, raw);
        stamp = store.Version();
        return true;
    }
    // Reload the Store list, reusing the objects (and history) of unchanged entries so a doc's
    // identity survives an unrelated external append.
    function reload(raw) {
        const next = loadList(raw);
        if (!s) { s = newState(panel.key); }
        const docs = [], historyList = [];
        for (let i = 0; i < next.docs.length; i++) {
            if (i < s.docs.length && sameDoc(s.stored[i], next.stored[i])) {
                docs.push(s.docs[i]);
                historyList.push(s.history[i] || { past: [], future: [] });
            } else {
                docs.push(next.docs[i]);
                historyList.push({ past: [], future: [] });
            }
        }
        s.docs = docs; s.stored = next.stored; s.rawIndex = next.rawIndex;
        s.raw = next.raw; s.history = historyList; s.blocked = next.blocked;
        clampIndex();
    }
    // An external write to the same board wins. Never persist a stale document over it.
    function reconcile() {
        if (!panel.key) return true;
        const current = store.Version();
        if (current === stamp) return true;
        const latest = store.Get(panel.key);
        if (sameDoc(latest, s.raw)) { stamp = current; return true; }
        s.notice = "the board changed in another window; the local change was discarded";
        reload(latest); stamp = current; rev++; refresh();
        return false;
    }
    function edit(next) {
        if (!editable()) return false;
        if (!reconcile()) return false;
        let candidate;
        try {
            checkDoc(next);
            candidate = wire(next);
        } catch (error) {
            return reject("the edit was rejected: " + errorText(error));
        }
        const at = s.rawIndex[s.index];
        if (!Number.isInteger(at) || at < 0 || at >= s.raw.length) {
            return reject("the visible diagram has no Store entry; the change was discarded");
        }
        const raw = s.raw.slice();
        raw[at] = candidate;
        if (bytesOf(raw) > LIMITS.listBytes) {
            return reject("the diagram list would exceed " + LIMITS.listBytes + " bytes; the change was discarded");
        }
        if (!writeRaw(raw)) { refresh(); return false; }
        const h = history();
        h.past.push(s.docs[s.index]);
        if (h.past.length > LIMITS.history) h.past.shift();
        h.future = [];
        s.docs[s.index] = next;
        s.stored[s.index] = candidate;
        s.raw = raw;
        s.notice = "";
        dirty();
        return true;
    }
    function step(back) {
        if (!s || !s.docs.length) return false;
        if (!editable()) return false;
        if (!reconcile()) return false;
        const h = history();
        const from = back ? h.past : h.future;
        if (!from.length) return false;
        const candidate = from[from.length - 1];
        let candidateWire;
        try {
            checkDoc(candidate);
            candidateWire = wire(candidate);
        } catch (error) {
            return reject("the change was rejected: " + errorText(error));
        }
        const at = s.rawIndex[s.index];
        if (!Number.isInteger(at) || at < 0 || at >= s.raw.length) {
            return reject("the visible diagram has no Store entry; the change was discarded");
        }
        const raw = s.raw.slice();
        raw[at] = candidateWire;
        if (bytesOf(raw) > LIMITS.listBytes) {
            return reject("the diagram list would exceed " + LIMITS.listBytes + " bytes; the change was discarded");
        }
        if (!writeRaw(raw)) { refresh(); return false; }
        (back ? h.future : h.past).push(s.docs[s.index]);
        from.pop();
        s.docs[s.index] = candidate;
        s.stored[s.index] = candidateWire;
        s.raw = raw;
        s.notice = "";
        dirty();
        return true;
    }
    const undo = () => step(true);
    const redo = () => step(false);
    function go(direction) {
        if (!s || s.docs.length < 2) return false;
        const index = s.index + direction;
        if (index < 0 || index >= s.docs.length) return false;
        s.index = index; dirty();
        return true;
    }
    // A node added from the card. It is one undo step: on an empty board the board gains a
    // "Diagrama nuevo" diagram whose history starts at the empty diagram (undo leaves it empty
    // and never touches earlier diagrams); on an existing diagram the previous document is the
    // step. The returned id is the one the view selects and centres.
    function createNode(fields) {
        if (lockedNow()) return reject("the board is locked (read-only); the node was not added");
        if (!boardGuard()) return false;
        if (!reconcile()) return false;
        const doc = s.docs[s.index] || null;
        const taken = new Set(doc ? doc.nodes.map((n) => n.id) : []);
        const built = nodeOps.createNode(fields, doc, taken);
        if (!built.ok) return reject("the node was not added: " + built.error);
        const node = built.node;
        const next = doc
            ? { direction: doc.direction, title: doc.title,
                groups: doc.groups.map((g) => ({ ...g })),
                nodes: doc.nodes.map((n) => ({ ...n })).concat([node]),
                edges: doc.edges.map((e) => ({ ...e })) }
            : { direction: "LR", title: "Diagrama nuevo", groups: [], nodes: [node], edges: [] };
        let candidate;
        try {
            checkDoc(next);
            candidate = wire(next);
        } catch (error) {
            return reject("the node was not added: " + errorText(error));
        }
        if (!doc) {
            if (s.docs.length >= LIMITS.documents) {
                return reject("the board already has " + LIMITS.documents + " diagrams (at most " + LIMITS.documents + "); the node was not added");
            }
            const raw = s.raw.concat([candidate]);
            if (bytesOf(raw) > LIMITS.listBytes) {
                return reject("the diagram list would exceed " + LIMITS.listBytes + " bytes; the node was not added");
            }
            if (!writeRaw(raw)) { refresh(); return false; }
            const empty = { direction: "LR", title: "Diagrama nuevo", groups: [], nodes: [], edges: [] };
            s.raw = raw;
            s.docs.push(next);
            s.stored.push(candidate);
            s.rawIndex.push(raw.length - 1);
            s.history.push({ past: [empty], future: [] });
            s.index = s.docs.length - 1;
            s.notice = "";
            dirty();
            return node.id;
        }
        const at = s.rawIndex[s.index];
        if (!Number.isInteger(at) || at < 0 || at >= s.raw.length) {
            return reject("the visible diagram has no Store entry; the node was not added");
        }
        const raw = s.raw.slice();
        raw[at] = candidate;
        if (bytesOf(raw) > LIMITS.listBytes) {
            return reject("the diagram list would exceed " + LIMITS.listBytes + " bytes; the node was not added");
        }
        if (!writeRaw(raw)) { refresh(); return false; }
        const h = history();
        h.past.push(s.docs[s.index]);
        if (h.past.length > LIMITS.history) h.past.shift();
        h.future = [];
        s.docs[s.index] = next;
        s.stored[s.index] = candidate;
        s.raw = raw;
        s.notice = "";
        dirty();
        return node.id;
    }
    // Fields arrive already narrowed by the view; the same enum/group/label rules are enforced
    // again here. A rejected patch leaves the document, history and Store untouched.
    function patchNode(id, fields) {
        if (lockedNow()) return reject("the board is locked (read-only); the change was not applied");
        if (!editable()) return false;
        if (!reconcile()) return false;
        const result = nodeOps.patchDoc(s.docs[s.index], id, fields);
        if (!result.ok) return reject("the change was rejected: " + result.error);
        if (!result.changed) return true;
        return edit(result.doc);
    }
    // Remove one node from the visible diagram. The helper is pure; the panel owns the same
    // guards as patch/connect and lets edit() validate and persist with one undo step.
    function deleteNode(id) {
        if (lockedNow()) return reject("the board is locked (read-only); the node was not deleted");
        if (!editable()) return false;
        if (!reconcile()) return false;
        const result = nodeOps.deleteNode(s.docs[s.index], id);
        if (!result.ok) return reject("the node was not deleted: " + result.error);
        if (!result.changed) return true;
        return edit(result.doc);
    }
    // A manual connection drawn from the future port handles. It is one atomic undo step:
    // both endpoints must exist in the diagram that was rendered, differ, and not repeat the
    // same direction. The helper also enforces MAX_EDGES; edit() enforces the document/list
    // byte caps and persists the previous document as the only history entry. A rejection
    // leaves the Store, the history and the lock untouched.
    function connectNodes(fromId, toId) {
        if (lockedNow()) return reject("the board is locked (read-only); the connection was not added");
        if (!editable()) return false;
        if (!reconcile()) return false;
        const result = nodeOps.connectEdge(s.docs[s.index], fromId, toId);
        if (!result.ok) return reject("the connection was not added: " + result.error);
        return edit(result.doc);
    }
    // The lock is a board value, not a document field: flipping it never rewrites a diagram.
    function toggleLock() {
        if (!s || !panel.open) return reject("the Arquitectura panel is not open; the lock was not changed");
        if (panelState() !== "visible") return reject("the Arquitectura panel is not on screen for this session; the lock was not changed");
        const server = servers.Current() || "";
        const id = m.key(panel.directory, panel.sessionId);
        if (server !== panel.server) return reject("the window's server changed since the panel rendered; the lock was not changed");
        if (active !== JSON.stringify([server, id]) || s.key !== panel.key || id !== panel.key) {
            return reject("the Arquitectura panel identity changed; the lock was not changed");
        }
        const next = !lockedNow();
        saveLock(next);
        s.notice = "";
        rev++;
        refresh();
        return true;
    }
    // Explicit deletion, always confirmed by the view. "one" removes only the visible diagram's
    // own raw entry; "all" empties this board's list. Other boards, servers, the lock and the
    // legacy copy kept by the Canvas plugin are untouched. The raw list is written once; on a
    // failed write the in-memory state is left exactly as it was.
    function deleteDiagram(mode) {
        if (mode !== "one" && mode !== "all") return reject("the delete mode is not supported; nothing was deleted");
        if (lockedNow()) return reject("the board is locked (read-only); nothing was deleted");
        if (!s || !s.docs.length) return reject("the Arquitectura board has no diagram to delete; nothing was written");
        if (!editable()) return false;
        if (!reconcile()) return false;
        if (mode === "all") {
            const raw = [];
            if (!writeRaw(raw)) { refresh(); return false; }
            // Best effort: the board never reimports the old Canvas list after an explicit
            // delete, even if it was populated before the legacy contract became active.
            try { legacy.skip(panel.key, active); } catch (_) { /* memory mark still applies */ }
            s.docs = []; s.stored = []; s.rawIndex = []; s.history = [];
            s.raw = raw; s.index = 0; s.notice = "";
            dirty();
            return true;
        }
        const at = s.rawIndex[s.index];
        if (!Number.isInteger(at) || at < 0 || at >= s.raw.length) {
            return reject("the visible diagram has no Store entry; nothing was deleted");
        }
        const raw = s.raw.slice();
        raw.splice(at, 1);
        // Deleting never grows the list, but the result still has to be a valid list under the
        // same cap the other writes enforce before it reaches the Store.
        if (!Array.isArray(raw) || bytesOf(raw) > LIMITS.listBytes) {
            return reject("the diagram list would exceed " + LIMITS.listBytes + " bytes; nothing was deleted");
        }
        if (!writeRaw(raw)) { refresh(); return false; }
        try { legacy.skip(panel.key, active); } catch (_) { /* memory mark still applies */ }
        const removed = s.index;
        s.docs.splice(removed, 1);
        s.stored.splice(removed, 1);
        // The list shifts: every remaining diagram keeps its own history, at its new position.
        s.history.splice(removed, 1);
        s.rawIndex = s.rawIndex.filter((_, i) => i !== removed).map((value) => (value > at ? value - 1 : value));
        s.raw = raw;
        clampIndex();
        s.notice = "";
        dirty();
        return true;
    }
    // "Preguntar" writes a bounded textual citation into this session's draft. It never sends a
    // message, never replaces the draft and never opens a ref, URL or path.
    function sameChat() {
        if (!panel.open || panelState() !== "visible") {
            toast("Error", "El panel no está visible", "Abrí /arquitectura en esta sesión y volvé a intentar.");
            return false;
        }
        if ((servers.Current() || "") !== panel.server) {
            toast("Error", "La ventana cambió de servidor", "Volvé a abrir el panel de este servidor.");
            return false;
        }
        const sessions = service("Sessions");
        if (sessions && typeof sessions.Routed === "function") {
            let routed = null;
            try { routed = sessions.Routed(); } catch (_) { routed = null; }
            if (routed && routed.id && routed.id !== panel.sessionId) {
                toast("Error", "El chat visible es de otra sesión", "Abrí el chat de esta sesión para citar el nodo.");
                return false;
            }
        }
        const composer = service("Composer");
        if (composer && typeof composer.Directory === "function") {
            let directory = null;
            try { directory = composer.Directory(); } catch (_) { directory = null; }
            if (typeof directory === "string" && directory && directory !== panel.directory) {
                toast("Error", "El chat visible es de otra carpeta", "Abrí el chat de este proyecto para citar el nodo.");
                return false;
            }
        }
        return true;
    }
    function ask(nodeId) {
        if (!boardGuard()) return false;
        const doc = s.docs[s.index];
        const node = doc && doc.nodes.find((n) => n.id === nodeId);
        if (!node) {
            toast("Error", "No se encontró el nodo", "El diagrama visible cambió; volvé a seleccionarlo.");
            return false;
        }
        if (!sameChat()) return false;
        const composer = service("Composer");
        if (!composer) {
            toast("Error", "No hay un chat activo", "Abrí el chat de esta sesión para citar el nodo.");
            return false;
        }
        if (typeof composer.Active === "function") {
            let active = true;
            try { active = !!composer.Active(); } catch (_) { active = true; }
            if (!active) {
                toast("Error", "No hay un chat activo", "Abrí el chat de esta sesión para citar el nodo.");
                return false;
            }
        }
        const text = nodeOps.quote(doc, node);
        if (typeof composer.AttachQuote === "function") {
            let quotable = true;
            if (typeof composer.Quotable === "function") {
                try { quotable = !!composer.Quotable(); } catch (_) { quotable = true; }
            }
            if (quotable) {
                try {
                    composer.AttachQuote({ text, label: "Nodo: " + node.label, source: "Arquitectura", focus: false });
                    toast("Info", "Cita agregada al borrador", "No se envió ningún mensaje.");
                    return true;
                } catch (_) { /* an older host: fall through to InsertText */ }
            }
        }
        if (typeof composer.InsertText === "function") {
            try {
                composer.InsertText(text.split("\n").map((line) => "> " + line).join("\n") + "\n");
                toast("Info", "Cita agregada al borrador", "No se envió ningún mensaje.");
                return true;
            } catch (_) { /* handled below */ }
        }
        toast("Error", "No se pudo citar el nodo", "Este build no puede escribir en el borrador del chat.");
        return false;
    }
    // The capture is the whole diagram, themed, with no camera, inspector or minimap. It is only
    // built when Compartir is pressed, and only a confirmed save reports success.
    function share(options) {
        const request = options && typeof options === "object" ? options : {};
        const scheme = request.theme === "light" ? "light" : "dark";
        if (!boardGuard()) return false;
        if (sharePending) return undefined;
        const doc = s.docs[s.index];
        if (!doc) return false;
        sharePending = exportSvg(doc, scheme).then(
            (ok) => { sharePending = null; return ok; },
            (error) => { sharePending = null; toast("Error", "No se pudo guardar la captura", errorText(error)); return false; },
        );
        return undefined;
    }
    async function exportSvg(doc, scheme) {
        const workspace = service("Workspace");
        if (!workspace) {
            toast("Error", "No se pudo guardar la captura", "Este build no ofrece el servicio Workspace.");
            return false;
        }
        let out;
        try {
            out = art.fullSvg(arch.geometry(doc), { dark: scheme === "dark" });
        } catch (error) {
            toast("Error", "No se pudo guardar la captura", errorText(error));
            return false;
        }
        const name = nodeOps.svgFileName(doc.title, scheme);
        if (typeof workspace.SaveFileAsAsync === "function") {
            let answer = null;
            try { answer = await workspace.SaveFileAsAsync(name, out.svg); }
            catch (_) { answer = null; }
            if (answer === true) {
                toast("Success", "Captura guardada", "SVG " + out.width + " \u00d7 " + out.height + " guardado desde Guardar como.");
                return true;
            }
            if (answer === false) {
                toast("Info", "Captura no guardada", "Se canceló el diálogo Guardar como.");
                return false;
            }
            if (answer !== null) {
                toast("Info", "Captura no confirmada", "El diálogo no confirmó el guardado; no se anuncia nada.");
                return false;
            }
        }
        if (typeof workspace.SaveDownloadAsync !== "function") {
            toast("Error", "No se pudo guardar la captura", "Este build no ofrece un guardado de archivos.");
            return false;
        }
        let saved;
        try { saved = await workspace.SaveDownloadAsync(name, out.svg); }
        catch (error) {
            toast("Error", "No se pudo guardar la captura", errorText(error));
            return false;
        }
        if (!saved || typeof saved !== "object" || saved.error || !saved.path) {
            toast("Error", "No se pudo guardar la captura", (saved && saved.error) || "El archivo no se guardó.");
            return false;
        }
        toast("Success", "Captura guardada", "SVG " + out.width + " \u00d7 " + out.height + " en " + saved.path + ".");
        return true;
    }
    function panelState() {
        if (!panel.open || !panel.sessionId) return "closed";
        try { return layout.PanelState(PANEL, panel.sessionId) || "closed"; }
        catch (_) { return "closed"; }
    }
    function currentPanel() {
        return { open: panel.open, state: panelState(), sessionId: panel.sessionId,
            directory: panel.directory, key: panel.key, server: panel.server };
    }
    function destination(current, context) {
        if (!current.open) {
            fail("panel", "Arquitectura is not open. Open it with /arquitectura (or + -> Arquitectura), then call again. Nothing was added");
        }
        if (current.state !== "visible") {
            fail("panel", "the Arquitectura panel is not on screen for this session. Open it with /arquitectura, then call again. Nothing was added");
        }
        const sid = context && context.sessionId;
        const dir = context && context.directory;
        if (typeof sid !== "string" || !sid) fail("context", "the call has no sessionId");
        if (typeof dir !== "string") fail("context", "the call has no directory");
        if (current.sessionId !== sid) {
            fail("destination", "the call came from session " + sid + " but the Arquitectura panel shows " + (current.sessionId || "another session") + ". Nothing was added");
        }
        if (current.key !== m.key(dir, sid)) {
            fail("destination", "the call's workspace does not match the Arquitectura panel's. Nothing was added");
        }
        return { sessionId: sid, directory: dir };
    }
    function idFor(index) {
        return (panel.server ? panel.server + "/" : "") + (panel.key || "memory") + "#" + index;
    }
    function call(args, context) {
        if (!s) {
            fail("panel", "Arquitectura has not rendered yet. Open it with /arquitectura, then call again. Nothing was added");
        }
        // The Store is per server: never write the rendered list into another server's bucket.
        const server = servers.Current() || "";
        if (server !== panel.server) {
            refresh();
            fail("store", "the window's server changed since the Arquitectura panel rendered. Nothing was added; retry after the panel refreshes");
        }
        destination(currentPanel(), context);
        if (lockedNow()) {
            fail("locked", "the Arquitectura board is locked (read-only). Unlock it in the panel and call again. Nothing was added");
        }
        if (s.blocked) fail("store", "the architectures Store value is not a list; nothing was added");
        if (!plain(args)) fail("payload", "expected a JSON object");
        if (bytesOf(args) > LIMITS.listBytes) fail("payload", "too large (at most " + LIMITS.listBytes + " bytes)");
        const doc = parseInput(args);
        if (s.docs.length >= LIMITS.documents) {
            fail("board", "the board already has " + LIMITS.documents + " diagrams (at most " + LIMITS.documents + "); nothing was added");
        }
        const next = wire(doc);
        const raw = s.raw.concat([next]);
        if (bytesOf(raw) > LIMITS.listBytes) {
            fail("board", "the diagram list would exceed " + LIMITS.listBytes + " bytes; nothing was added");
        }
        // Another window may have written since this panel rendered.
        if (panel.key) {
            const current = store.Version();
            if (current !== stamp) {
                const latest = store.Get(panel.key);
                if (!sameDoc(latest, s.raw)) {
                    refresh();
                    fail("store", "the Arquitectura board changed in another window and is not reflected here yet. Nothing was added; retry after the panel refreshes");
                }
                stamp = current;
            }
        }
        if (!writeRaw(raw)) {
            fail("store", "the Arquitectura board was locked or changed before the write. Nothing was added");
        }
        s.raw = raw;
        s.docs.push(doc);
        s.stored.push(next);
        s.rawIndex.push(raw.length - 1);
        s.history.push({ past: [], future: [] });
        s.index = s.docs.length - 1;
        s.notice = "";
        dirty();
        const h = s.history[s.index];
        return {
            ok: true, id: idFor(s.index), key: panel.key, server: panel.server,
            index: s.index, count: s.docs.length,
            title: doc.title || "", direction: doc.direction,
            nodes: doc.nodes.length, edges: doc.edges.length, groups: doc.groups.length,
            rev, undo: h.past.length, redo: h.future.length, stored: s.stored.length,
        };
    }
    const spec = { name: TOOL, description: DESCRIPTION, inputSchema: schema(), call };
    const registered = ctx.AddMcpTool(spec);
    if (!registered) throw new Error(TOOL + ": the host did not register the MCP tool");
    ctx.AddCommand({ id: "architecture", title: "Abrir Arquitectura", slash: { name: "arquitectura" }, run: () => layout.OpenPanel(PANEL) });
    ctx.AddPanel({
        id: PANEL, title: "Arquitectura", description: "Mapas de sistemas junto al chat",
        launcher: true, width: 760,
        onClose: () => { panel.open = false; panel.state = "closed"; rendered = null; view.reset(); },
        render: (target, props) => {
            const id = m.key(props.directory, props.sessionId);
            const server = servers.Current() || "";
            const identity = JSON.stringify([server, id]);
            // One read-through from the old Canvas Store before the stamp is taken: the
            // write (if any) belongs to this render, not to an external change. The
            // identity (server + board) keys the in-window memory, since the same board
            // key on another server is another Store.
            if (id) legacy.import(id, identity);
            const current = store.Version();
            panel.open = true;
            panel.sessionId = props.sessionId || "";
            panel.directory = props.directory || "";
            panel.key = id;
            panel.w = Math.max(1, Math.floor(props.width));
            panel.h = Math.max(1, Math.floor(props.height));
            panel.server = server;
            if (active !== identity || !s) {
                s = newState(id);
                const loaded = loadList(id ? store.Get(id) : []);
                s.docs = loaded.docs; s.stored = loaded.stored;
                s.rawIndex = loaded.rawIndex; s.raw = loaded.raw; s.blocked = loaded.blocked;
                s.history = s.docs.map(() => ({ past: [], future: [] }));
                s.index = s.docs.length ? s.docs.length - 1 : 0;
                active = identity; rev++;
            } else if (id && current !== stamp) {
                reload(store.Get(id)); rev++;
            }
            stamp = current;
            const doc = s.docs[s.index] || null;
            const h = history() || { past: [], future: [] };
            rendered = { identity, index: s.index, doc };
            return view.render(target, props, {
                key: identity, doc, index: s.index, count: s.docs.length,
                canUndo: h.past.length > 0, canRedo: h.future.length > 0,
                locked: lockedNow(),
            });
        },
    });
    return {
        spec, call, schema,
        context: () => ({ sessionId: panel.sessionId, directory: panel.directory }),
        ready: () => panel.open && !!s && panelState() === "visible",
        undo, redo, createNode, patchNode, deleteNode, connectNodes, toggleLock, deleteDiagram, ask, share,
        locked: () => lockedNow(),
        pendingExport: () => sharePending,
        state: () => s,
        notice: () => (s ? s.notice || "" : ""),
        panel: currentPanel,
        limits: LIMITS,
    };
};
module.exports.TOOL = TOOL;
module.exports.limits = LIMITS;
module.exports.schema = schema;
module.exports.wire = wire;
module.exports.checkDoc = checkDoc;
module.exports.loadList = loadList;
module.exports.bytesOf = bytesOf;
