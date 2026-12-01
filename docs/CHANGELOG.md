# CHANGELOG (plantilla del Núcleo)

Registro vivo de cambios mergeados + índice de lecciones (para que los
specs viejos no sean cementerio: lo promovible vive aquí, no solo en §8).

## Índice de lecciones

| Fecha | Lección | Etiqueta | Destino |
|-------|---------|----------|---------|
| 2026-12-01 | Verificar la URL efectiva guardada, medir el viewport CSS real y no tapar overflow con `overflow: hidden`. | REPLAN | Próximo spec / `.ai/context.md` |

## Entradas

### 2026-12-01 — Reparación Groq y diagnóstico de overflow

- **Cambió:** reparación con Groq más resistente a límites, uso real por turno, ventanas de archivo acotadas y diagnóstico de overflow que apunta a la regla CSS responsable.
- **Por qué:** las reparaciones abortaban o adivinaban la causa; el flujo real quedó `OK` con 0 overflow, 0 axe y 0 tap targets.
- **Fix:** reintentos 429 con headers, selector de contenedor por ancho del documento, layout móvil real de `mini-agent` y verificación en Chromium.
- **Spec actualizado:** `odd/tasks/traspaso-reparacion-mini-agent.md` (§Corrida real #18–#20 y §Diagnóstico de `rootFile`).
- **REPLAN:** spec vigente válido. Próxima tarea pendiente de spec: definir acciones declaradas vs flujos pasivos y si la reparación corre sobre la carpeta real o una copia.
