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
| arreglado | 8 |
| cerrado | 10 |
| descartado | 0 |
| **total** | 19 |

### Abiertos

| # | sev | título |
|---|---|---|
| I-18 | P2 | Un tooltip hermano (fuera del subtree, dentro de la página) sigue sin verse |

### En verificación

| # | sev | prueba |
|---|---|---|
| I-4 | P1 | tests/browser.test.ts#un directorio del PATH con el nombre del binario no se resuelve como ejecutable |
| I-7 | P1 | tests/discovery-dom.test.ts#el censo corre adentro de la página, sin helpers de módulo |
| I-8 | P2 | tests/discovery-dom.test.ts#los selectores que devuelve el censo son usables con clases de Tailwind |
| I-10 | P2 | tests/discovery.test.ts#solo un corte por reloj declara el presupuesto agotado |
| I-11 | P2 | tests/discovery-dom.test.ts#un tooltip montado fuera del subtree se ve en el snapshot del hover |
| I-12 | P2 | tests/flow-status.test.ts#los contadores declarados son el total menos lo que hizo el descubrimiento |
| I-14 | P2 | tests/discovery.test.ts#dos tarjetas con la misma clase no se confunden en el delta |
| I-16 | P3 | tests/flow-status.test.ts#el mismo camino con query distinta es otra ruta |

<!-- generado:fin -->

## Abiertos

## I-18 · Un tooltip hermano (fuera del subtree, dentro de la página) sigue sin verse
sev: P2
estado: abierto
fecha: 2026-12-10
esperaba: que el tooltip que la interacción abre entrara en el snapshot del hover aunque cuelgue de un hermano dentro de `main`, no solo cuando es un portal del `body`.
paso: `readSnap` con `scope: "self"` toma el subtree del host, los nodos ocultos y (desde I-11) las ramas del `body` que parecen overlay. Un tooltip hermano dentro de `main` no está en el subtree, deja de estar oculto al abrirse y no es rama del `body`: no entra en ninguno de los tres conjuntos.
repro: proyecto 100 (`I-3 hover overflow`) con el tooltip fuera del host → `hover .host OK · effect=none`, overflow 0, offender null, `visualEvidence: mobile`, diff 0. Con el mismo tooltip adentro del host → `ADVERTENCIA · overflow 222px · offender .tip`, `visualEvidence: desktop`, diff 8,6 %.
evidencia: 2026-12-10-tooltip-hermano.md
test: —
sha: —
aceptado: —

Mismo falso "sin efecto" que I-11, con otra forma. Incluir "hermanos del root" en el
snapshot puede meter medio layout en cada medición; la alternativa barata es sumar los
nodos cuyo `display` pasó de `none` a visible, con el tope de 200.

## En verificación

## I-14 · Dos nodos con la misma clase son el mismo nodo en el delta
sev: P2
estado: arreglado
fecha: 2026-12-10
esperaba: que dos tarjetas con la misma clase no colapsaran en una sola identidad y que la que se ensancha fuera el offender.
paso: el delta y `probeChanged` usaban el selector como clave; en una lista de tarjetas el `Map` se quedaba con una y la otra se perdía.
repro: con dos `.card`, la primera oculta y luego de 1300 px: `offenderFromDelta` devolvía `null` en vez de `.card`. Ahora devuelve el nodo.
evidencia: 2026-12-10-hallazgos-menores.md
test: tests/discovery.test.ts#dos tarjetas con la misma clase no se confunden en el delta
sha: 665344b
aceptado: —

Hallazgo P2-6 de la auditoría. `NodeSnap.index` y `nodeKey()` separan la etiqueta
(selector CSS válido) de la identidad del nodo.

## I-16 · Una navegación por query no invalida el censo
sev: P3
estado: arreglado
fecha: 2026-12-10
esperaba: que un click que cambia la query (`?page=2`) contara como navegación, porque recarga el DOM igual que otra ruta.
paso: `leftRoute` y `navigatedAway` comparaban origen y pathname; la query quedaba fuera y el censo seguía usándose.
repro: `isSameRoute("http://x/a?p=1", "http://x/a?p=2")` devuelve `false`; antes se consideraban la misma ruta.
evidencia: 2026-12-10-hallazgos-menores.md
test: tests/flow-status.test.ts#el mismo camino con query distinta es otra ruta
sha: 665344b
aceptado: —

