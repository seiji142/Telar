# Reporte: el flujo queda en parcial por una violación axe que nadie repara

## Texto del humano (literal)

> lo corri pero porque quedo en parcial??

## Lo que mostró el panel

- Corrida `partial`, modelo `openai/gpt-oss-20b`, `ADVERTENCIA → ADVERTENCIA`.
- 1.600 tokens (1.451 prompt + 149 completion), 1 turno.
- Probe re-medido: `[data-testid="list"] · mobile · 1149px → 0px` — "el defecto que
  el probe mide quedó resuelto".
- Re-verificación: 0 tokens (Chromium real).

## Por qué el flujo sigue en alerta

`FLW-01 /: 2 violaciones axe-core (scrollable-region-focusable)`.

El contenedor `.scroller[data-testid="list"]` del fixture es una región
scrolleable sin `tabindex`, así que un usuario de teclado no puede enfocarla ni
scrollearla. El parche del modelo arregló el ancho (`max-width: 100%`), no la
focusabilidad.

## Qué falta

`remainingTargets` (`src/lib/repair-targets.ts`) arma los blancos con hallazgos
de discovery, tap targets y pasos fallidos. Las violaciones axe se miden, se
guardan en `diagnostics.axeViolations` y se muestran, pero nunca se convierten en
un blanco reparable: el flujo queda en ADVERTENCIA con 0 blancos y el botón del
panel dice "sin fallos por reparar".

## Capturas

Sin capturas adjuntas: la evidencia es la corrida 91 del entorno de test
(`:3300`, `app_db_test`) y el diagnóstico del flujo.
