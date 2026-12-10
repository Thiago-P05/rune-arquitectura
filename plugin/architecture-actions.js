// Pure transforms for the Arquitectura callbacks: add a node, patch a node, connect two
// nodes, build the clipboard quote and the capture file name. No host service, Store or UI access: the panel
// owns the transaction, the history and every guard (lock, session, server, Store freshness).
"use strict";
const model = require("./architecture-model");

const CREATE_KEYS = ["label", "kind", "status", "group", "tech", "description", "x", "y"];
const PATCH_KEYS = ["label", "kind", "status", "group", "tech", "description"];
const QUOTE_MAX = 600;
const COORDINATE = 1e6;

function plain(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function chars(value) {
    return Array.from(String(value)).length;
}
function cut(value, max) {
    return Array.from(String(value)).slice(0, max).join("");
}
function bad(message) {
    return { ok: false, error: message };
}

/** Trimmed bounded text; undefined keeps, null/"" means "no value". */
function text(value, path, max, required) {
    if (value === undefined || value === null) {
        return required ? { error: path + " is required" } : { value: null };
    }
    if (typeof value !== "string") return { error: path + " must be a string" };
    const trimmed = value.trim();
    if (!trimmed) return required ? { error: path + " must not be empty" } : { value: null };
    if (chars(trimmed) > max) return { error: path + " must be at most " + max + " characters" };
    return { value: trimmed };
}
function idOf(value) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return null;
}
function position(value, path) {
    if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > COORDINATE) {
        return { error: path + " must be a finite number within +-" + COORDINATE + " document points" };
    }
    return { value };
}
function takenBy(taken) {
    if (typeof taken === "function") return taken;
    if (taken instanceof Set) return (id) => taken.has(id);
    const list = Array.isArray(taken) ? taken : [];
    return (id) => list.includes(id);
}

/**
 * Validate one onCreateNode payload and build its node. The id comes from the label and is
 * unique in the diagram (the view never invents ids). Optional keys with no value are dropped.
 */
function createNode(fields, doc, taken) {
    if (!plain(fields)) return bad("the node fields must be a JSON object");
    for (const key of Object.keys(fields)) {
        if (!CREATE_KEYS.includes(key)) return bad("unsupported field " + key);
    }
    const label = text(fields.label, "label", model.MAX_LABEL, true);
    if (label.error) return bad(label.error);
    let kind = "service";
    if (fields.kind !== undefined && fields.kind !== null) {
        if (!model.NODE_KINDS.includes(fields.kind)) return bad("kind must be one of " + model.NODE_KINDS.join(", "));
        kind = fields.kind;
    }
    if (doc && doc.nodes.length >= model.MAX_NODES) {
        return bad("the diagram already has " + model.MAX_NODES + " nodes");
    }
    const node = { id: model.__internals.freshSlug(label.value, "nodo", takenBy(taken)), label: label.value, kind };
    if (fields.status !== undefined && fields.status !== null) {
        if (!model.STATUSES.includes(fields.status)) return bad("status must be one of " + model.STATUSES.join(", "));
        node.status = fields.status;
    }
    if (fields.group !== undefined && fields.group !== null) {
        const group = idOf(fields.group);
        if (!group) return bad("group must be a group id");
        if (!doc || !doc.groups.some((g) => g.id === group)) {
            return bad('group "' + group + '" is not in this diagram');
        }
        node.group = group;
    }
    const tech = text(fields.tech, "tech", model.MAX_LABEL, false);
    if (tech.error) return bad(tech.error);
    if (tech.value) node.tech = tech.value;
    const description = text(fields.description, "description", model.MAX_TEXT, false);
    if (description.error) return bad(description.error);
    if (description.value) node.description = description.value;
    const x = fields.x === undefined ? { value: undefined } : position(fields.x, "x");
    const y = fields.y === undefined ? { value: undefined } : position(fields.y, "y");
    if (x.error) return bad(x.error);
    if (y.error) return bad(y.error);
    if ((x.value === undefined) !== (y.value === undefined)) return bad("x and y must be sent together");
    if (x.value !== undefined) {
        node.x = x.value;
        node.y = y.value;
    }
    return { ok: true, node };
}

