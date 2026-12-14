---
titulo: Router de modelos y presupuesto medido por corrida del reparador
estado: aprobado
entradas:
  - Un flujo mapeado con blancos reparables (hallazgos + pasos fallidos + tap targets)
  - GROQ_API_KEY en el entorno (GROQ_API_KEY_2 opcional, como hoy)
  - GEMINI_API_KEY opcional, solo si el proyecto habilita proveedores externos
salidas:
  - Una reparación se resuelve en 1-2 turnos en vez de hasta 14
  - El historial de la conversación es append-only, así que la caché de prefijo
    de Groq se aprovecha y el reenvío deja de comer cuota
  - Cada turno elige (proveedor, modelo, cuenta) por lo que el límite deja
  - El historial dice qué modelo resolvió cada parche y por qué se cortó una corrida
dependencias:
  - src/lib/repair-agent.ts
  - src/lib/groq-window.ts
  - src/lib/groq-limits.ts
  - src/lib/file-window.ts
  - src/lib/repair-routing.ts (nuevo)
  - src/app/api/repairs/run/route.ts
  - src/components/WorkbenchClient.tsx
tablas_impactadas: [repair_runs]
criterio_aceptacion: En el panel, una reparación del demo se cierra en ≤2 turnos con todos los parches de la corrida, el panel muestra `cached_tokens` y el modelo por parche, y cuando el presupuesto se agota la corrida queda `partial` con el motivo en pantalla en vez de FAILED.
---

# Router de modelos y presupuesto medido por corrida

> Tarea pendiente documentada en el replan del 2026-12-12 (CHANGELOG) y en el
> roadmap fase 4 (`src/lib/architecture-audit.ts`, `completed: false`,
> prioridad crítica: "Tool calling Groq con router de modelos").
> El objetivo original del roadmap (`maxTurns = 4`) se ajusta acá: la meta
> medida es **1-2 turnos**, porque 4 seguía pagando 3 reenvíos de más.

## 1. Problema

Un lazo de reparación con tool calling es secuencial por naturaleza: la API no
tiene estado, cada turno reenvía la conversación completa, y la decisión del
turno N depende del resultado observado en el N-1. Eso es correcto para
**decidir**, pero el código de hoy lo aplica también a lo que **no decide
nada**: hoy un run puede llegar a 14 turnos (`repair-agent.ts:515`) y cada
turno reenvía todo el historial.

Con 4 hallazgos eso son ~21.000 tokens para escribir parches que pesan
~200-400 tokens. **~96% del gasto es reenvío.** El costo crece cuadrático con
los turnos para un trabajo lineal, y encima choca con dos límites que se
desperdician:

- **TPM de 8.000/min por organización** (`GROQ_TPM_LIMIT`): un run de ~21k
  tokens obliga a pausar; `MAX_TOTAL_WAIT_MS = 180000` existe porque el código
  ya sabe que va a esperar, y mata la corrida si se pasa.
- **Caché de prompt de Groq**: es automática, exige prefijo exacto y sus tokens
  **no cuentan contra el rate limit**. El código la rompe solo: `pruneToolOutputs`
  reescribe el **medio** del historial cuando se pasa de presupuesto, así que
  invalida la caché justo cuando el run se agranda. Y encima
  `recordUsage(account, turnPrompt + turnCompletion, now)` cobra el prompt
  completo al ledger, incluidos los tokens cacheados que Groq no descuenta.

## 2. Alcance

- **Incluye:**
  - Colapsar el lazo: **todos los parches en un turno**; el turno 2 existe solo
    si un parche fue rechazado (gate o `search` sin coincidencia).
  - Historial **append-only**: ninguna poda reescribe el pasado; cada tool output
    se acota **al crearse**; si un turno no entra, se recorta la cola.
  - Ledger por `(proveedor, organización/proyecto, modelo)` con ventana de
    minuto **y cuota diaria (RPD)**, cobrando solo tokens no cacheados.
  - `cached_tokens` leído de `usage.prompt_tokens_details` y mostrado por turno.
  - Router por tipo de blanco (`RepairTarget.kind`) con cadena de reserva.
  - Proveedor Gemini por su endpoint compatible con OpenAI, desactivable por
    proyecto (ver §5 D6).
  - Presupuesto medido por corrida con cierre ordenado (`partial` +
    `budgetExhausted`) en vez de excepción.
  - Modelo por parche (`RepairPatch.model`) visible en el historial.

