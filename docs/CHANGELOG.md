# CHANGELOG (plantilla del Núcleo)

Registro vivo de cambios mergeados + índice de lecciones (para que los
specs viejos no sean cementerio: lo promovible vive aquí, no solo en §8).

## Índice de lecciones

| Fecha | Lección | Etiqueta | Destino |
|-------|---------|----------|---------|
| 2026-12-01 | Verificar la URL efectiva guardada, medir el viewport CSS real y no tapar overflow con `overflow: hidden`. | REPLAN | Próximo spec / `.ai/context.md` |
| 2026-12-01 | Medir el estado que deja cada interacción: el defecto que solo existe con un tooltip abierto desaparece antes de la medición final. | REPLAN | Próximo spec / `.ai/context.md` |

## Entradas

### 2026-12-01 — Verificación honesta en la UI

- **Cambió:** "Guardar y verificar" corre el flujo en Chromium como "Probar" (antes llamaba al evaluador determinista y fabricaba `OK`); la pestaña de capturas muestra el par del viewport donde se midió el defecto (antes siempre mobile).
- **Por qué:** I-2 e I-3. El botón prometía verificación sin ejecutar nada, y con un defecto solo-desktop las dos capturas mobile eran idénticas frente a un veredicto `FALLIDO`.
- **Fix:** `PATCH /api/flows/:id` con `rerun` llama a `verifyFlow` y, si cae a la heurística, lo dice en el resumen; el runner elige el viewport de la evidencia con `chooseEvidenceViewport` y la UI pide `?viewport=`.
- **Medido:** flujo 46 → PATCH 5.9 s y `FALLIDO` con evidencia desktop; snapshots desktop 10.024/11.849 bytes contra 25.866 mobile; `qa-demo-shop` 4/4 `OK`. `npm run test` 91/91.
- **REPLAN:** ninguna lección nueva; la regla "medir el viewport donde ocurrió el defecto" ya está en el índice.

### 2026-12-01 — Interacciones declaradas y aserciones reales

- **Cambió:** `hover`, `scroll` y `press` se ejecutan de verdad; cada paso que muta el DOM deja una medición (overflow, offender, axe, tap targets) y el diagnóstico apunta al paso que la produjo. `assert_text`, `assert_network` y `assert_visual` ahora comparan de verdad y fallan cerrado ante una expresión que no entienden.
- **Por qué:** los flujos pasivos solo veían lo que aparece al cargar, y tres acciones decían "verificar" y devolvían `OK` sin comparar nada (I-1).
- **Fix:** el paso es la fuente del overflow cuando empata con la medición final (el puntero queda sobre el elemento); un `assert_visual` fallido reporta `visual_layout` en vez de `logic_calculation`.
- **Spec actualizado:** `docs/specs/interacciones-declaradas.md` §8 (lecciones) y §9 (log L4-L7).
- **REPLAN:** spec vigente. Próxima tarea pendiente de spec: decidir si la reparación corre sobre la carpeta real o una copia.

### 2026-12-01 — Reparación Groq y diagnóstico de overflow

- **Cambió:** reparación con Groq más resistente a límites, uso real por turno, ventanas de archivo acotadas y diagnóstico de overflow que apunta a la regla CSS responsable.
- **Por qué:** las reparaciones abortaban o adivinaban la causa; el flujo real quedó `OK` con 0 overflow, 0 axe y 0 tap targets.
- **Fix:** reintentos 429 con headers, selector de contenedor por ancho del documento, layout móvil real de `mini-agent` y verificación en Chromium.
- **Spec actualizado:** `odd/tasks/traspaso-reparacion-mini-agent.md` (§Corrida real #18–#20 y §Diagnóstico de `rootFile`).
- **REPLAN:** spec vigente válido. Próxima tarea pendiente de spec: definir acciones declaradas vs flujos pasivos y si la reparación corre sobre la carpeta real o una copia.