/**
 * Apply only the changed node fields. Enums, the group and the label are validated; an optional
 * metadata field travels as null to be deleted; refs, URLs, paths and coordinates are refused.
 */
function patchDoc(doc, id, fields) {
    if (!doc) return bad("there is no diagram to change");
    if (!plain(fields)) return bad("the fields must be a JSON object");
    for (const key of Object.keys(fields)) {
        if (!PATCH_KEYS.includes(key)) return bad("unsupported field " + key);
    }
    const node = doc.nodes.find((n) => n.id === id);
    if (!node) return bad('node "' + id + '" is not in this diagram');
    const nextNode = { ...node };
    let changed = false;
    const set = (key, value) => {
        if (value === null) {
            if (Object.prototype.hasOwnProperty.call(nextNode, key)) {
                delete nextNode[key];
                changed = true;
            }
            return;
        }
        if (nextNode[key] !== value) {
            nextNode[key] = value;
            changed = true;
        }
    };
    if (fields.label !== undefined) {
        const label = text(fields.label, "label", model.MAX_LABEL, true);
        if (label.error) return bad(label.error);
        set("label", label.value);
    }
    if (fields.kind !== undefined) {
        if (fields.kind === null || !model.NODE_KINDS.includes(fields.kind)) {
            return bad("kind must be one of " + model.NODE_KINDS.join(", "));
        }
        set("kind", fields.kind);
    }
    if (fields.status !== undefined) {
        if (fields.status === null) set("status", null);
        else {
            if (!model.STATUSES.includes(fields.status)) return bad("status must be one of " + model.STATUSES.join(", "));
            set("status", fields.status);
        }
    }
    if (fields.group !== undefined) {
        if (fields.group === null) set("group", null);
        else {
            const group = idOf(fields.group);
            if (!group || !doc.groups.some((g) => g.id === group)) {
                return bad('group "' + String(fields.group) + '" is not in this diagram');
            }
            set("group", group);
        }
    }
    if (fields.tech !== undefined) {
        if (fields.tech === null) set("tech", null);
        else {
            const tech = text(fields.tech, "tech", model.MAX_LABEL, false);
            if (tech.error) return bad(tech.error);
            set("tech", tech.value);
        }
    }
    if (fields.description !== undefined) {
        if (fields.description === null) set("description", null);
        else {
            const description = text(fields.description, "description", model.MAX_TEXT, false);
            if (description.error) return bad(description.error);
            set("description", description.value);
        }
    }
    if (!changed) return { ok: true, changed: false, doc };
    return {
        ok: true,
        changed: true,
        doc: {
            direction: doc.direction,
            title: doc.title,
            groups: doc.groups.map((g) => ({ ...g })),
            nodes: doc.nodes.map((n) => (n.id === id ? nextNode : { ...n })),
            edges: doc.edges.map((e) => ({ ...e })),
        },
    };
}

/**
 * Remove one node and every edge that touches it. The input document is never mutated:
 * nodes, edges and groups are cloned; labels, metadata and the ids of every other node stay
 * exactly as they were. A missing or invalid id is a no-op ({ok:true, changed:false}) so the
 * panel can answer "nothing to delete" without writing.
 */
function deleteNode(doc, id) {
    if (!doc) return bad("there is no diagram to change");
    const target = idOf(id);
    if (!target) return { ok: true, changed: false, doc };
    if (!doc.nodes.some((n) => n.id === target)) return { ok: true, changed: false, doc };
    return {
        ok: true,
        changed: true,
        doc: {
            direction: doc.direction,
            title: doc.title,
            groups: doc.groups.map((g) => ({ ...g })),
            nodes: doc.nodes.filter((n) => n.id !== target).map((n) => ({ ...n })),
            edges: doc.edges.filter((e) => e.from !== target && e.to !== target).map((e) => ({ ...e })),
        },
    };
}

