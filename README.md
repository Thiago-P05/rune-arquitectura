![Arquitectura en Rune](docs/arquitectura-preview.jpg)

Vista del panel Arquitectura junto al chat.

# rune-arquitectura — Arquitectura (extensión local de Rune)

Panel de mapas de sistema junto al chat, con el tool `architecture_diagram`, el
comando `/arquitectura` y la UI de la 0.7.3. Esta carpeta es una **fuente nueva y
autocontenida**, separada del Canvas. La fuente es **0.8.4**. El fondo oscuro es negro y la interfaz usa grises neutros. El panel conserva la imagen anterior debajo de la nueva durante el repintado de cuadros opacos.

## Manifiesto

```toml
id = "rune-arquitectura"
name = "Arquitectura"
version = "0.8.4"
contract = "1.14"
entry = "init.js"
capabilities = ["workspace-write"]
stores: architectures, architectureLocks (session), legacyImports (session)
```

El id es **nuevo** a propósito: Rune namespacea los Stores por plugin, así que
`architectures` y `architectureLocks` de esta extensión arrancan propios y no
pueden chocar con los del Canvas.

## Producción (`plugin/`)

`init.js` (sólo `architecture(ctx)`), `architecture-panel.js`,
`architecture-view.js`, `architecture-art.js`, `architecture-layout.js`,
`architecture-actions.js`, `architecture-model.js`, `legacy-import.js`, y las
dependencias compartidas que el closure realmente usa: `model.js`, `draw.js`,
`text.js`, `theme.js`, `icons.js`, `frames.js`, `glyphs.js`, `canvas-style.js`.
Más las dos licencias. No se copiaron Canvas, samples, photos, images ni locks del
Canvas.

Se conservan sin cambios de comportamiento el panel `/arquitectura`, el panel
launcher `architecture`, el tool `architecture_diagram`, el bloqueo por tablero,
undo/redo, edición, Compartir y Preguntar.

## Gestos en OpenCode Dev (0.8.4)

- **Paneo** (rueda/trackpad, botón medio o arrastre sobre papel): mueve el último bitmap decodificado
  (`arch-preview`, mismo `w/h` del panel) con solo cambiar su `pin`; no rasteriza SVG por evento.
  Al soltar o tras 120 ms sin input pide un frame completo en la cámara final. El hit-test y el
  inspector siempre usan la cámara viva.
- **Zoom (+/− y Ajustar)** y **arrastre de nodo**: usan un ráster transitorio simplificado con un
  presupuesto de ~90 000 px lógicos (escala 0.25–0.7, antes 0.7 fijo). Conserva fondo, grupos,
  tarjetas, título, color/selección y aristas; omite minimapa, sombra, glifo de tipo y la capa de
  conexión salvo durante un enlace. Al soltar o tras 120 ms sin input vuelve el frame completo.
- **Enlaces**: durante arrastre/armado la capa de conexión también se dibuja en frames fast, con
  las marcas de pantalla y el puntero libre escalados por `linkScale`/`fscale` para que los puertos,
  la flecha y la línea se vean del mismo tamaño que en el frame completo. Si se suelta sobre un
  destino válido se usan las coordenadas reales de la entrada.
- **Paneles angostos** (`< 640 pt`): sin ráster reducido; el paneo igual usa el preview si el host
  ofrece timers, y zoom/drag piden directamente frames completos.
- **Respaldo**: al perder foco, cerrar/cambiar de tablero o liberar sin arrastre se invalida
  cualquier burst y se restaura el frame completo; sin `task.spawn/wait` se pide full de inmediato.

## Eliminar diagramas

La barra del panel tiene una papelera junto a la navegación de diagramas
(`‹ n/N ›`). Aparece sólo si hay un diagrama visible y el callback
`actions.onDelete` está cableado; con el tablero bloqueado queda deshabilitada.
No borra al pulsarla: abre una tarjeta de confirmación con el mismo estilo de las
demás tarjetas (pin arriba a la derecha, ancho responsive, claro/oscuro):

- título `Eliminar “<título>”` para un diagrama, o `Eliminar los N diagramas`
  para el tablero completo;
- texto `Se quitará del tablero. No se puede deshacer.` / `Se quitarán todos los
  diagramas de este tablero. No se puede deshacer.`;
- **Cancelar** y **Eliminar** (primario). Si hay más de un diagrama, una segunda
  opción `Eliminar todos los N` cambia la misma tarjeta al modo `all`.

Escape, Cancelar, un cambio de documento/tablero y el candado cierran la
confirmación sin escribir. Un clic en el tablero no borra: sólo el botón
**Eliminar** llama a `actions.onDelete(mode)`.

`deleteDiagram(mode)` en `architecture-panel.js` acepta `"one"` (quita únicamente
la entrada raw del diagrama visible, `s.rawIndex[s.index]`) o `"all"` (vacía la
lista raw de este tablero). Reglas:

