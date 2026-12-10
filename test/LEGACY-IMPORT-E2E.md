# E2E de la importación heredada Canvas -> Arquitectura

Prueba de host aislada para la precondición de instalación de `rune-canvas` 0.8.0 y
`rune-arquitectura` 0.8.0. No instala nada, no toca el perfil real de Rune y no modifica
los plugins: copia ambos a un `RUNE_DIRS_ROOT` temporal y parchea **solo las copias** con
un `test-seed.js` de prueba.

```bat
python extra\rune-arquitectura\test\legacy-import-host.py
```

Salida esperada: siete líneas `PASS` y `SUMMARY.json` con `overall: PASS`.
La evidencia (árbol de UI, captura, eventos y log de cada caso) queda en
`%LOCALAPPDATA%\Temp\opencode\legacy-import-e2e`.

## Casos

| Caso | Qué prueba | Resultado 2026-12-09 |
|---|---|---|
| `fresh` | Un diagrama sembrado en la Store heredada aparece una vez en el primer render: título `Legacy importado`, 2 nodos, 1 arista. | PASS |
| `reopen` | Cerrar y reabrir la pestaña no duplica: sigue 1 título, 2 nodos, 1 arista, sin paginador. | PASS |
| `store-value` | Tras cerrar y reabrir, una sonda lee la Store local con la misma clave: exactamente la lista importada (1 entrada, 2 nodos, 1 arista), sin reescritura distinta. | PASS |
| `probe` | Un tercer plugin lee `rune-canvas.legacyArchitectures` después de la importación: `state=active, len=1`, mismo título. La Store heredada quedó intacta. | PASS |
| `local` | Un tablero local no vacío (`Local propio`) no se sobrescribe: el legado no se importa. | PASS |
| `pending` | El proveedor se registra tarde (3 s): a los 2,2 s el panel está abierto y vacío; a los 6,2 s el diagrama aparece por `Changed`, sin cerrar ni reabrir. | PASS |
| `canvas` | Tras la importación, el panel Canvas abre y un rectángulo sembrado en su Store `drawings` sigue pintado (58.016 px). | PASS |

## Qué es real y qué se simula

- Real: el binario `opencode-desktop.exe`, el host, los Stores, `Contracts.Use/Provide`,
  el render del panel, la carga de los dos plugins desde `--plugin-dir <carpeta padre>`.
- Simulado: la sesión (`fixture.json`) y el valor inicial de la Store heredada. Se escribe
  en setup a través del Store real, con la clave real `project:<directorio absoluto>`; no
  se prepara ninguna base en disco.
- Solo en las copias temporales: `test-seed.js` (siembra; en `pending` retrasa el
  `Provide`), `local-seed.js` en la copia de Arquitectura para el caso `local`, y un
  plugin `legacy-probe` de prueba para leer el contrato.
- Aislamiento: cada ejecución usa su propio `RUNE_DIRS_ROOT`, `TEMP` y `TMP` bajo el árbol
  temporal. No se escribió el perfil `%APPDATA%/rune-opencode` (la carpeta `plugins` real
  sigue igual y la base real no contiene el id de sesión ni la ruta del fixture).

## Límite observado

En este harness los Stores del plugin viven en memoria durante la ejecución: el
`RUNE_DIRS_ROOT` temporal no recibe un archivo de Store (solo `profile/cache`) y un
segundo proceso con el mismo root y sin la siembra arranca vacío. Por eso "reabrir" se
verificó cerrando y reabriendo la pestaña dentro del mismo proceso, que es el caso que
pide el contrato; la persistencia entre reinicios de la app no quedó cubierta por este
harness. Con un solo diagrama el panel no muestra el paginador `1/1`; la prueba cuenta
una sola aparición del título y ausencia de `n/m`.