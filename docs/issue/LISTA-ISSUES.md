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
| abierto | 1 |
| arreglado | 0 |
| cerrado | 18 |
| descartado | 0 |
| **total** | 19 |

### Abiertos

| # | sev | título |
|---|---|---|
| I-18 | P2 | Un tooltip hermano (fuera del subtree, dentro de la página) sigue sin verse |

### En verificación

| # | sev | prueba |
|---|---|---|

<!-- generado:fin -->

## Abiertos

## I-18 · Un tooltip hermano (fuera del subtree, dentro de la página) sigue sin verse
sev: P2
estado: abierto
fecha: 2026-12-10
esperaba: que el tooltip que la interacción abre entrara en el snapshot del hover aunque cuelgue de un hermano dentro de `main`, no solo cuando es un portal del `body`.
paso: `readSnap` con `scope: "self"` toma el subtree del host, los nodos ocultos y (desde I-11) las ramas del `body` que parecen overlay. Un tooltip hermano dentro de `main` no está en el subtree, deja de estar oculto al abrirse y no es rama del `body`: no entra en ninguno de los tres conjuntos.
repro: proyecto 100 (`I-3 hover overflow`) con el tooltip fuera del host → `hover .host OK · effect=none`, overflow 0, offender null, `visualEvidence: mobile`, diff 0. Con el mismo tooltip adentro del host → `ADVERTENCIA · overflow 222px · offender .tip`, `visualEvidence: desktop`, diff 8,6 %.
evidencia: 2026-12-10-tooltip-hermano.md
test: —
sha: —
aceptado: —

Mismo falso "sin efecto" que I-11, con otra forma. Incluir "hermanos del root" en el
snapshot puede meter medio layout en cada medición; la alternativa barata es sumar los
nodos cuyo `display` pasó de `none` a visible, con el tope de 200.

## En verificación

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
