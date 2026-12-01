# Consulta para un modelo de mayor capacidad

Documento autocontenido: no depende de ninguna conversación previa. Copiar entero
y pasarlo al modelo elegido. Al final hay una lista de preguntas concretas.

## 0. Qué necesito de vos

Un **diseño técnico** para que el motor descubra y ejercite interacciones de forma
automática (sin que un humano declare los pasos), sin degradar la honestidad del
veredicto ni el costo de la corrida. No hace falta que escribas el código
completo: necesito decisiones, límites y el orden de implementación.

## 1. Producto y stack

Telar es una plataforma local de QA. Escanea una carpeta de proyecto, deriva una
ruta por cada archivo de página, y ejecuta cada flujo en Chromium real. Mide
geometría (overflow horizontal, tap targets, tipografía de inputs, CLS, meta
viewport), corre `@axe-core/playwright`, guarda capturas PNG y, si el flujo falla,
un agente con tool calling (Groq) propone un parche que se escribe en disco y se
re-verifica.

- Next.js 16 (App Router, route handlers), TypeScript estricto, React 19.
- PostgreSQL + Drizzle. `qa_flows.steps` es jsonb: agregar campos a un paso no
  requiere migración.
- `playwright-core` 1.65 contra un `chrome-headless-shell` del sistema.
- Tests: `node --test` nativo (91 casos al día de hoy).
- El mapeo es **0 tokens de IA** por diseño: solo reparación y mejoras usan modelo.

## 2. Cómo funciona hoy (verificado en código y con corridas reales)

`FlowStep` (en `src/db/schema.ts`) tiene:

```ts
action: "goto" | "fill" | "click" | "select" | "hover" | "scroll" | "press"
      | "assert_text" | "assert_network" | "assert_visual";
status: "OK" | "ADVERTENCIA" | "FALLIDO" | "OMITIDO";
measurement?: StepMeasurement;   // overflow, offender, axe, tap targets, viewport
```

El runner (`src/lib/playwright-runner.ts`) recorre los pasos en dos viewports
(desktop 1280×720 y mobile 375×812 con `hasTouch: true`):

- ejecuta `goto`, `fill`, `select`, `click`, `hover`, `scroll`, `press`;
- después de cada paso que muta el DOM toma una `StepMeasurement` (geometría + axe,
  con tope de 8 corridas de axe por viewport; un paso capado se marca `axeSkipped`);
- las tres aserciones se evalúan de verdad y **fallan cerrado** si `expected` no se
  entiende: `assert_text` (`contains:`/`equals:`), `assert_network`
  (`no-errors`/`status:<n>`/`count:<n>`), `assert_visual`
  (`overflow=0`/`axe=0`/`targets>=24`);
- una aserción fallida **no bloquea** el resto del flujo; una acción que falla sí.

Veredicto (`src/lib/flow-status.ts`), del más fuerte al más débil: paso fallido /
4xx-5xx del propio sitio / excepción no capturada / página en blanco → `FALLIDO`;
overflow o axe serious → `ADVERTENCIA`; resto → `OK`.

El diagnóstico apunta al archivo y línea: `findLayoutRoot` busca la regla CSS que
gobierna al elemento que desborda.

## 3. Qué pide el humano (textual)

> "Playwright se que lo hace. Da click, scroll, mueve el mouse. Que esas
> comprobaciones la haga un humano es un retraso!!!"

> "La idea es que todo esté en un mismo proyecto. O sea mismo html."

> "Yo los tengo que agregar bajo demanda?? parece muy mecánico todo. No hay forma
> de que lo detecte las librerías que tenemos o un modelo?"

Contexto: hoy el mapeador genera un flujo por ruta con `goto` y pasos derivados de
los selectores (`click`/`fill`), pero **no genera hover ni scroll**. Para cubrir
un defecto que solo aparece con una interacción, el humano tiene que agregar el
paso a mano en la UI. Eso es lo que quiere eliminar.

## 4. Casos de prueba que ya existen en el repo

Fixture con **dos defectos en la misma página** (`tests/fixtures/interacciones/`):

- hover: un tooltip de 1400px que solo existe con `:hover` en el contenedor.
- scroll: un panel de 1500px que revela un `IntersectionObserver` cuando el final
  de una lista entra en el viewport del scroller.

