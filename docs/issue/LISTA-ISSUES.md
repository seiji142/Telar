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
| cerrado | 0 |
| descartado | 0 |
| **total** | 1 |

### Abiertos

| # | sev | título |
|---|---|---|

### En verificación

| # | sev | prueba |
|---|---|---|
| I-1 | P1 | tests/flow-actions.test.ts#assert_visual |

<!-- generado:fin -->

## Abiertos

## En verificación

## I-1 · Los pasos assert_* se registran OK sin verificar nada
sev: P1
estado: arreglado
fecha: 2026-12-01
esperaba: que un paso `assert_text`, `assert_network` o `assert_visual` fallara cuando su condición no se cumple, o que el runner rechazara la acción por no saber ejecutarla.
paso: el runner solo tenía rama para `goto`, `fill`, `select` y `click`; cualquier otra acción llegaba al `steps.push({ ...step, status: "OK" })` y quedaba OK sin comparar nada, porque `deriveFlowStatus` nunca veía ese paso como fallido.
repro: flujo 45 del proyecto 17 (fixture hover): `goto` + `hover [data-testid=tip-button]` + `assert_visual overflow=0` → FALLIDO con "overflow de 144px en main", `rootFile: style.css:12`. Antes del arreglo el tercer paso era OK.
evidencia: 2026-12-01-assert-steps-noop.md
test: tests/flow-actions.test.ts#assert_visual
sha: 8de15cd
aceptado: —

`FlowStep.action` acepta diez acciones y el runner ejecuta las diez. Las tres aserciones
comparan de verdad y fallan cerrado cuando la expresión de `expected` no se entiende.

## Cerrados

| # | fecha | sha | test | aceptado |
|---|---|---|---|---|

## Descartados

| # | fecha | motivo |
|---|---|---|
