---
titulo: Interacciones declaradas en flujos (hover, scroll, press) y aserciones reales
estado: borrador
entradas:
  - Decisión del humano: las interacciones se declaran por flujo, no se barren automáticamente
  - Decisión del humano: cubrir la experiencia completa, no solo los errores visibles al cargar
  - I-1 registrado (pasos assert_* que se marcan OK sin verificar)
salidas:
  - Vocabulario de pasos ampliado y ejecutado de verdad en Chromium
  - Medición por paso (geometría + axe) atribuida al paso que la produjo
  - assert_text, assert_network y assert_visual evaluando de verdad
  - Declaración de las nuevas acciones desde la UI
dependencias:
  - src/db/schema.ts (FlowStep)
  - src/app/api/flows/[id]/route.ts (stepSchema)
  - src/app/api/projects/[id]/flows/route.ts (stepSchema)
  - src/lib/playwright-runner.ts (runViewport)
  - src/lib/flow-status.ts (veredicto)
  - src/lib/layout-diagnosis.ts (findLayoutRoot)
  - src/components/MapperControlView.tsx (alta/edición de pasos)
  - src/components/types.ts
tablas_impactadas: [qa_flows]
criterio_aceptacion: "Un flujo con hover sobre un tooltip que desborda deja de estar OK y señala ese paso; los 4 flujos del demo siguen OK."
---

# Interacciones declaradas en flujos

## 1. Problema

Los flujos miden el estado de la página **al terminar de cargar**. Todo defecto que
aparece por una interacción — un tooltip que desborda, un dropdown que se corta, un
header sticky que tapa contenido, una lista que rompe al hacer scroll — no existe
para el motor. El veredicto `OK` de hoy significa "no vi nada raro en reposo", no
"la experiencia funciona".

Además, tres acciones que **dicen** verificar no verifican: `assert_text`,
`assert_network` y `assert_visual` no tienen rama en el runner y caen al
`status: "OK"` incondicional (`src/lib/playwright-runner.ts:253`). Está registrado
como **I-1**. Sin aserciones reales, agregar interacciones solo agrega pasos que
tampoco afirman nada.

### Fallas conocidas

- I-1 (P1): pasos `assert_*` en verde falso. Este spec lo cierra.
- L9 de `odd/tasks/auditoria-url-externa.md`: la heurística estática inventa
  overflow con `max-width: 720px`. Fuera de alcance; no se arregla acá.
- L10: `ProjectModal` sin `htmlFor`. Fuera de alcance.

## 2. Alcance

- **Incluye:**
  - Tres acciones nuevas ejecutadas de verdad: `hover`, `scroll`, `press`.
  - Medición **por paso** (geometría, axe, tap targets) guardada en el paso, no
    solo al final del flujo.
  - Atribución del defecto al paso que lo produjo: el diagnóstico apunta al
    selector del paso, no a un offender genérico.
  - Implementación real de `assert_text`, `assert_network` y `assert_visual`.
  - Declaración y edición de las nuevas acciones desde `MapperControlView`.
  - Estado `OMITIDO` para un paso que no aplica en un viewport (hover en mobile).

- **Excluye (explícito):**
  - Barrido automático de todos los elementos interactivos de la página.
  - Grabación de interacciones (record & replay).
  - `drag`, `wheel` con inercia, teclas combinadas con modificadores, `submit`
    de formularios que hagan POST.
  - Esperas arbitrarias declaradas por el usuario (`wait 3s`).

## 3. Módulos / piezas

| Archivo | Qué cambia |
|---|---|
| `src/db/schema.ts` | `FlowStep.action` suma `hover`, `scroll`, `press`; `FlowStep.status` suma `OMITIDO`; nuevo `StepMeasurement` colgado del paso |
| `src/app/api/flows/[id]/route.ts` | `stepSchema` espeja el enum nuevo |
| `src/app/api/projects/[id]/flows/route.ts` | idem |
| `src/lib/playwright-runner.ts` | ramas de ejecución por acción + medición después de cada paso que muta el DOM |
| `src/lib/flow-status.ts` | un paso `FALLIDO` por interacción entra en la escalera de veredicto |
| `src/lib/layout-diagnosis.ts` | `findLayoutRoot` acepta el `offender` del paso, no solo el del documento |
| `src/components/MapperControlView.tsx` | `ACTION_LABELS` y `addStep` con las acciones nuevas; pill de `OMITIDO` |
| `src/components/types.ts` | tipos compartidos del cliente |

Sin migración: `qa_flows.steps` es jsonb y los campos nuevos son aditivos.

