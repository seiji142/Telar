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
| cerrado | 1 |
| descartado | 0 |
| **total** | 4 |

### Abiertos

| # | sev | título |
|---|---|---|
| I-4 | P1 | El navegador resuelve a un directorio y la corrida cae a la heurística estática |

### En verificación

| # | sev | prueba |
|---|---|---|
| I-2 | P1 | tests/flow-actions.test.ts#chooseEvidenceViewport |
| I-3 | P2 | tests/flow-actions.test.ts#chooseEvidenceViewport |

<!-- generado:fin -->

## Abiertos

## I-4 · El navegador resuelve a un directorio y la corrida cae a la heurística estática
sev: P1
estado: abierto
fecha: 2026-12-01
esperaba: que con `QA_BROWSER_PATH` vacío el mapeo encontrara el `chrome-headless-shell` del PATH y midiera con Chromium real; y que, si no lo encontraba, lo dijera en vez de presentar la heurística como corrida.
paso: `resolveBrowser` acepta el primer candidato que `existsSync` confirme sin mirar si es un archivo. En esta máquina `C:\dev\tools` está en PATH y `C:\dev\tools\chrome-headless-shell` es un directorio; además, en Windows `chrome-headless-shell` se evalúa antes que `chrome-headless-shell.exe`. Playwright recibe la carpeta como `executablePath`, `spawn` falla con ENOENT y el runner degrada a `heuristic`, que es el camino documentado para "no hay navegador". `isBrowserAvailable()` también devuelve `true`.
repro: medido el 2026-12-01 sobre `tests/fixtures/interacciones` con `:3000` ocupado y la app en `:3100`: `POST /api/projects/21/map` respondió 200 con `durationMs=390` y `[FLW-01] / → heurística estática → Desktop:OK → Mobile:OK → axe:0`, con el aviso `browserType.launch: Failed to launch: Error: spawn C:\dev\tools\chrome-headless-shell ENOENT`. Con el server arrancado con `QA_BROWSER_PATH` apuntando al `.exe`, el mismo proyecto tarda 12,3 s y devuelve `ADVERTENCIA` con el hover de `.tooltip` y el scroll de `.late`.
evidencia: 2026-12-01-navegador-resuelve-a-directorio.md
test: —
sha: —
aceptado: —

No se corrigió en la rama `feature/descubrimiento-interacciones`: toca `src/lib/browser.ts`,
que usan todos los flujos, y merece su propio cambio con test. Hasta entonces la
verificación del descubrimiento exige arrancar con `QA_BROWSER_PATH` puesto o el
resultado es heurística disfrazada de corrida.

## En verificación

## I-2 · "Guardar y verificar" devuelve OK sin ejecutar el navegador
sev: P1
estado: arreglado
fecha: 2026-12-01
esperaba: que el botón "Guardar y verificar (0 tok)" ejecutara el flujo en Chromium, como hace "Probar (0 tok)", y que un `assert_visual` que no se cumple dejara el flujo en FALLIDO.
paso: con `rerun: true`, `PATCH /api/flows/:id` llamaba a `evaluateFlowDeterministically`, que solo tiene reglas para los slugs sembrados y para cualquier otro flujo retorna `status: "OK"` con todos los pasos en verde. El paso quedaba en `1ms` y el resumen afirmaba 0 violaciones axe que nadie midió.
repro: real-20261201-151030 — PATCH con `rerun` sobre el flujo 46: 5.855 ms y FALLIDO (antes: 1 ms por paso y OK). Si no hay navegador o la app no responde, el diagnóstico dice "Sin ejecución real: <motivo>" en vez de presentar la heurística como corrida.
evidencia: 2026-12-01-guardar-y-verificar-falso-verde.md
test: tests/flow-actions.test.ts#chooseEvidenceViewport
sha: 094c520
aceptado: —

`PATCH` con `rerun` ahora llama a `verifyFlow`, igual que `/map`: navegador real cuando
hay binario y la app responde, y motivo explícito cuando no.

## I-3 · La evidencia PNG de la UI es mobile aunque el veredicto sea desktop
sev: P2
estado: arreglado
fecha: 2026-12-01
esperaba: que la pestaña de capturas mostrara la comparación del viewport donde se midió el defecto —desktop antes (sin tooltip) contra desktop después (tooltip abierto)—, no el par mobile en reposo, para poder corroborar el veredicto con los ojos.
paso: `visualEvidence` se armaba siempre con la captura mobile y `MapperControlView.tsx` pedía `/api/snapshots/:id/before.png` sin `?viewport`. En un defecto que solo existe con `hover` las dos imágenes eran idénticas (25.866 bytes cada una) mientras el flujo decía FALLIDO. El endpoint ya aceptaba `?viewport=desktop`.
repro: real-20261201-151030 — el flujo 46 queda con `visualEvidence.viewport = desktop`; `/api/snapshots/46/before.png?viewport=desktop` devuelve 10.024 bytes y el `after` 11.849 (mobile sigue en 25.866). La UI pide el par con ese parámetro.
evidencia: 2026-12-01-capturas-solo-mobile.md, I-3-1.png, I-3-2.png, I-3-3.png
test: tests/flow-actions.test.ts#chooseEvidenceViewport
sha: 094c520
aceptado: —

La evidencia sigue al viewport que produjo el defecto. Un flujo sano sigue mostrando
mobile, que es su caso normal.

## Cerrados

| # | fecha | sha | test | aceptado |
|---|---|---|---|---|
| I-1 | 2026-12-01 | 8de15cd | tests/flow-actions.test.ts#assert_visual | 2026-12-01 "ok" |

## Descartados

| # | fecha | motivo |
|---|---|---|
