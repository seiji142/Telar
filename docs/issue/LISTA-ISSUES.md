# Lista de issues

Registro único de lo que se rompió, cómo se reprodujo y cómo se cerró. La regla
que lo sostiene vive en [`docs/metodologia-issues.md`](../../metodologia-issues.md):
una sección `## I-<n>` por issue, cuatro estados, y **`cerrado` sólo lo pone el
humano** con la frase con la que comprobó que el síntoma desapareció.

- **Abiertos**: sigue roto, o no hay con qué probar el arreglo.
- **En verificación**: hay un arreglo con test determinista o corrida medida; le
  falta la prueba del humano.
- **Cerrados** y **Descartados**: una línea por issue, porque el cuerpo ya no hace
  falta.

El bloque de abajo lo genera `python scripts/issue_state.py --write` y el CI lo
compara con `--check`: no se edita a mano. `--inbox` lista los archivos de
`docs/issue/` que ningún registro cita todavía; `--next-id` da el próximo `I-<n>`.

Las capturas viven mientras el issue vive (`I-<n>-<N>.png`, tope 3 por issue) y al
cerrar se borran del árbol: git conserva la historia.

<!-- generado:inicio -->
### Resumen

| Estado | N |
|---|---:|
| abierto | 0 |
| arreglado | 1 |
| cerrado | 18 |
| descartado | 0 |
| **total** | 19 |

### Abiertos

| # | sev | título |
|---|---|---|

### En verificación

| # | sev | prueba |
|---|---|---|
| I-18 | P2 | tests/discovery-dom.test.ts#un tooltip hermano, fuera del subtree, entra en el snapshot del hover |

<!-- generado:fin -->

## Abiertos

## En verificación

## I-18 · Un tooltip hermano (fuera del subtree, dentro de la página) sigue sin verse
sev: P2
estado: arreglado
fecha: 2026-12-10
esperaba: que el tooltip que la interacción abre entrara en el snapshot del hover aunque cuelgue de un hermano dentro de `main`, no solo cuando es un portal del `body`.
paso: `readSnap` con `scope: "self"` tomaba el subtree del host, los nodos ocultos y (desde I-11) las ramas del `body` que parecen overlay. Un tooltip hermano dentro de `main` no estaba en el subtree, dejaba de estar oculto al abrirse y no era rama del `body`: no entraba en ninguno de los tres conjuntos, así que el probe se veía inerte.
repro: fixture `sibling-tip` en `:3340` (`.host:hover + .tip`, tooltip de 1500px, `role="tooltip"`), proyecto 111 → `hover .host ADVERTENCIA · effect=changed · overflow=220 · offender=.tip`, `visualEvidence: desktop`. Con el código viejo el mismo tooltip daba `effect=none`, overflow 0, offender null.
evidencia: 2026-12-10-tooltip-hermano.md
test: tests/discovery-dom.test.ts#un tooltip hermano, fuera del subtree, entra en el snapshot del hover
sha: c50a597
aceptado: —

El arreglo generaliza la pasada de I-11: en vez de mirar solo las ramas del `body`,
recorre todo lo que queda fuera del root y suma lo visible que parece overlay
(`position: fixed|absolute`, `role=tooltip|dialog|menu`, `[popover]`), con el mismo
tope. Cubre el portal y el hermano con un solo recorrido.

## Cerrados

| # | fecha | sha | test | aceptado |
|---|---|---|---|---|
| I-1 | 2026-12-01 | 8de15cd | tests/flow-actions.test.ts#assert_visual | 2026-12-01 "ok" |
| I-2 | 2026-12-10 | 094c520 | tests/flow-actions.test.ts#chooseEvidenceViewport | 2026-12-10 "ya lo corri y dice esto: Mapa actualizado y verificado (0 tokens IA)" |
| I-3 | 2026-12-10 | 094c520 | tests/flow-actions.test.ts#chooseEvidenceViewport | 2026-12-10 "ok" |
| I-5 | 2026-12-10 | 89be69d | tests/discovery.test.ts#el léxico ve camelCase y separadores: deleteAccount no es un botón seguro | 2026-12-10 "ok" |
| I-15 | 2026-12-10 | 665344b | tests/recheck.test.ts#un prior que solo quedó fuera del tope tampoco se declara resuelto | 2026-12-10 "ok" |
| I-17 | 2026-12-10 | 665344b | tests/discovery.test.ts#la etiqueta de not-safe dice que la política lo rechazó | 2026-12-10 "ok" |
| I-6 | 2026-12-10 | b5dc072 | tests/recheck.test.ts#un probe que existe pero no se pudo aplicar no se declara resuelto | 2026-12-10 "lo revisé y estaba bien hasta audit I-9 scroll-bottom" |
| I-9 | 2026-12-10 | 1652127 | — (real-20261210-140241) | 2026-12-10 "lo revisé y estaba bien hasta audit I-9 scroll-bottom" |
| I-13 | 2026-12-10 | fddedf5 | tests/discovery.test.ts#el tiempo de un probe se recorta al reloj que queda | 2026-12-10 "lo revisé y estaba bien hasta audit I-9 scroll-bottom" |
| I-19 | 2026-12-10 | 6f1478c | — (real-20261210-220300) | 2026-12-10 "quedó genial" |
| I-11 | 2026-12-10 | 6fdce57 | tests/discovery-dom.test.ts#un tooltip montado fuera del subtree se ve en el snapshot del hover | 2026-12-10 "ya los vi" |
| I-10 | 2026-12-10 | 1652127 | tests/discovery.test.ts#solo un corte por reloj declara el presupuesto agotado | 2026-12-10 "ya los vi" |
| I-16 | 2026-12-10 | 665344b | tests/flow-status.test.ts#el mismo camino con query distinta es otra ruta | 2026-12-10 "ya los vi" |
| I-8 | 2026-12-10 | 751ef02 | tests/discovery-dom.test.ts#los selectores que devuelve el censo son usables con clases de Tailwind | 2026-12-10 "ya los vi" |
| I-14 | 2026-12-10 | 665344b | tests/discovery.test.ts#dos tarjetas con la misma clase no se confunden en el delta | 2026-12-10 "ya los vi" |
| I-12 | 2026-12-10 | 0308a06 | tests/flow-status.test.ts#los contadores declarados son el total menos lo que hizo el descubrimiento | 2026-12-10 "ya los vi" |
| I-7 | 2026-12-10 | 9ae68a3 | tests/discovery-dom.test.ts#el censo corre adentro de la página, sin helpers de módulo | 2026-12-10 "está bien, cerralo" |
| I-4 | 2026-12-10 | 9d26829 | tests/browser.test.ts#un directorio del PATH con el nombre del binario no se resuelve como ejecutable | 2026-12-10 "está bien, cerralo" |

## Descartados

| # | fecha | motivo |
|---|---|---|