- `lockedNow()` rechaza antes de tocar el Store; sin diagramas devuelve `false`
  sin escribir; un índice raw inexistente se rechaza.
- Pasa por `editable()`/`boardGuard()`/`reconcile()`: si el Store cambió desde
  el render, gana la escritura externa y no se borra nada.
- Una sola escritura con `writeRaw`; si falla, el estado en memoria no se muta.
  Después se actualizan `raw/docs/stored/rawIndex`, se alinea `history` por
  posición (la lista se desplaza), se ajusta `s.index` y se limpia `notice`.
- Tras una escritura exitosa (también al borrar el único diagrama) llama
  `legacy.skip(panel.key, active)` best-effort: marca el tablero en
  `legacyImports` y en la memoria de la ventana sin leer ni importar. Así un
  tablero poblado antes de que el contrato heredado estuviera activo no
  reimporta la lista vieja al quedar vacío y activarse el contrato. No marca si
  el write, el lock o los guards rechazan.
- No toca otros tableros, otros servidores, el lock ni la data heredada del
  Canvas: el borrado sólo quita entradas del Store `architectures` de esta
  extensión; la lista del plugin viejo no se modifica.
- **No hay undo del borrado.** La tarjeta lo dice y no se promete recuperación.
  Si `all` deja el tablero vacío, se muestra el estado vacío existente
  (`Todavía no hay diagramas`).

## Eliminar nodos

El inspector de un nodo tiene una papelera en su cabecera (junto a plegar y
cerrar), visible sólo si `actions.onDeleteNode` está cableado y con target de
28 pt. Con el tablero bloqueado queda deshabilitada. Al pulsarla —o con
Delete/Backspace sobre un nodo seleccionado en modo vista— se abre una tarjeta de
confirmación, nunca un borrado directo:

- título `Eliminar “<nombre>”`;
- texto `Se quitará el nodo y sus conexiones. Se puede deshacer.`;
- **Cancelar** y **Eliminar** (primario).

Escape, Cancelar, un cambio de nodo/documento/tablero y el candado cierran la
tarjeta sin escribir. Un clic en el tablero no borra. Las teclas Delete/Backspace
sólo actúan con un nodo seleccionado, en modo vista, sin editor/formulario, link
ni drag; no se registran en campos de texto.

`deleteNode(id)` en `architecture-panel.js` pasa por `lockedNow()`,
`editable()` y `reconcile()`. El helper puro `nodeOps.deleteNode(doc, id)`
clona el documento, quita el nodo y todas las aristas `from`/`to` que lo
tocan, y conserva grupos, labels, metadatos e ids del resto. Un id inexistente o
inválido devuelve `ok:true, changed:false`: el panel responde `true` sin
escribir. Si cambia, `edit(result.doc)` valida con `checkDoc` y persiste con
**un solo paso de Undo/Redo**. No toca locks, diagramas ni la migración heredada.

**Undo:** borrar un nodo sí se puede deshacer (restaura el nodo y sus aristas);
borrar un diagrama completo **no** tiene Undo. La tarjeta de diagrama lo dice y no
se promete recuperación.

## Migración de los diagramas viejos

`legacy-import.js` corre dentro de `architecture-panel.js` en cada render, antes
de calcular el `stamp`, y usa `Contracts.Use("rune-canvas.legacyArchitectures")`.
Reglas, en orden:

| Store local `architectures` | Contrato | Resultado |
|---|---|---|
| no vacío, o valor que no es lista | cualquiera | no escribe, no marca |
| vacío (ausente/null/[]) y ya marcado | cualquiera | no hace nada |
| vacío | ausente / `pending` / `inactive` / `failed` | no escribe, no marca; se reintenta en el próximo render |
| vacío | activo, `get(key)` devuelve lista no vacía | escribe **exactamente** esa lista y marca `legacyImports[key]=true` |
| vacío | activo, `get(key)` devuelve `[]` | marca sin escribir |
| vacío | activo, `get` lanza, devuelve `undefined` o no devuelve lista | **desconocido**: no escribe, no marca; reintenta |

- Una sola escritura por tablero, con la misma clave que usaba el plugin viejo
  (`m.key(directory, sessionId)`; el host separa por servidor).
- La marca vive en `SessionValue("legacyImports", false)`; no se tocan locks ni
  ningún otro Store, y la lista heredada del Canvas queda intacta.
- Al importar, el panel relee `store.Version()` y carga con `loadList`: la
  escritura es de ese render, no un cambio externo, así que no dispara la recarga
  ni pisa el historial local.
- El panel se suscribe a `legacy.Changed` y refresca mientras está abierto; no hay
  timers, polling ni UI nueva.
