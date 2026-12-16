# URL externa: diagnóstico y mejoras (sin reparación)

Objetivo: que un proyecto de URL externa sirva para **diagnosticar y recomendar mejoras**, nunca para parchear. El modo URL ya existe (ver `odd/tasks/auditoria-url-externa.md`); falta cerrar los huecos que lo dejan a medias.
Rama: `develop`. Entrega: ODD/SDD según `.ai/commands.md` (clasificación definitiva al cerrar D1). Runner: `npm run test`.

## Decisiones

- **D1 (abierta):** en un sitio externo, ¿el re-mapeo es **estrictamente pasivo** (goto + mediciones, como el alta) o permite **probes sin click** (hover, scroll, teclado)? Recomendación: probes sin click — miden overflow oculto, texto recortado y controles tapados sin cambiar el estado del sitio; nada de clicks.
- **D2 (propuesta):** un proyecto URL es **solo diagnóstico + consejos**: `repairs/run` y aplicar una mejora responden 400 explícito; el panel reemplaza "Reparar"/"Aplicar" por un estado "Solo diagnóstico".
- **D3 (propuesta):** asesor de mejoras en modo URL: entran los hallazgos medidos (axe, geometría móvil, overflow, consola/red, capturas) y salen recomendaciones accionables sin `filePath`/snippets ni botón "Aplicar".
- **D4 (propuesta):** el re-mapeo de un proyecto URL no escanea carpeta ni agrega `discover`; verifica cada flujo con el origen de su propia URL.

## Huecos verificados (2026-12-16)

1. **Reparación sin guard.** No hay ningún chequeo de `mode === "url"` aguas abajo: el panel ofrece reparar un flujo de URL y `POST /api/repairs/run` sigue de largo con `files = []`, sandbox sobre `project.rootPath = ""` (quema tokens y no parchea). Tampoco `PATCH /api/improvements/[id]` con `apply` bloquea escribir en disco (`writeToProject` usa `project.rootPath`).
2. **Mejoras siempre vacías en URL.** `generateImprovements` → `keepApplicable` (`src/lib/advisor-agent.ts:411-423`) exige que `beforeSnippet` sea subcadena literal de un archivo indexado; con 0 archivos descarta todo después de gastar la llamada a Groq (`src/app/api/projects/[id]/improvements/route.ts:59`). Además `improvement_suggestions.file_path` es `notNull()` (`src/db/schema.ts:529`): para URL hay que decidir entre un centinela (p. ej. `""`/selector) o migrar a nullable — si hay migración, el cambio pasa a SDD por escalador de datos.
3. **Re-mapeo escanea carpeta y agrega `discover`.** `src/app/api/projects/[id]/map/route.ts:82` llama `scanProject(project.rootPath)` aunque `rootPath` sea `""` (aviso feo y fallback), y en `:210` aplica `ensureDiscoverStep(fl.steps)` porque los flujos `EXT-*` se insertan con `humanEdited: false` (`src/app/api/projects/route.ts:211`). Resultado: el re-mapeo correría hover/scroll/clicks sobre un sitio de terceros, contra la auditoría pasiva del spec original.
4. **Multi-origen se pierde en el re-mapeo.** El alta usa el origen de cada URL (`resolveUrlFlowTarget(url)` en `projects/route.ts:156-160`, pasado como `baseUrl` en `:225`), pero `map/route.ts:215` verifica todos los flujos con `project.baseUrl` (origen de la primera URL) y el log (`:186`) también usa el primero. Los 4xx/5xx de las demás URLs dejan de atribuirse como propios.
5. **Opcional: editar las URLs de un proyecto.** Hoy el alta guarda `urls` y no hay forma de actualizarlas sin borrar y recrear (`PATCH /api/projects/[id]` solo acepta `allowExternalProvider`, `src/app/api/projects/[id]/route.ts:69-96`). Útil cuando cambia un token en query string (ver L15 de `auditoria-url-externa.md`).

## Specs

- **S1**: un proyecto con `mode = "url"` nunca ejecuta reparación ni aplica un parche en disco; los endpoints devuelven 400 explícito y el panel muestra "Solo diagnóstico" en lugar de los botones de reparar/aplicar.
- **S2**: las mejoras de un proyecto URL se generan desde los diagnósticos medidos (axe por regla y selector, geometría móvil, overflow, consola/red, capturas) y se muestran como recomendaciones accionables sin `filePath`/snippets ni acción "Aplicar".
- **S3**: re-mapear un proyecto URL no escanea carpeta, no indexa archivos y no agrega pasos de descubrimiento no aprobados; respeta D1 (pasivo estricto o probes sin click).
- **S4**: cada flujo URL se verifica con el origen de su propia URL, también en re-mapeo y en el log.
- **S5** (opcional): se pueden editar `urls`/`baseUrl` de un proyecto URL sin borrarlo y recrearlo.
- **S6** (regresión, dura): los proyectos de carpeta conservan su flujo actual (reparación, mejoras con "Aplicar", re-mapeo con escaneo y `discover`).

## Tasks

| ID | Specs | Ruta | Estado |
|----|-------|------|--------|
| T1 | S1 | inline | pendiente — guard de `mode === "url"` en `repairs/run` e `improvements/[id]`; estado "Solo diagnóstico" en panel |
| T2 | S2 | inline | pendiente — asesor en modo URL + persistencia de recomendaciones (definir `file_path` con D3) |
| T3 | S3 | inline | pendiente — bloqueado por D1 |
| T4 | S4 | inline | pendiente — origen por flujo en re-mapeo |
| T5 | S5 | inline | pendiente (opcional) — editar URLs de un proyecto URL |
| T6 | S6 | inline | pendiente — verificar baseline de carpeta intacto |

## Log

- **L1** (humano, 2026-12-16): "lo que si habria que hacer es que el sistema tambien permita proyectos externos (url externas). Hay que pensarlo bien porque reparalo creo que no va a tener sentido pero la parte de diagnostico y mejoras si se puede."
- **L2** (humano, 2026-12-16): pidió documentar el plan en ODD antes de escribir spec/código.
- **L3** (evidencia): el modo URL ya existe — `mode: "url"`, `rootPath: ""`, un flujo `EXT-XX` por URL con un solo `goto` verbatim, auditoría pasiva con axe + geometría móvil + capturas + consola/red, 0 tokens de IA (`createUrlProject` en `src/app/api/projects/route.ts:113`, alta en `ProjectModal.tsx`; ledger en `auditoria-url-externa.md`).
- **L4** (evidencia): los cinco huecos de arriba se verificaron contra el código el 2026-12-16; ningún `mode === "url"` aparece aguas abajo del alta.
- **L5** (pendiente): D1 bloquea T3 y la spec; el resto puede avanzar en ODD si no se elige migración para `file_path`.
