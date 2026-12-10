# Hallazgos menores de la auditoría de las etapas 0-1

Encontrados por la auditoría antagonista del 2026-12-10. Son los P2-6 y P3-2 a
P3-5 de `odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## P2-6 — Dos `.card` son el mismo nodo

`readSnap` describe por el primer token de clase y el delta usaba ese string como
clave: dos tarjetas con la misma clase colapsaban en una, y la que se ensanchaba
no se atribuía.

**Fix:** `NodeSnap.index` (ocurrencia dentro del snapshot) y `nodeKey()`
(`selector#index`) en `delta.ts` y en `probeChanged`. El selector reportado sigue
siendo el CSS válido.
**Test:** `tests/discovery.test.ts#dos tarjetas con la misma clase no se confunden en el delta`.

## P3-2 — Un prior fuera del tope se reportaba ausente

`rememberAbsentPriors` re-agregaba como `absent` cualquier probe previo que la
pasada no produjo; el rechequeo lo leía como resuelto. Pero un prior que el tope
de 3 dejó afuera sigue en la página.

**Fix:** antes de declararlo, se cuenta el selector. Si no existe, `absent`; si
existe, `unverified` ("no se re-probó en esta pasada: no prueba nada"), que el
rechequeo no toma por resuelto.
**Test:** `tests/recheck.test.ts#un prior que solo quedó fuera del tope tampoco se declara resuelto`.

## P3-3 — Una navegación por query no invalidaba el censo

`leftRoute` y `navigatedAway` comparaban origen y pathname. `?page=2` recarga el
DOM igual y el censo quedaba viejo.

**Fix:** `isSameRoute` en `flow-status.ts` compara origen, path **y query**; lo
usan los dos.
**Test:** `tests/flow-status.test.ts#el mismo camino con query distinta es otra ruta`.

## P3-4 — `cutPlanForClock` era código muerto con test

El runtime nunca la llamaba: el corte real vive en `expandDiscovery`. Un test
sobre código que no corre no prueba el comportamiento.

**Fix:** se borró la función y su test.

## P3-5 — Etiquetas que no explican el motivo

La navegación de un click declarado usaba `not-safe`; la etiqueta de `not-safe`
no decía por qué.

**Fix:** el click declarado que navega usa `navigation`; la etiqueta dice
"submit, formulario o léxico destructivo".
**Test:** `tests/discovery.test.ts#la etiqueta de not-safe dice que la política lo rechazó`.

## Verificación

Estos hallazgos son de lógica y de etiquetas: se verifican con la suite
(162/162), no con una corrida medida. No hubo comparación antes/después de
navegador para ellos.