/**
 * Build one manual directed edge between two existing nodes. The id is the stable
 * "from->to" (with a #n suffix only if that id is already taken), the endpoints must
 * differ, and a simple gesture never adds a second edge in the same direction. The
 * opposite direction stays available, and every previous edge (even an imported
 * duplicate) is preserved untouched.
 */
function connectEdge(doc, fromId, toId) {
    if (!doc) return bad("there is no diagram to change");
    const from = idOf(fromId);
    const to = idOf(toId);
    if (!from || !to) return bad("the connection needs both a source and a target node");
    if (from === to) return bad("a node cannot connect to itself");
    if (!doc.nodes.some((n) => n.id === from)) return bad('node "' + from + '" is not in this diagram');
    if (!doc.nodes.some((n) => n.id === to)) return bad('node "' + to + '" is not in this diagram');
    if (doc.edges.some((e) => e.from === from && e.to === to)) {
        return bad('there is already a connection from "' + from + '" to "' + to + '"');
    }
    if (doc.edges.length >= model.MAX_EDGES) {
        return bad("the diagram already has " + model.MAX_EDGES + " connections");
    }
    const taken = new Set(doc.edges.map((e) => e.id));
    const edge = {
        id: model.__internals.firstFreeEdgeId(from, to, (candidate) => taken.has(candidate)),
        from,
        to,
        style: "sync",
    };
    return {
        ok: true,
        edge,
        doc: {
            direction: doc.direction,
            title: doc.title,
            groups: doc.groups.map((g) => ({ ...g })),
            nodes: doc.nodes.map((n) => ({ ...n })),
            edges: doc.edges.map((e) => ({ ...e })).concat([edge]),
        },
    };
}

/** Bounded plain-text citation of one node: label/id/kind, group, tech, and its relations. */
function quote(doc, node, max) {
    const limit = Number.isFinite(max) ? max : QUOTE_MAX;
    const lines = [
        "Nodo \u00ab" + cut(node.label || node.id, model.MAX_LABEL) + "\u00bb (id: " +
            cut(node.id, model.MAX_ID) + ", tipo: " + node.kind + ")",
    ];
    if (doc && node.group) {
        const group = doc.groups.find((g) => g.id === node.group);
        if (group) lines.push("Grupo: " + cut(group.label || group.id, model.MAX_LABEL));
    }
    if (node.tech) lines.push("Tecnolog\u00eda: " + cut(node.tech, model.MAX_LABEL));
    if (node.description) lines.push(cut(node.description, 240));
    const relations = [];
    if (doc) {
        for (const edge of doc.edges) {
            if (edge.from !== node.id && edge.to !== node.id) continue;
            const from = doc.nodes.find((n) => n.id === edge.from);
            const to = doc.nodes.find((n) => n.id === edge.to);
            const label = edge.label ? " (" + cut(edge.label, 40) + ")" : "";
            relations.push(cut((from ? from.label : edge.from) + " \u2192 " + (to ? to.label : edge.to) + label, 90));
            if (relations.length >= 6) break;
        }
    }
    if (relations.length) lines.push("Relaciones: " + relations.join("; "));
    return cut(lines.join("\n"), limit);
}

/** A bare .svg file name: no folders, separators, control characters or Windows device names. */
function svgFileName(title, theme) {
    const scheme = theme === "light" ? "claro" : "oscuro";
    let base = typeof title === "string" ? title : "";
    base = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
    base = cut(base, 48).replace(/^[. ]+/, "").replace(/[. ]+$/, "");
    if (!base || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = "arquitectura";
    return base + "-" + scheme + ".svg";
}

module.exports = { CREATE_KEYS, PATCH_KEYS, QUOTE_MAX, createNode, patchDoc, deleteNode, connectEdge, quote, svgFileName };
