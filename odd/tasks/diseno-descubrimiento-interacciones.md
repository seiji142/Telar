# Diseño — descubrimiento automático de interacciones

Origen: informe de GPT-6 Luna (2026-12-01) sobre la consulta de
`odd/tasks/consulta-descubrimiento-interacciones.md`, revisado contra el código y
enmendado. Estado: **las seis etapas (0-5) implementadas y mergeadas** (2026-12-02,
PRs #4-#8, más la evidencia visual por hallazgo), y la auditoría antagonista del
2026-12-10 **cerrada**: los tres P1, los siete P2 y los P3 quedaron corregidos y
medidos. Ver §Estado de implementación y §Auditoría antagonista.

Regla del documento: cada afirmación viene marcada como **MEDIDO**,
**DERIVADO** o **SUPUESTO**. Lo que no dice MEDIDO se verifica antes de usarlo.

---

## Resumen de la decisión

El motor deja de depender de que un humano declare cada paso. Un **ranker
estático** propone los blancos, el **runtime confirma y mide**, y el veredicto
aplica un invariante: *la interacción no puede empeorar la página*. Ningún modelo
participa del descubrimiento.

Se rechaza el enfoque anterior —4 blancos arbitrarios por flujo, con axe por
blanco— porque cuesta más que duplicar la corrida y no prueba la experiencia.

---

## 1. Qué interactuar

**Mixto: lo estático rankea, el runtime confirma y mide.** Ni uno ni el otro solo.

**MEDIDO.** En reposo el fixture no desborda. El tooltip sale de
`.row:hover .tooltip` (`style.css:54`), no del botón. El panel sale de `#list`
(`overflow-y: auto`, `scrollHeight` mayor que la caja) más un
`IntersectionObserver`. Un scan estático no ve el overflow; un hover a todo
`button` o `[data-testid]` agarra este fixture de casualidad, porque el botón está
adentro de `.row`, y se pierde un `:hover` en un contenedor sin botón.

**Ranking, 0 tokens, determinista.** Misma página, mismo orden. Desempate por
orden del documento, nunca por muestreo.

Candidatos, en este orden:

1. **Sujetos de `:hover` en el CSS ya indexado.** Solo selector de clase, id o
   atributo. Un `button:hover` pelado se descarta: matchea todo.
2. **En el fuente:** clases `hover:` y `onMouseEnter` / `onPointerEnter`. Sin esto,
   un proyecto Tailwind no existe para el motor.
3. **Censo en runtime**, un `page.evaluate` después del `goto`: cajas con
   `scrollHeight > clientHeight + 8` y `overflow-y: auto|scroll`, priorizadas por
   cuánto sobra, no por cuántas hay.
4. Si sobra presupuesto: `summary`, `[aria-expanded]`, `[aria-haspopup]`,
   `[popovertarget]`.
5. **Scroll del documento**, solo si `scrollHeight` pasa el alto del viewport.
6. **Botones residuales**, al final, y solo si no son descendientes de un
   candidato ya probado.

**Fuera:** `textarea`, `select` y los `input` que no son toggles (el mapeador ya los
llena y un `fill` no cambia el layout), ocultos, `disabled`, tamaño cero, iframes de
otro origen. **Excepción medida (2026-12-02):** `checkbox`, `radio` y `switch` sí son
probes, porque se clickean dos veces y solo se conservan si el valor vuelve.

**Límites por flujo:** 3 hover (solo desktop), 1 caja con scroll, 1 scroll de
documento. Si hay 20 reglas `:hover`, se prueban 3 y la UI dice **"3 de 20"**.
Varias coincidencias del mismo selector: la primera en el DOM, y se dice.

**Inferencia sobre la atribución.** El offender de hoy es `main`: `measureGeometry`
se queda con el primer elemento cuyo `scrollWidth` iguala al del documento, y
`main` aparece antes. Por eso `rootFile` cae en `style.css:12` y no en
`.tooltip`, y el reparador parchearía `main`. El probe tiene que **diffear contra
el censo**: el nodo que pasó de ancho 0 o `display: none` a exceder el viewport.

## 2. Qué afirmar

**El invariante alcanza para un veredicto. No alcanza para llamarlo experiencia.**

**MEDIDO.** La escalera ya existe: overflow o axe serious es `ADVERTENCIA`, no
`FALLIDO`. El `FALLIDO` del fixture vino de un `assert_visual` declarado
(`stepFailed`). Sin ese assert, el mismo overflow de 144px es advertencia.
Subirlo a `FALLIDO` para que "se vea igual" falsifica el veredicto. `console.error`
solo tampoco falla un flujo: el código lo dice, porque mete ruido de framework.

**Lo que se afirma, y nada más** — contra el censo en reposo, no contra un cero
imaginario:

- overflow nuevo, o un offender distinto que de verdad excede el ancho del
  dispositivo;
- una violación axe serious que no estaba (mismo `ruleId` + selector);
- excepción no capturada nueva;
- 4xx/5xx del propio origen que el probe disparó;
- tap target nuevo bajo 24px.

**Un probe que no cambia DOM, visibilidad ni geometría no es `OK`: es "sin
efecto".** Si no, la UI dice que probamos un tooltip que nunca se abrió. Es el
mismo defecto que I-1, con otro nombre.

**Experiencia medible que NO entra en el veredicto de esta etapa** (etapa 2):
foco que no cae en `body`; el centro de un control recién visible no está tapado
(`elementFromPoint`); texto recién visible con `scrollWidth > clientWidth`.

**MEDIDO (2026-12-02).** De las tres, dos se implementaron tal cual —control revelado
tapado por `elementFromPoint`, y texto recortado dentro del contenedor que el probe
abrió— y la tercera se **rechazó tras medirla**: un `Tab` que termina en `body` es el
fin normal del recorrido (y el overlay de `next dev` lo provoca), así que marcaba
flujos sanos. En su lugar se mide un defecto determinista: un control interactivo
visible con `tabindex` negativo, que Tab nunca alcanza.

**SUPUESTO.** "La experiencia funciona" no tiene medida local. No se afirma.

## 3. Click

**El click automático no es el descubrimiento: ya está, y está peligroso.**

**MEDIDO.** El mapeador genera `click` para cada `button`
(`src/app/api/projects/route.ts:519`), sin política. Un `button` sin `type`
adentro de un `form` es submit. Un probe que falla bloquea el resto del flujo; un
probe descubierto no puede usar esa regla, o un selector ausente mata la página.

**Se puede clickear** (tope 2 por flujo, sin bloquear):

- `type="button"` que no está en un form, o que está y es explícitamente `button`;
- `summary`;
- disclosures (`aria-expanded`, `aria-haspopup`, `popovertarget`);
- anclas con `href` que empieza con `#`;
- checkbox, radio o switch **solo si un segundo click vuelve al valor anterior**.

**No se clickea:** `submit`, `reset`, `button` sin `type` dentro de un form,
`formaction` a otro origen, `input[type=file]`, cualquier navegación que deje el
origen o la ruta (`target=_blank`, `mailto:`, `tel:`). Si igual navega, se vuelve
con `goto` a la ruta y el probe queda `OMITIDO` con motivo: no sabemos si la
navegación era correcta.

**Léxico destructivo**, en el nombre accesible, el `id` y el `testid`: borrar,
eliminar, quitar, vaciar, delete, remove, drop, pagar, comprar, purchase, buy, pay,
checkout, confirmar, enviar, submit, logout, sign out, cerrar sesión, unsubscribe.
ES y EN, comparado por palabra completa. `deleteAccount`, `delete_account` y
`delete-account` son la misma palabra para el filtro: se normaliza camelCase y
cualquier separador antes de comparar (2026-12-10, I-5).

**SUPUESTO.** Un botón de borrar que solo tiene un ícono no entra en el léxico. Por
eso el léxico es un filtro, no un permiso. Lo que no clasifica, no se clickea.

## 4. Costo

**Geometría primero. Axe solo para confirmar el peor probe. Reloj que corta.**

**MEDIDO.** `SETTLE_MS` es 350. El tope de axe es 8 por viewport y un paso capado
se marca `axeSkipped` en vez de mentir un cero.

**Por probe:** hover o scroll, espera corta (un frame, o 100 ms si no hay
transición), **solo geometría**. Si nada cambió, no hay axe. **Un solo axe de
confirmación por viewport**, para el peor probe que sí cambió, y descontado del
tope de 8. Si el tope ya se gastó, `axeSkipped`. Si el candidato o un hijo tiene
`transition` o `animation`, se usa el settle de 350 que ya existe.

**Presupuesto duro:** 3 hover + 1 scroll de caja + 1 de documento + 2 clicks
seguros + 8 Tabs. Reloj: 2,5 s extra por viewport. Al cortar se guarda
`budget_exhausted` y cuántos candidatos quedaron afuera.

**MEDIDO (2026-12-02).** Implementados los seis topes: `hover: 3`, `scrollBox: 1`,
`documentScroll: 1`, `clicks: 2`, `tabs: 8` y `clockMs: 2500`. Los Tabs corren como
serie después de la cola, solo en desktop, porque cada uno depende de dónde dejó el
foco el anterior; no son probes planificados.

**Sin muestreo entre corridas.** Truncar por prioridad es determinista. Muestrear
no.

## 5. Modelo

**En el descubrimiento, en ningún lado.**

No rankea blancos, no elige el probe, no escribe `OK` ni `FALLIDO`. El módulo de
descubrimiento **no importa al cliente de Groq**, y eso se puede testear por el
grafo de imports.

**Dónde sí entra, y ya entra hoy:** después de un hallazgo medido, el reparador
propone un parche y se re-mide. Más adelante, y solo si se pide, puede hipotetizar
un `expected` semántico ("el tooltip no debería decir X"), guardado como hipótesis
pendiente. No es un paso, no nace en `OK`, y no corre hasta que una medición real
lo evalúe.

## 6. Datos

**Pasos generados. No un `Discovery[]` adentro de un paso, y no una tabla nueva.**

**MEDIDO.** `qa_flows.steps` es jsonb. El veredicto ya toma
`max(overflow de la página, overflow del paso)`. `findLayoutRoot` y el reparador
leen `visualIssue` y `rootFile` del paso que midió. Un blob de N hallazgos con un
solo `measurement` no se puede re-medir ni reparar. `humanEdited` ya existe: un
flujo editado a mano no se reescribe.

El mapeador agrega un marcador `discover` al flujo automático, al lado del `goto`.
El runner lo **expande en la corrida** a pasos concretos con:

```ts
origin: "discovered" | "declared";
probe: { kind: "hover" | "scroll" | "click" | "tab" | "focus" | "text";
         source: "css-hover" | "source-hover" | "scroll-container" | "disclosure"
               | "document-scroll" | "residual-button" | "keyboard-tab"
               | "covered-control" | "unreachable-control" | "clipped-text" };
```

Esos pasos **se persisten**. La próxima corrida rejuega primero los que ya
tuvieron hallazgo; el censo solo llena el presupuesto que sobra. Un selector que
ya no está pasa a `OMITIDO` ("ausente"), no se borra: borrarlo esconde una
regresión.

Un paso descubierto que falla **no bloquea** a los siguientes. Uno declarado sí.
Son contratos distintos.

**Dos cosas a alinear en la primera entrega:**

- `desktopStatus` hoy mira el overflow final de la página, no el del paso.
- La captura **"después"** tiene que tomarse **con el probe peor todavía activo**.
  Si se toma al final, las dos imágenes son la página en reposo.

## 7. Herramientas

**No se suma ninguna dependencia.**

- **Diff de capturas reales: sí, como evidencia, no como veredicto.** `sharp` ya
  diffea píxeles en `computeSnapshotPixelDiff` (`src/lib/snapshot-renderer.ts:441`),
  pero sobre PNG sintéticos. **MEDIDO (2026-12-02):** `diffCapturedPngs` diffea ahora
  los dos PNG reales de `storage/qa-screens/` y `pixelDiffPercent` dejó de ser
  `null`. No puede fallar un flujo: un tooltip correcto también cambia píxeles, y el
  diff no apunta a un archivo.
- **Contraste casero: no.** Axe ya corre `color-contrast` en los tags WCAG que
  usamos, y la escalera ya separa `contrastOnly`.
- **Foco y teclado: sí, en la etapa 2, sin librería.** `Tab` (tope 8),
  `document.activeElement`, `elementFromPoint`. Solo desktop.
- **Descartado:** Lighthouse (pesado, solapa axe y la geometría), Pa11y (es axe
  con otro proceso), el tag `best-practice` de axe (ruido de landmarks que
  pintaría de advertencia páginas sanas), `web-vitals` (el CLS ya lo mide un
  observer propio), `page.clock` por defecto (solo si dos lecturas seguidas de
  geometría no coinciden).

## 8. Orden de implementación

Cada etapa se ve en la UI. Ninguna espera al sistema completo.

**Etapa 0 — política de click (antes que nada).** El mapeador ya clickea botones
sin filtro en cada proyecto mapeado; la política es un arreglo de seguridad, no
una feature. Aplicar el léxico y las reglas de §3 a los clicks que el mapeador ya
genera y a los descubiertos.

**Etapa 1 — descubrimiento sin pasos a mano.** Ranker puro, testeable sin
navegador; censo, 3 hover y 1 scroll, solo geometría, un axe de confirmación;
pasos expandidos; overflow del paso al veredicto; captura con el probe abierto;
offender por delta de ancho, no `main`. Lista de **qué no se probó** (probados,
sin efecto, cortados por presupuesto).

**Etapa 2 — teclado y tapado.** Recién acá "experiencia" tiene una medida que no
es overflow.

**Etapa 3 — diff real con `sharp`, solo evidencia.** No cambia el veredicto.

**Etapa 4 — reparar y re-medir el mismo probe.** No hace falta entidad nueva:
`rootFile` y el paso ya son lo que el reparador lee.

**El modelo no está en ninguna etapa.**

---

## Estado de implementación

Actualizado el 2026-12-10, después de la auditoría antagonista de las etapas 0-1 y
del re-mapeo que devolvió el fixture `teclado-tapado` a su estado con defectos.

| Etapa | Estado | Con qué se comprobó |
|---|---|---|
| 0 · política de click | Mergeada | criterio 5: `catalog-search-submit`, `checkout-submit`, `login-submit` y `cart-remove-*` quedan `OMITIDO`; el único click real del demo fue `coupon-apply-btn` (`type="button"`) |
| 1 · descubrimiento | Mergeada | criterios 1-4 y 6 medidos sobre el fixture y sobre `qa-demo-shop`; 106 tests |
| 2 · teclado y tapado | Mergeada (PR #5) | fixture `teclado-tapado`: `#buy` tapado por `.overlay` (`style.css:24`) y `[data-testid="skipped"]` inalcanzable (`index.html:6`); `qa-demo-shop` 4/4 `OK`, 0 axe |
| 3 · diff real con `sharp` | Mergeada (PR #6) | `pixelDiffPercent` real: 8,5 % en el fixture y 0-3,7 % en el demo, sin mover el veredicto |
| 4 · reparar y re-medir el probe | Mergeada (PR #7) | `probeRecheck`: el parche del motor local llevó el probe de 1149 px a 0 con `resolved: true` |
| 5 · evidencia visual por hallazgo | Mergeada | un recorte por hallazgo y por viewport, con su par antes/después al reparar; los hallazgos viajan al reparador en el payload |

**Las dos alineaciones que §6 dejó pendientes, verificadas en código el 2026-12-10.**

- `desktopStatus` ya no mira solo el overflow final de la página: el veredicto toma
  `max(overflow de la página, overflow del paso)` (`src/lib/playwright-runner.ts:897`) y
  `desktopVerdict` suma el overflow de los pasos medidos (`:1181`).
- La captura `fin` se toma **con el peor probe todavía activo**: el runner llama
  `replayProbe(worstReplay)` justo antes de capturar (`:551-552`).

**Huecos de la 0-1, cerrados (PR #8).**

1. **§2, excepciones y 4xx.** El probe paga solo el crecimiento de los contadores del
   viewport, no el total. Medido en el fixture `huecos`: `#noisy` queda `ADVERTENCIA`
   con "2 errores en consola o sin capturar · 1 request del propio origen con
   4xx/5xx" atribuidos a ese probe y a ningún otro.
2. **§3, checkbox/radio/switch.** El censo los incluye y la política los permite con un
   click de ida y vuelta; si el segundo click no devuelve el valor, el paso queda
   `OMITIDO` y lo dice. Medido: `.accept` se clickea y vuelve a su valor.
3. **C6, navegación.** Un click que sale de la ruta tiene motivo propio (`navigation`),
   igual que la cola que corta. Medido: `[data-testid="runtime-nav"]` → `OMITIDO`.

**Etapa 2, tercera medida agregada después de la aceptación.** §2 pedía también "texto
recién visible con `scrollWidth > clientWidth`" y no existía. Implementada como
`clipped-text`: solo dentro de los contenedores que el probe abrió, solo nodos que
renderizan texto propio, y se excluye `overflow-x: auto|scroll` (eso es una región
scrolleable, no un texto recortado) y `text-overflow: ellipsis` con `overflow`
hidden/clip (es truncado que se anuncia: el usuario ve que se cortó). Medido en
`teclado-tapado`: `.clipped` → `style.css:47` en ambos viewports. La exclusión de
`text-overflow: ellipsis` figuraba acá como medida el 2026-12-02, pero el CHANGELOG
la registra como cambio del 2026-12-10, con test de DOM nuevo
(`tests/discovery-dom.test.ts`); el código actual la aplica en
`src/lib/discovery/page-probes.ts:189`. Hasta ese cambio, la frase se adelantó al
código.

**Deudas de proceso declaradas.** Las etapas 0-1 se mergearon sin auditoría antagonista
separada (rol 3 de `.ai/agents.md`) y el `CHANGELOG` se registró en el replan posterior,
no en la rama del PR. Las etapas 2-4 y los huecos sí llevan su evidencia en el commit.
La auditoría se corrió recién el **2026-12-10** y **no aprobó**: ver §Auditoría
antagonista.

---

## Auditoría antagonista (2026-12-10)

Rol 3 de `.ai/agents.md`: auditor en sesión aparte, **read-only**, sobre las etapas 0-1.
Corrió `npm run test` (149/149), `tsc --noEmit` y `eslint` (limpios) y probó los módulos
reales con Chromium. **Dictamen: NO-APRUEBA.** Los doce puntos pedidos, con su evidencia:

| # | Punto | Veredicto |
|---|---|---|
| 1 | Ningún camino de click evita `classifyClick` | PASS |
| 2 | Léxico destructivo (nombre, id, testid, ES+EN) | **FAIL** |
| 3 | Submit/reset/form/file/_blank/mailto/tel y navegación | PASS |
| 4 | Inyección de selector | **FAIL** (rompe la corrida, no escapa del sandbox) |
| 5 | Los seis topes y `budgetExhausted` honesto | **FAIL** |
| 6 | Probe sin efecto no puede quedar OK | **FAIL** |
| 7 | Offender desde delta contra el censo, tope 200 | PASS |
| 8 | Navegación invalida el censo y corta con motivo | **FAIL** |
| 9 | Veredicto: overflow del paso, contadores por probe, hallazgo ≠ OK | PASS |
| 10 | Aislamiento del modelo (sin Groq en `discovery/`) | PASS |
| 11 | Page functions autocontenidas | **FAIL** |
| 12 | Honestidad de `skipReason` y etiquetas | **FAIL** |

### P1 — abiertos

- **P1-1 · `readCensus` no es autocontenida.** `src/lib/discovery/runtime.ts:804` define
  `describeInteraction` y `:821` la usa dentro del `readCensus` que se pasa a
  `page.evaluate` (`:79`). Playwright serializa solo la función: importando el módulo sin
  bundle, `page.evaluate` tira `ReferenceError: describeInteraction is not defined`. Hoy
  el bundle de producción lo salva porque SWC **inlinea** un helper con un solo call site
  —por eso el re-mapeo real del 2026-12-10 sí ejercitó el descubrimiento—, y ese es
  justamente el riesgo: un segundo call site o un cambio del optimizador lo rompe igual.
  Fix: mover la lambda adentro de `readCensus`, como ya hace `readFocus`, y un test que
  evalúe la page function sobre el fixture.
- **P1-2 · El léxico no ve identificadores camelCase.** `click-policy.ts:52` exige
  separador `[^a-z0-9]`, y un id/testid camelCase no lo tiene. Medido con el módulo real:
  `deleteAccount`, `removeItem`, `buyNow`, `payNow`, `logoutAll`, `Quitar`,
  `Vaciar carrito`, `Cerrar sesión` y `Sign out` devuelven `false`, y `classifyClick`
  devuelve `{ click: true }` para un `button#deleteAccount`, un
  `[data-testid="removeItem"]` y un botón "Vaciar carrito". Es el click que la etapa 0
  existe para impedir. Fix: normalizar camelCase (`([a-z])([A-Z])` → espacio), separar
  `[-_.:/]` y sumar las palabras que faltan.
- **P1-3 · `absent` significa tres cosas y una de ellas es "resuelto".** Si `applyProbe`
  tira (hover interceptado por un overlay, timeout), el paso se reporta
  `skipReason: "absent"` (`runtime.ts:329`) aunque el control existe —`count > 0` ya se
  verificó en `:282`—; y `recheck.ts:35` lee `OMITIDO` + `absent` como
  `notReproduced → resolved: true`. El caso bandera de la feature (un control tapado) se
  reporta "selector ausente" y la próxima corrida declara la reparación resuelta sin
  re-medir. Fix: motivo propio (`unactionable`) para el throw, `absent` solo con
  `count === 0`, y que el rechequeo exija que el censo lo confirme.

### P2 — abiertos

- **P2-1 · Un selector inválido del proyecto auditado rompe toda la corrida.** El censo
  deriva el selector del primer token de `class` (`runtime.ts:804`), que en Tailwind puede
  ser `.sm:px-4` o `.w-[10px]`; `document.querySelector` (`page-probes.ts:27`),
  `excludeDescendants` (`runtime.ts:84`) y `readClickTarget` (`runtime.ts:310`) no tienen
  `catch`, y el throw llega a `verifyFlow`, que degrada a la heurística. `ranker.ts:71` ya
  descarta clases con `:` para hovers; el runtime no.
- **P2-2 · "Reloj agotado" cuando el corte fue por navegación.** `runtime.ts:197` pasa
  `cut.length > 0` como `budgetExhausted`, y `cut` también se llena al cortar por
  navegación (`:153`). El panel muestra "reloj agotado" junto a "cortados por presupuesto: 0".
- **P2-3 · El reloj de 2500 ms no acota la corrida.** `left()` se consulta solo entre
  probes; cada probe puede costar un timeout de 4 s más el settle, y la serie de 8 Tabs
  corre entera tras un único chequeo.
- **P2-4 · Un reveal fuera del subtree se reporta "sin efecto".** `readSnap` con
  `scope: "self"` y `probeChanged` miran solo `after.nodes`: un tooltip montado en `body`
  (Radix, Headless UI) aparece en `before` por estar oculto y desaparece de `after` al
  mostrarse. Reproducido: el panel diría "sin efecto" con el tooltip visible.
- **P2-5 · Un scroll sin efecto se declara "changed".** `runtime.ts:399` agrega
  `|| probe.kind === "scroll"`; un scroll que no revela nada queda "probado" en verde.
- **P2-6 · La identidad del nodo es la primera clase.** `page-probes.ts:36-41` describe con
  el primer token de `class`, así que dos `.card` son la misma clave del `Map` en
  `delta.ts:31-45`: una lista de tarjetas pierde el offender.
- **P2-7 · Un paso declarado después del bloque `discover` queda fuera del veredicto.** Los
  contadores se congelan al entrar al descubrimiento (`playwright-runner.ts:335-340`) y el
  veredicto solo mira ese prefijo (`:907-917`).

### P3 — abiertos

- `[data-testid="${testId}"]` con comillas en el testid arma una cadena de engines (`>>`).
- `rememberAbsentPriors` marca "ausente" un hover que quedó fuera del tope de 3.
- `leftRoute`/`navigatedAway` comparan origen y pathname: una navegación por query string
  no invalida el censo.
- `cutPlanForClock` tiene test y el runtime no lo usa: el test prueba código muerto.
- La etiqueta de `not-safe` no dice el motivo, y la navegación declarada usa `not-safe` en
  vez de `navigation`.

**Estado final (2026-12-10): sin hallazgos abiertos.** Los tres P1, los siete P2 y
los cinco P3 quedaron corregidos, cada uno con su issue (I-5 a I-17 del registro).
El historial de abajo conserva el orden en que se cerraron y con qué se midió cada
uno; el cierre definitivo de cada issue lo pone el humano.

> Actualización 2026-12-10: **P1-2 corregido** en `feature/click-lexicon` (I-5). El
> léxico normaliza camelCase y separadores y suma `quitar`, `vaciar`, `cerrar sesión`,
> `sign out` y `purchase`; `tests/discovery.test.ts` cubre los catorce identificadores
> que antes pasaban como seguros, un canal por caso y con el motivo `not-safe`. La
> segunda pasada del auditor lo dio por cerrado y señaló dos P3: el fix sobreactúa
> (`dropZone`, `undoDelete`, `PayPal` ahora se omiten —el filtro es filtro, no clickea
> de más) y el test mezclaba dos canales, que se separaron. Los otros hallazgos siguen
> abiertos.
>
> **P1-3 corregido** en `feature/absent-reason` (I-6). Un probe cuyo control existe
> pero cuya acción no aterriza ya no se reporta `absent`: lleva `unactionable` con el
> detalle del error, y el rechequeo solo lee `absent` como resuelto. Medido en el
> proyecto 82 (host cubierto por una capa): `hover .host → OMITIDO [unactionable]`,
> con `locator.hover: Timeout 4000ms exceeded`. Queda abierto el P3-2: un prior que
> el tope de 3 deja afuera todavía se agrega como `absent` y el rechequeo lo lee como
> resuelto.
>
> **P1-1 corregido** en `feature/read-census` (I-7). `readCensus` y su tipo viven en
> `page-probes.ts` y la función lleva su helper adentro; `runtime.ts` la importa desde
> ahí. El test de DOM falla con el helper de módulo (`ReferenceError`) y pasa con el
> fix. El re-mapeo del proyecto 42 con el build de la rama devolvió `ADVERTENCIA` con
> 12 ítems de descubrimiento, así que el censo corre igual desde su nueva casa.
> Quedan abiertos los siete P2 y los cinco P3.

> **P2-1 corregido** en `feature/safe-selectors` (I-8). Los page functions escapan
> clases e ids con `CSS.escape` y un selector ilegible devuelve vacío/null en vez de
> tirar la corrida a la heurística. Medido con dos builds sobre el mismo fixture
> Tailwind: el viejo daba 0 ítems y `OK`; el de la rama da Chromium real, 9 ítems,
> selectores `.sm\:px-4` y `ADVERTENCIA`. Cubre también el P3-1.
> Quedan abiertos los otros seis P2 y cuatro P3.

> **P2-5 y P2-2 corregidos** en `feature/honest-report` (I-9, I-10). Un scroll sin
> efecto ya no se declara `changed`, y `budgetExhausted` solo es verdadero si cortó
> el reloj. Medido con dos builds sobre el mismo fixture: el viejo daba
> `scroll #box effect=changed` y `budgetExhausted=true`; el de la rama da
> `effect=none` y `budgetExhausted=false` con el paso cortado igual en
> `OMITIDO navigation`. Quedan cinco P2 y cuatro P3.

> **P2-4 corregido** en `feature/portal-reveal` (I-11). `readSnap` suma las ramas del
> body que parecen un overlay, así que un tooltip en portal entra en el snapshot del
> hover. Medido con dos builds: proyecto 88 (viejo) `hover .host OK effect=none` con
> flujo `OK`; proyecto 89 (rama) `ADVERTENCIA effect=changed`. Quedan P2-3, P2-6,
> P2-7 y cuatro P3.

> **P2-7 corregido** en `feature/declared-counters` (I-12). Los contadores del flow
> son el total menos lo que hizo el bloque `discover`: un paso declarado después del
> marcador vuelve al veredicto, y un flow sin marcador también cuenta. Medido con dos
> builds: proyecto 94 (viejo) `OK` con un 404 declarado ignorado; proyecto 95 (rama)
> `FALLIDO`. Quedan P2-3, P2-6 y cuatro P3.

> **P2-3 corregido** en `feature/clock-budget` (I-13). Cada acción espera como máximo
> lo que queda del reloj y la serie de Tabs chequea el presupuesto en cada vuelta.
> Medido con dos builds sobre tres hovers tapados: `hover .h1` 4115 ms → 2618 ms y
> flujo 8054 ms → 6737 ms. Quedan P2-6 y cuatro P3.

> **P2-6 y P3-2 a P3-5 corregidos** en `feature/audit-remainder` (I-14 a I-17; el P3-4
> se resolvió borrando `cutPlanForClock` y su test, sin issue propio).
> El delta distingue dos nodos con la misma clase, un prior que el tope dejó afuera
> ya no se declara ausente, la navegación por query invalida el censo, se borró
> `cutPlanForClock` y las etiquetas dicen el motivo. Verificado con la suite
> (162/162), sin corrida de navegador: son cambios de lógica y de etiquetas.
> **Con esto la auditoría de las etapas 0-1 queda sin hallazgos abiertos.**

---

## Correcciones de la revisión (2026-12-01)

Seis cambios sobre el informe original. Cada uno con el motivo verificado.

**C1 — La etapa 0 va primero (reordena §8).** Los clicks sin política ya corren
hoy en cada proyecto mapeado (`route.ts:519`); el descubrimiento todavía no
existe. Arreglar el riesgo vivo antes de agregar cobertura.

**C2 — El presupuesto está subestimado (ajusta §4).** 2,5 s por viewport son
**5 s por flujo**, no los ~2 s que insinúa el informe. Si los 4 flujos del demo
tienen scroll de documento, el mapa pasa de ~40 s a ~60 s. El criterio de
aceptación incluye un **techo de reloj medido con cronómetro**, no estimado. Si
se pasa: se recorta primero el scroll de documento, después los hover.

**C3 — El diff contra el censo necesita tope (ajusta §1).** Saber qué nodo pasó de
`display:none` a desbordar exige un snapshot previo. Sobre una app real son
cientos de nodos. Se snapshotea **solo el subárbol del candidato** (máx. ~200
nodos) más el ancho del documento. Sin ese tope, el arreglo de atribución
introduce un agujero de performance nuevo.

**C4 — `OMITIDO` necesita motivo (ajusta §6).** Hoy la etiqueta dice "no aplica en
este viewport (hover en touch)". Un selector ausente merece otro texto o el
usuario lee una mentira nueva. Agregar `skipReason: "touch" | "absent" |
"not-safe" | "budget"` y que la UI muestre el motivo que corresponde.

**C5 — No persistir `rank` (ajusta §6).** El censo lo recalcula en cada corrida;
guardarlo crea contradicción cuando el CSS cambia. Persistir `source` y nada más.

**C6 — Una navegación invalida el censo (agrega a §1 y §3).** Si un probe clickea
algo que navega, la vuelta con `goto` deja el DOM distinto y los baselines de los
siguientes probes son falsos. Después de una navegación se re-censa; si no se
puede, se corta la pasada y se dice.

---

## Estado del repo al empezar (2026-12-01, histórico)

- `develop` limpio. Última entrega verificada: interacciones declaradas
  (`hover`/`scroll`/`press`, medición por paso, aserciones reales, aserción que no
  bloquea), "Guardar y verificar" con navegador real, evidencia que sigue al
  viewport del defecto.
- Intento incompleto de la acción `discover` en `git stash` (`stash@{0}: wip:
  discover interactivo (incompleto)`). Sirve como referencia; no como base.
- Issues abiertos: **I-2** e **I-3** en verificación (esperan confirmación humana).
- Fixtures: `tests/fixtures/interacciones/` (hover + scroll en la misma página),
  `hover-overflow`, `scroll-overflow`. Servir con
  `node tests/fixtures/serve.mjs interacciones 3314`.

## Verificación obligatoria

```bash
npm run test          # 149 casos hoy (2026-12-10)
npm run typecheck
npm run lint          # 0 errores; los 5 warnings de ScreenshotCompare son previos
npm run build
node tests/fixtures/serve.mjs interacciones 3314   # y una corrida real
```

Sin una corrida medida no se declara nada `OK`.

## Criterio de aceptación — etapas 0 y 1

1. El fixture `tests/fixtures/interacciones` conectado **sin pasos a mano** da
   `ADVERTENCIA`, no `FALLIDO`, con el hover señalado en desktop, el scroll en
   mobile, el selector del probe y el archivo correcto (`.tooltip` / su regla, no
   `main`).
2. La UI muestra **qué no se probó**: probados, sin efecto, cortados por
   presupuesto.
3. `qa-demo-shop` sigue **4/4 OK** con 0 violaciones axe.
4. El mapa del demo no supera el techo de reloj acordado (C2).
5. Un `button` sin `type` dentro de un `form` no se clickea nunca (etapa 0),
   auditado sobre `qa-demo-shop` y sobre el fixture.
6. Ningún archivo del módulo de descubrimiento importa el cliente de Groq.
