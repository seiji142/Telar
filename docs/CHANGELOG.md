# CHANGELOG (plantilla del Núcleo)

Registro vivo de cambios mergeados + índice de lecciones (para que los
specs viejos no sean cementerio: lo promovible vive aquí, no solo en §8).

## Índice de lecciones

| Fecha | Lección | Etiqueta | Destino |
|-------|---------|----------|---------|
| 2026-12-01 | Verificar la URL efectiva guardada, medir el viewport CSS real y no tapar overflow con `overflow: hidden`. | REPLAN | `.ai/context.md` |
| 2026-12-01 | Medir el estado que deja cada interacción: el defecto que solo existe con un tooltip abierto desaparece antes de la medición final. | REPLAN | `.ai/context.md` |
| 2026-12-02 | Un test que no falla contra el código viejo no prueba nada: restaurá el bug, mirá el rojo y volvé. | REPLAN | `.ai/context.md` |
| 2026-12-02 | El puntero de Playwright queda sobre lo último que clickeaste: parkealo antes de medir o el hover residual enmascara o atribuye el efecto. | GENERAL | `.ai/context.md` |
| 2026-12-02 | Un `<details>` cerrado conserva el ancho de sus hijos: "¿apareció algo?" se mide en alto, no en ancho. | GENERAL | `.ai/context.md` |
| 2026-12-02 | `page.evaluate` serializa solo la función: un helper de módulo muere en el build de producción y no en `next dev`. | GENERAL | `.ai/context.md` |
| 2026-12-02 | La evidencia visual se mide con un número pero no decide: un tooltip correcto también cambia píxeles. | GENERAL | `.ai/context.md` |
| 2026-12-02 | El veredicto del flujo no prueba el probe: re-medí el mismo `id` antes de decir que un parche sirvió. | GENERAL | `.ai/context.md` |
| 2026-12-02 | Un contador acumulado se le atribuye al probe por su crecimiento, nunca por su total. | LOCAL | — |
| 2026-12-10 | Un identificador no es prosa: `deleteAccount` no tiene límite de palabra. Normalizá camelCase y separadores antes de comparar un léxico. | GENERAL | `.ai/context.md` |
| 2026-12-10 | El snapshot de un probe tiene que alcanzar lo que cuelga fuera del root: un overlay abierto (portal en el `body` o hermano en la misma sección) desaparece del delta si solo mirás el subtree. | GENERAL | `.ai/context.md` |
| 2026-12-11 | `next dev` sirve un archivo con error de tipos: el flujo cierra OK sobre un repo que no compila. Un parche se acepta recién cuando compila, y el gate necesita línea base para no rechazar todo en un proyecto ya roto. | GENERAL | `.ai/context.md` |
| 2026-12-11 | Una URL de prueba sin revisión fija no es un entorno: el puerto se lo queda cualquier checkout y sirve un build viejo. El entorno se despliega aparte e imprime `ref@sha`. | GENERAL | `.ai/context.md` |
| 2026-12-11 | Windows PowerShell 5.1 lee un `.ps1`/JSON sin BOM como ANSI: los scripts van en UTF-8 con BOM, el JSON se lee con `-Encoding UTF8` y la salida se fija a UTF-8. | GENERAL | `.ai/context.md` |
| 2026-12-11 | El MCP `git_publisher` no sigue a `session_move`: `git_crear_rama` puede crear la rama en el worktree anterior. Verificá con `git_ver_ramas` antes de commitear. | GENERAL | `.ai/commands.md` |
| 2026-12-12 | `execFile("npm")` en Windows da `ENOENT`: `npm` es un `.cmd`. Invocá su CLI con el mismo `node` o el instalador nunca corre y el fallo se disfraza de `skipped`. | GENERAL | `.ai/context.md` |
| 2026-12-12 | `npm ci` bajo `NODE_ENV=production` no instala devDependencies: un sandbox de compilación necesita `--include=dev`, y las flags van en el marcador para forzar reinstalar. | GENERAL | `.ai/context.md` |
| 2026-12-12 | Un checkout de otro proyecto dentro del árbol se compila con tus rutas: excluí la carpeta que los hospeda del `tsconfig` y del lint. | GENERAL | `.ai/context.md` |
| 2026-12-12 | Un worktree se queda en el commit con el que nació: al reusarlo, movelo al `HEAD` del proyecto o juzga código viejo. | LOCAL | — |
| 2026-12-12 | "Corrida exitosa" no es "el flujo quedó OK": un parche que arregla una métrica de auditoría con el flujo en ADVERTENCIA es `partial`, no `failed`. | GENERAL | `.ai/context.md` |
| 2026-12-12 | Un sandbox no prueba el árbol real (sale de `HEAD`, no de tu árbol de trabajo): compilá el proyecto **después** de copiar y revertí si el parche agregó un error. | GENERAL | `.ai/context.md` |
| 2026-12-12 | Dos corridas que comparten un sandbox se pisan: la segunda resetea y la primera compila sin su parche. Candado por proyecto. | GENERAL | `.ai/context.md` |
| 2026-12-12 | Una evidencia servida desde un archivo vivo deja de ser evidencia: la próxima corrida lo pisa. Si el panel dice "esto pasó en esta corrida", la imagen se congela al cerrarla. | GENERAL | `.ai/context.md` |
| 2026-12-12 | El ruido del servidor de desarrollo (socket de HMR) no es evidencia sobre la app auditada: si entra al veredicto, deja flujos en alerta perpetua. Filtrar por endpoint y contarlo. | GENERAL | `.ai/context.md` |
| 2026-12-12 | "No hay nada que hacer" necesita su propio estado (`no_changes`), no `failed`: culpar al agente por una tarea imposible quema tokens. | GENERAL | `.ai/context.md` |
| 2026-12-14 | Un ledger que cobra los tokens cacheados hace esperar por cuota que el proveedor no cobra; y recortar el medio del historial invalida la caché de prefijo justo cuando más rinde. Se recorta por la cola y se mide `usage`: si no trae `cached_tokens`, no hay ahorro que reclamar. | GENERAL | `.ai/context.md` |
| 2026-12-14 | `gpt-oss` razona antes de cada tool call y su esfuerzo por defecto llena el tope de completion sin emitir la llamada: `reasoning_effort: "low"`. | GENERAL | `.ai/context.md` |
| 2026-12-14 | Un bloque de parche escrito con LF no coincide con un checkout Windows CRLF: se compara tolerando el final de línea y se aplica con el EOL del archivo. | GENERAL | `.ai/context.md` |
| 2026-12-14 | En `node --test` con type stripping, un módulo que un test importa no puede tener imports de runtime con alias `@/`: el relativo con extensión `.ts` es el puente. | GENERAL | `.ai/context.md` |
| 2026-12-14 | Una regla axe es un blanco reparable con archivo y línea si el selector del elemento se resuelve contra los extraídos del mapeo; sin coincidencia única, sin archivo. | GENERAL | `.ai/context.md` |
| 2026-12-19 | Una recomendación del modelo no es identidad: deduplicá por clave estable del hallazgo medido; sin columna nueva, guardala en columnas existentes (`route`/`sourceSignal`) y normalizá filas legadas. | GENERAL | `.ai/context.md` |
| 2026-12-20 | Toda verificación funcional o pre-PR va por `qa-test.ps1` (`:3300`, `app_db_test` en `:5433`, revisión fija); nunca por `:3110`/dev. | GENERAL | `.ai/context.md` |
| 2026-12-20 | La clave de un hallazgo SAST no incluye la línea: hasheá la línea normalizada con secretos enmascarados; compará contra el archivo real en disco y revertí fallas post-promoción. | GENERAL | `.ai/context.md` |
| 2026-12-20 | Validá el host resuelto por DNS en redirects, subrecursos, WebSocket y candidatos XSS; las mutaciones de seguridad rechazan requests cross-site. | GENERAL | `.ai/context.md` |
| 2026-12-20 | Redactá PEM por bloques `BEGIN→END` antes de recortar diff/prompt; el parche de secreto reemplaza el literal completo y nunca viaja al proveedor. | GENERAL | `.ai/context.md` |
| 2026-12-20 | Proponer parche es idempotente por hallazgo: backend reutiliza el run propuesto activo y la UI deshabilita el botón. | GENERAL | `.ai/context.md` |
| 2026-12-20 | Un fixture no lleva fake keys con formato real (GitHub push protection); usá valores bajo el patrón y reescribí historia local con backup, sin force push. | GENERAL | `.ai/context.md` |
| 2026-12-24 | Un parche no debe cubrir en silencio otro hallazgo: el CSP por defecto no incluye `frame-ancestors`; revertir re-escanea y reabre todo lo medido de nuevo. | GENERAL | `.ai/context.md` |
| 2026-12-24 | La lista activa muestra pendientes; aplicados/resueltos/descartados van en “Ver cerrados” y los contadores deben sumar (`pendientes + aplicados + resueltos = total`). | GENERAL | `.ai/context.md` |
| 2026-12-24 | Un fixture que sirve configuración debe leerla en cada request y usar una extensión indexada (`.js`, no `.mjs`); si no, el re-escaneo ve caché vieja. | GENERAL | `.ai/context.md` |
| 2026-12-23 | Los targets mutables propios del entorno de test se recrean desde el fixture en cada deploy, fuera del checkout, y copian TypeScript al commit base git porque el sandbox worktree solo ve archivos versionados. | GENERAL | `.ai/context.md` |
| 2026-12-23 | `-Stop` de un entorno de test debe bajar el árbol de procesos registrados (hijos de `next dev`/Postgres incluidos) y esperar puertos libres; nunca matar por puerto. | GENERAL | `.ai/context.md` |
| 2026-12-23 | El catálogo versionado es el piso: el catálogo local solo pisa slugs declarados y los puertos reservados se derivan del catálogo, no de una lista fija. | GENERAL | `.ai/context.md` |
| 2026-12-24 | Un timeout de motor externo debe matar el árbol de procesos (process group POSIX / `taskkill /T /F`) y tener fallback duro si un nieto retiene los pipes. | GENERAL | `.ai/context.md` |
| 2026-12-24 | El pin de un motor debe coincidir con el binario que el resolver elige; probalo contra `createDefaultHost()` para detectar drift (`npm audit` → npm-cli.js del Node). | GENERAL | `.ai/context.md` |
| 2026-12-24 | La salida de un motor externo es dato no confiable: versión exacta antes de ejecutar, cap de stdout/stderr y reporte antes de parsear, paths dentro de root con largo máximo y secretos redactados. | GENERAL | `.ai/context.md` |
| 2026-12-24 | Aplicar/Revertir un parche re-escanea solo módulos locales (sin `deps`/`engines`) para no redisparar red ni binarios externos. | GENERAL | `.ai/context.md` |

## Entradas

### 2026-12-24 — Actualización de amenazas con adaptadores locales de versión fijada

