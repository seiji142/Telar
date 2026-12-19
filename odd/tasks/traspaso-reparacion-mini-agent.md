# Traspaso — reparación de UI de mini-agent vía Groq

Documento de traspaso. Escribirlo otro modelo no lo hace autoridad: cada número está
marcado como **MEDIDO**, **DERIVADO** o **ESTIMADO**. Si no dice MEDIDO, verificálo antes
de usarlo.

Rama: `develop` (Telar). Sin commits. Runner: `npm run test` (node:test nativo).

## Estado del repositorio Telar

- Trabajo **sin commitear**. `git status` en `develop`.
- `npm run test`: **60/60** · `typecheck` limpio · `lint` 0 errores (5 warnings preexistentes
  en `ScreenshotCompare.tsx`) · `npm run build` ✓ · **MEDIDO** (última corrida de esta sesión).

## Hecho y verificado en esta sesión

| Pieza | Archivo | Qué resuelve |
|---|---|---|
| Veredicto con evidencia dura | `src/lib/flow-status.ts` | 4xx/5xx propio → FALLIDO; excepción no capturada → FALLIDO; página en blanco (`isLikelyBlank`) → FALLIDO `render_failure` |
| Join de URL con query | `src/lib/route-url.ts` | `?t=<token>` sobrevive; antes `?t=abc` + `/` daba `?t=abc/` |
| Referencias HTML | `src/lib/project-scanner.ts` | `extractHtmlReferences` / `resolveHtmlReference` meten `app.css` y `app.js` en `involvedFiles` |
| Ventana de lectura | `src/lib/file-window.ts` | `FILE_WINDOW_TOKENS = 2500`; archivos chicos enteros, grandes por tramo |
| Poda de contexto | `src/lib/groq-limits.ts` | `GROQ_REQUEST_TOKEN_BUDGET = 7000`; poda los tool outputs viejos |
| Ventana por cuenta | `src/lib/groq-window.ts` | `GROQ_TPM_LIMIT = 8000`; `chooseAccount` elige la cuenta con lugar |
| Modo URL | `src/db/schema.ts` (`mode`, `urls`), `POST /api/projects` (`createUrlProject`) | audita URLs sin carpeta ni reparación |
| Panel honesto | `RepairAgentView.tsx`, `ProjectModal.tsx` | `archivo (12.879 tok → 2500 por tramo)`, "menos que lo indexado", `2ª clave lista` |

## Corrida real contra Groq — `repair #17`

Todo lo de abajo es **MEDIDO** (viene de `usage` de Groq, guardado en `repair_runs`).

```
provider groq-api-live · status failed · model openai/gpt-oss-120b
promptTokens 6276 · completionTokens 244 · totalTokens 6520
durationMs 3223 · patches 0
verifiedBefore ADVERTENCIA · verifiedAfter ADVERTENCIA
tool calls: read_file ui/index.html, ui/app.css, ui/app.js
            cada uno con args {start_line:1, end_line:200}
429: "…organization org_01knwtngbaexgs3km5eskg9ybz… on tokens per "   (mensaje truncado en el registro)
```

**DERIVADO**: `887 + 1927 + 3706 = 6520` = `totalTokens`. Los tres `tokens` por tool call son
`(turnPrompt+turnCompletion)/nToolCallsDelTurno`; como cada turno hizo una sola llamada, el
reparto es el total del turno. La suma cierra clavada: cada turno hizo una llamada.

**NO REGISTRADO**: el split prompt/completion por turno, y el rango realmente devuelto por
cada `read_file` (el summary imprimía `totalLines`, bug corregido después de esta corrida).

## Lo que NO se ejercitó

- `groq-window.ts` (`chooseAccount`) **nunca corrió contra Groq**. La corrida fue anterior a
  su implementación. Solo tiene tests unitarios.
- El reintento con espera tampoco se ejercitó.

## Errores cometidos en esta sesión — no heredarlos

1. Se presentó una tabla de costo por turno **inventada** como si fuera el registro.
2. Se afirmó que Groq cuenta la reserva de `max_tokens` en el TPM. **Falso**: cuenta tokens
   reales (`usage`).
3. Se dijo "4-6 minutos de espera" cuando la corrida duró **3.223 ms**.
4. Se comparó estimación de *prompt* contra *prompt+completion* real, dos veces.
5. El resumen de `read_file` informaba `totalLines` en vez del rango leído (corregido).
6. `toolCalls[].tokens` es un **reparto**, no la lectura real. No usarlo como medición.

Regla para el próximo: si un número no viene de `usage` o de un conteo de archivos, se dice
"estimado" y no se suma con los medidos.

## Pendiente, en orden de importancia (revisado 2026-12-16)

1. **Calibrar el estimador** — *resuelto 2026-12-15 (commit `2d1fb14`)*: medido contra
   `usage.prompt_tokens` real de `gpt-oss-20b` (request real del reparador: 3,46
   chars/token); `src/lib/token-estimate.ts` centraliza `CHARS_PER_TOKEN = 3.4`.
2. **Registrar uso por turno** — *resuelto*: `repair-agent.ts` guarda por turno
   `estimatedPromptTokens`, `promptTokens`, `completionTokens`, `accountIndex`, `waitedMs`,
   `attempts` y el rango leído (ver §Cambios posteriores).
3. **Ejercitar el scheduler** — *resuelto*: `repair #18` (2026-11-28) usó cuenta 0 en los
   turnos 1, 2, 3, 5 y 7, y cuenta 1 en los turnos 4, 6 y 8, con esperas preventivas.
