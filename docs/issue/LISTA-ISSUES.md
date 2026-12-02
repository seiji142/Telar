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
| arreglado | 3 |
| cerrado | 1 |
| descartado | 0 |
| **total** | 4 |

### Abiertos

| # | sev | título |
|---|---|---|

### En verificación

| # | sev | prueba |
|---|---|---|
| I-2 | P1 | tests/flow-actions.test.ts#chooseEvidenceViewport |
| I-3 | P2 | tests/flow-actions.test.ts#chooseEvidenceViewport |
| I-4 | P1 | tests/browser.test.ts#un directorio del PATH con el nombre del binario no se resuelve como ejecutable |

<!-- generado:fin -->

## Abiertos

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

## I-4 · El navegador resuelve a un directorio y la corrida cae a la heurística estática
sev: P1
estado: arreglado
fecha: 2026-12-01
esperaba: que con `QA_BROWSER_PATH` vacío el mapeo encontrara el `chrome-headless-shell` del PATH y midiera con Chromium real; y que, si no lo encontraba, lo dijera en vez de presentar la heurística como corrida.
paso: `resolveBrowser` aceptaba el primer candidato que `existsSync` confirmara sin mirar si era un archivo. En esta máquina `C:\dev\tools` está en PATH y `C:\dev\tools\chrome-headless-shell` es un directorio; además, en Windows `chrome-headless-shell` se evalúa antes que `chrome-headless-shell.exe`. Playwright recibía la carpeta como `executablePath`, `spawn` fallaba con ENOENT y el runner degradaba a `heuristic`, que es el camino documentado para "no hay navegador". `isBrowserAvailable()` también devolvía `true`.
repro: real-20261202-105626 — sin `QA_BROWSER_PATH`, mapeando el fixture de interacciones en `:3314`: `heuristicNotes` pasa de `spawn ...chrome-headless-shell ENOENT` + heurística en 390 ms con axe 0 a `Ejecución real con PATH · ...chrome-headless-shell.exe` en 6.135 ms con axe 2 medidos. Para re-verificar: dejar `QA_BROWSER_PATH` vacío, mapear un proyecto cuya carpeta y URL existan, y leer `heuristicNotes`; si dice `heurística estática`, el entorno no tiene el binario y el arreglo no lo inventa.
evidencia: 2026-12-01-navegador-resuelve-a-directorio.md, 2026-12-02-navegador-resuelve-al-ejecutable.md
test: tests/browser.test.ts#un directorio del PATH con el nombre del binario no se resuelve como ejecutable
sha: 9d26829
aceptado: —

`resolveBrowser` acepta ahora solo lo que `statSync(...).isFile()` confirme, en las tres
fuentes: variable de entorno, `PATH` y binario que trae Playwright. Un enlace roto o un
error de permisos cuentan como "no es un binario usable". Los cuatro casos del test
aíslan `PATH` en una carpeta temporal; los tres primeros fallan contra el código viejo.

Lo que no se corrigió: en POSIX no se comprueba el bit de ejecución, solo que sea un
archivo. Un binario sin permiso de ejecución se sigue aceptando y fallará al lanzar, pero
ahora el log lo dice con la ruta concreta en vez de atribuirlo a la falta de navegador.

## Cerrados

| # | fecha | sha | test | aceptado |
|---|---|---|---|---|
| I-1 | 2026-12-01 | 8de15cd | tests/flow-actions.test.ts#assert_visual | 2026-12-01 "ok" |

## Descartados

| # | fecha | motivo |
|---|---|---|