- **Excluye (explícito):**
  - Agregar cuentas o claves: se usa lo que haya en el entorno.
  - Paralelizar turnos de una misma corrida: es una cadena dependiente (§5 D2).
  - Paralelizar flujos del mismo proyecto: comparten archivos y sandbox, y el
    candado `beginRepair(project.id)` responde 409 a propósito.
  - Servir el worktree y correr Playwright adentro (decisión humana previa).
  - Tocar el gate `tsc` o el aislamiento con `git worktree`.
  - Cambios de esquema: `RepairPatch` y `RepairToolCall` son `jsonb`.

## 3. Módulos / piezas

| Archivo | Qué hace en este cambio |
|---|---|
| `src/lib/repair-routing.ts` (nuevo) | Clasifica un `RepairTarget` (`kind`) y devuelve la cadena de candidatos `(proveedor, modelo)`. Función pura, testeable sin red. |
| `src/lib/groq-window.ts` | `LedgerEntry` gana `model`, `provider` y `cached`; el barrido filtra por la terna; se agrega la cuota diaria (RPD) además de la ventana de 60 s. |
| `src/lib/groq-limits.ts` | Presupuesto de corrida y decisión de cierre; helper para contar solo tokens no cacheados. |
| `src/lib/repair-agent.ts` | Loop de 1-2 turnos, historial append-only, sin poda que reescriba el medio, `cached_tokens` en el ledger, `model` por parche. |
| `src/lib/providers.ts` (nuevo) | Tabla de proveedores: `baseUrl`, variable de entorno de la clave, modelos, forma del request/response. |
| `src/app/api/repairs/run/route.ts` | `model` acepta `"auto"`; persiste modelo por parche, `cachedTokens` y el motivo de corte. |
| `src/components/WorkbenchClient.tsx` | `auto` por defecto; muestra modelo por parche, `cached_tokens` y el motivo de corte. |
| `src/db/schema.ts` | Solo tipos: `RepairPatch.model?`, `RepairRunRecord` sin columnas nuevas. |

## 4. Stack y dependencias

- Next 16 (route handler `POST /api/repairs/run`), TypeScript estricto.
- **Groq**: Chat Completions con tool calling por `fetch`. Límites por
  **organización**; el TPM/RPM varía **por modelo**. Caché de prompt automática,
  prefijo exacto, mínimo 128-1024 tokens según modelo, expira a las 2 h sin uso,
  50% de descuento en input cacheado, y los tokens cacheados no cuentan contra
  el rate limit (se descuentan después de procesar, así que muchas requests en
  paralelo igual pueden pegarle al límite).
- **Gemini** (opcional): endpoint compatible con OpenAI
  `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`,
  con `Authorization: Bearer`, `tools` + `tool_choice: "auto"` y respuesta en
  `choices[0].message.tool_calls` — el mismo body que ya armamos. Límites por
  **proyecto, no por clave**, en RPM/TPM/RPD; el tier gratuito declara que el
  contenido **se usa para mejorar productos**.
- `estimateTokens` = `ceil(chars / 3.7)` (`mapper-engine.ts:20`), el mismo
  divisor que usa la poda, para que el presupuesto no tenga dos verdades.
- Valores vigentes en código: `GROQ_TPM_LIMIT = 8000`, ventana 60 s,
  `GROQ_REQUEST_TOKEN_BUDGET = 7000`, `MAX_COMPLETION_TOKENS = 1400`,
  `MAX_READ_CALLS = 6`, `MAX_TOTAL_WAIT_MS = 180000`.

## 5. Diseño

- **D1 · Un turno para todos los parches.** El payload ya trae el fragmento de
  cada hallazgo, así que el modelo puede emitir varios `tool_calls` en una sola
  respuesta (el loop ya los acepta). El turno 2 se abre **solo** por rechazo:
  el error del parche rechazado vuelve con el resto pendiente. *Descartado:*
  `maxTurns = 4` del roadmap — seguía pagando tres reenvíos de más.
- **D2 · La secuencialidad se queda donde decide, no donde ejecuta.** Aplicar,
  compilar y verificar son deterministas y valen 0 tokens: no consumen turno.
  No se paralelizan turnos de una corrida porque el turno N+1 depende del
  resultado del N; mandarlo antes es adivinar. *Descartado:* paralelizar turnos
  entre cuentas — quema 2× cuota para enmascarar un orden que no se puede
  romper.
- **D3 · Historial append-only para que la caché viva.** Prefijo inmutable
  (`system` + payload) y turnos que solo se agregan. Cada tool output se acota
  al crearse (las read windows ya lo hacen); si un turno no entra en el
  presupuesto, se recorta **la cola**, nunca el medio. *Descartado:* la poda
  actual — reescribir el medio invalida la caché exactamente cuando el run
  creció, que es cuando más rinde.
