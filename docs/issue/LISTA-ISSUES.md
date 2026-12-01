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
| cerrado | 1 |
| descartado | 0 |
| **total** | 2 |

### Abiertos

| # | sev | título |
|---|---|---|
| I-2 | P1 | "Guardar y verificar" devuelve OK sin ejecutar el navegador |

### En verificación

| # | sev | prueba |
|---|---|---|

<!-- generado:fin -->

## Abiertos

## I-2 · "Guardar y verificar" devuelve OK sin ejecutar el navegador
sev: P1
estado: abierto
fecha: 2026-12-01
esperaba: que el botón "Guardar y verificar (0 tok)" ejecutara el flujo en Chromium, como hace "Probar (0 tok)", y que un `assert_visual` que no se cumple dejara el flujo en FALLIDO.
paso: con `rerun: true`, `PATCH /api/flows/:id` llama a `evaluateFlowDeterministically` (`src/app/api/flows/[id]/route.ts:110`) en vez del runner real; ese evaluador solo tiene reglas para los slugs sembrados y para cualquier otro flujo retorna `status: "OK"` con todos los pasos en verde (`src/lib/mapper-engine.ts:1114-1127`). El paso queda en `1ms` y el resumen afirma 0 violaciones axe que nadie midió.
repro: flujo 45 del proyecto 17: editar mapa, borrar el paso `hover`, "Guardar y verificar" → paso `assert_visual` OK en 1ms. Después "Probar (0 tok)" corre Chromium (6.4s) y recalcula el estado real.
evidencia: 2026-12-01-guardar-y-verificar-falso-verde.md
test: —
sha: —
aceptado: —

El botón promete verificación y entrega un veredicto fabricado. `POST /api/projects/:id/map`
sí corre el runner; el `PATCH` con `rerun` no.

## En verificación

## Cerrados

| # | fecha | sha | test | aceptado |
|---|---|---|---|---|
| I-1 | 2026-12-01 | 8de15cd | tests/flow-actions.test.ts#assert_visual | 2026-12-01 "ok" |

## Descartados

| # | fecha | motivo |
|---|---|---|
