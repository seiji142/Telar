---
titulo: Un flujo sin nada que reparar no se repara ni se reporta como fallo
estado: implementado  # borrador | aprobado | implementado
entradas:
  - Reporte del humano 2026-12-12: el panel ofreció "Reparar FLW-01", el agente no encontró nada y la corrida quedó FAILED.
  - FLW-01 no tenía hallazgos ni checks fallidos; solo 6 errores de consola del WebSocket de HMR de `next dev`.
salidas:
  - El ruido del servidor de desarrollo no deja un flujo en ADVERTENCIA.
  - El botón no ofrece reparar un flujo sin blancos.
  - Una corrida sin blancos se reporta "SIN CAMBIOS", no "FAILED".
dependencias:
  - src/lib/flow-status.ts (clasificador de ruido del dev server)
  - src/lib/playwright-runner.ts (lo descarta de la consola y lo cuenta en las notas)
  - src/lib/repair-status.ts (estado `no_changes`)
  - src/components/RepairAgentView.tsx (botón deshabilitado sin blancos)
  - src/components/StatusPill.tsx (etiqueta del estado nuevo)
tablas_impactadas: []
criterio_aceptacion: Tras mapear, el home del demo queda OK (no ADVERTENCIA por HMR) y el botón de un flujo sin hallazgos dice "Sin fallos por reparar" y está deshabilitado; una corrida que arranca sin blancos se muestra "SIN CAMBIOS".
---

# Un flujo sin nada que reparar no se repara ni se reporta como fallo

## 1. Problema

Tres síntomas del mismo malentendido: el sistema trataba "no hay nada que
arreglar" como "algo está mal".

1. El home del demo quedaba en ADVERTENCIA por 6 errores de consola que eran el
   WebSocket de HMR de `next dev` reconectándose. No es un defecto de la app
   auditada.
2. El panel ofrecía "Reparar FLW-01 con IA" igual, y el run gastó 1.467 tokens
   para que el modelo respondiera "no hay hallazgos".
3. Ese run se mostró como **FAILED**, que sugiere que el reparador falló cuando
   en realidad no había trabajo.

### Fallas conocidas

- Un error de consola real de la app (no del dev server) sigue siendo
  ADVERTENCIA y puede quedar sin blancos: ese caso ahora se reporta
  `no_changes`, no se arregla solo.

## 2. Alcance

- **Incluye:** clasificador `isDevServerNoise`, descarte en el runner con conteo
  en `heuristicNotes`, estado `no_changes`, botón deshabilitado sin blancos.
- **Excluye (explícito):** tratar errores de consola reales como hallazgos
  reparables (hoy no tienen archivo:línea para apuntar un parche).

## 3. Módulos / piezas

- `src/lib/flow-status.ts`: `isDevServerNoise` (puro, testeable).
- `src/lib/playwright-runner.ts`: no suma esos mensajes al veredicto; cuenta
  cuántos ignoró por viewport y lo dice en `heuristicNotes`.
- `src/lib/repair-status.ts`: `targetsAtStart` y el estado `no_changes`.
- `src/app/api/repairs/run/route.ts`: calcula los blancos previos con
  `remainingTargets`.
- `src/components/RepairAgentView.tsx` y `StatusPill.tsx`.

## 4. Stack y dependencias

Sin dependencias nuevas. El estado es texto libre en `repair_runs.status`
(`jsonb` no interviene), sin migración.

## 5. Diseño

### D1 — Solo el endpoint de HMR es ruido

El mensaje se descarta únicamente si la URL del WebSocket es `/_next/*` o
`/__nextjs*`. Un `console.error` de la app, un `TypeError` o un 500 siguen
contando: la lista es blanca, no un filtro por nivel.

### D2 — Se ignora, no se esconde

El runner cuenta los descartes (`ignoredDevNoise`) y los escribe en
`heuristicNotes` ("N mensajes del servidor de desarrollo (HMR) ignorados"), así
el panel no pierde la pista de que hubo mensajes.

### D3 — Sin blancos no se repara

El botón se deshabilita si la lista de blancos está vacía, con la etiqueta "Sin
fallos por reparar" y un `title` que explica por qué. La lista del cliente
incluye los pasos fallidos además de hallazgos y tap targets, igual que
`remainingTargets` del servidor: si divergieran, el botón diría "nada" mientras
el agente todavía tenía trabajo.

### D4 — El estado dice lo que pasó

`patches === 0 && targetsAtStart === 0` → `no_changes`. Con blancos y sin
parches sigue siendo `failed`: ahí el modelo no logró cerrar lo que había.

## 6. Plan de verificación

- **`fx-test`:** unitarios de `isDevServerNoise` (HMR sí, errores reales no), de
  `repairStatusFor` (sin blancos → `no_changes`; con blancos y sin parches →
  `failed`). Medición en el entorno de test: mapear el demo, FLW-01 en OK y sin
  errores de consola, FLW-03 en ADVERTENCIA con su tap target; corrida real sin
  blancos para ver `SIN CAMBIOS`.
- **`my-review`:** que el filtro no tape un error real y que el estado nuevo no
  se use para disfrazar un fallo.

### Medido el 2026-12-12

| Paso | Resultado |
|---|---|
| Mapeo del demo con el filtro | FLW-01..04 en **OK**, `consoleErrors` 0 en los cuatro |
| Notas del motor | `6 / 6 / 8 / 6 mensaje(s) del servidor de desarrollo (HMR) ignorados` |
| Flujo con excepción real y sin blancos (FLW-04, `runtime_js`) | botón **"Sin fallos por reparar"**, `disabled`, con el motivo en el `title` |
| Corrida por API sobre ese flujo | `no_changes`, 0 parches, 2.655 tokens |
| Suite | 219/219 |

Hallazgo lateral: en `next dev`, el overlay de Next intercepta `console.error`
de la app, así que un error lanzado con `console.error` desde un componente
**no llega al CDP**; una excepción real (`pageerror`) sí. Se usó una excepción
inline para la prueba.

## 7. Criterio de aceptación

Tras mapear, el home del demo queda OK y el botón de un flujo sin hallazgos está
deshabilitado; una corrida sin blancos se muestra "SIN CAMBIOS". Lo confirma el
humano en el panel antes del PR.

## 8. Lecciones del fix (DESPUES de implementar, obligatorio)

- Fix aplicado [GENERAL]: el ruido del servidor de desarrollo no es evidencia
  sobre la app auditada; si entra al veredicto, deja flujos en alerta perpetua.
  Filtrar por lista blanca de endpoints y contarlo, no esconderlo.
- Fix aplicado [GENERAL]: "no hay nada que hacer" necesita su propio estado; usar
  `failed` para eso culpa al agente y gasta tokens en una tarea imposible.
- Fix aplicado [LOCAL]: en `next dev` el overlay intercepta `console.error` de la
  app y no llega al CDP; para probar el camino de error hay que lanzar una
  excepción real (`pageerror`), no un log.
- Qué sección de este spec cambia por el fix: §6 (mediciones) y §8.
- Test anti-regresión que lo cubre: `tests/flow-status.test.ts` y
  `tests/repair-status.test.ts`.