- **D4 · El ledger cobra lo que Groq cobra.** `recordUsage` descuenta
  `cached_tokens` antes de anotar el turno en la ventana, porque Groq no los
  cuenta contra el límite. Hoy el ledger se sobrecobra y hace esperar de más.
  La terna `(proveedor, organización/proyecto, modelo)` evita que un modelo
  consuma el margen de otro. *Descartado:* sumar todo por cuenta.
- **D5 · Router por tipo de blanco, con escalado.** Geometría/CSS y tap targets
  → `gpt-oss-20b` (regla corta y medible); lógica y accesibilidad de teclado
  (`tabindex`, foco, handlers) → `gpt-oss-120b`; `qwen3.8-27b` como reserva
  ante 404/429. **Regla de escalado:** un parche rechazado por el gate, o que
  deja su hallazgo pendiente en la verificación, escala al siguiente modelo de
  la cadena en el turno de rechazo. El router apuesta barato primero y paga
  caro solo cuando la apuesta falló; el operador puede fijar modelo (`pin`) y
  desactivar la clasificación entera. *Descartado:* router por tamaño de
  archivo — mide tokens, no dificultad.
- **D6 · Gemini entra como proveedor, con interruptor por proyecto.** Se usa
  por su endpoint compatible con OpenAI (mismo body) y se apaga por proyecto
  cuando el código auditado no puede salir: el tier gratuito entrena con el
  contenido enviado. `GEMINI_API_KEY` vacía o el flag apagado dejan el router
  solo con Groq, sin fallar. *Descartado:* sumarlo sin condición — manda
  código de un cliente a un tercero.
- **D7 · Cuota diaria como límite de primera clase.** Gemini mide RPD y reinicia
  a medianoche del Pacífico; Groq también publica RPD. Un límite de ventana de
  60 s no alcanza para decidir si una corrida entra hoy. *Descartado:* seguir
  contando solo el minuto y descubrir el RPD con un 429.

## 6. Plan de verificación

- **`fx-test` ejecuta:**
  - `tests/repair-routing.test.ts`: clasificación por `kind`, reserva ante
    modelo caído, blanco sin `kind` no rompe nada, proveedor apagado no se elige,
    y un rechazo del modelo chico escala al siguiente sin reiniciar la corrida.
  - `tests/groq-window.test.ts` (extendido): dos modelos de una organización no
    se descuentan; dos claves de la misma organización sí comparten techo; los
    tokens cacheados no entran en la ventana; la cuota diaria corta y reinicia.
  - `tests/repair-budget.test.ts`: presupuesto agotado → `partial` con motivo y
    parches gateados conservados, cero excepciones; turno 2 solo por rechazo.
  - `tests/repair-history.test.ts`: el historial no se reescribe entre turnos
    (prefijo idéntico byte a byte) y el recorte es por cola.
  - Suite completa + `lint` + `typecheck` + `build`.
- **Corrida medida en el entorno de test (`:3300`)**, con `usage` real: ≤2
  turnos, `cached_tokens` > 0 en el turno 2, tokens totales de la corrida
  bajando de ~21k a ~3k, y una corrida forzada a presupuesto corto que cierra
  `partial` en vez de FAILED.
- **`my-review` revisa:** que el router no pueda elegir un modelo fuera de la
  tabla, que el presupuesto no mezcle dos divisores de tokens, y que el cierre
  `partial` no pierda parches ya aplicados. **Auditoría rol 3**
  (`my-review-security`): la ruta sigue aceptando input del panel y ahora puede
  sacar código a un tercero; verificar que el interruptor por proyecto se
  respete y que ninguna clave se loguee.

## 7. Criterio de aceptación

En el panel, una reparación del demo se cierra en ≤2 turnos con todos los
parches de la corrida, el panel muestra `cached_tokens` y el modelo por parche,
y cuando el presupuesto se agota la corrida queda `partial` con el motivo en
pantalla en vez de FAILED.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

Pendiente: se completa al implementar, con `[LOCAL]` o `[GENERAL]` según
corresponda y su test anti-regresión.

## 9. Log del cambio

- **L1 (pedido original, literal):** "router de modelos y presupuesto de tokens
  del reparador" (replan 2026-12-12).
- **L2:** el humano observó que los turnos secuenciales gastan más de lo que
  reparan. Correcto y aceptado: el objetivo pasa de `maxTurns = 4` a 1-2 turnos,
  y la poda que rompe la caché sale del diseño.
- **L3:** el humano propuso sumar cuotas (dos Groq + Gemini). Se acepta como
  capacidad (§5 D6/D7), no como paralelismo de turnos (§5 D2), porque el turno
  N+1 depende del resultado del N.
