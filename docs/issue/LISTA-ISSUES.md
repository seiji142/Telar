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
| arreglado | 2 |
| cerrado | 19 |
| descartado | 0 |
| **total** | 22 |

### Abiertos

| # | sev | título |
|---|---|---|
| I-22 | P2 | Tras cancelar, el panel no refresca y deja el botón habilitado sobre un flujo en OK |

### En verificación

| # | sev | prueba |
|---|---|---|
| I-20 | P2 | tests/repair-run-clock.test.ts#el reloj muestra mm:ss desde el arranque |
| I-21 | P2 | tests/repair-run-clock.test.ts#el deadline vence recién al llegar, no antes |

<!-- generado:fin -->

## Abiertos

## I-22 · Tras cancelar, el panel no refresca y deja el botón habilitado sobre un flujo en OK
sev: P2
estado: abierto
fecha: 2026-12-11
esperaba: que después de cualquier intento (cancelado, rechazado o fallido) el panel relea el proyecto y muestre el estado real, deshabilitando el botón si el flujo ya pasó a OK.
paso: al abortar la espera, `handleRunRepair` no recargaba el proyecto: el panel se quedaba con el estado de pantalla mientras la corrida seguía en el servidor y terminaba en OK. El segundo clic devolvía 400 "Este flujo ya está en estado OK", correcto del lado del servidor.
repro: en `:3300`, reparar un flujo, cancelar la espera y volver a reparar: la primera corrida terminó sola y puso el flujo en OK; el panel seguía mostrando el botón habilitado y el segundo intento respondió "Este flujo ya está en estado OK. Capa 3 solo se activa sobre flujos FALLIDO o ADVERTENCIA para ahorrar tokens."
evidencia: 2026-12-11-panel-sin-refresh-tras-cancelar.md
test: —
sha: —
aceptado: —

## En verificación

## I-20 · La reparación larga no muestra progreso y parece colgada
sev: P2
estado: arreglado
fecha: 2026-12-11
esperaba: mientras una reparación corre, que el panel diga que sigue viva (tiempo transcurrido o paso en curso) y que el botón no sea la única señal.
paso: el panel solo cambiaba el label del botón a "Aplicando parche y verificando…" y lo deshabilitaba; el request respondía recién al final. Una corrida que espera turnos de Groq se veía exactamente igual que una colgada.
repro: ui-20261211-151500 — en `:3300`, proyecto 9 (`QA · ts-badge`), "Reparar FLW-01 con IA": a los 3 s el botón dice `Aplicando parche… 00:02`, el reloj avanza y aparece `Cancelar`. Antes de este cambio, el texto era estático los 193 s de la corrida original.
evidencia: 2026-12-11-reparacion-sin-progreso.md
test: tests/repair-run-clock.test.ts#el reloj muestra mm:ss desde el arranque
sha: 430e277
aceptado: —

## I-21 · La reparación no tiene deadline total ni forma de cancelarse
sev: P2
estado: arreglado
fecha: 2026-12-11
esperaba: un tope de tiempo explícito para una reparación, en el cliente o en el servidor, y un mensaje claro cuando se corta.
paso: el único límite era por turno (`MAX_TOTAL_WAIT_MS = 180_000`) dentro de un loop de 14 turnos, así que el peor caso teórico rondaba los 42 minutos; el cliente hacía `fetch` sin `AbortController` y el botón quedaba deshabilitado hasta que llegaba la respuesta.
repro: ui-20261211-151500 — cancelar a los `00:07` muestra `Cancelaste la espera a los 00:07. La corrida puede seguir en el servidor: revisá el historial.` y el botón vuelve a "Reparar FLW-01 con IA" sin errores en consola. La corrida siguió igual: `repair_runs` id 2 quedó `verified`, `verifiedAfter OK`, `gate=ok` (5.613 tok) y el parche estaba en disco. El deadline de 10 min está cubierto por `tests/repair-run-clock.test.ts#el deadline vence recién al llegar, no antes` (no se esperó en vivo).
evidencia: 2026-12-11-reparacion-sin-deadline.md
test: tests/repair-run-clock.test.ts#el deadline vence recién al llegar, no antes
sha: 430e277
aceptado: —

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
| I-18 | 2026-12-10 | c50a597 | tests/discovery-dom.test.ts#un tooltip hermano, fuera del subtree, entra en el snapshot del hover | 2026-12-10 "está ok" |

## Descartados

| # | fecha | motivo |
|---|---|---|