4. **Diagnóstico del overflow** — *resuelto*: `rootFile` corregido (ver §Diagnóstico de
   `rootFile` corregido — 2026-11-28).
5. **Decisión de producto abierta** — *resuelta*: interacciones declaradas + descubrimiento
   automático (`odd/tasks/diseno-descubrimiento-interacciones.md`) y aislamiento en worktree
   (`docs/specs/aislamiento-worktree.md`).

## El bloqueador real de la reparación

El diagnóstico que recibe el agente no le dice dónde está el defecto:

```
summary: "Overflow horizontal móvil de 82px en / (button mide 73px y el viewport es 375px)."
rootFile: null · errorLine: null · errorSnippet: null
visualIssue.selector: "button"   (etiqueta genérica, no un elemento)
```

**MEDIDO** a 375×812 con un probe propio (Playwright, fuera del repo):

```
documentElement.scrollWidth = 457   (+82)
header.scrollWidth          = 457   ← el contenedor que desborda
#tree = 260px · #work = 115px
elementos que se pasan: #localServer (right 457), #localServerStatus (448), #apply (403)
.local-server.off: color #6b7280 sobre #1b1e24
```

Causa: `ui/app.css` tiene **0 media queries** en 370 líneas, `#tree` fijo en `260px`
(`app.css:51-53`), `header` sin `flex-wrap` (`:29-37`), `select` con `font-size:12px` (`:207`),
`.local-server.off` con contraste insuficiente (`:261`), `#treeItems` scrolleable sin
`tabindex` (`:72-75`).

`findLayoutRoot` devuelve null porque el offender detectado es un `<button>` sin regla de
`width`. Hasta arreglar eso, cualquier modelo va a adivinar.

## Entorno

- Telar `:3000` (dev), demo `qa-demo-shop` `:3200`, UI de mini-agent `:8790`.
- Proyecto Telar `16 · mini-agent` (modo carpeta, `baseUrl` con token).
- El token de mini-agent **cambia en cada arranque** de su UI; si se reinicia, hay que
  reconectar el proyecto (no hay `PATCH`, solo GET y DELETE).
- `.env.local` tiene `GROQ_API_KEY` y `GROQ_API_KEY_2` (verificado por
  `groqSecondaryConfigured: true`, sin leer valores).
- `mini-agent`: rama `develop`, árbol **limpio**, nada escrito por Telar.

## Corrida real posterior — `repair #18` (2026-11-28)

Todo lo de este bloque es **MEDIDO** en la corrida real de `flowId 44`, salvo las sumas
marcadas **DERIVADO**. Se ejecutó con el scheduler y el registro por turno ya modificados.

- HTTP 200 · `provider: groq-api-live` · `status: failed` · `verifiedAfter: ADVERTENCIA`.
- `promptTokens 28192` · `completionTokens 2184` · `totalTokens 30376`.
- `wallMs 137907` · `durationMs 132360` · 8 turnos · 8 tool calls · 3 parches.
- Cuenta 0: turnos 1, 2, 3, 5 y 7. Cuenta 1: turnos 4, 6 y 8.
- Esperas: turno 5 `55220 ms`, turno 7 `55077 ms`, turno 8 `70 ms`; los demás `0 ms`.
- `attempts: 1` en los 8 turnos: **no ocurrió un 429 real** y el reintento 429 no quedó
  ejercitado en producción. Las esperas preventivas del scheduler sí quedaron ejercitadas.
- **DERIVADO**: las sumas por turno cierran con el agregado (`28192 + 2184 = 30376`) y las
  esperas suman `110367 ms`. Ningún turno quedó sin `usage` registrado.
- Solo `ui/app.css` quedó modificado en `mini-agent`: 5 líneas agregadas, sin commit.
- El overflow actual es `+73px`; `rootFile` sigue `null`. Los parches no dejaron el flujo OK,
  así que otra corrida sin mejorar el diagnóstico sería gasto a ciegas.

## Cambios posteriores al traspaso original

- `groq-window.ts`: registra bloqueos por organización, respeta `retry-after` y
  `x-ratelimit-reset-tokens`, prueba otra cuenta libre o espera con tope acotado. Un 429 ya no
  agrega uso estimado al ledger: solo entra el `usage` real de respuestas exitosas.
- `repair-agent.ts`: estima el request serializado completo y guarda por turno
  `estimatedPromptTokens`, `promptTokens`, `completionTokens`, `accountIndex`, `waitedMs`,
  `attempts` y el rango real de `read_file`.
- `file-window.ts`: una línea minificada también se corta al presupuesto y expone
  `next_start_char` para continuar leyendo sin repetir el primer tramo.
- Verificación local **MEDIDO**: `npm run test` 65/65 · `typecheck` limpio · `lint` 0 errores
  (5 warnings preexistentes en `ScreenshotCompare.tsx`).

## Diagnóstico de `rootFile` corregido — 2026-11-28

**MEDIDO** con `POST /api/projects/16/map` y `flowId 44`, Chromium real y **0 tokens IA**:

- `wallMs 4976` · `durationMs 6393` · flujo sigue `ADVERTENCIA`.
- `rootFile: "ui/app.css"` · `errorLine: 29` · `errorSnippet: "header {"`.
- `visualIssue.selector: "header"` · `details: "header mide 448px y excede el viewport móvil."`.
- `rootFile` ya no es `null`: el offender es el contenedor cuyo `scrollWidth` coincide con
  `documentElement.scrollWidth`, no el hijo más ancho ni un `div` genérico.
- Regresión nueva: `tests/layout-diagnosis.test.ts` cubre selector sin `width`, fallback CSS,
  HTML/JSX y tag genérico repetido.
