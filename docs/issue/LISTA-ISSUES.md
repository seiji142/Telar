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
| cerrado | 0 |
| descartado | 0 |
| **total** | 1 |

### Abiertos

| # | sev | título |
|---|---|---|
| I-1 | P1 | Los pasos assert_* se registran OK sin verificar nada |

### En verificación

| # | sev | prueba |
|---|---|---|

<!-- generado:fin -->

## Abiertos

## I-1 · Los pasos assert_* se registran OK sin verificar nada
sev: P1
estado: abierto
fecha: 2026-12-01
esperaba: que un paso `assert_text`, `assert_network` o `assert_visual` fallara cuando su condición no se cumple, o que el runner rechazara la acción por no saber ejecutarla.
paso: el runner solo tiene rama para `goto`, `fill`, `select` y `click` (`src/lib/playwright-runner.ts:223-251`); cualquier otra acción llega al `steps.push({ ...step, status: "OK" })` de la línea 253. Un flujo con `assert_text` que espera un texto ausente queda OK porque `deriveFlowStatus` nunca ve ese paso como fallido.
repro: tomar un flujo con un paso `assert_text` cuyo valor no exista en el DOM, mapearlo y mirar el paso: figura OK y el `expected` no se compara contra nada.
evidencia: 2026-12-01-assert-steps-noop.md
test: —
sha: —
aceptado: —

`FlowStep.action` acepta siete acciones y el runner ejecuta cuatro. Las otras tres no
tienen rama: el `if/else if` termina y el paso cae en el push incondicional de la línea
253, que lo marca `OK` con el tiempo que tardó en no hacer nada.

## En verificación

## Cerrados

| # | fecha | sha | test | aceptado |
|---|---|---|---|---|

## Descartados

| # | fecha | motivo |
|---|---|---|
