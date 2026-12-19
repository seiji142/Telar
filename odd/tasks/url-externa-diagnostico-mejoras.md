# URL externa: diagnóstico y mejoras (sin reparación)

Objetivo: que un proyecto de URL externa sirva para **diagnosticar y recomendar mejoras**, nunca para parchear. El modo URL ya existe (ver `odd/tasks/auditoria-url-externa.md`); falta cerrar los huecos que lo dejan a medias.
Rama: `develop`. Entrega: ODD/SDD según `.ai/commands.md` (clasificación definitiva al cerrar D1). Runner: `npm run test`.

## Decisiones

- **D1 (confirmada por el humano, 2026-12-16):** **probes sin click** en el re-mapeo — hover, scroll y teclado miden overflow oculto, texto recortado y controles tapados sin cambiar el estado del sitio; nada de clicks. El alta inicial sigue siendo goto + mediciones.
- **D2 (aceptada):** un proyecto URL es **solo diagnóstico + consejos**: `repairs/run`, aplicar/revertir una mejora y rollback responden 400 explícito; el panel reemplaza "Reparar"/"Aplicar" por un estado "Solo diagnóstico".
- **D3 (aceptada):** asesor de mejoras en modo URL: entran los hallazgos medidos (axe, geometría móvil, overflow, consola/red, capturas) y salen recomendaciones accionables sin `filePath`/snippets ni botón "Aplicar". Persistencia con centinela `file_path = ""` (sin migración de esquema → ODD).
- **D4 (aceptada, ajustada a D1):** el re-mapeo de un proyecto URL no escanea carpeta ni indexa archivos; usa `discover` en modo `no-click` (probes aprobados por D1) y verifica cada flujo con el origen de su propia URL, también en el log.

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
| T1 | S1 | inline | hecho — guard `mode === "url"` en `repairs/run`, `improvements/[id]` (apply/restore) y rollback; estado "Solo diagnóstico" en Mapeador, Reparador y Mejoras IA |
| T2 | S2 | inline | hecho — asesor URL (`buildUrlAdvisorPrompt` / `buildUrlLocalSuggestions`), `file_path = ""` sin migración; panel sin Aplicar/filePath/snippets |
| T3 | S3 | inline | hecho — re-mapeo URL sin `scanProject` ni indexado; discovery con `allowClicks=false` (D1: hover/scroll/teclado, 0 clicks) |
| T4 | S4 | inline | hecho — `resolveFlowBaseUrl` por flujo en re-mapeo, `PATCH /api/flows/[id]` y log |
| T5 | S5 | inline | hecho — `PATCH /api/projects/[id]` acepta `urls`/`baseUrl` solo en modo URL, re-sincroniza y re-audita flujos `EXT-*`; modal "Editar URLs" |
| T6 | S6 | inline | hecho — baseline de carpeta verificado: tests 338 pass / 1 skip (symlink Windows), mapa carpeta con 4 archivos, 7 selectores, discovery con clicks y reparación habilitada |

## Log

- **L1** (humano, 2026-12-16): "lo que si habria que hacer es que el sistema tambien permita proyectos externos (url externas). Hay que pensarlo bien porque reparalo creo que no va a tener sentido pero la parte de diagnostico y mejoras si se puede."
- **L2** (humano, 2026-12-16): pidió documentar el plan en ODD antes de escribir spec/código.
- **L3** (evidencia): el modo URL ya existe — `mode: "url"`, `rootPath: ""`, un flujo `EXT-XX` por URL con un solo `goto` verbatim, auditoría pasiva con axe + geometría móvil + capturas + consola/red, 0 tokens de IA (`createUrlProject` en `src/app/api/projects/route.ts:113`, alta en `ProjectModal.tsx`; ledger en `auditoria-url-externa.md`).
- **L4** (evidencia): los cinco huecos de arriba se verificaron contra el código el 2026-12-16; ningún `mode === "url"` aparece aguas abajo del alta.
- **L5** (resuelto 2026-12-16): D1 confirmada por el humano = probes sin click; sin migración de `file_path` (centinela `""`) → todo el cambio va en modo ODD.
- **L6** (evidencia T1+T2+T4+T5, API real contra `:3110`): proyecto URL con 2 orígenes (`3314`, `3319`) → alta 201 con `EXT-01`/`EXT-02`; re-mapeo 200 con `files=0`, `selectors=0`, log sin `AST Indexer`, orígenes separados y **0 probes click descubiertos**; `POST /api/repairs/run` y `PATCH /api/improvements/[id]` con `apply` → **400 "solo diagnóstico"**; mejoras con Groq live → 4 recomendaciones con `filePath=""`, snippets vacíos; `dismiss` → 200; edición de URLs → `EXT-01` actualizado a `?t=abc123` y `EXT-02` eliminado.
- **L7** (evidencia T3/T5 UI, Playwright real 1280×720 + 375×812): Mapeador/Reparador muestran "Solo diagnóstico" sin botón Reparar; Mejoras muestra "Solo recomendación" sin "Aplicar mejora" ni link a Reparar; "Editar URLs" abre el modal con la URL actual. Capturas en `storage/qa-screens/e2e-url-check/` (ignorado por git). El botón del header móvil se movió a las acciones del flujo para no pisar el selector de proyecto.
- **L8** (evidencia T6): `npm run test` → 338 pass, 1 skip (symlink en Windows), 0 fail; `npm run typecheck`, `npm run lint` (solo warnings preexistentes de `<img>`) y `npm run build` en verde. Proyecto de carpeta `tests/fixtures/interacciones` → 4 archivos, 7 selectores, log `AST Indexer`, discovery con 3 clicks y reparación habilitada (patch accidental del fixture revertido con `git restore`).
- **L9** (resuelto 2026-12-19): OK visual explícito del humano ("OK visual"); CI del PR #28 en verde y mergeado a `main` (`4e2775a`). Changelog y replan registrados en `docs/CHANGELOG.md`; lección general promovida a `.ai/context.md`.
