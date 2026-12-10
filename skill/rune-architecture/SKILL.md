---
name: rune-architecture
description: "Trigger: arquitectura, diagrama de arquitectura, mapa de sistema, /arquitectura. Append one diagram to Rune's Arquitectura side panel."
license: Apache-2.0
metadata:
  author: "aigrowth"
  version: "1.0"
---

# Rune Architecture

## Activation Contract

Use only for a system-architecture map on Rune's own **Arquitectura** side panel (`/arquitectura`, plugin `rune-arquitectura` 0.8.0). Triggers: "arquitectura", "mapa de sistema", "diagrama de arquitectura". Never for the free Canvas or `canvas_draw`, the in-chat Canvas/GenUI, Computer Use, a database, arbitrary SVG or JS.

## Hard Rules

- Discover the callable first: declared `architecture_diagram` on server `rune`; expected Code Mode path `tools.rune.architecture_diagram` (derived, not proven live). Never invent a name, server or path.
- One closed payload: `{kind?: "diagram", title?, spec:{direction?, groups?, nodes, edges?}}`. No selectors, SVG, HTML, JS, URLs, file paths, credentials or actions; unknown keys are rejected.
- Every call **appends one new diagram** and selects it. Never replace or edit an existing one, never write `drawings`, never mix panels. No fallback to a different panel.
- The panel must be open **and visible for this session**; the plugin never opens it. If it is not, ask for `/arquitectura`.
- If the board is **locked** (`architecture_diagram: locked: ... read-only`), stop. Never unlock, toggle the lock, retry automatically, or use another panel. Ask the person to unlock it with the Arquitectura panel's lock button, then retry only after they confirm.
- `ok: true` proves application, not visual verification.
- Real architecture: derive it from repo evidence (CodeGraph if indexed, precise reads); never invent nodes or dependencies. A design being proposed must be stated as proposed.
- Import only a real Gentle Shell document with `kind: "diagram"`; refuse Mermaid or other formats.

## Decision Gates

| Situation | Action |
|---|---|
| Tool listed | Confirm the panel is visible; send one diagram |
| Tool unlisted | Ask for `/arquitectura` and a plugin reload/approve if Rune requests it; retry once; still absent: report `architecture_diagram` unavailable |
| `panel` / `destination` error | Ask to open `/arquitectura` on this session's visible panel; retry once |
| `locked` / read-only | Stop; ask the person to unlock in the Arquitectura panel; never unlock, fallback or auto-retry |
| Explicit validation error (unknown key, enum, duplicate id, bad edge) | Fix the spec; retry once |
| Timeout / ambiguous | Do not resend (each call appends a duplicate); inspect the panel list, then report |
| `store ... changed in another window` | Wait for the visible refresh; at most one explicit retry |
| `ok` but wrong | Report; ask before another call, which only appends |
| Unsure which panel | Ask; never target the free Canvas |

## Execution Steps

1. Search the catalog for `architecture_diagram`; record the exact callable.
2. Ensure the panel is visible; otherwise ask for `/arquitectura` and wait.
3. Build one document: 5–15 nodes by default; use groups as layers; label every edge with its relationship; `direction` `LR` or `TB`. Limits: 200 nodes, 400 edges, 50 groups, ids <=64, labels <=80.
4. Call once; read `ok, id, count, nodes`.
5. Separate applied (`ok`, counts) from visually verified (screenshot or the person confirms).

## Output Contract

Return: callable, title, `ok/id/count/nodes`, applied vs visually verified, and any blocker.

## References

- `assets/architecture.json` — schema-valid synthetic 7-node, 3-layer example.