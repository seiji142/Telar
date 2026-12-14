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
| cerrado | 22 |
| descartado | 0 |
| **total** | 23 |

### Abiertos

| # | sev | título |
|---|---|---|

### En verificación

| # | sev | prueba |
|---|---|---|
| I-23 | P2 | tests/axe-targets.test.ts#una violación axe se resuelve al archivo y la línea del elemento |

<!-- generado:fin -->

## Abiertos

## En verificación

## I-23 · Una violación axe deja el flujo en ADVERTENCIA sin ser un blanco reparable
sev: P2
estado: arreglado
fecha: 2026-12-14
esperaba: que un flujo que queda en ADVERTENCIA después de una reparación tenga ese motivo medido entre los blancos que el reparador puede cerrar, o que el flujo cierre en OK.
paso: reparo el fixture `scroll-overflow` desde el panel: el parche arreglaba el overflow (probe 1149px → 0px) y la corrida quedaba `partial` con el flujo todavía en ADVERTENCIA por 2 violaciones axe `scrollable-region-focusable`, sin ningún blanco pendiente que el panel ofreciera.
repro: mapear `scroll-overflow` y reparar desde el panel con `auto`: ahora ofrece la violación axe como blanco; la corrida aplica `style.css` + `index.html` (+`tabindex="0"`) y el flujo sale de ADVERTENCIA (corrida 92 en `:3300`: `verified`, 2 turnos, 4.394 tok, `gpt-oss-120b`, axe 0).
evidencia: 2026-12-14-axe-sin-blanco.md
test: tests/axe-targets.test.ts#una violación axe se resuelve al archivo y la línea del elemento
sha: 65315d7
aceptado: —

`remainingTargets` suma ahora los blancos axe (`axeTargets` en `src/lib/axe-targets.ts`): un blanco por regla+elemento, con archivo y línea resueltos por los selectores extraídos del mapeo (coincidencia exacta, o por valor del selector si es única; con dos candidatos el blanco queda sin archivo). El payload lleva regla, impacto, arreglo y fragmento, y `a11y` se clasifica como lógica. Spec: `docs/specs/axe-como-blanco.md`.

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
| I-20 | 2026-12-11 | 430e277 | tests/repair-run-clock.test.ts#el reloj muestra mm:ss desde el arranque | 2026-12-11 "los pasos quedaron bien. Lo unico es que quedo en parcial??" |
| I-21 | 2026-12-11 | 430e277 | tests/repair-run-clock.test.ts#el deadline vence recién al llegar, no antes | 2026-12-11 "los pasos quedaron bien. Lo unico es que quedo en parcial??" |
| I-22 | 2026-12-11 | 300cf13 | — (ui-20261211-183000) | 2026-12-11 "1 cerramos asi." |
| I-11 | 2026-12-10 | 6fdce57 | tests/discovery-dom.test.ts#un tooltip montado fuera del subtree se ve en el snapshot del hover | 2026-12-10 "ya los vi" |
| I-10 | 2026-12-10 | 1652127 | tests/discovery.test.ts#solo un corte por reloj declara el presupuesto agotado | 2026-12-10 "ya los vi" |
| I-16 | 2026-12-10 | 665344b | tests/flow-status.test.ts#el mismo camino con query distinta es otra ruta | 2026-12-10 "ya los vi" |
| I-8 | 2026-12-10 | 751ef02 | tests/discovery-dom.test.ts#los selectores que devuelve el censo son usables con clases de Tailwind | 2026-12-10 "ya los vi" |
| I-14 | 2026-12-10 | 665344b | tests/discovery.test.ts#dos tarjetas con la misma clase no se confunden en el delta | 2026-12-10 "ya los vi" |
| I-12 | 2026-12-10 | 0308a06 | tests/flow-status.test.ts#los contadores declarados son el total menos lo que hizo el descubrimiento | 2026-12-10 "ya los vi" |
| I-7 | 2026-12-10 | 9ae68a3 | tests/discovery-dom.test.ts#el censo corre adentro de la página, sin helpers de módulo | 2026-12-10 "está bien, cerralo" |
| I-4 | 2026-12-10 | 9d26829 | tests/browser.test.ts#un directorio del PATH con el nombre del binario no se resuelve como ejecutable | 2026-12-10 "está bien, cerralo" |
| I-18 | 2026-12-10 | c50a597 | tests/discovery-dom.test.ts#un tooltip hermano, fuera del subtree, entra en el snapshot del hover | 2026-12-10 "está ok" |

## Descartados

| # | fecha | motivo |
|---|---|---|