- **Cambió:** `src/lib/security/engine-catalog.ts` fija versiones exactas (`osv-scanner 2.8.1`, `npm audit 11.19.1`, `semgrep 1.190.0`, `gitleaks 8.30.1`, `zap-baseline 2.17.1`) y reglas Semgrep locales en `resources/security/semgrep-rules.yml`; `engine-runner.ts` resuelve binario/versión antes de ejecutar con `spawn` sin shell, entorno allowlist, timeout con kill de árbol POSIX/Windows + fallback duro y cap de salida; `engine-scan.ts` + `engines/*` normalizan OSV/npm audit (deps) y Semgrep/gitleaks/ZAP baseline (engines) con redacción, paths seguros, CVSS v3, límites y reportes temporales con cap. Módulos opt-in `deps`/`engines` en `schema/scope/scan/dedupe/service` (default `sast/passive/xss` intacto, summary `engines` sin migración); UI con checkboxes nuevos, panel Motores (versión/estado/motivo/hallazgos), “En simple” y Proponer parche deshabilitado con motivo para deps/engine; apply/rollback re-escanea solo módulos locales. Archivos: `src/lib/security/engine-*.ts`, `engines/*.ts`, `resources/security/semgrep-rules.yml`, `SecurityView.tsx`, `schema.ts`, `tests/security-engine*.test.ts`, `tests/fixtures/engines/*`, `docs/specs/actualizacion-amenazas.md`, `odd/tasks/actualizacion-amenazas.md`.
- **Por qué:** la detección propia versionada envejece; se suman motores mantenidos sin SaaS ni autoactualización en runtime, con estados honestos para binarios ausentes/mismatch y sin exfiltrar fuente/secretos.
- **Medido:** suite 432 pass / 1 skip (Windows symlink), `typecheck`, `lint`, `build`, `ci_checks` verdes. Auditoría rol 3: NO APRUEBA inicial por 3 bloqueantes (timeout no mataba árbol, pin npm no coincidía con el `npm-cli.js` resuelto, reportes JSON sin cap), corregidos en `34b0e28` y test flaky estabilizado en `aac0a72`; re-auditoría APRUEBA tras 2 corridas completas. El CI del PR #33 falló en `default npm-audit resolution...` porque el npm empaquetado de Node 24 en CI tenía otra versión 11.x; se pasó `npm audit` a política de línea mayor `11.x` registrando la versión exacta detectada (`1817a3a`) y el CI quedó verde. Prueba real en test `verify/amenazas@34b0e28` (`:3300`, `app_db_test`, proyecto 48 con wrappers locales `QA_*_PATH`): 8 hallazgos (2 deps, 2 Semgrep, 2 gitleaks, 2 ZAP) con `En simple` y re-escaneo idempotente `created=0, updated=8, resolved=0`; gitleaks 8.29.0 → `skipped/version-mismatch`, módulo `partial`, `created=0, resolved=0` conservando los 8; Proponer parche devolvió 409 con motivo; UI 1280×720 y 375×812 sin overflow, módulos nuevos desmarcados, motores/versiones/estados visibles, 8 botones deshabilitados con motivo; secretos crudos y URL externa ZAP ausentes de API/UI.
- **Motores reales instalados (2026-12-24):** en `C:\dev\qa-tools\` quedaron OSV-Scanner `2.8.1` (SHA256 verificado), Semgrep `1.190.0` (venv), gitleaks `8.30.1` (SHA256 verificado), y ZAP `2.17.1` + JRE 17 portable + `zaproxy 0.6.0` con wrapper `zap-baseline.cjs`; variables de usuario `QA_OSV_SCANNER_PATH`, `QA_SEMGREP_PATH`, `QA_GITLEAKS_PATH`, `QA_ZAP_PATH` apuntando a esos binarios. Fixes de integración real en `66ac7cb`: reglas Semgrep YAML válidas (`pattern-regex` JSX, versión `2026-12-24.2`), `check_id` normalizado a `telar.*`, `--metrics=off --disable-version-check`, args OSV v2 `scan source --lockfile package-lock.json --format json`, probe 15 s y ZAP `-z -silent`/timeout 300 s. Verificación real en `:3300` (`verify/amenazas@66ac7cb`, target 48 con lockfile temporal de lodash 4.17.20): `status=completed`, `deps:ok`, `engines:ok`, OSV 4 / Semgrep 1 / gitleaks 1 / ZAP 30 hallazgos reales, 35 creados, versiones detectadas iguales a los pins, sin procesos Java/ZAP huérfanos y sin reglas de firewall para `qa-tools/java17`.
- **REPLAN:** plan `odd/tasks/actualizacion-amenazas.md` T1–T6 cerrados y spec `docs/specs/actualizacion-amenazas.md` implementado (commits `c93da3c`, `34b0e28`, `aac0a72`, `6d8ac28`, `1817a3a`, `66ac7cb`, `0c1841a`); entorno de test sirviendo `main@1c2dd69` con motores reales instalados en `C:\dev\qa-tools\`. PR #33 mergeado en `main` (`a352741`); PR #34 (motores reales y fixes `66ac7cb`) mergeado en `main` (`1c2dd69`) vía `scripts/gh-publish.ps1 -Merge` tras CI en verde.

### 2026-12-24 — Entorno de test con catálogo versionado de targets y fixtures mutables

- **Cambió:** `qa/projects.json` declara los targets de seguridad en puertos fijos `3326`-`3329` (`fixture-security-vulnerable`, `fixture-security-propose`, `fixture-security-healthy`, `fixture-security-passive`) con `healthPath`/`healthTimeoutSec` y `setup` declarativo (`from`, `gitInit`, `tsconfig`, `copyTypescript`). `scripts/qa-test.ps1` deriva puertos reservados y de validación del catálogo, ignora slugs locales desconocidos, prepara/resetea copias mutables en `<QA_TEST_ROOT>\targets\<slug>` desde el fixture versionado en cada deploy (fixture + tsconfig + TypeScript copiado + commit base git), espera salud HTTP por target, mapea todos los targets e imprime `ref@sha`, links de UI y URLs fijas. `-Status` lista todos los targets con dueño; `-Stop` baja el árbol de descendientes de los PIDs guardados, espera procesos y puertos liberados y nunca mata por puerto. `scripts/qa-lib.ps1` gana el árbol de procesos; `tests/qa-catalog.test.ts` valida invariantes del catálogo. Archivos: `qa/projects.json`, `scripts/qa-test.ps1`, `scripts/qa-lib.ps1`, `tests/qa-catalog.test.ts`, `.ai/commands.md`, `.ai/context.md`, `docs/specs/entorno-fixtures-test.md`.
- **Por qué:** los fixtures de seguridad se levantaban a mano (`:3412`-`:3414`), el proyecto 14 se creó ad hoc en `app_db_test`, `$targetPorts` era una lista fija ajena al catálogo, el catálogo local podía inventar targets y `-Stop` dejaba hijos huérfanos ocupando puertos.
- **Medido:** 407 tests (406 pass / 1 skip), `typecheck`, `lint` (solo 6 warnings previos de `<img>`), `build` y `ci_checks` en verde. Entorno de test `verify/entorno-fixtures@db75279` (`:3300`, `app_db_test` en `:5433`): limpiados proyecto 14 (y filas ad hoc `11`-`13`) y servidores manuales `:3412`/`:3413`/`:3414`; deploy limpio con 11 targets y proyectos `4`-`10` + `47`-`50`; `-Status` con todos los targets; segundo deploy reutilizó IDs y reseteó mutables; ciclo pasivo en `:3329`: 9 hallazgos (8 resolubles), CSP aplicado → header real `Content-Security-Policy: default-src 'self'`, `HttpOnly` aplicado → `set-cookie: ...; HttpOnly`, rollbacks restauraron contenido y requests reales sin header/flag; reset por deploy dejó `security-config.js` byte a byte igual al fixture; colisión en `:3326` falló con `exit 1` y PID/comando ajeno intacto; `-Stop` bajó 13 procesos y dejó libres `3300`/`5433`/`3301`/`3320`-`3329` sin tocar dev (`3110`/`5432`/`3314`/`3316`/`3319`).
- **REPLAN:** plan `odd/tasks/entorno-fixtures-test.md` cerrado (T1–T5 hechos); el entorno de test queda desplegado en `verify/entorno-fixtures@db75279` con los 11 targets del catálogo y el catálogo local reducido a `demo-shop`. PR #32 mergeado en `main` (`86bbc7e`) vía `scripts/gh-publish.ps1 -Merge` tras CI del PR en verde. Próxima tarea pendiente de spec: actualización de amenazas con OSV/npm audit y Semgrep/ZAP.

### 2026-12-24 — Pasivos a archivo:línea, parche de headers/cookies y contadores consistentes

- **Cambió:** `src/lib/security/passive-source.ts` resuelve headers faltantes y flags de cookie a un único `archivo:línea` cuando existe una edición determinista segura (objeto `*headers*`, `setHeader`/`headers.set`, `writeHead`, literal de cookie); `scan-passive.ts` guarda `headerName`/`cookieName`/`attribute`, `scan.ts` adjunta la resolución y `patch.ts` delega `kind="passive"` sin llamar al LLM. CORS y mixed content siguen sin parche automático. **Revertir** ahora re-escanea y reabre a `pending` hallazgos que vuelven a medirse; la UI oculta aplicados/resueltos/descartados detrás de **“Ver cerrados (N)”** y los contadores suman (`pendientes + aplicados + resueltos = total`). El parche CSP emite `default-src 'self'` (sin `frame-ancestors`) para no resolver en silencio `X-Frame-Options`; `X-Frame-Options` sigue pendiente y parcheable aparte. Fixture dinámico `tests/fixtures/security-passive-app/security-config.js` + servidor que reevalúa la config por request. Archivos: `src/lib/security/{passive-source,scan-passive,scan,service,patch,dedupe}.ts`, `src/components/SecurityView.tsx`, `src/components/WorkbenchClient.tsx`, `tests/security-passive-source.test.ts`, `tests/fixtures/security-passive-*`.
- **Por qué:** los hallazgos pasivos no tenían archivo:línea y Proponer parche quedaba deshabilitado; al aplicar CSP el contador bajaba de 9 a 7 porque `frame-ancestors` resolvía además `X-Frame-Options`; y al revertir un hallazgo colateral quedaba trabado en `Resuelto`.
- **Medido:** 402 tests (401 pass / 1 skip; CI build tuvo un timeout de 20s en el probe XSS en runner lento y se ajustó solo el presupuesto del test a 60s, el default de producción sigue 15s), `typecheck`, `lint` 0 errores, `build` y `ci_checks` verdes en local y CI. Prueba real en test `:3300` (`app_db_test` en `:5433`): proyecto 14 con `security-config.js`, 9 hallazgos pasivos, 8 con archivo:línea y CORS sin resolver; aplicar CSP → 1 aplicado / 8 pendientes, `curl` muestra `Content-Security-Policy: default-src 'self'`; aplicar `HttpOnly` → 2 aplicados / 7 pendientes, `curl` muestra `set-cookie: session=passive123; Path=/; HttpOnly`; revertir CSP → 9 pendientes (incluido `X-Frame-Options` reabierto), reaplicar → 8; UI desktop/mobile 8 tarjetas activas, “Ver cerrados (2)”, `Revertir` presente y sin overflow. PR #31 mergeado en `main` (`2582055`).
- **REPLAN:** slice de pasivos cerrado y mergeado; plan `odd/tasks/entorno-fixtures-test.md` queda escrito sin implementar (próximo entorno de test con catálogo versionado). Lecciones generales promovidas a `.ai/context.md`: parche no debe cubrir otro hallazgo en silencio; rollback re-escanea y reabre; contadores/listas activas coherentes; fixture dinámico indexado. Próximo slice pendiente de spec: actualización de amenazas con OSV/npm audit y Semgrep/ZAP.

### 2026-12-20 — Seguridad QA local, catálogo de explicaciones y propuesta idempotente

- **Cambió:** nueva pestaña **Seguridad** solo para proyectos `mode = "folder"` con escaneo local loopback autorizado: SAST versionado (secretos enmascarados, `eval`/`new Function`/`innerHTML`/`dangerouslySetInnerHTML`), pasivo de headers/cookies/CORS/mixed content y XSS reflejado benigno con Chromium (GET y formularios GET, límites 120 req/15 s, DNS resuelto y bloqueo de redirects/subrecurso/WebSocket). Tablas `security_scans`, `security_findings` y `security_patch_runs`; `security_knowledge` guarda explicaciones humanas editables con seed idempotente y cada hallazgo copia `plainDescription` a su evidencia para la UI ("En simple"). **Proponer parche** corre en worktree + `tsc`, **Aplicar** promueve contra el archivo real en disco con re-escaneo y verificación de flujos, revierte fallas y **Revertir** restaura bytes; propuesta idempotente por hallazgo (mismo run si se pulsa dos veces). Endpoints nuevos con guards de modo, autorización, cross-site y lock. Archivos: `src/lib/security/*`, `src/app/api/**/security*`, `src/components/SecurityView.tsx`, `src/db/schema.ts`, `docs/specs/seguridad-local.md`, `docs/specs/seguridad-conocimiento-vulnerabilidades.md`, `tests/security-*.test.ts`, fixtures.
- **Por qué:** el modo URL pasivo ya existía pero no podía hacer pruebas activas contra terceros; en un proyecto local el humano es dueño del código y del entorno y puede autorizar probes acotados, ver evidencia y probar parches verificados. Se sumó explicación humana por tabla para entender qué ataque evita cada remediación y permitir catálogo actualizable.
- **Medido:** 395 tests (394 pass / 1 skip de symlink), `typecheck`, `lint` 0 errores (6 warnings preexistentes de `<img>`), `build` y `ci_checks` en verde. Prueba real en el entorno de test `:3300` (`app_db_test` en `:5433`, revisión `verify/seguridad-local@ef99ed4`): proyecto vulnerable 11 → 12 hallazgos (1 crítico, 3 altos, 4 medios, 4 bajos; 4 req; 3 externos bloqueados), sano 13 → 0; re-scan `created=0`; descartados no resucitan; `security_knowledge` 24 filas, edición de `cookie:httponly` visible tras re-scan y restaurada; UI desktop 1280×720 y mobile 375×812 sin overflow con "En simple" en 12/12; proyecto 12 propuesta → aplicar → rollback (archivo restaurado) y doble propuesta con un solo run. Push protection de GitHub bloqueó el fixture con `sk_live_50…`; se sanitizó a `sk_live_FAKE1234567ef` reescribiendo solo commits locales con rama de backup. PR #30 mergeado en `main` (`dcf8bd4`).
- **REPLAN:** T1–T6 de `odd/tasks/seguridad-local-primer-slice.md` cerradas y mergeadas; lecciones generales promovidas a `.ai/context.md` (entorno de test obligatorio, clave SAST sin línea, DNS resuelto/cross-site, PEM por bloques, idempotencia de propuesta, fake keys y push protection). Próximos slices pendientes de spec: resolver headers/cookies pasivos a `archivo:línea` para habilitar Proponer parche; actualización de amenazas con OSV/npm audit y Semgrep/ZAP en adaptadores locales.

### 2026-12-19 — Mejoras IA sin duplicados: una corrida agrega solo hallazgos nuevos

- **Cambió:** las sugerencias URL se deduplican por clave estable del hallazgo medido sin migración: las filas nuevas guardan la URL completa en `route` y la señal canónica en `sourceSignal`; las legadas se normalizan desde `route` + `sourceSignal`. El asesor recibe `catalogoHallazgos` con `ref`/`cubierto`, Groq devuelve `findingRef` y se descartan refs inválidas, cubiertas o repetidas; el fallback local filtra por la misma clave. Sin hallazgos nuevos en el alcance devuelve `count: 0`, `totalTokens: 0` y no llama al modelo. `skippedDuplicates` viaja a la respuesta y al toast. Aplica sólo a modo URL; carpeta conserva el filtro por título exacto y aplicar/descartar/revertir. Archivos: `src/lib/improvement-dedupe.ts`, `src/lib/url-advisor.ts`, `src/lib/advisor-agent.ts`, `src/app/api/projects/[id]/improvements/route.ts`, `src/components/WorkbenchClient.tsx`, `tests/improvement-dedupe.test.ts`.
- **Por qué:** pulsar Analizar mejoras varias veces sumaba el mismo hallazgo con otro título (`IMP-01`↔`IMP-04`, `IMP-02`↔`IMP-05` en el proyecto 118) porque el único filtro era `existingTitles`.
- **Medido:** 343 tests pass / 1 skip (symlink en Windows), `tsc`, lint sin errores y build en verde; API real en `:3110` sobre el proyecto 118 (Wikipedia, 2 URLs): `ui_ux` local agregó sólo `IMP-08` con `skipped=3` y la segunda corrida dio `count=0, skipped=4, tokens=0` conservando las 8 filas; Groq live agregó `IMP-09..12` con `skipped=11`, `route` con URL completa y `sourceSignal` canónica, sin tocar `IMP-01..07`. PR #29 mergeado en `main` (`73733aa`).
- **REPLAN:** T1–T6 cerradas en `odd/tasks/url-externa-mejoras-dedupe.md`; D1–D5 resueltas (D4 = ODD sin migración). Lección general promovida a `.ai/context.md`: una recomendación del modelo no es identidad; deduplicá por clave estable del hallazgo medido y, si no hay columna nueva, guardala en las existentes (`route`/`sourceSignal`) normalizando las legadas. Próxima tarea: sin tareas abiertas en `odd/tasks`; pendiente de definir próxima feature.

### 2026-12-19 — Proyectos de URL externa: diagnóstico y mejoras sin reparación

- **Cambió:** un proyecto `mode = "url"` ya no entra al camino de reparación: `POST /api/repairs/run`, `PATCH /api/improvements/[id]` (apply/restore) y rollback responden 400; el panel muestra "Solo diagnóstico". El asesor de mejoras arma recomendaciones desde diagnósticos medidos (axe por regla/selector, móvil, overflow, consola/red, capturas) con `file_path = ""` y sin snippets/Aplicar; el re-mapeo no escanea carpeta ni indexa archivos y corre discovery con `allowClicks=false` (D1: probes sin click), verificando cada flujo con el origen de su propia URL; `PATCH /api/projects/[id]` edita `urls`/`baseUrl` y re-audita los `EXT-*`. Toca `src/lib/{project-mode,url-advisor,url-project,route-url}.ts`, `src/lib/discovery/{plan,runtime}.ts`, `src/lib/{playwright-runner,flow-verifier,advisor-agent}.ts`, rutas API y componentes.
- **Por qué:** el modo URL existía solo en el alta: aguas abajo no había guard de modo, `keepApplicable` descartaba todas las mejoras con 0 archivos, el re-mapeo escaneaba una carpeta vacía y agregaba clicks sobre sitios de terceros, y los flujos se verificaban contra el origen de la primera URL.
- **Medido:** 338 tests pass / 1 skip (symlink en Windows), `tsc`, lint (solo warnings previos de `<img>`) y build en verde; API real en `:3110` contra proyecto URL con dos orígenes (Wikipedia): re-mapeo `files=0`, 0 clicks descubiertos, guard 400 en reparar/aplicar, recomendaciones con `filePath=""` y snippets vacíos, edición de URLs re-audita `EXT-01`/`EXT-02`; Playwright real 1280×720 + 375×812; baseline de carpeta con escaneo, `discover` con clicks y reparación habilitada. PR #28 mergeado en `main` (`4e2775a`).
- **REPLAN:** T1–T6 cerradas en `odd/tasks/url-externa-diagnostico-mejoras.md`; D1–D4 registradas. Lección general promovida a `.ai/context.md` (modo sin archivos necesita guards por endpoint y discovery pasivo en el plan de probes). Próxima tarea: pendiente de spec — deduplicar recomendaciones por hallazgo medido (regla + selector + URL) o reemplazar el lote pendiente en vez de acumular por título exacto.

### 2026-12-15 — Cerrados los tres pendientes de `odd/tasks`: estimador calibrado, labels del modal y veredicto heurístico visible

- **Cambió:** `src/lib/token-estimate.ts` centraliza `CHARS_PER_TOKEN = 3.4` y `estimateTokens`; `mapper-engine`, `file-window` y `groq-limits` lo importan y ya no repiten 3.7. `ProjectModal` asocia cada `<label>` con su input (`htmlFor`/`id`). La heurística genérica deja de leer `max-width: 720px` como overflow (`isWideFixedWidthRule` en `src/lib/heuristic-pattern.ts` exige un `width:` propio ≥450px), y `verifyFlow` estampa `diagnostics.engine` + `fallbackReason`; el panel muestra un chip ámbar "heurístico" en los flujos (Mapper y Reparador) cuando el veredicto no salió de Chromium.
- **Por qué:** los tres pendientes conocidos de `odd/tasks` — calibración del estimador (traspaso de mini-agent), L10 (labels del modal) y L9 (heurística que inventa overflow y fallback indistinguible de un veredicto real) de la auditoría por URL.
- **Medido:** 326 tests (325 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK. Calibración contra `usage.prompt_tokens` real de `gpt-oss-20b`: TS 4,07 chars/token, prosa ES 4,19, JSON solo 2,43 y el request real del reparador (system prompt + payload JSON con fragmento) **3,46** (3.598 chars → 1.040 tokens); 3,4 deja margen hacia sobreestimar. El viejo 3.7 subestimaba ~7% ese request.
- **REPLAN:** `odd/tasks` sin pendientes abiertos. Queda el preset tablet (descartado por ahora) y la caché de Groq (cerrada).

### 2026-12-15 — Cerrada la investigación de la caché de prompt de Groq: sin ahorro medible en esta cuenta

- **Qué se investigó:** la página completa de Prompt Caching y tres pruebas contra la cuenta free (`org_01knwt…`): prefijo idéntico de 1.500 tokens en `gpt-oss-120b` (con y sin tools), de 3.200 tokens en `gpt-oss-120b` tras reiniciar la ventana de TPM y en `gpt-oss-20b` tres veces seguidas.
- **Resultado:** la doc describe la caché como automática y *best-effort*, soportada en `gpt-oss-20b`/`120b` (prefijo exacto, `tool_choice` constante, mínimo 128–1024 tok, expira a las 2 h) y reportada en `usage.prompt_tokens_details.cached_tokens`. En esta cuenta esa clave **nunca aparece** (ni en 0), `prompt_time` no cae como en un hit real (0,15 s → 0,10 s frente al ~10× del ejemplo de la doc) y los headers no traen nada de caché. Reportes públicos (litellm #16129) cuentan lo mismo para gpt-oss en Groq.
- **Decisión:** cerrar el tema como "sin ahorro medible hoy". No hay nada que activar ni programar de nuestro lado: Groq no expone escritura/activación de caché, el prefijo ya es estable (system + tools fijos, `tool_choice` constante, historial append-only) y el ledger ya descuenta `cached_tokens` si apareciera. Si Groq empieza a reportarlo, se vuelve a medir. Sin cambios de código.

### 2026-12-14 — Fase 3, slice 4: Source Maps para errores de consola en chunks compilados

- **Cambió:** `src/lib/source-map.ts` decodifica `mappings` VLQ de un Source Map v3 y resuelve `(línea, columna)` generadas a su fuente original; `resolveConsoleErrorsViaSourceMaps` reescribe los frames de consola que apuntan a un chunk del mismo origen (mapa inline base64 o `sourceMappingURL` externo relativo al chunk), una sola descarga por chunk y mapa, y convierte el `source` de un esquema de bundler (`webpack://_N_E/./src/…`, `turbopack://…`) al archivo del proyecto. `ConsoleEvent` gana `column?` y `firstStackFrame` devuelve la columna; las posiciones de `message.location()` pasan a base 1. El runner aplica la resolución antes de cerrar el contexto.
- **Por qué:** en producción (o con chunks) un stack apunta a `/_next/static/chunks/foo.js:1:2345`, que no es un archivo del proyecto; sin el mapa el error de consola no podía volverse un blanco reparable.
- **Medido:** 319 tests (318 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK. Con `chrome-headless-shell` real: un `TypeError` en un chunk servido con mapa inline base64 (`AAUA`) dio el frame `http://…/probe/app.js:1:19` y `resolveConsoleErrorsViaSourceMaps` lo reescribió a `src/components/Foo.tsx` (1 frame resuelto).
- **REPLAN:** ítem de fase 3 del roadmap cerrado (4 slices). Deuda: caché de prefijo de Groq sin `cached_tokens` en `usage`; opcional preset tablet 768×1024.

### 2026-12-14 — Fase 3, slice 3: `eslint-plugin-jsx-a11y` en proceso (hallazgos estáticos reparables)

- **Cambió:** `src/lib/jsx-a11y-lint.ts` lintea los `.tsx/.jsx` del flujo con las reglas recomendadas de `eslint-plugin-jsx-a11y` en un `Linter` flat con parser de TypeScript y configuración fija (no lee config de ESLint del proyecto), acotado a 12 archivos y cacheado por hash de contenido. `verifyFlow` adjunta `staticA11y` a los diagnósticos en corridas reales y heurísticas; un flujo limpio con un hallazgo pasa a **ADVERTENCIA**; `remainingTargets` crea un blanco `a11y` por hallazgo (`archivo:línea`), el payload lleva regla, mensaje y fragmento, y el panel los lista. `eslint`, `eslint-plugin-jsx-a11y` y `@typescript-eslint/parser` pasan a `dependencies` y a `serverExternalPackages`.
- **Por qué:** axe-core necesita navegador y algunos defectos de accesibilidad ya se ven en el fuente (`<img>` sin `alt`, `href="#"`); son la mitad estática que pedía el ítem de fase 3.
- **Medido:** 310 tests (309 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK. En `:3300`: inyectar `<img src="/logo-roto.png" />` en `src/app/page.tsx` del demo (línea 36) y re-mapear produjo `staticA11y: jsx-a11y/alt-text@src/app/page.tsx:36` con el flujo en ADVERTENCIA; restaurado el archivo y re-mapeado, el flujo vuelve a OK sin hallazgos estáticos. El demo shop sano no tiene ninguno de los 6 archivos TSX.
- **REPLAN:** fase 3 sigue abierta solo por **Source Maps** para stack frames de chunks compilados. Deuda: caché de prefijo de Groq sin `cached_tokens`; opcional preset tablet.

### 2026-12-14 — Fase 3, slice 2: el origen de un overflow sale de la regla CSS que coincide (CDP)

- **Cambió:** el runner abre una sesión CDP sobre el elemento que desborda (`DOM.querySelector` + `CSS.getMatchedStylesForNode`), junta los headers de hojas (`CSS.styleSheetAdded`) y `pickCssOrigin` (`src/lib/css-origin.ts`) elige la regla que declara una propiedad de layout, ordenando por especificidad del selector (una clase le gana a un reset `*`) y resolviendo la hoja a un archivo del proyecto (los chunks `/_next/` y estilos inline se ignoran). Cuando el overflow lo produce un paso, se consulta primero el offender del paso y después el del cierre; si CDP no resuelve nada, `findLayoutRoot` sigue de respaldo.
- **Por qué:** el origen del overflow era una búsqueda de texto que devolvía la primera línea parecida a la regla; el navegador ya sabe qué reglas aplican al elemento.
- **Medido:** 305 tests (304 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK. Prueba discriminante en `:3300`: con una regla señuelo `.late { opacity }` en la línea 1 y un reset `*` en la 3, el origen resolvió a `style.css:34` (la `.late` real con `width: 1500px`); tres corridas intermedias devolvieron línea 1, 3 (`*`) y 14 (`main`) y cada una destapó un arreglo (asociar por viewport y no por selector, ranking por especificidad, consultar primero al offender del paso). Restaurado el fixture, `.late` en `style.css:32`.
- **REPLAN:** fase 3 sigue abierta: `eslint-plugin-jsx-a11y` y Source Maps para chunks compilados. Deuda: caché de prefijo de Groq sin `cached_tokens`; opcional preset tablet.

### 2026-12-14 — Fase 3, slice 1: el índice de selectores tolera JSX real y se cachea por SHA-256

- **Cambió:** `extractStableSelectors` y `getHeuristicFill` se mudan a `src/lib/selector-index.ts`; el regex `<(tag)([^>]*)>` se reemplaza por `scanTags`, que recorre la etiqueta con estado (comillas, `` ` ``, llaves `{ }`) hasta el `>` en profundidad 0 e ignora comentarios HTML; el índice se cachea por `sha256(contenido):ruta` (tope 200, se devuelve una copia por llamada). `mapper-engine` re-exporta ambos para no romper a sus consumidores.
- **Por qué:** el regex cortaba en el `>` de una arrow function (`onClick={() => …}`) o de un string con `>`, así que un `<button>` con `data-testid` después de eso perdía selector y línea; y cada mapeo re-escaneaba archivos sin cambios (fase 3 del roadmap: índice estático con caché SHA-256).
- **Medido:** 299 tests (298 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK; un botón con `onClick={() => setOpen(true)}` antes de `data-testid` ahora entra con su línea, una etiqueta multilínea reporta la línea de apertura y un tag comentado no es elemento.
- **REPLAN:** slice 1 de fase 3; el ítem del roadmap sigue abierto con lo que falta: **CDP CSS** (origen real de la regla para overflow), `eslint-plugin-jsx-a11y` y **Source Maps** para chunks compilados. Deuda: caché de prefijo de Groq sin `cached_tokens`; opcional preset tablet.

### 2026-12-14 — Fase 2: imágenes rotas en la auditoría móvil y el umbral real de tap targets

- **Cambió:** `measureGeometry` detecta `img` con `complete && naturalWidth === 0` (ignora `data:` y las que no terminaron de cargar) y guarda hasta 3 offenders con selector y `src`; la auditoría móvil suma el check `broken-images` y `deriveFlowStatus` pasa el flujo a ADVERTENCIA cuando hay alguna (campo opcional `brokenImages`); la auditoría sintética de `mapper-engine` deja de etiquetar 44×44 y dice 24×24 (WCAG 2.5.8), el mismo umbral que mide el runner.
- **Por qué:** el ítem de fase 2 del roadmap pedía detectar "imágenes rotas" (nunca implementado) y declaraba tap targets ≥44px mientras el runner mide 24px desde `MEASURED_MIN_TARGET_PX`.
- **Medido:** 289 tests (288 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK; el ítem de fase 2 del roadmap cierra con las notas de umbral y CLS inline (`PerformanceObserver`, sin librería `web-vitals`).
- **REPLAN:** pendiente opcional: preset tablet 768×1024 como tercer viewport (nota del roadmap). Deuda: la caché de prefijo de Groq sin `cached_tokens` en `usage`. Roadmap pendiente: fase 3 (indexador AST + CDP CSS + `eslint-plugin-jsx-a11y`).

### 2026-12-14 — axe reporta cada nodo y una clase resuelve su archivo (color-contrast)

- **Cambió:** `runAxe` emite una entrada por nodo que falla (hasta 5 por violación) en vez de quedarse con `nodes[0]`; `axeTargets` resuelve selectores de clase/id que no están en el índice del mapeo buscando el texto en los archivos — primero la regla CSS (`.price`), luego el atributo (`"price"` en `class=`/`id=`) — y entre los aciertos gana la hoja de estilos cuando es única. `fileSelectors` lleva el contenido del archivo para esa búsqueda.
- **Por qué:** deuda declarada: una regla axe sobre varios elementos solo mostraba el primero, y una regla fuera del markup (`color-contrast`) no tenía archivo al cual apuntar el parche.
- **Medido:** 288 tests (287 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK; una clase presente en hoja y markup resuelve a la hoja, una en dos hojas no elige archivo.
- **REPLAN:** queda como deuda: la caché de prefijo de Groq sin `cached_tokens` en `usage` (depende del proveedor). Roadmap: fase 2 (`web-vitals`/CLS) y fase 3 (indexador AST).

### 2026-12-14 — Un error de consola real es un blanco reparable

- **Cambió:** `pageerror` guarda el primer frame del stack (antes descartaba el stack y ponía la ruta del flujo con línea 0); `consoleTargets` resuelve la URL o el path del bundle a un archivo del proyecto (`http://…/src/…`, `webpack-internal:///…./src/…`, `app.js`) y crea un blanco `console` por archivo:línea (tope 2, solo `error`, nunca chunks `_next/` ni `node_modules`); el payload `consola` lleva archivo y fragmento; el prompt explica que se cierra la causa y no con un `try/catch` vacío.
- **Por qué:** deuda declarada: un error de consola real no traía archivo:línea y no era un blanco reparable; se mostraba y nada más.
- **Medido:** 284 tests (283 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK. Probado con `chrome-headless-shell` real: un `TypeError` en un script servido da `at boom (http://127.0.0.1:3320/app.js:1:44)` → frame `{source, line: 1}`; un frame `<anonymous>` se ignora.
- **REPLAN:** queda como deuda: axe solo `nodes[0]` y reglas fuera del markup (`color-contrast`), y la caché de prefijo de Groq sin `cached_tokens` en `usage`. Roadmap: fase 2 (`web-vitals`/CLS) y fase 3 (indexador AST).

### 2026-12-14 — Interruptor por proyecto para el proveedor externo

- **Cambió:** `projects` gana `allow_external_provider` (booleano, apagado por defecto); `PATCH /api/projects/[id]` acepta `{ allowExternalProvider: boolean }`; el detalle del proyecto expone `externalProviderConfigured` (switch de máquina); el reparador usa `externalProviderForProject` (proyecto **y** máquina, nunca uno solo); el panel muestra el interruptor y lo deshabilita si la máquina no está habilitada.
- **Por qué:** deuda declarada en el replan del router: el opt-in de Gemini era solo por entorno, así que no había forma de decidir por proyecto si su código puede salir.
- **Medido:** 273 tests (272 pass, 1 skip esperado de Windows), `tsc` limpio, lint 0 errores, build OK; test puro del doble interruptor (proyecto sin máquina = apagado).
- **REPLAN:** queda como deuda: axe solo `nodes[0]` y reglas fuera del markup (`color-contrast`), error de consola real sin archivo:línea, y la caché de prefijo de Groq sin `cached_tokens` en `usage`.

### 2026-12-14 — La evidencia visual alcanza a los hallazgos de auditoría

- **Cambió:** `evidenceTargetsFromAudit` arma un blanco de captura por tap target (`tap-<selector>`) y por violación axe (`axe-<regla>-<selector>`), con su viewport (`both` se fotografía en los dos); el runner las suma a las capturas del mapeo y de la verificación, y `auditEvidenceFrom` empareja el antes/después contra las listas medidas: ausente en el después = resuelto. El snapshot sirve el recorte con el mismo `?step=&viewport=`.
- **Por qué:** deuda declarada en el replan: el recorte del offender existía solo para probes, así que un tap target chico o una violación axe no tenían foto propia antes/después.
- **Medido:** 272/272 tests (1 skip esperado de Windows sin permiso para symlinks de archivo), `tsc` limpio, lint 0 errores, build OK. `both` produce dos blancos (desktop y mobile) y un blanco de probe no se cuela en la evidencia de auditoría.
- **REPLAN:** queda como deuda: interruptor por proyecto del proveedor externo (necesita columna), axe solo `nodes[0]` y reglas fuera del markup (`color-contrast`), error de consola real sin archivo:línea, y la caché de prefijo de Groq sin `cached_tokens` en `usage`.

### 2026-12-14 — Deuda saldada: chips honestos, guard de symlink y poda de worktrees

- **Cambió:** los chips del historial muestran estado y hora (`✓`/`◐`/`✗`/`·`/`↺`) en vez de `FLW-XX ✓` para todo; `writeProjectFile` rechaza enlaces simbólicos y verifica que la ruta real del padre y del destino quede dentro del proyecto; borrar un proyecto desregistra su `git worktree` (`worktree remove --force` + `prune`) y borra `storage/worktrees/<id>` con reintentos, sin convertir un fallo de limpieza en 500.
- **Por qué:** deuda declarada en el replan del router. Un chip con `✓` sobre una corrida fallida miente; un symlink dentro del proyecto auditado dejaba que un parche escribiera afuera; cada proyecto borrado dejaba su sandbox y su registro en el repo auditado.
- **Medido:** 266/266 tests (1 skip esperado: Windows sin permiso para crear symlinks de archivo), `tsc` limpio, lint 0 errores, build OK. Un chip de un run fallido ya no lleva visto; un junction a una carpeta externa se rechaza (`ProjectWriteError`) y no escribe afuera.
- **REPLAN:** quedan como deuda: recorte del offender para hallazgos de auditoría, interruptor por proyecto del proveedor externo (necesita columna), `nodes[0]` y reglas axe fuera del markup, error de consola sin archivo:línea, y la caché de prefijo de Groq sin `cached_tokens` en `usage`.

### 2026-12-14 — El reparador cierra en 1-2 turnos con router de modelos y presupuesto medido

- **Cambió:** el router elige modelo por el origen del blanco (geometría → `gpt-oss-20b`, lógica/axe → `gpt-oss-120b`, reserva qwen, Gemini solo con clave y opt-in explícito) y escala al siguiente modelo cuando un parche se rechaza o el proveedor rechaza la salida del modelo. El lazo pide todos los parches en un turno; el turno 2 existe solo si hubo rechazo o la verificación gratuita mide algo pendiente. El presupuesto se controla con `usage` real (`REPAIR_RUN_TOKEN_BUDGET`, por defecto la ventana del proveedor) y al agotarse la corrida cierra `partial` con motivo conservando los parches. El ledger cobra por `(proveedor, organización, modelo)` y descuenta los tokens cacheados; la cuota diaria se lee de los headers. El panel muestra modelo por parche y `cached_tokens`.
- **Por qué:** una corrida gastaba ~21.000 tokens y hasta 14 turnos para parches de ~300 tokens (96% reenvío); el lazo de 14 turnos con reenvío completo y la poda que reescribía el medio del historial hacían el costo cuadrático. El lema del roadmap (`maxTurns = 4`) seguía pagando 3 reenvíos de más.
- **Medido:** en `:3300` con `usage` de Groq: `scroll-overflow` 1 turno / 1.710 tok / `gpt-oss-20b` / `partial` (hallazgo resuelto, axe pendiente); `huecos` 2 turnos / 3.940 tok / `gpt-oss-120b` / `partial`; la corrida del humano: 1 turno / 1.600 tok. Cinco defectos destapados solo corriendo: 400 por tool-call JSON inválido (escala), `reasoning_effort` por defecto llenando el tope de completion, turno gastado en leer, parche LF contra archivo CRLF, corte por presupuesto convertido en `partial`. Suite 246/246 al cierre del router.
- **REPLAN:** spec `docs/specs/router-modelos-presupuesto.md` implementado. **La caché de prefijo no se materializó**: `usage` no trae `prompt_tokens_details.cached_tokens` en esta cuenta (ni en prefijos idénticos de 1.300/2.600 tok); el historial append-only queda como diseño correcto pero sin ahorro medido. Pendiente: interruptor por proyecto del proveedor externo (necesita columna); `store`/`prompt tokens details` a revisar si Groq los publica.
- **Replan (2026-12-14):** mergeado a `develop` (`7aa5890`). Spec vigente; roadmap fase 4 cerrada en sus dos ítems; las seis lecciones `[GENERAL]` están promovidas a `.ai/context.md` sin podar las viejas. **Próxima tarea pendiente de spec:** chequeo geométrico móvil con `web-vitals` (CLS) o el indexador AST (fase 3). Deuda declarada: chips del historial, recorte del offender, `writeProjectFile` sin guard de symlink, poda de `storage/worktrees`, interruptor por proyecto del proveedor externo, `nodes[0]` y reglas axe fuera del markup.

### 2026-12-14 — Una violación axe es un blanco reparable (I-23)

- **Cambió:** `axeTargets` (`src/lib/axe-targets.ts`) convierte cada regla+elemento de `diagnostics.axeViolations` en un blanco del reparador (`kind: "a11y"`, lógica), con archivo y línea resueltos por los selectores extraídos del mapeo — coincidencia exacta o por valor del selector si es única, y sin archivo si hay dos candidatos. El payload lleva regla, impacto, arreglo y fragmento; `remainingTargets` deduplica por selector contra discovery y pasos.
- **Por qué:** I-23. Un flujo cuya única alerta era axe quedaba con 0 blancos: el botón decía "sin fallos por reparar" sobre un flujo en ADVERTENCIA y el agente no podía cerrarlo.
- **Medido:** `scroll-overflow` en `:3300`: el panel ofreció la violación, la corrida parcheó `style.css` (ancho) e `index.html` (`tabindex="0"`), `ADVERTENCIA → OK`, `verified` en 2 turnos / 4.394 tok con `gpt-oss-120b`, axe 0. Suite 256/256. Cierre del humano: "quedo bien."
- **REPLAN:** spec `docs/specs/axe-como-blanco.md` implementado. I-23 cerrado. Queda fuera: capturar más de `nodes[0]` por violación y las reglas que no se cierran en el markup del elemento (p. ej. `color-contrast`).
- **Replan (2026-12-14):** mergeado a `develop` en `7aa5890`. Lección general promovida a `.ai/context.md` (resolver el archivo de una violación axe por los selectores del mapeo, solo si es único). Próxima tarea: la misma que el replan del router.

### 2026-12-12 — Un flujo sin nada que reparar no se repara ni se reporta como fallo

- **Cambió:** el ruido del WebSocket de HMR de `next dev` deja de contar como error de consola (`isDevServerNoise`, con lista blanca de endpoints y conteo en `heuristicNotes`); el botón de reparación se deshabilita y dice "Sin fallos por reparar" cuando la lista de blancos está vacía (hallazgos + pasos fallidos + tap targets, igual que `remainingTargets`); y una corrida sin blancos se reporta `no_changes` ("SIN CAMBIOS") en vez de `failed`.
- **Por qué:** el home del demo quedaba en ADVERTENCIA por el socket del dev server y el panel ofrecía repararlo; la corrida gastó 1.467 tokens para que el modelo respondiera "no hay hallazgos" y el resultado se mostraba FAILED, culpando al agente por una tarea imposible.
- **Medido:** tras mapear, los cuatro flujos del demo en OK con `consoleErrors` 0 y las notas reportando 6/6/8/6 mensajes HMR ignorados; un flujo con excepción real y sin blancos mostró el botón deshabilitado con su motivo, y la corrida por API dio `no_changes` con 0 parches. Suite 219/219.
- **REPLAN:** spec `docs/specs/reparacion-sin-fallos.md` implementado. Deuda: un error de consola real de la app no tiene archivo:línea y sigue sin ser un blanco reparables; y en `next dev` el overlay de Next intercepta `console.error`, así que solo las excepciones reales llegan al runner.

### 2026-12-12 — La captura "después" pertenece a la corrida que la produjo

- **Cambió:** cada reparación genera un id de captura y congela su par antes/después (`inicio-reparacion-<id>`, `fin-reparacion-<id>`) para mobile y desktop; las URLs del historial llevan `?repair=<id>` y la ruta de snapshots sirve esa copia, con el archivo vivo de respaldo. El route pasa a ser dueño de esas URLs: el agente las seteaba apuntando al vivo y anulaba el congelado.
- **Por qué:** el panel servía ambas imágenes del archivo vivo, así que cualquier mapeo posterior las pisaba: el historial mostraba una página que nadie reparó. Medido en el run 16: la pareja en pantalla se había capturado cinco minutos después y tenía 0 píxeles distintos en el botón parcheado.
- **Medido:** run 17 sobre el demo: zona del botón con 2237 de 19200 píxeles distintos entre las capturas congeladas; tras mapear **con el demo revertido al defecto**, el archivo vivo cambió (`bc3faa9b` → `efbed340`) y la URL del run quedó idéntica (`bc3faa9b`). Run 18 repitió la medición con el código final (2237/19200 px) y un mapeo durante la reparación respondió 409. Suite 216/216. Auditoría rol 3: aprueba sin bloqueantes (21 GETs hostiles sin traversal, sin cruce entre flujos); cuatro de sus siete menores cerrados (URL solo si la copia existe, nombre de descarga real, `path.basename` del códigoo, diff medido sobre el sintético) y un mapeo ya no puede correr durante una reparación (409).
- **REPLAN:** spec `docs/specs/captura-despues-reparacion.md` implementado. Queda como deuda el recorte del offender para hallazgos de auditoría (hoy solo existe para probes) y la limpieza de capturas viejas.

### 2026-12-12 — El parche se prueba en un worktree antes de tocar el proyecto

- **Cambió:** el reparador escribe el parche en un `git worktree` del proyecto auditado (`storage/worktrees/<projectId>`, fuera de su carpeta), compila ahí y solo copia al proyecto si compila. El veredicto viaja en `RepairPatch.isolation` (`worktree`, o `none` con motivo). Sin repo, sin compilador o sin dependencias se cae al comportamiento anterior y el badge lo dice en gris. De paso, el status de la corrida distingue `verified | partial | failed` mirando también los checks de auditoría que dejaron de fallar.
- **Por qué:** el gate ya evitaba dejar el build roto, pero durante segundos el proyecto del usuario sí lo estuvo, y un corte en el medio dejaba el archivo roto sin nadie que lo restaure. El roadmap prometía cero riesgo y había una ventana.
- **Medido:** 200/200 tests (13 del módulo, incluido un `npm install` real y un symlink que apunta afuera). En el entorno de test, sobre `QA · demo shop` con un target de 16×16 plantado: gate `ok` dentro del worktree, `isolation=worktree`, el CSS real cambió una sola vez y la re-medición dio `target-size pass=True`. Cuatro defectos encontrados midiendo: ENOENT de npm, lockfile sin paquetes, sandbox escaneado por el build propio (rompió el deploy) y worktree reusado en un commit viejo.
- **REPLAN:** spec `docs/specs/aislamiento-worktree.md` implementado. Queda fuera, por decisión humana: servir el worktree y correr Playwright adentro (el "verde" sigue midiendo el proyecto real). El auditor de seguridad (rol 3) aprobó sin bloqueantes y reprodujo los tres vectores clásicos con código real; cuatro de sus seis menores se corrigieron acá (candado por proyecto, veredicto sin medir, `checkout` fallido, promoción sin re-compilar el proyecto real). Deuda anotada: `writeProjectFile` sin guard de symlink y worktrees sin limpieza al borrar un proyecto.
- **Replan (2026-12-12):** mergeado a `develop` (`bbb6d48` + `50e2efd` del roadmap). Spec vigente; el roadmap de fase 4 ya marca el aislamiento como hecho. Lecciones promovidas a `.ai/context.md` (npm en Windows y `--include=dev`, `storage` fuera del build propio, worktree anclado a `HEAD`, sandbox que no prueba el árbol real, candado por proyecto, `partial` vs `failed`, `rmSync` con reintentos). **Próxima tarea:** router de modelos y presupuesto de tokens del reparador (fase 4, pendiente de spec): las corridas de esta noche murieron por el límite de 8000 tok/min y por turnos repetidos leyendo el mismo archivo.

### 2026-12-11 — Entorno de test propio, con URL fija y catálogo

- **Cambió:** `scripts/qa-test.ps1` despliega un entorno de test en una carpeta reusable (`QA_TEST_ROOT`, `C:\dev\qa-test`): checkout propio con revisión fijada, cluster y base propios (`:5433`, `app_db_test`), app en `:3300`, catálogo `qa/projects.json`, `-Status`/`-Stop`/`-Prune`. Las utilidades de puertos y estado se movieron a `scripts/qa-lib.ps1`, que ahora comparten los dos entornos.
- **Por qué:** el 2026-12-11 la URL de trabajo sirvió el build de ayer del checkout principal mientras el cambio se medía en un worktree; nadie podía saber qué revisión estaba mirando. Y los proyectos apuntaban a carpetas de `C:\dev\wt` que se borran, dejando filas zombi.
- **Medido:** tres deploys seguidos (sin duplicar proyectos, ids 4-8 estables), mapeo real de los 5 fixtures, `-Prune` borró los 3 zombis del seed, `-Stop` bajó sus 7 procesos dejando `:3110` y `:5432` intactos, y un puerto ajeno en `:3320` abortó con PID y comando. Dos defectos encontrados en las corridas: reinstalaba dependencias al reiniciar (hash del lockfile perdido) y los acentos salían rotos en PowerShell 5.1.
- **REPLAN:** spec `docs/specs/entorno-de-test.md` implementado. Próxima tarea pendiente de decisión: un target TypeScript con defecto real en el catálogo, para ver el badge verde de compilación compilando de verdad (hoy el demo shop está healthy y los fixtures son HTML).

### 2026-12-11 — Un parche que no compila no se acepta (gate de compilación)

- **Cambió:** después de escribir el parche, el reparador compila el proyecto auditado con su propio `tsc` (`--noEmit`) y su propio `tsconfig`. Si el parche **introduce** un error de tipos, restaura el archivo en disco y le devuelve los errores al modelo como error de herramienta, dentro del presupuesto de turnos. El veredicto viaja en `RepairPatch.gate` (`jsonb`, sin migración): `ok`, `skipped` (sin `tsconfig` o sin TypeScript local) o `preexisting` (el proyecto ya no compilaba y el parche no agrega nada).
- **Por qué:** `next dev` sirve un archivo con error de tipos, así que Playwright cerraba el flujo OK sobre un repo que ya no hacía `build`. Mismo falso verde que cerró la auditoría de las etapas 0-1, un piso más abajo.
- **Medido:** 176/176 tests; con un proyecto real, parche sano `ok` en 1,5 s, tipo roto `failed` con `TS2322` y el archivo restaurado, error nuevo sobre un proyecto ya roto rechazado, y parche inocuo sobre un proyecto roto aceptado como `preexisting`. En el entorno de test, una reparación real sobre un fixture registró `gate=skipped · sin-tsconfig` y el panel lo muestra en ámbar.
- **REPLAN:** spec `docs/specs/gate-typecheck.md` implementado. El aislamiento con `git worktree` (la otra mitad de la fase 4) queda afuera a propósito: 54-60 s de `npm install` por corrida y el junction descartado porque rompe Turbopack.

### 2026-12-11 — Publicación a `main` (PR #20)

- **Cambió:** `develop` llegó a `main` por el PR #20 (merge `b96e5f6`), con los 19 issues de la auditoría de las etapas 0-1 ya cerrados por el humano.
- **Por qué:** todo el trabajo de la auditoría y sus fixes vivía solo en `develop`, 77 commits por delante de `main`.
- **Medido:** validación pre-PR sobre `develop`: `npm run test` 163/163, typecheck sin errores, lint 0 errores (6 warnings previos de `ScreenshotCompare`), build OK. CI del PR y CI de `main` en verde.
- **REPLAN:** el spec de descubrimiento sigue vigente y sin cambios; la lección del overlay ya está promovida a `.ai/context.md`; **próxima tarea pendiente de decisión** entre el indexador AST (roadmap fase 3), el aislamiento con `git worktree` + gate `tsc --noEmit` (fase 4) o calibrar el estimador de tokens del reparador.

### 2026-12-10 — Un overlay fuera del subtree también entra en el snapshot (I-18)

- **Cambió:** `readSnap` recorre todo lo que queda fuera del root y suma lo visible que parece overlay (`position: fixed|absolute`, `role=tooltip|dialog|menu`, `[popover]`), con el mismo tope, en vez de mirar solo las ramas del `body`.
- **Por qué:** un tooltip hermano del host dentro de `main` no estaba en el subtree ni era rama del `body`; cerrado entraba por la pasada de ocultos, abierto salía del snapshot y el hover se reportaba `effect=none` con overflow 0. Es el mismo falso verde de I-11 con otra forma.
- **Fix:** una sola pasada en `page-probes.ts` que subsume el portal y el hermano; el test nuevo arma el tip como hermano dentro de `main` y exige que entre abierto.
- **Medido:** fixture `sibling-tip` en `:3340` (tip de 1500px), proyecto 111 → `hover .host ADVERTENCIA · effect=changed · overflow=220 · offender=.tip`; con el código viejo, `effect=none`, offender null. `npm run test` 162/162, typecheck y build limpios.
- **REPLAN:** P2 cerrado en la rama; **I-18 quedó en verificación** y lo cerró el humano el 2026-12-10. Con esto no queda ningún issue abierto de la auditoría.

### 2026-12-10 — Los cinco hallazgos menores de la auditoría (I-14 a I-17 y el borrado de código muerto)

- **Cambió:** el delta distingue dos nodos con la misma clase (`NodeSnap.index`); un probe previo que el tope dejó afuera se reporta `unverified` en vez de `absent`; una navegación por query invalida el censo; se borró `cutPlanForClock` (código muerto con test); el click declarado que navega usa `navigation` y la etiqueta de `not-safe` dice el motivo.
- **Por qué:** son los P2-6 y P3-2 a P3-5 de la auditoría: una lista de tarjetas perdía el offender, un prior no re-probado se daba por resuelto, `?page=2` dejaba el censo viejo, un test probaba una función que el runtime no usaba y dos etiquetas no explicaban nada.
- **Fix:** `nodeKey`/`index` en `delta.ts` y `probeChanged`; `unverified` en `SKIP_REASONS`, `discoveryOutcome`, `labels` y el panel; `isSameRoute` en `flow-status.ts` usado por runner y runtime; borrado de `cutPlanForClock` y su test; `navigation` en el click declarado.
- **Medido:** `npm run test` 162/162, typecheck y build limpios, lint 0 errores. Sin corrida de navegador: son cambios de lógica y de etiquetas, cubiertos por los tests unitarios nuevos.
- **REPLAN:** P2-6 y P3-2 a P3-5 cerrados en la rama; **I-14 a I-17 quedan en verificación** (el P3-4 se resolvió borrando código muerto, sin issue propio). Con esto la auditoría de las etapas 0-1 queda sin hallazgos abiertos.

### 2026-12-10 — El reloj del descubrimiento acota cada probe (I-13)

- **Cambió:** cada acción espera como máximo lo que queda del presupuesto de 2,5 s (`probeTimeoutMs`), y la serie de Tabs chequea el reloj en cada iteración en vez de una sola vez al entrar.
- **Por qué:** la auditoría de las etapas 0-1 (P2-3) midió que el reloj solo se consultaba entre probes: un hover tapado esperaba sus 4 s completos aunque el presupuesto fuera 2,5 s, y los 8 Tabs corrían después de un único chequeo.
- **Fix:** `PROBE_ACTION_TIMEOUT_MS` y `probeTimeoutMs(remainingMs)` en `plan.ts`; `applyProbe` recibe el timeout y el segundo click del toggle también lo usa; `runFocusSeries` corta por reloj en cada vuelta.
- **Medido:** mismo fixture de tres hovers tapados — proyecto 96 (build viejo): `hover .h1` 4115 ms, flujo 8054 ms; proyecto 97 (rama): 2618 ms, flujo 6737 ms, con las otras dos colas cortadas por `budget`. `npm run test` 158/158, typecheck y build limpios.
- **REPLAN:** P2-3 cerrado en la rama; **I-13 queda en verificación**. El corte por iteración de los Tabs no tiene corrida propia. Quedan P2-6 y cuatro P3.

### 2026-12-10 — Un paso declarado después del descubrimiento vuelve al veredicto (I-12)

- **Cambió:** los contadores del flow se calculan como total menos lo que produjo el bloque `discover`, en vez de una foto tomada al entrar. Un paso declarado ordenado después del marcador cuenta, y un flow sin marcador también.
- **Por qué:** la auditoría de las etapas 0-1 (P2-7) midió que un click declarado después del marcador corría, producía su 404 y el veredicto lo ignoraba: el flow quedaba `OK`. Un flow sin `discover` contaba cero fallos de red.
- **Fix:** `declaredCounters(total, discovery)` en `flow-status.ts`, usado por el runner al terminar el flujo y antes del axe de cierre.
- **Medido:** misma página con un ancla que pide un 404, flow `[goto, discover, click #boom]` re-ejecutado — proyecto 94 (build viejo): `OK`, "3 pasos OK"; proyecto 95 (rama): `FALLIDO`, "2 pedidos propios 404". `npm run test` 157/157, typecheck y build limpios.
- **REPLAN:** P2-7 cerrado en la rama; **I-12 queda en verificación**. Quedan P2-3, P2-6 y cuatro P3.

### 2026-12-10 — Un tooltip montado en el body ya no se pierde (I-11)

- **Cambió:** `readSnap` incluye, después de la pasada de ocultos, las ramas del body que no contienen al root y parecen un overlay (posición fija/absoluta o con `[role=tooltip|dialog|menu]` / `[popover]`). Un tooltip abierto en portal entra en el snapshot y el delta lo ve.
- **Por qué:** la auditoría de las etapas 0-1 (P2-4) midió que un tooltip de Radix o Headless UI, montado fuera del subtree, desaparecía del snapshot al abrirse: el probe quedaba `no-effect` y el flujo `OK` sin haber medido la interacción.
- **Fix:** tercera pasada acotada por el mismo tope en `readSnap` (`page-probes.ts`); el resto del pipeline no cambió.
- **Medido:** mismo fixture en dos builds — proyecto 88 (viejo): `hover .host OK effect=none`, flujo `OK`; proyecto 89 (rama): `hover .host ADVERTENCIA effect=changed`, flujo `ADVERTENCIA`. `npm run test` 156/156, typecheck y build limpios.
- **REPLAN:** P2-4 cerrado en la rama; **I-11 queda en verificación**. Quedan P2-3, P2-6, P2-7 y cuatro P3.

### 2026-12-10 — El reporte del descubrimiento deja de mentir sobre scroll y reloj (I-9, I-10)

- **Cambió:** un scroll sin efecto ya no se declara `changed` (el efecto lo decide `probeChanged`, como en hover y click), y `budgetExhausted` solo es verdadero cuando el corte fue por reloj, no por navegación.
- **Por qué:** la auditoría de las etapas 0-1 midió dos afirmaciones falsas del panel: todo scroll aparecía "probado" aunque no moviera nada (P2-5), y un corte por navegación se mostraba como "reloj agotado" al lado de "cortados por presupuesto: 0" (P2-2).
- **Fix:** quitar `|| probe.kind === "scroll"` de `probeEffect`; `budgetExhaustedFrom(reason, cutCount)` en `plan.ts` usado por `summarize`.
- **Medido:** mismo fixture en dos builds — proyecto 86 (viejo): `scroll #box effect=changed` y `budgetExhausted=true`; proyecto 87 (rama): `effect=none` y `budgetExhausted=false`, con el paso cortado igual en `OMITIDO navigation`. `npm run test` 155/155, typecheck y build limpios.
- **REPLAN:** P2-5 y P2-2 cerrados en la rama; **I-9 e I-10 quedan en verificación**. Quedan cinco P2 y cuatro P3.

### 2026-12-10 — Los selectores del censo se escapan y uno ilegible no mata la corrida (I-8)

- **Cambió:** los page functions escapan clases e ids con `CSS.escape` y las comillas del `data-testid`; `readCensus`, `excludeDescendants`, los dos `readSnap` y `readClickTarget` no propagan un `SyntaxError`: devuelven vacío o null y el paso sigue su curso (`no-effect`, `absent` o `not-safe`).
- **Por qué:** la auditoría de las etapas 0-1 (P2-1) midió que una clase de Tailwind usada como selector (`sm:px-4`, `w-[10px]`) hacía tirar `querySelector`/`locator`, y `verifyFlow` reemplazaba toda la corrida real por la heurística estática: el flujo quedaba `OK` sin medir nada.
- **Fix:** helper `attr` + `CSS.escape` en `readSnap`, `readCensus`, `readRevealedCoverage`, `readClippedText`, `readUnreachableControls` y `readFocus`; `try/catch` en los `querySelector` de contenedor; `.catch` con fallback honesto en las evaluaciones del runtime.
- **Medido:** mismo fixture Tailwind en dos builds — proyecto 83 (build viejo): sin notas, 0 ítems de descubrimiento, flujo `OK`; proyecto 85 (rama): Chromium real, 9 ítems, `.sm\:px-4` y `.w-\[10px\]`, flujo `ADVERTENCIA`. `npm run test` 154/154, typecheck y build limpios.
- **REPLAN:** P2-1 cerrado en la rama; **I-8 queda en verificación**. Cubre también el P3-1 (testid con comillas).

### 2026-12-10 — El censo de interacciones corre entero adentro de la página (I-7)

- **Cambió:** `readCensus` y su tipo `Census` viven en `src/lib/discovery/page-probes.ts`, el módulo de page functions, y el helper que describe cada elemento está adentro de la función. `describeInteraction` dejó de existir como función de módulo.
- **Por qué:** la auditoría de las etapas 0-1 (P1-1) mostró que un helper de módulo dentro de `page.evaluate` sólo funciona mientras el minificador lo inlinea: importando el módulo sin bundle, la página tira `ReferenceError: describeInteraction is not defined`, y ese throw hace que `verifyFlow` reemplace la corrida real por la heurística estática.
- **Fix:** mudanza del censo al módulo que ya documenta la regla ("each function carries its own helpers"), con una lambda `describe` adentro, más un test de DOM que evalúa el censo sobre el fixture con `page.evaluate`.
- **Medido:** el test nuevo falla contra el helper de módulo con el `ReferenceError` exacto y pasa con el fix; el re-mapeo del proyecto 42 con el build de la rama devolvió `ADVERTENCIA`, 12 ítems de descubrimiento y los mismos tres hallazgos. `npm run test` 153/153, typecheck y build limpios.
- **REPLAN:** P1-1 cerrado en la rama; **I-7 queda en verificación**. Siguen abiertos los siete P2 y los cinco P3 de la auditoría.

### 2026-12-10 — `absent` deja de significar "el probe no se pudo aplicar" (I-6)

- **Cambió:** hay un motivo propio, `unactionable`, para el probe cuyo control existe pero cuya acción no aterriza (hover interceptado, timeout). `absent` queda para el probe que no se reprodujo, el rechequeo solo lo lee así, y la etiqueta del panel dice cuál es cuál.
- **Por qué:** la auditoría de las etapas 0-1 (P1-3) midió que un control tapado por un overlay se reportaba "selector ausente" y `recheckProbe` lo daba por **resuelto** sin re-medir: el caso bandera de la feature producía un falso verde al reparar.
- **Fix:** `SKIP_REASONS` y `DiscoveryItem` suman `unactionable`; `discoveryOutcome` lo mapea; `labels.ts` separa los textos; el `catch` de `applyProbe` (`runtime.ts`) usa el motivo nuevo y adjunta el mensaje del error; el test del PATCH deriva los motivos de `SKIP_REASONS` en vez de repetir la lista.
- **Medido:** proyecto 82 (host cubierto por una capa), mapeo real en Chromium: `hover .host → OMITIDO [unactionable] · el control existe pero la acción no se pudo aplicar: no se declara resuelto (locator.hover: Timeout 4000ms exceeded.)`, y el reporte de descubrimiento lo lista como `unactionable`. Antes del fix el mismo paso era `absent`. `npm run test` 152/152, typecheck y build limpios.
- **REPLAN:** P1-3 cerrado en la rama; **I-6 queda en verificación**. Sigue abierto el P3-2 (un prior que el tope de 3 deja afuera todavía se reporta `absent`) y P1-1.

### 2026-12-10 — El léxico destructivo ve camelCase y separadores (I-5)

- **Cambió:** `hasDestructiveLexicon` normaliza camelCase y cualquier separador antes de comparar, y la lista suma `quitar`, `vaciar`, `cerrar sesión`, `sign out` y `purchase`. `deleteAccount`, `delete_account` y `delete-account` ahora son la misma palabra para el filtro.
- **Por qué:** la auditoría antagonista de las etapas 0-1 midió que `button#deleteAccount`, `[data-testid="removeItem"]` y un botón "Vaciar carrito" pasaban la política y se clickeaban: la comparación exigía `[^a-z0-9]` alrededor de la palabra, y un identificador camelCase no tiene ese separador.
- **Fix:** `normalizeForLexicon` (camelCase → palabras, no alfanuméricos → espacio) y comparación por token con padding, en `src/lib/discovery/click-policy.ts`.
- **Medido:** el test nuevo falló contra el código viejo (`deleteAccount` devolvía `false`) y pasa con el fix; cubre 14 identificadores y 5 negativos (`payload`, `dropdown`, `buyer`, `comprare`, `recomprar`). `npm run test` 150/150, typecheck y build limpios.
- **REPLAN:** P1-2 cerrado en la rama; **I-5 queda en verificación** hasta que el humano lo pruebe. P1-1, P1-3 y los P2/P3 siguen abiertos.

### 2026-12-10 — Auditoría antagonista de las etapas 0-1: NO-APRUEBA

- **Cambió:** se corrió la auditoría que las etapas 0-1 debían desde el merge (rol 3 de `.ai/agents.md`, sesión aparte y read-only) y quedó registrada en `odd/tasks/diseno-descubrimiento-interacciones.md` con sus doce puntos y cada hallazgo. No se tocó código.
- **Por qué:** era la deuda de proceso declarada en el propio spec, y la etapa 0 es un arreglo de seguridad: el click sin política corría sobre cada proyecto mapeado.
- **Resultado:** NO-APRUEBA. 3 P1 abiertos — `readCensus` no es autocontenida, el léxico es ciego a identificadores camelCase (`deleteAccount`, `removeItem`, `buyNow` se clickean), y `absent` se usa para "el probe no se pudo aplicar" mientras el rechequeo lo lee como resuelto — más 7 P2 y 5 P3. `npm run test` 149/149, `tsc` y `eslint` limpios.
- **Medido:** el re-mapeo del proyecto 42 sobre el fixture restaurado devolvió `ADVERTENCIA` en Chromium real (8.244 ms) con los tres hallazgos esperados, y la base volvió a coincidir con el disco (`is_patched: false`).
- **REPLAN:** spec vigente con hallazgos abiertos; la próxima tarea es P1-2, el bypass del léxico, porque anula la promesa de la etapa 0.

### 2026-12-10 — El reparador recibe el checklist completo y no cierra con pendientes

- **Cambió:** la auditoría móvil ahora nombra el control que mide menos de 24 px (`#safe`, 83×21 px, `style.css:40`) en vez de solo contarlo. Cada hallazgo y cada control de auditoría viaja con un `fragmento` de las líneas alrededor del defecto. El prompt trata `hallazgos` como checklist y el loop devuelve los pendientes medidos después de cada verificación, hasta que se resuelvan o el modelo explique por qué no puede. También se excluye `text-overflow: ellipsis` del probe de texto recortado: truncar avisando no es el corte silencioso que el probe busca.
- **Por qué:** el humano preguntó por qué el agente dejó pendientes dos defectos que el diagnóstico ya conocía. La traza mostró 9 `read_file`, dos parches y un corte con `ADVERTENCIA`; el tap target viajaba como "1 elemento < 24px", sin selector, y el prompt anclaba en `archivoRaiz`, que para estos hallazgos está vacío.
- **Fix:** `tapTargetOffenders` en la geometría y en el diagnóstico, `auditoria` + `fragmento` en el payload, prompt de checklist, `pendingPrompt` y nudge tras dos turnos sin parche, tope de turnos 8→10, exclusión de elipsis en `readClippedText`.
- **Medido:** reparación real (5 parches, 143 s): `#buy`, `.clipped`, `[data-testid="skipped"]` y `#safe` recibieron parche; `tapTargetOffenders` quedó vacío. El `.clipped` siguió `ADVERTENCIA` con `overflow:auto` y con elipsis; la elipsis pasa ahora por el probe (test de DOM nuevo). 149 tests.
- **REPLAN:** el estado del run sigue siendo `partial` mientras quede un hallazgo real; no se fuerza `verified`.

### 2026-12-10 — El entorno de verificación levanta también la base

- **Cambió:** `scripts/qa-env.ps1` arranca el Postgres embebido cuando `:5432` no está escuchando, espera el puerto y lo anota entre sus PIDs; si ya está arriba, lo reutiliza y `-Stop` no lo baja.
- **Por qué:** el pedido original era "un comando y un link". Con la base aparte, cada prueba empezaba con una terminal extra (`npm run db`) que además moría cuando se reiniciaba el servidor.
- **Fix:** bloque de base antes de la app en `qa-env.ps1`, helper `Wait-Port`, `-Status` muestra `:5432`.
- **Medido:** con todo abajo, `.\scripts\qa-env.ps1 -NoProjects` levantó 6 procesos (db incluida), la app respondió `health=true` y el puerto quedó escuchando. 143 tests.
- **REPLAN:** nada pendiente; el resto del entorno no cambió.

### 2026-12-02 — "Inicio y fin de la corrida" no es "antes y después de reparar"

- **Cambió:** el par de capturas de nivel flujo ahora se llama `inicio`/`fin` en disco y "Inicio y fin de la corrida" en pantalla. El par `antes`/`después` queda reservado para la evidencia de una reparación, en la galería por hallazgo.
- **Por qué:** el humano leyó "después" como "el estado esperado tras reparar". No lo era: `inicio` es la página al llegar y `fin` es cómo la dejaron los pasos del flujo, con el peor probe todavía activo. Los dos pares compartían palabras y parecían lo mismo.
- **Fix:** `screenFileName` con fases `inicio|fin`, las dos capturas del runner, la preservación previa a reparar y la ruta de snapshots. `ScreenshotCompare` acepta `heading`, `labelBefore` y `labelAfter`; el caso de reparación conserva "antes/después".
- **Medido:** mapeo del fixture → `flw-01-inicio.png` y `flw-01-fin.png` en disco, cabecera "Inicio y fin de la corrida" y nombres `1. flw-01-inicio.png` / `2. flw-01-fin.png` en pantalla. 143 tests, lint 0 errores, build limpio.
- **REPLAN:** las capturas viejas con nombre `-antes` no se migran; se regeneran en la próxima corrida y, mientras tanto, la ruta cae al PNG sintético como antes.

### 2026-12-02 — Evidencia visual por hallazgo, no solo por flujo

- **Cambió:** cada hallazgo del descubrimiento tiene su propio recorte real de la página (el elemento y, si lo tapa algo, también el offender), uno por viewport. Al reparar se conserva el recorte previo y se captura el posterior, y el par antes/después se ve en la galería de la pestaña **UI · PNG** (agrupada por viewport) y en el panel del Reparador. Además, los hallazgos viajan al reparador dentro de `diagnostico.hallazgos` con selector, offender y `archivo:línea`.
- **Por qué:** el humano lo pidió al revisar: "si afecta lo visual debe verse eso de todo cambio que se proponga hacer". Antes había dos PNG por flujo, y "Reparar con IA" solo veía diagnóstico de nivel flujo: un control tapado o un texto recortado (sin overflow) lo dejaban sin blanco y contestaba "No se encontró parche automático".
- **Fix:** `src/lib/discovery/evidence.ts` (blancos, URLs y emparejado por `id`+viewport), `captureFindingEvidence` en `playwright-runner.ts`, `diagnostics.findingEvidence` persistido por la ruta de reparación, `/api/snapshots/:id/:fase.png?step=...` para servir el recorte, y `FindingEvidenceGallery.tsx` en la pestaña UI · PNG.
- **Medido:** fixture `teclado-tapado` → 6 recortes en el mapeo, uno por hallazgo y viewport (`#buy` tapado por `.overlay`, `.clipped`, `[data-testid="skipped"]`), API 200 para `antes` y 404 honesto para `después` antes de reparar. Reparación real con Groq (2-3 parches, ~82 s): 5 hallazgos con su par, incluidos los dos de mobile que los pasos fusionados ya no conservan; `.clipped` siguió `ADVERTENCIA` y sus dos recortes son idénticos, que es exactamente lo que el par tiene que mostrar cuando el parche no cambió lo visual. 143 tests.
- **REPLAN:** el par se pide por archivo real; si no existe, la UI no inventa la captura. Nada pendiente.

### 2026-12-02 — "Guardar y verificar" rechazaba todo flujo con pasos descubiertos

- **Cambió:** el esquema Zod de `PATCH /api/flows/:id` se construye desde los arrays de `src/db/schema.ts`, así que no puede volver a quedarse atrás del vocabulario de pasos. Los toasts de error duran 12 s en vez de 4,2 s.
- **Por qué:** lo encontró el humano revisando. Al extender los tipos con `inspect`, `focus`, `text` y los `skipReason` nuevos, el validador de la ruta siguió con las listas viejas: cualquier flujo mapeado con descubrimiento fallaba con 400 y la UI mostraba un cartel rojo que desaparecía antes de poder leerse.
- **Fix:** `src/lib/flow-payload.ts` con los esquemas exportados y los enums derivados de `FLOW_ACTIONS`, `PROBE_KINDS`, `PROBE_SOURCES` y `SKIP_REASONS`; la ruta los importa. Test nuevo que valida un paso descubierto y todas las combinaciones de tipo/fuente.
- **Medido:** el mismo `PATCH` que devolvía 400 en 30 ms ahora responde **200 en 7,64 s** con tiempos reales por paso (`goto 1325ms`, `click 1133ms`, `inspect 241ms`). 134 tests.
- **REPLAN:** el vocabulario de pasos tiene una sola fuente. Nada pendiente.

### 2026-12-02 — Texto recortado: la tercera medida de la etapa 2

- **Cambió:** el descubrimiento reporta texto que no entra en su caja (`scrollWidth > clientWidth`) dentro de los contenedores que el probe abrió, con el exceso en píxeles y la regla que lo causa.
- **Por qué:** §2 del diseño la pedía como medida de experiencia de la etapa 2 y nunca se había implementado; el spec de la etapa 2 la listaba en alcance. Era la última promesa del documento sin código.
- **Fix:** `readClippedText` en las page functions; solo nodos con texto propio, solo visibles, y se excluye `overflow-x: auto|scroll` porque eso es una región scrolleable y no un texto recortado. Se busca solo en los contenedores que abrió el probe: el recorte que ya estaba no lo causó este probe.
- **Medido:** fixture `teclado-tapado` → `.clipped` en `style.css:47`, en desktop y mobile, con el flujo en `ADVERTENCIA`; `qa-demo-shop` sigue 4/4 `OK` con 0 axe (la medida no marca apps sanas). 128 tests.
- **Spec actualizado:** `odd/tasks/diseno-descubrimiento-interacciones.md` — §1 (toggles), §2 (las tres medidas y la que se rechazó), §4 (tabs), §6 (contrato del probe), §7 (diff implementado) y el conteo de tests.
- **REPLAN:** el documento y el código dicen lo mismo. Nada pendiente del plan.

### 2026-12-02 — Correcciones de la revisión humana

- **Cambió:** un 4xx o una excepción que dispara un probe descubierto ya no hunde el flujo en `FALLIDO`; queda `ADVERTENCIA` en el probe y el flujo sigue su propia escalera. La etiqueta de capturas dice "diff real" y no "pixelmatch". Un control inalcanzable ya no se acusa a sí mismo como offender.
- **Por qué:** el humano eligió la escalera ("un probe es un experimento, no el recorrido del usuario") y su revisión con capturas mostró las dos etiquetas mintiendo: nombraba una librería que no se usa y un offender que no existe.
- **Fix:** el runner guarda los contadores justo antes del descubrimiento y el veredicto solo recibe el crecimiento de los pasos declarados; el rechequeo del probe se persiste en `flow.diagnostics` y se muestra en el panel del reparador.
- **Medido:** fixture `huecos` pasa de `FALLIDO` a `ADVERTENCIA` con `#noisy` todavía `ADVERTENCIA` y su nota; `teclado-tapado` igual; `qa-demo-shop` 4/4 `OK`, 0 axe. 128 tests.
- **REPLAN:** spec de la etapa 2 aceptado por el humano ("ok") con su revisión registrada en §7.

### 2026-12-02 — Descubrimiento etapas 3 y 4, y los huecos de la etapa 1

- **Cambió:** el diff de píxeles deja de ser `null` y se calcula sobre las capturas reales; una reparación reporta si el probe que la motivó quedó resuelto; el probe paga sus propias excepciones y 4xx; los toggles se clickean ida y vuelta; la navegación tiene motivo propio.
- **Por qué:** la UI mostraba un par de PNG sin decir si diferían, el veredicto del flujo podía declarar éxito con el probe original intacto, y tres comportamientos del diseño (§2, §3, C6) seguían sin medir.
- **Fix:** `diffCapturedPngs` con `sharp` sobre los archivos; `targetProbe`/`recheckProbe` emparejan por id de paso; `signalDelta` carga al probe solo el crecimiento de los contadores; el censo incluye toggles y la política los permite con verificación de vuelta; `SkipReason: "navigation"`.
- **Medido:** fixture `huecos` → `.accept` clickeado y devuelto, `#noisy` en `ADVERTENCIA` con "2 errores · 1 request 4xx" propios; fixture `interacciones` → `runtime-nav` `OMITIDO navigation` y diff real 8,5 %; reparación real → probe de 1149 px a 0 con `resolved: true`; `qa-demo-shop` 4/4 `OK`, 0 axe, diffs 0-3,7 %. `npm run test` 126/126.
- **Spec actualizado:** `odd/tasks/diseno-descubrimiento-interacciones.md` §Estado de implementación.
- **REPLAN:** spec vigente y completo. Próxima tarea pendiente de spec: el entorno de verificación (borrador en `docs/specs/entorno-de-verificacion.md`).

### 2026-12-02 — Descubrimiento etapa 2: teclado y tapado

- **Cambió:** el descubrimiento suma una serie de 8 Tabs por flujo (solo desktop), la detección de controles tapados por un overlay y la de controles visibles que Tab nunca alcanza. Los tres hallazgos entran al veredicto como `ADVERTENCIA`, nunca `FALLIDO`.
- **Por qué:** un control que existe, no desborda y no se puede alcanzar ni ver daba verde. Era el hueco que el diseño reservaba para la etapa 2 ("recién acá la experiencia tiene una medida que no es overflow").
- **Fix:** `readRevealedCoverage` hit-testea el centro de los controles dentro de los contenedores que crecieron de alto; `readUnreachableControls` marca los `tabindex` negativos visibles; `openedContainers` reemplaza al delta por ancho, que no ve un `<details>` abrirse. Toda page function quedó autocontenida.
- **Medido:** fixture `ADVERTENCIA` con `#buy` tapado por `.overlay` (`style.css:24`) e `[data-testid="skipped"]` inalcanzable (`index.html:6`), 8,3 s; `qa-demo-shop` 4/4 `OK`, 0 axe, 24,9 s de reloj contra el techo de ~60 s de C2, con 3-4 paradas de Tab por flujo. `npm run test` 110/110.
- **Spec actualizado:** `docs/specs/descubrimiento-teclado-tapado.md` — §5 D4 corregido por medición, §7 con el criterio medido y §8 con las tres lecciones.
- **REPLAN:** spec vigente. Quedan las etapas 3 y 4, más los tres huecos de la 0-1. El criterio de §7 espera confirmación humana en el chat.

### 2026-12-02 — Descubrimiento automático de interacciones (etapas 0-1) y arreglo de I-4

- **Cambió:** el mapeador deja de depender de pasos declarados. Una política pura filtra los clicks y un marcador `discover` se expande en la corrida a probes de hover, scroll y click residual, con censo en runtime, presupuesto de 2,5 s por viewport y la lista de qué no se probó. `resolveBrowser` pasa a exigir un archivo.
- **Por qué:** sin política, cada `button` mapeado se clickeaba sin filtro (§3 del diseño: el riesgo vivo corría antes de que existiera el descubrimiento), y un defecto que solo existe con un hover o un scroll activo era invisible al motor. I-4 hacía que un directorio del `PATH` se tomara como navegador y el mapa mintiera `OK` en 390 ms.
- **Fix:** `src/lib/discovery/` (click-policy, ranker, delta, plan, runtime, labels) más la integración en `playwright-runner.ts`; el offender sale del delta del censo y no de `main`, y el puntero se aparca antes de cada snapshot. `isExecutableFile` con `statSync` en las tres fuentes del binario.
- **Medido:** fixture de interacciones → `ADVERTENCIA` con hover `.row` → `.tooltip` (`style.css:43`) y scroll → `.late` (`style.css:75`), `unsafe-submit` `OMITIDO not-safe` en ambos viewports, 12,3 s; `qa-demo-shop` 4/4 `OK`, 0 axe, 23,7–24,4 s contra el techo de ~60 s de C2; `npm run test` 106/106. Sin `QA_BROWSER_PATH`: 6,1 s de Chromium real en vez de 390 ms de heurística.
- **Spec actualizado:** `odd/tasks/diseno-descubrimiento-interacciones.md` — numeración de etapas corregida, tabs del presupuesto marcados como etapa 2, y §Estado de implementación con los huecos.
- **REPLAN:** spec vigente. Quedan las etapas 2, 3 y 4, más tres huecos dentro de 0-1 (§2 excepciones y 4xx por probe, §3 toggles, C6 sin corrida medida). Próxima tarea: etapa 2 (teclado y tapado), spec en §8 y §7 del mismo documento.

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