Hallazgo P3-3 de la auditoría. `isSameRoute` compara origen, path y query, y lo
usan el runner y el runtime.

## I-12 · Un paso declarado después del bloque `discover` queda fuera del veredicto
sev: P2
estado: arreglado
fecha: 2026-12-10
esperaba: que un paso declarado, en cualquier orden respecto del bloque descubierto, pagara sus 4xx y excepciones en el veredicto del flow.
paso: el runner congelaba los contadores al entrar al bloque `discover` y el veredicto miraba solo ese prefijo; un flow editado a mano puede ordenar un paso declarado después del marcador, y ese paso corría sin contar. Un flow sin marcador dejaba los contadores en cero.
repro: real-20261210-143620 — misma página con un ancla que pide `/missing-404`, flow `[goto, discover, click #boom]` re-ejecutado: build viejo (proyecto 94) → `OK`, "3 pasos OK"; build de la rama (proyecto 95) → `FALLIDO`, "2 pedidos propios 404".
evidencia: 2026-12-10-declarado-despues-del-discover.md
test: tests/flow-status.test.ts#los contadores declarados son el total menos lo que hizo el descubrimiento
sha: 0308a06
aceptado: —

Hallazgo P2-7 de la auditoría antagonista de las etapas 0-1. `declaredCounters`
resta lo que produjo el descubrimiento del total, sin depender del orden. Falta la
prueba del humano.

## I-11 · Un tooltip en portal se reporta "sin efecto" y el flujo queda OK
sev: P2
estado: arreglado
fecha: 2026-12-10
esperaba: que un tooltip montado fuera del subtree (portal en el body) entrara en la medición del hover, porque el descubrimiento promete cubrir la interacción.
paso: `readSnap` medía el subtree del host más los nodos ocultos del body; al abrirse, el tooltip dejaba de ser oculto y quedaba fuera de los dos conjuntos, así que `probeChanged` no veía cambio y el probe quedaba `no-effect`. Radix y Headless UI montan así.
repro: real-20261210-142502 — dos mapeos del mismo fixture: build viejo (proyecto 88) → `hover .host OK effect=none` con flujo `OK`; build de la rama (proyecto 89) → `hover .host ADVERTENCIA effect=changed` con flujo `ADVERTENCIA`.
evidencia: 2026-12-10-tooltip-en-portal.md
test: tests/discovery-dom.test.ts#un tooltip montado fuera del subtree se ve en el snapshot del hover
sha: 6fdce57
aceptado: —

Hallazgo P2-4 de la auditoría antagonista de las etapas 0-1. Las ramas del body que
parecen un overlay entran en el snapshot con el mismo tope. Falta la prueba del
humano.

## I-10 · El panel dice "reloj agotado" cuando el corte fue por navegación
sev: P2
estado: arreglado
fecha: 2026-12-10
esperaba: que "reloj agotado" apareciera solo cuando el reloj cortó la cola, y que un corte por navegación conservara su motivo sin contradecir a "cortados por presupuesto: 0".
paso: `expandDiscovery` llenaba la misma lista `cut` al agotarse el reloj y al invalidarse el censo por navegación; `summarize(items, cut.length > 0)` marcaba `budgetExhausted` en los dos casos.
repro: real-20261210-140241 — mismo fixture con un click que navega: build viejo (proyecto 86) → `budgetExhausted=true`; build de la rama (proyecto 87) → `budgetExhausted=false`, con el paso cortado igual en `OMITIDO navigation`.
evidencia: 2026-12-10-reloj-agotado-por-navegacion.md
test: tests/discovery.test.ts#solo un corte por reloj declara el presupuesto agotado
sha: 1652127
aceptado: —

Hallazgo P2-2 de la auditoría antagonista de las etapas 0-1. `budgetExhaustedFrom`
en `plan.ts` decide con el motivo, no con el tamaño de la lista. Falta la prueba
del humano.

