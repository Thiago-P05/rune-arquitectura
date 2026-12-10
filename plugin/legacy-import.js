// Importación heredada de los diagramas del viejo plugin Canvas.
//
// Antes de la separación, el plugin "rune-canvas" guardaba los diagramas de
// Arquitectura en Store.SessionValue("architectures", []). Ahora esta extensión
// tiene su propio id ("rune-arquitectura") y por lo tanto su propio Store, así
// que la lista antigua se lee una vez por tablero a través del contrato que
// publica Canvas:
//
//   Windows: "rune-canvas.legacyArchitectures" v1 -> { version, get(key) }
//   Live:    Contracts.Use("rune-canvas.legacyArchitectures")
//            State() "pending" | "active" | "inactive" | "failed"
//            Get()   valor provisto, sólo mientras State() === "active"
//            Changed señal de estado/valor
//
// get(key) devuelve un ARRAY confirmado (posiblemente vacío) o undefined cuando
// el resultado es DESCONOCIDO (Store ilegible, valor corrupto). Un undefined
// nunca se confunde con "vacío confirmado": no se escribe ni se marca y se
// reintenta en el próximo render (o cuando Changed despierta al panel).
//
// Reglas de datos (nunca se pisa lo que ya existe):
//   - Store local vacío (ausente/null/[]) es el único estado importable.
//   - Un Store local no vacío, sea lista u otro valor corrupto, se respeta tal
//     cual: no se escribe y no se marca nada.
//   - Si el contrato no está activo no se escribe ni se marca: el próximo
//     render lo reintenta, y la señal Changed despierta al panel cuando aparece
//     el proveedor.
//   - Si get(key) falla, devuelve undefined o no es una lista, no se escribe y
//     no se marca.
//   - Si el proveedor devuelve una lista vacía, se marca la clave para no
//     repetir la consulta sin haber escrito.
//   - Si se importa, se escribe exactamente esa lista y luego se marca.
// La marca vive en SessionValue("legacyImports", false) y es independiente de
// los locks y de cualquier otro Store. Si ese Store falla al escribir, queda un
// Set en memoria de ESTA ventana, keteado por servidor+tablero (la identidad del
// panel): no se repite la consulta/importación en la misma carga, pero no hay
// persistencia entre reinicios (el Store local ya
// importado, o la guarda de "local no vacío", siguen evitando sobrescrituras).
// No hay timers, polling ni UI.
"use strict";

const CONTRACT = "rune-canvas.legacyArchitectures";
const VERSION = 1;

function isEmpty(value) {
    return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}

module.exports = function createLegacyImport(options) {
    const settings = options || {};
    const store = settings.store || null;
    const marks = settings.marks || null;
    const contracts = typeof settings.contracts === "function" ? settings.contracts : () => null;
    const refresh = typeof settings.refresh === "function" ? settings.refresh : () => {};
    const open = typeof settings.open === "function" ? settings.open : () => true;

    let live = null, subscribed = false;
    // Fallback por ventana: cubre un Store de marcas que no lee o no escribe.
    // Nunca sustituye la guarda de datos local no vacío.
    const memory = new Set();

    // Se resuelve una sola vez cuando el host la ofrece; si todavía no hay
    // Contracts.Use (contrato < 1.14 o proveedor cargando) el próximo render lo
    // reintenta. No escribe ni marca nada mientras tanto.
    function contract() {
        if (live) return live;
        let service = null;
        try { service = contracts(); } catch (_) { service = null; }
        if (!service || typeof service.Use !== "function") return null;
        try { live = service.Use(CONTRACT) || null; } catch (_) { live = null; }
        if (!live || typeof live.State !== "function" || typeof live.Get !== "function") {
            live = null;
            return null;
        }
        if (!subscribed && live.Changed && typeof live.Changed.Connect === "function") {
            subscribed = true;
            try {
                live.Changed.Connect(() => { if (open()) refresh(); });
            } catch (_) {
                subscribed = false;
            }
        }
        return live;
    }

    function mark(slot, key) {
        memory.add(slot);
        if (!marks || typeof marks.Set !== "function") return;
        // La marca durable usa el key del tablero: el Store del host ya la separa
        // por servidor, así que no hace falta (ni conviene) meter el servidor ahí.
        try { marks.Set(key, true); } catch (_) { /* sólo memoria en esta ventana */ }
    }

    function marked(slot, key) {
        // La memoria se consulta primero, también cuando marks.Get falla.
        if (memory.has(slot)) return true;
        if (!marks || typeof marks.Get !== "function") return false;
        try {
            if (marks.Get(key) === true) {
                memory.add(slot);
                return true;
            }
        } catch (_) { /* Store de marcas ilegible: se sigue con memoria */ }
        return false;
    }

    // Se llama en cada render y antes de calcular el stamp. Devuelve el estado
    // para poder probarlo; el panel sólo necesita el efecto sobre el Store.
    // `identity` es la identidad completa (servidor + tablero, la misma del panel):
    // la memoria se ketea por ella porque el Store del host separa por servidor y
    // el mismo `key` en otro servidor es otro tablero. Si falta, cae a `key`.
    function importKey(key, identity) {
        if (typeof key !== "string" || !key) return { status: "no-key" };
        const slot = typeof identity === "string" && identity ? identity : key;
        if (!store || typeof store.Get !== "function" || typeof store.Set !== "function") {
            return { status: "no-store" };
        }

        let local;
        try { local = store.Get(key); } catch (_) { return { status: "unreadable" }; }
        // No vacío o inválido: jamás se sobrescribe y nunca se consulta el puente.
        if (!isEmpty(local)) return { status: "local" };

        if (marked(slot, key)) return { status: "marked" };

        const provider = contract();
        if (!provider) return { status: "unavailable" };

        let state = "failed";
        try { state = provider.State(); } catch (_) { state = "failed"; }
        if (state !== "active") return { status: "inactive" };

        let provided = null;
        try { provided = provider.Get(); } catch (_) { return { status: "failed" }; }
        if (!provided || typeof provided !== "object") return { status: "malformed" };
        if (typeof provided.version === "number" && provided.version > VERSION) {
            return { status: "incompatible" };
        }
        if (typeof provided.get !== "function") return { status: "malformed" };

        let legacy;
        try { legacy = provided.get(key); } catch (_) { return { status: "failed" }; }
        // undefined = desconocido (Store ilegible/corrupto): ni vacío confirmado ni marca.
        if (legacy === undefined) return { status: "unknown" };
        if (!Array.isArray(legacy)) return { status: "malformed" };

        if (legacy.length === 0) {
            mark(slot, key);
            return { status: "empty" };
        }

        try {
            store.Set(key, legacy);
        } catch (_) {
            return { status: "failed" };
        }
        mark(slot, key);
        return { status: "imported", wrote: true, count: legacy.length };
    }

    // Marca este tablero como ya resuelto sin leer ni importar la lista vieja. Lo usa el
    // borrado explícito: si un tablero se pobló antes de que el contrato heredado estuviera
    // activo (y por eso nunca se marcó), borrar todos no debe hacer que un render posterior
    // reimporte la copia de Canvas. La memoria usa la identidad (servidor + tablero) y la
    // marca durable usa el key, igual que importKey. Nunca escribe diagramas.
    function skipKey(key, identity) {
        if (typeof key !== "string" || !key) return { status: "no-key" };
        const slot = typeof identity === "string" && identity ? identity : key;
        mark(slot, key);
        return { status: "marked" };
    }

    return { import: importKey, skip: skipKey, contract: CONTRACT, version: VERSION };
};

module.exports.CONTRACT = CONTRACT;
module.exports.VERSION = VERSION;