- **Marcas:** `legacyImports` es la marca durable (clave de tablero; el Store del
  host ya la separa por servidor). Si `marks.Get` falla, se sigue consultando la
  memoria de la ventana; si `marks.Set` falla, la clave queda en un `Set` en memoria
  de esa carga del plugin: no se vuelve a consultar/importar en la misma ventana,
  pero **no hay promesa de persistencia entre reinicios**. La memoria se ketea por
  **servidor + tablero** (la identidad del panel), no sólo por `key`: el mismo
  tablero en otro servidor es otro Store y no debe quedar bloqueado por la memoria
  de otro servidor. Aun sin
  esa marca, la guarda independiente de "local no vacío" impide sobrescribir lo ya
  importado, y una lista heredada vacía sólo se reconsulta (sin escribir) hasta que
  el Store de marcas vuelva a funcionar.

Decisión explícita: un valor local **no-array** se trata como dato desconocido y
no se sobrescribe, igual que una lista con contenido. El enunciado decía
"vacía/no array"; se priorizó no destruir datos (coherente con "local no
vacío/inválido, nunca sobrescribir"). Importar sólo ocurre con `undefined`, `null`
o `[]`.

## Pruebas

Set Arquitectura, 7 archivos:

```
node --test test/architecture-art.test.js test/architecture-connect-backend.test.js ^
  test/architecture-connect.test.js test/architecture-model.test.js ^
  test/architecture-panel.test.js test/architecture-preview.test.js ^
  test/architecture-view.test.js
```

Resultado de esta unidad: **208 pass, 0 fail** (199 anteriores + 9 del modo rápido).
`node --check` pasa en los 16 archivos JS de producción.

Cobertura nueva de 0.8.2: 3 pruebas del arte (el frame rápido es opt-in y el
default queda byte a byte igual; conserva tarjetas, títulos, selección y aristas;
omite descripción y la línea tipo/tecnología) y 6 de la vista (sólo panel ancho;
350 sin fast ni timer; enlace activo nunca fast y conserva puertos; press full /
move fast sin puertos / release full; hit-test con la cámara real sobre el frame
estirado; reset invalida el timer). El test de la agenda settle que cuenta timers
ahora contempla el timer único del modo rápido.

Cobertura nueva de migración (Stores/Contracts/Layout falsos, sin host real):
importa una vez; no pisa local no vacío; contrato inactivo reintenta sin marcar y
la señal despierta el panel; legacy vacío marca sin escribir; local corrupto,
`undefined`, proveedor malformado y error de lectura no escriben ni marcan;
un proveedor que falla una vez importa recién en el render siguiente; contrato
ausente/sin `Use` no toca nada; cambio de tablero no mezcla listas; el mismo `key` en otro servidor no queda
bloqueado por la memoria del primero y no se duplica dentro del mismo servidor;
el `stamp`
posterior a la importación no dispara recarga ni rompe el historial; y con
`marks.Set` roto, la memoria de la ventana evita reconsultar/reimportar (sin
prometer persistencia entre reinicios) mientras `marks.Get` roto no bloquea la
importación durable.

Cobertura nueva de borrado: borrar uno quita sólo la entrada raw visible
(preservando entradas desconocidas), en una sola escritura y con el lock/legacy
intactos; los historiales quedan alineados y el undo del diagrama restante sigue
funcionando; borrar todos vacía el tablero y muestra el estado vacío; el candado,
la ausencia de diagramas, un cambio externo y un índice raw inválido rechazan sin
escribir; borrar todos después de la importación heredada no reimporta la copia
de Canvas, que queda intacta; y el caso borde del contrato inactivo con local
poblado queda cerrado: borrar todos (o uno de varios y luego vaciar) marca el
tablero y activar el contrato ya no reimporta, incluso si `marks.Set` falla
(la memoria de la ventana lo cubre).

Cobertura nueva de borrado de nodo: helper puro con nodo conectado, aislado,
inexistente e inválido, verificando que el documento de entrada no se muta y que
grupos/metadatos/ids quedan intactos; panel con una sola escritura, Undo/Redo que
restaura nodo y aristas, candado, tablero sin diagramas, único nodo (diagrama
vacío), id inválido y cambio externo; vista con papelera, confirmación,
Cancelar/Escape, Delete/Backspace, bloqueo del shortcut con editor abierto,
candado, no click-through, cambio de nodo/documento/tablero/lock y 350/720 en
claro/oscuro. En la vista: papelera visible/deshabilitada, tarjeta de confirmación,
Cancelar/Escape, confirmación en `one` y `all`, cambio de documento/tablero/lock,
y que un clic en el fondo no borra.

**Límite declarado:** el harness prueba el contrato contra un `Use` falso. La
activación real entre `rune-canvas` y `rune-arquitectura` instalados (orden de
carga, estado `pending → active` y la señal `Changed` del host) no se puede
probar acá; requiere la unidad de instalación/recarga y verificación visual.

## Skill

`skill/rune-architecture` es la copia de la skill de esta extensión. No se
instaló en `~/.config` ni en el perfil de Rune.