Se sirven con `node tests/fixtures/serve.mjs interacciones 3314`.

Medido con pasos declarados: hover `+144px` (desktop), scroll `+1149px` (mobile),
ambos con `rootFile style.css:12`, flujo `FALLIDO`. La página en reposo no tiene
overflow: sin interacción, el defecto es invisible.

## 5. Lo que se intentó para automatizar (incompleto, en `git stash`)

Una acción nueva `discover` que, en runtime, hace esto:

1. Busca blancos con lo que la página ya dice: `button, [role=button], summary,
   [data-testid]` (máx. 4) y todo elemento con `scrollHeight > clientHeight + 8` y
   `overflow-y: auto|scroll` (máx. 2).
2. Hover sobre cada control (solo desktop, en touch es `OMITIDO`), scroll al final
   de cada caja, y mide después de cada interacción.
3. Guarda un `Discovery[]` en el paso: `{kind, selector, viewport, overflowPx,
   offenderSelector, offenderTag, seriousAxe, changed}`.
4. Invariante por defecto: **no empeorar** — si aparece overflow o una violación
   axe nueva, es un hallazgo.

El mapeador agregaría `goto` + `discover` a cada flujo automático, de modo que un
proyecto nuevo queda cubierto sin que el humano toque nada.

Quedó a mitad de camino: esquema y rama del runner escritos; falta agregación al
veredicto, UI, generación desde el mapeador y tests. Se frenó porque:

- cada blanco cuesta 2 viewports × (settle 350 ms + axe 300-600 ms);
- hover sobre **todo** control no equivale a "probar la experiencia";
- click automático es peligroso (submit, borrar, comprar) y no hay política;
- un `discover` que devuelve N hallazgos no encaja en un `FlowStep` con un solo
  `measurement`.

## 6. Restricciones duras

- **0 tokens** en el mapeo y en el descubrimiento por defecto. Un modelo puede
  proponer hipótesis, nunca dictaminar.
- Determinismo: la misma página debe producir el mismo conjunto de interacciones.
- Nada de veredictos fabricados: si una parte no se pudo medir, se dice.
- Costo acotado: hoy un proyecto de 4 flujos tarda ~40 s. El descubrimiento no
  puede multiplicarlo por 10.
- Sin dependencias nuevas pesadas.
- La UI tiene que mostrar qué se probó y qué no, con el selector y el archivo.

## 7. Preguntas que necesito respondidas

1. **Qué interactuar.** ¿La detección debe ser estática (CSS/DOM antes de correr),
   en runtime (probar y ver qué cambia) o mixta? ¿Cómo se eligen los blancos sin
   un modelo y sin tocar todo?
2. **Qué afirmar.** ¿Es suficiente el invariante "no ganar overflow / axe / errores
   de consola" o hace falta algo más para llamarlo "experiencia del usuario"?
3. **Click.** Qué reglas hacen seguro un click automático (formularios, acciones
   destructivas, navegación fuera del origen) y qué se deja fuera.
4. **Costo.** Cómo acotar la exploración (presupuesto por flujo, prioridad por
   probabilidad de defecto, muestreo) sin perder los defectos que importan.
5. **Modelo.** Dónde aporta un LLM de verdad (¿priorizar blancos? ¿inferir la
   expectativa semántica?) y cómo se evita que invente un veredicto.
6. **Datos.** ¿`Discovery[]` dentro del paso, o una entidad propia? Pensando en
   que mañana hay que reparar el defecto hallado y volver a medirlo.
7. **Orden de implementación.** Qué se entrega primero para que el humano vea
   valor sin esperar el sistema completo.

## 8. Anexo: cómo reproducir el estado actual

```bash
npm install
node scripts/dev-db.mjs          # Postgres local embebido
node tests/fixtures/serve.mjs interacciones 3314
npm run dev                      # Telar en :3000
npm run test                     # 91 casos
```

La carpeta a conectar en la UI es `tests/fixtures/interacciones/` con URL base
`http://127.0.0.1:3314`. El registro de bugs vive en `docs/issue/LISTA-ISSUES.md`
y el spec de la feature de interacciones en
`docs/specs/interacciones-declaradas.md`.
