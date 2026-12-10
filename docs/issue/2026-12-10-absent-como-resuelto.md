# `absent` se usa para "el probe no se pudo aplicar" y el rechequeo lo lee como resuelto

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P1-3 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

`skipReason: "absent"` debería significar una sola cosa: el selector no existe
en la página. Hoy significa tres:

1. `absent` de verdad: `page.locator(selector).count() === 0`
   (`src/lib/discovery/runtime.ts:283-285`).
2. `applyProbe` tiró —un hover interceptado por un overlay, un timeout de 4 s—
   y el paso se reporta como "selector ausente" (`runtime.ts:328-331`) aunque el
   control existe y se acaba de contar.
3. Un probe previo que quedó fuera del tope de 3 se re-agrega como ausente
   (`rememberAbsentPriors`, `runtime.ts:203-253`).

El problema no es solo la etiqueta: `src/lib/discovery/recheck.ts:35` lee
`OMITIDO` + `absent` como `notReproduced` y devuelve `resolved: true`.

## Por qué importa

El caso bandera de la feature es un control tapado por un overlay. El hover
falla, el paso se reporta "selector ausente", y la corrida siguiente declara la
reparación resuelta sin haber vuelto a medir nada. Es un falso verde en la
prueba de que el parche sirvió.

## Reproducción

1. Servir el fixture `tests/fixtures/teclado-tapado` y mapear un flujo sobre
   `#buy`, que está debajo de `.overlay`.
2. El probe de hover/click no se puede aplicar: `applyProbe` tira.
3. El paso queda `OMITIDO` con `skipReason: "absent"` y la etiqueta "selector
   ausente: se conserva para no esconder una regresión".
4. Reparar y re-verificar: `recheckProbe` marca `notReproduced: true`,
   `resolved: true`.

## Qué se esperaba

`absent` solo con `count === 0`. Un fallo de aplicación merece motivo propio
(`unactionable` o `timeout`), y el rechequeo no puede leerlo como resuelto sin
que el censo confirme que el selector desapareció.
