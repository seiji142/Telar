# Los pasos `assert_*` se registran OK sin verificar nada

Síntoma encontrado leyendo el runner mientras se planificaba la feature de
interacciones (hover/scroll), no por un reporte de usuario.

`FlowStep.action` acepta siete acciones (`src/db/schema.ts:27`) y dos schemas Zod
las validan (`src/app/api/flows/[id]/route.ts:13`,
`src/app/api/projects/[id]/flows/route.ts:13`), pero el runner solo ejecuta
cuatro (`src/lib/playwright-runner.ts:223-251`):

- `goto` (223)
- `fill` (233)
- `select` (235)
- `click` (248)

Las otras tres — `assert_text`, `assert_network`, `assert_visual` — no tienen
rama. El `if/else if` termina y el paso cae en:

```ts
steps.push({ ...step, status: "OK", errorMsg: undefined, durationMs: Date.now() - stepStartedAt });
```

Ese push incondicional está en `src/lib/playwright-runner.ts:253`.

## Qué implica

Un flujo con `assert_text` que espera un texto que nunca aparece se reporta
**OK**: el paso no falla porque no se ejecuta, y `deriveFlowStatus` solo mira
`stepFailed`, red, excepciones, overflow y axe. El resultado es un verde falso
producido por el propio registro de pasos.

Los datos semilla ya usan estas acciones (`src/db/seed.ts:250,264,289,302,436,510`),
así que el caso no es hipotético.

## Cómo comprobarlo

1. Abrir un flujo de un proyecto real (no fixture) que tenga un paso
   `assert_text` con un valor que no exista en el DOM.
2. Mapear/verificar el flujo.
3. El paso figura `OK` y el `expected` del paso nunca se compara contra nada.

## Salidas posibles

- Implementar las tres aserciones (comparar texto, revisar la red acumulada,
  reusar la geometría/axe ya medida).
- Rechazar la acción en el runner con un `StepFailure` explícito.
- Quitarlas del enum y de los datos semilla si son solo documentación.

La peor salida es la actual: una etiqueta que dice "verificar" y un `OK` que no
verificó.