## I-8 · Un selector inválido del proyecto auditado degrada la corrida entera a la heurística
sev: P2
estado: arreglado
fecha: 2026-12-10
esperaba: que una clase de Tailwind usada como selector (`sm:px-4`, `w-[10px]`) no rompiera la corrida: es una clase válida y un selector inválido hasta escaparla.
paso: el censo y los probes armaban `.${className}` sin escapar; `document.querySelector` y `page.locator` tiraban `SyntaxError`, el throw salía de `expandDiscovery` y `verifyFlow` reemplazaba la corrida real por la heurística estática, que el propio archivo define como "no es evidencia".
repro: real-20261210-134851 — dos mapeos del mismo fixture Tailwind: build viejo (proyecto 83) → sin notas, 0 ítems de descubrimiento, flujo `OK`; build de la rama (proyecto 85) → Chromium real, 9 ítems, selectores `.sm\:px-4` y `.w-\[10px\]`, flujo `ADVERTENCIA`.
evidencia: 2026-12-10-selector-invalido.md
test: tests/discovery-dom.test.ts#los selectores que devuelve el censo son usables con clases de Tailwind
sha: 751ef02
aceptado: —

Hallazgo P2-1 de la auditoría antagonista de las etapas 0-1. Clases e ids se
escapan con `CSS.escape`, las comillas del testid se escapan, y un selector
ilegible devuelve vacío/null en vez de tirar la corrida. Cubre también el P3-1.
Falta la prueba del humano para pasar a cerrado.

## I-7 · `readCensus` no es autocontenida y depende del inlining del bundler
sev: P1
estado: arreglado
fecha: 2026-12-10
esperaba: que toda page function pasada a `page.evaluate` fuera autocontenida, como pide la lección del 2026-12-02 en `docs/CHANGELOG.md`.
paso: `readCensus` (`src/lib/discovery/runtime.ts:813`) llamaba a `describeInteraction`, una función de módulo (`runtime.ts:804`). Playwright serializa solo la función: sin bundle, la evaluación tira `ReferenceError: describeInteraction is not defined`, y ese throw hace que `verifyFlow` degrade la corrida a la heurística estática. El build de producción lo salvaba solo porque SWC inlinea un helper con un call site.
repro: real-20261210-133520 — re-mapeo del proyecto 42 con el build de la rama: `ADVERTENCIA`, 12 ítems de descubrimiento y los tres hallazgos de siempre, o sea el censo corre igual desde `page-probes.ts`. El test de DOM reproduce el defecto viejo: con el helper de módulo, `page.evaluate(readCensus)` tira `ReferenceError: describeInteraction is not defined`.
evidencia: 2026-12-10-censo-no-autocontenido.md
test: tests/discovery-dom.test.ts#el censo corre adentro de la página, sin helpers de módulo
sha: 9ae68a3
aceptado: —

Hallazgo P1-1 de la auditoría antagonista de las etapas 0-1. `readCensus` y el tipo
`Census` viven ahora en el módulo de page functions y el helper `describe` es una
lambda adentro de la función. Falta la prueba del humano para pasar a cerrado.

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
| I-2 | 2026-12-10 | 094c520 | tests/flow-actions.test.ts#chooseEvidenceViewport | 2026-12-10 "ya lo corri y dice esto: Mapa actualizado y verificado (0 tokens IA)" |
| I-3 | 2026-12-10 | 094c520 | tests/flow-actions.test.ts#chooseEvidenceViewport | 2026-12-10 "ok" |
| I-5 | 2026-12-10 | 89be69d | tests/discovery.test.ts#el léxico ve camelCase y separadores: deleteAccount no es un botón seguro | 2026-12-10 "ok" |
| I-15 | 2026-12-10 | 665344b | tests/recheck.test.ts#un prior que solo quedó fuera del tope tampoco se declara resuelto | 2026-12-10 "ok" |
| I-17 | 2026-12-10 | 665344b | tests/discovery.test.ts#la etiqueta de not-safe dice que la política lo rechazó | 2026-12-10 "ok" |
| I-6 | 2026-12-10 | b5dc072 | tests/recheck.test.ts#un probe que existe pero no se pudo aplicar no se declara resuelto | 2026-12-10 "lo revisé y estaba bien hasta audit I-9 scroll-bottom" |
| I-9 | 2026-12-10 | 1652127 | — (real-20261210-140241) | 2026-12-10 "lo revisé y estaba bien hasta audit I-9 scroll-bottom" |
| I-13 | 2026-12-10 | fddedf5 | tests/discovery.test.ts#el tiempo de un probe se recorta al reloj que queda | 2026-12-10 "lo revisé y estaba bien hasta audit I-9 scroll-bottom" |
| I-19 | 2026-12-10 | 6f1478c | — (real-20261210-220300) | 2026-12-10 "quedó genial" |

## Descartados

| # | fecha | motivo |
|---|---|---|
