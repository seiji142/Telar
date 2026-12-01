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
| abierto | 2 |
| arreglado | 0 |
| cerrado | 1 |
| descartado | 0 |
| **total** | 3 |

### Abiertos

| # | sev | título |
|---|---|---|
| I-2 | P1 | "Guardar y verificar" devuelve OK sin ejecutar el navegador |
| I-3 | P2 | La evidencia PNG de la UI es mobile aunque el veredicto sea desktop |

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

## I-3 · La evidencia PNG de la UI es mobile aunque el veredicto sea desktop
sev: P2
estado: abierto
fecha: 2026-12-01
esperaba: que la pestaña de capturas mostrara la comparación del viewport donde se midió el defecto —desktop antes (sin tooltip) contra desktop después (tooltip abierto)—, no el par mobile en reposo, para poder corroborar el veredicto con los ojos.
paso: `visualEvidence` se arma siempre con la captura mobile (`viewport: "mobile"`, `dimensions: "375×812"`) y `MapperControlView.tsx` arma las URLs `/api/snapshots/:id/before.png` sin `?viewport`. En un defecto que solo existe con `hover` —que en mobile es `OMITIDO`— las dos imágenes son idénticas (25.866 bytes cada una) mientras el flujo dice FALLIDO. El endpoint ya acepta `?viewport=desktop` (`src/app/api/snapshots/[flowId]/[phase]/route.ts:46`) y las capturas desktop existen en `storage/qa-screens/18/`.
repro: proyecto 18 (Interacciones · hover), flujo 46 → pestaña "UI · Mobile · PNG": antes y después idénticas; "Pasos y editor" dice FALLIDO con +144px en el paso hover. Comparar `flw-01-antes-desktop.png` contra `flw-01-despues-desktop.png`: el tooltip aparece solo en la segunda.
evidencia: 2026-12-01-capturas-solo-mobile.md, I-3-1.png, I-3-2.png, I-3-3.png
test: —
sha: —
aceptado: —

El veredicto dice FALLIDO y la evidencia visual que se ofrece dice "todo bien". Quien
audita no puede corroborar con los ojos lo que el motor afirma.

## En verificación

## Cerrados

| # | fecha | sha | test | aceptado |
|---|---|---|---|---|
| I-1 | 2026-12-01 | 8de15cd | tests/flow-actions.test.ts#assert_visual | 2026-12-01 "ok" |

## Descartados

| # | fecha | motivo |
|---|---|---|