## 4. Stack y dependencias

`playwright-core` 1.65.1 contra `chrome-headless-shell`, `@axe-core/playwright`,
Next 16 route handlers, `node --test` nativo. Sin dependencias nuevas.

## 5. Diseño

**D1 — La interacción es un paso declarado, no un barrido.** El humano (o el
mapeo) declara `hover` sobre un selector y qué espera. Descartado: barrido
automático (elegido en contra por el humano) porque no sabe qué esperar y
multiplica la corrida sin veredicto.

**D2 — Se mide después de cada paso que muta el DOM.** `hover`, `scroll`, `press`
y `click` dejan un `StepMeasurement` en el paso: `overflowPx`, `offenderSelector`,
`seriousAxe`, `tapTargets`, `viewport`. Descartado: medir solo al final, que ya
existe y es justamente lo que no atribuye la causa.

**D3 — Un paso mide, otro afirma.** La medición no cambia el estado por sí sola;
`assert_visual` (o el veredicto del flujo) es quien dictamina. Así `hover` +
`assert_visual` es la pareja explícita: "abrí el tooltip, y ahora el layout debe
seguir sano".

**D4 — `assert_*` se ejecutan o se rechazan, nunca `OK` silencioso.**
- `assert_text`: compara el texto visible del selector contra `expected`.
- `assert_network`: evalúa los eventos de red acumulados contra `expected`
  (`no-errors`, `status:<n>`, `count:<n>`).
- `assert_visual`: usa la medición del paso anterior contra `expected`
  (`overflow=0`, `axe=0`, `targets>=24`).
Si la expresión de `expected` no se entiende, el paso es `FALLIDO` con el motivo.
Esto cierra I-1.

**D5 — `hover` no aplica en touch.** En mobile el paso queda `OMITIDO`: se ve, no
cuenta para el veredicto. Descartado: ejecutarlo igual y marcar `OK`, porque un
`OK` que no corrió es exactamente I-1. Costo: un valor nuevo en `FlowStep.status`
y tres sitios que lo contemplan (`mergeSteps`, pill de la UI, enum de Zod).

**D6 — `scroll` no es infinito.** `value` acepta `top`, `bottom` o `<n>px`, y el
`selector` es el contenedor (vacío = documento). Un paso de scroll mide el estado
final; no repite hasta que no haya más contenido.

## 6. Plan de verificación

- **Qué ejecuta `fx-test`:**
  - `tests/flow-actions.test.ts` (nuevo, unitario): parseo de `scroll` (`top`,
    `bottom`, `120px`, inválido), evaluación de `assert_text` / `assert_network` /
    `assert_visual`, y `mergeSteps` con `OMITIDO` (no debe ganarle a `OK` ni a
    `FALLIDO`).
  - Regresión: `tests/flow-status.test.ts` sigue en verde.
  - Medido: `qa-demo-shop` en `:3200` → 4/4 OK, 27 selectores, 10 archivos, 0 axe
    (el baseline de L14 no se mueve).
  - Medido: fixture con un tooltip que desborda al hacer hover → el flujo deja de
    ser `OK`, el paso de hover queda señalado y `visualIssue.selector` es el
    tooltip, no un `button` genérico.
  - `npm run test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- **Qué revisa `my-review`:**
  - Que `OMITIDO` no se cuele en ninguna escalera como si fuera `OK`.
  - Que un `expected` inválido falle en vez de pasar.
  - Que la medición por paso no multiplique el costo: cuántas corridas de axe
    agrega por flujo y con qué tope.

## 7. Criterio de aceptación

> "Un flujo con hover sobre un tooltip que desborda deja de estar OK y señala ese
> paso; los 4 flujos del demo siguen OK."

La confirma el humano en el chat después de verlo en la UI, no un test verde.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado [LOCAL/GENERAL]:
- Qué sección de este spec cambia por el fix:
- Test anti-regresión que lo cubre:

## 9. Log del cambio

- **L1** (humano, 2026-12-01): "se tendría que probar todo. No solo el click,
  también otros eventos como hover, scroll. De esa forma se puede verificar
  completamente la experiencia del usuario, si no nos quedamos solo con los
  errores visibles."
- **L2** (humano, 2026-12-01): entre declarar interacciones o barrer todo
  automáticamente, eligió **declaradas**.
- **L3** (evidencia, 2026-12-01): el runner ejecuta 4 de 7 acciones; las tres
  restantes caen al push incondicional `OK` de `playwright-runner.ts:253`. Los
  datos semilla ya usan esas tres en 6 flujos (`src/db/seed.ts`).
