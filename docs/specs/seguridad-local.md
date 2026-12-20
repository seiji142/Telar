---
titulo: Seguridad local primer slice (SAST + pasivo + XSS reflejado + proponer/aplicar parche)
estado: implementado
entradas:
  - Plan `odd/tasks/seguridad-local-primer-slice.md` (commit 84dbfa5 en develop)
  - Mockup `storage/qa-screens/security-mockup.png` y `security-mockup.html`
  - Proyectos locales existentes (`mode = "folder"`), sus archivos indexados y flujos mapeados
  - Playwright (`chrome-headless-shell`) y `tsc` del proyecto auditado
  - Infraestructura existente de worktree (`repair-sandbox`), promoción (`repair-promote`) y re-verificación (`reverify`)
salidas:
  - Pestaña **Seguridad** visible solo en proyectos de carpeta, con banner de guardrails, alcance, filtros, hallazgos con evidencia y acciones
  - Motor de seguridad local (`src/lib/security/`) con scope loopback, límites, SAST, pasivo y probe XSS reflejado benigno
  - Tablas `security_scans`, `security_findings` y `security_patch_runs`, con dedupe por `finding_key`
  - Contratos API de consulta, escaneo, descartar/restaurar, proponer parche, aplicar y revertir
  - Flujo **Proponer parche** aislado en worktree con gate `tsc`, diff visible, **Aplicar** con re-escaneo y **Revertir**
  - Tests unitarios/de integración y verificación funcional real en fixtures vulnerable/sano
dependencias:
  - src/db/schema.ts (tablas y tipos nuevos)
  - src/lib/security/{scope,payloads,sast-rules,scan-sast,scan-passive,scan-xss,scan,dedupe,patch,patch-verify}.ts (nuevos)
  - src/lib/repair-sandbox.ts, repair-promote.ts, project-typecheck.ts, project-writer.ts, reverify.ts
  - src/app/api/projects/[id]/security/route.ts (nuevo)
  - src/app/api/projects/[id]/security/scan/route.ts (nuevo)
  - src/app/api/security/findings/[id]/route.ts (nuevo)
  - src/app/api/security/findings/[id]/propose-patch/route.ts (nuevo)
  - src/app/api/security/patch-runs/[id]/apply/route.ts (nuevo)
  - src/app/api/security/patch-runs/[id]/rollback/route.ts (nuevo)
  - src/components/SecurityView.tsx (nuevo), WorkbenchClient.tsx, types.ts, page.tsx, project/[id]/route.ts
  - tests/security-*.test.ts y fixtures tests/fixtures/security-{vulnerable,healthy}
tablas_impactadas: [security_scans, security_findings, security_patch_runs]
criterio_aceptacion: En un proyecto local `mode=folder`, la pestaña Seguridad aparece solo ahí, Escanear ahora detecta hallazgos reales (secreto hardcodeado, header/cookie faltante y XSS reflejado en el fixture vulnerable) sin tocar URLs externas, re-escanear no duplica filas ni resucita descartados, y Proponer parche + Aplicar deja el hallazgo resuelto con gate `tsc` verde, re-escaneo limpio y rollback disponible; el proyecto URL no muestra la pestaña y sus endpoints devuelven 400.
---

# Seguridad local primer slice

## FICHA SDD

| Campo | Valor |
|---|---|
| Modo | SDD (seguridad, datos/esquema, contratos de API, pipeline de reparación) |
| Rama | `develop` |
| Alcance | Primer slice de Security QA local: SAST + headers/cookies/CORS/mixed content pasivo + XSS reflejado GET/formulario GET + **Proponer parche** con worktree, gate `tsc`, preview, **Aplicar** verificado y **Revertir** |
| Modo de proyecto | Solo `mode = "folder"`; `mode = "url"` queda fuera (UI oculta + API 400) |
| Objetivo de red | Solo loopback (`127.0.0.1`, `localhost`, `::1`); redirects y subrecursos externos bloqueados antes de navegar |
| Autorización | `authorized: true` obligatorio en el body del escaneo + checkbox en la UI; sin él, 400 |
| Límites por defecto | 120 requests, 15 s de tiempo total, 5 s por request, corte por subida de 5xx, lock por proyecto |
| Payloads | Corpus versionado y benigno (`src/lib/security/payloads.ts`); el LLM nunca los genera ni los ejecuta |
| Tablas | `security_scans`, `security_findings` (dedupe por `project_id + finding_key`), `security_patch_runs` |
| Endpoints | `GET /api/projects/[id]/security`, `POST /api/projects/[id]/security/scan`, `PATCH /api/security/findings/[id]`, `POST /api/security/findings/[id]/propose-patch`, `POST /api/security/patch-runs/[id]/apply`, `POST /api/security/patch-runs/[id]/rollback` |
| Gate de parche | Worktree aislado + `tsc --noEmit` del proyecto auditado; nunca escribe en la carpeta real en **Proponer** |
| Verificación | Tests nuevos + suite completa (`npm run test`), `lint`, `typecheck`, `build`, prueba real en Chromium desktop/mobile y fixture vulnerable/sano |
| No incluye | SQLi, command injection, path traversal, XSS almacenado/DOM, formularios POST, fuerza bruta, escaneo de puertos, auth bypass, `npm audit`/OSV, TLS/HSTS, URLs externas |

## 1. Problema

Telar hoy diagnostica y repara proyectos locales desde la UI/UX y la accesibilidad,
pero no tiene una auditoría de seguridad propia. El modo URL ya resuelve
diagnóstico pasivo y recomendaciones sin tocar el sitio, y por riesgo legal/abuso
no puede lanzar pruebas activas contra sitios de terceros. En un proyecto local el
humano es dueño del código y del entorno, así que puede autorizar probes activos
acotados, correlacionarlos con `archivo:línea` y probar parches en un worktree
antes de tocar la carpeta real.

La diferenciación no es un scanner ofensivo genérico: es **evidencia medida +
remediación verificada**. El primer slice cubre los fallos básicos que sí se
pueden detectar y parchear con bajo riesgo: secretos/patrones inseguros en el
código (SAST), headers/cookies/CORS/mixed content en la respuesta local (pasivo)
y XSS reflejado en parámetros GET/formularios GET con un marcador benigno (DAST
acotado). Cada hallazgo queda persistido, deduplicado y accionable.

### Fallas conocidas

Ninguna falla previa del producto se atribuye a este cambio. El comportamiento
existente de proyectos de carpeta (map/repair/improvements) y de URL (solo
diagnóstico) debe permanecer intacto; las limitaciones de este slice están
listadas explícitamente en §2 como fuera de alcance.

## 2. Alcance

- **Incluye:**
  - Pestaña **Seguridad** en el workbench, visible **solo** para `mode === "folder"`.
  - Guardrails de scope: solo loopback, autorización explícita por escaneo,
    límites de requests/tiempo/timeout, bloqueo de requests externos en
    Playwright y validación de redirects/subrecurso, lock por proyecto.
  - Módulos del primer slice:
    1. **SAST** sobre archivos indexados (sin `.env*`, `node_modules`, locks ni
       `storage`): secretos hardcodeados de alta señal y patrones inseguros
       (`eval`, `new Function`, `.innerHTML =`, `dangerouslySetInnerHTML`), con
       archivo:línea y valores enmascarados.
    2. **Pasivo** contra la app local: headers de seguridad, cookies
       (`HttpOnly`/`Secure`/`SameSite`), CORS básico y mixed content cuando la
       página se sirve por HTTPS.
    3. **DAST acotado**: XSS reflejado en parámetros GET y formularios
       `method="get"` de rutas mapeadas, con payloads benignos versionados,
       confianza alta (elemento DOM inyectado) o media (reflexión sin escape sin
       romper el DOM), evidencia de request/status/fragmento/captura y
       `archivo:línea` best-effort.
  - **Proponer parche** dentro del primer slice: corre en worktree aislado,
    compila con el `tsc` del proyecto auditado, devuelve diff + gates y **no
    escribe** en la carpeta real. Un parche que no compila o no resuelve se
    rechaza.
  - **Aplicar parche** con confirmación humana: promueve a la carpeta real solo
    si el gate sigue verde, re-escanea el hallazgo y verifica que no aparezcan
    hallazgos críticos/altos nuevos; si falla, revierte. **Revertir** restaura
    los bytes anteriores.
  - Persistencia: `security_scans`, `security_findings`, `security_patch_runs`;
    dedupe por clave estable de hallazgo (`project_id + finding_key`); re-escanear
    no duplica, conserva descartados/resueltos y no borra historial.
  - UI fiel al mockup: banner de autorización/guardrails, scope con módulos
    incluidos/excluidos visibles, filtros por severidad, tarjetas con severidad/
    confianza/tipo/archivo:línea/evidencia/remediación, **Descartar/Restaurar**,
    **Proponer parche**, panel de diff con **Aplicar parche/Revertir** y estados
    vacíos honestos.
  - Tests nuevos (unitarios, API/guards, fixtures vulnerable/sano, pipeline de
    parche) y verificación funcional real en Chromium desktop 1280x720 y mobile
    375x812.
- **Excluye (explícito):**
  - Proyectos `mode = "url"` o cualquier host no loopback; no hay escaneo activo
    contra URLs externas.
  - SQLi, command injection, path traversal, IDOR, CSRF, auth bypass.
  - XSS almacenado, DOM XSS y formularios POST (efectos secundarios).
  - Fuerza bruta/diccionarios, escaneo de puertos.
  - Auditoría de dependencias (`npm audit`/OSV) y TLS/HSTS.
  - Generación de payloads o parches de seguridad por el LLM: el LLM solo
    puede proponer un parche de remediación con evidencia enmascarada; los
    payloads viven versionados en código y nunca se ejecutan desde el modelo.
  - Rotación automática de secretos.
  - Mover la carpeta real en **Proponer** o escribir sin **Aplicar** explícito.

## 3. Módulos / piezas

| Archivo / pieza | Qué hace |
|---|---|
| `src/lib/security/scope.ts` | Valida `mode=folder`, `authorized === true`, URLs/hosts loopback, redirects y subrecursos; define y aplica límites (`120` requests, `15_000` ms, `5_000` ms por request, corte por 5xx); helper de rutas Playwright que aborta todo request no-loopback y cuenta bloqueados. Sin dependencias de app para testear con node puro. |
| `src/lib/security/payloads.ts` | Corpus versionado `SECURITY_PAYLOAD_VERSION = "2026-12-19.1"` de marcadores XSS benignos (custom element `qa-xss-probe-*` y ruptura de atributo comilla doble/simple), sin `<script>`, eventos, `javascript:` ni URLs externas. |
| `src/lib/security/sast-rules.ts` | Lista versionada de reglas SAST del slice: códigos `SEC-01` (secreto) y `SEC-02` (patrón inseguro), severidad/confianza, regex y metadatos. Incluye `maskSecret`. |
| `src/lib/security/scan-sast.ts` | Recorre archivos indexados filtrados, aplica reglas, evita comentarios, devuelve hallazgos con `filePath`, `line`, evidencia enmascarada y `findingKey`. |
| `src/lib/security/scan-passive.ts` | Fetch local con redirects manuales validados, timeout y budget: analiza headers, cookies, CORS y mixed content; devuelve hallazgos y resumen de request. |
| `src/lib/security/scan-xss.ts` | Probe Playwright con marcador benigno en query params y formularios GET de rutas mapeadas; bloquea no-loopback, nunca hace POST, mide confianza alta/media, guarda request/status/fragmento/captura y `archivo:línea` best-effort. |
| `src/lib/security/scan.ts` | Orquestador puro de módulos: recorta por límites, junta drafts, resumen (`requestsUsed`, `durationMs`, `modules`, `blockedRequests`, `skippedModules`) y `findingKey`s. |
| `src/lib/security/dedupe.ts` | Funciones puras de persistencia: inserta solo claves nuevas, actualiza pendientes existentes, conserva `dismissed`/`patched` y marca `resolved` los pendientes ausentes de un módulo completo. |
| `src/lib/security/patch.ts` | Generador de remediación: fallback local determinista (secretos a `process.env.*`, `.innerHTML =` a `.textContent =`, escape de interpolación XSS cuando aplica) y, si hay Groq y el hallazgo no es secreto, prompt acotado con evidencia enmascarada; nunca envía secretos ni archivos completos. |
| `src/lib/security/patch-pipeline.ts` | **Proponer**: arma patch, crea sandbox worktree, siembra el archivo, escribe en sandbox, corre `tsc` baseline/post y devuelve diff/gate sin tocar la carpeta real. **Aplicar**: re-chequea archivo contra `beforeContent`, promueve con `promotePatch`, actualiza `project_files`, re-escanea seguridad, controla nuevos críticos/altos y re-verifica flujos involucrados si aplican; revierte si falla. |
| `src/db/schema.ts` | Tablas nuevas `security_scans`, `security_findings`, `security_patch_runs` y tipos `SecurityFindingDraft`, `SecurityEvidence`, `SecurityScanSummary`, `SecurityPatchGate`, `SecurityPatchTokens`. Índice único `(project_id, finding_key)`. |
| `src/app/api/projects/[id]/security/route.ts` | `GET` último scan + hallazgos + patch runs + historial de scans; 400 en modo URL. |
| `src/app/api/projects/[id]/security/scan/route.ts` | `POST` `{ modules?, authorized }`; valida modo, autorización y loopback (registrando rechazo), toma lock, corre scan, persiste con dedupe y devuelve scan + hallazgos + resumen. |
| `src/app/api/security/findings/[id]/route.ts` | `PATCH` `{ action: "dismiss" | "restore" }`; 400 en URL; solo cambia estado del hallazgo. |
| `src/app/api/security/findings/[id]/propose-patch/route.ts` | `POST` propone en worktree y persiste `security_patch_runs`; 409/400 si no hay archivo:línea resoluble o el modo no es carpeta. |
| `src/app/api/security/patch-runs/[id]/apply/route.ts` | `POST` promueve tras gate, re-escanea, exige desaparición del hallazgo y ausencia de críticos/altos nuevos; revierte y reporta si falla. |
| `src/app/api/security/patch-runs/[id]/rollback/route.ts` | `POST` restaura `beforeContent` en disco y DB, marca run `reverted` y hallazgo `pending`; lock por proyecto. |
| `src/components/SecurityView.tsx` | Vista completa de la pestaña Seguridad siguiendo el mockup: banner, alcance, metric cards, filtros, tarjetas, evidencia desplegable, patch diff y acciones. |
| `src/components/WorkbenchClient.tsx`, `types.ts`, `page.tsx`, `api/projects/[id]/route.ts` | Agregan pestaña condicional `Seguridad` (solo `folder`), estado `security`, acciones y carga inicial del detalle. |
| `tests/fixtures/security-vulnerable/` y `security-healthy/` | Fixtures locales servidos por HTTP: uno con secreto hardcodeado, headers/cookies faltantes y XSS reflejado GET; otro sano que no debe reportar ninguno. |

## 4. Stack y dependencias

- **Runtime:** Next.js 16 App Router (route handlers), TypeScript estricto, Zod para validación.
- **Base de datos:** PostgreSQL 18 local + Drizzle ORM; tablas creadas con `npx drizzle-kit push --force` (sin migraciones nuevas).
- **HTTP/seguridad:** `fetch` nativo de Node con `AbortSignal.timeout` y redirect manual; Playwright `playwright-core` con el binario resuelto por `resolveBrowser()` (`chrome-headless-shell`).
- **Parcheo:** `git worktree` y `npm`/`tsc` del proyecto auditado mediante la infraestructura existente (`repair-sandbox.ts`, `project-typecheck.ts`, `repair-promote.ts`, `project-writer.ts`); no se agregan dependencias a `package.json`.
- **LLM (opcional):** Groq API compatible con OpenAI solo para remediaciones no secretas si `GROQ_API_KEY` está presente; sin clave, fallback local determinista. Los secretos nunca entran al prompt.
- **Tests:** `node --test` con type stripping; módulos importados por tests usan imports relativos con extensión `.ts` y no alias `@/`. Fixtures HTTP locales efímeros.
- **Contratos de API (respuestas):**
  - `GET /api/projects/[id]/security` → `200 { latestScan, scans, findings, patchRuns }`; `400` proyecto URL.
  - `POST .../security/scan` body `{ modules?: Array<"sast"|"passive"|"xss">, authorized: boolean }` → `200 { scan, findings, patchRuns, created, updated, resolved, summary }`; `400` por modo, autorización o baseUrl no-loopback; `409` lock ocupado; `404` proyecto inexistente.
  - `PATCH /api/security/findings/[id]` body `{ action: "dismiss"|"restore" }` → `200 { finding }`; `400` modo URL o acción inválida; `404` inexistente.
  - `POST /api/security/findings/[id]/propose-patch` → `200 { patchRun, foundPatch }`; `400/409` sin archivo:línea resoluble/modo incorrecto; `409` lock. Es **idempotente por hallazgo**: si ya existe un run `proposed` para ese hallazgo, se reutiliza/actualiza esa fila (mismo `id`) en vez de crear otra; la UI deshabilita el botón mientras haya una propuesta activa. El run queda `proposed` si gate verde o `failed` si el gate rechaza.
  - `POST /api/security/patch-runs/[id]/apply` → `200 { patchRun, scan, findings, verification }`; `409` gate falla o run no está `proposed`; `422` verificación de seguridad/flujo falla y el run queda `reverted`.
  - `POST /api/security/patch-runs/[id]/rollback` → `200 { patchRun, finding }`; `409` si el run no está `applied`; restaura bytes.

## 5. Diseño

- **D1 · Solo proyectos de carpeta, y siempre loopback.** Toda ruta de seguridad
  consulta `project.mode` y devuelve 400 para `url`; la UI no muestra la pestaña.
  `validateLoopbackUrl` acepta únicamente host `127.0.0.1`, `localhost` o `::1`
  (`[::1]`), protocolo `http:`/`https:`, sin credenciales; rechaza rangos
  privados (`10/8`, `172.16/12`, `192.168/16`), link-local/metadata
  (`169.254.169.254`), `file:`, `data:`, `javascript:` y cualquier host externo.
  *Descartado:* permitir URL mode solo en modo pasivo — el plan D1 lo excluye
  porque la auditoría activa no existe para URLs externas.
- **D2 · Guardrails antes de cada request, no solo al inicio.** La validación de
  `baseUrl` se repite en cada redirect (máximo 5) y `context.route("**/*")` en
  Playwright aborta todo request cuyo URL no sea loopback, registra
  `blockedRequests` y no sigue redirects externos. Hay lock por proyecto con
  `beginRepair`/`endRepair` para no pisar map/repair/otro escaneo. Límites por
  defecto: **120 requests**, **15 s** de pared, **5 s** por request, corte del
  módulo activo si hay **3 respuestas 5xx consecutivas** o tasa de 5xx > 50%
  con al menos 4 requests. *Descartado:* confiar solo en la validación inicial
  porque un redirect o un `<img src="http://externo">` se saltaría el guardrail.
- **D3 · Autorización explícita y trazable.** `POST .../scan` exige
  `authorized: true` (checkbox en UI); si falta, 400 y se registra un scan
  `rejected` con motivo. `Aplicar` y `Revertir` son acciones humanas explícitas
  por endpoint; el re-escaneo posterior a **Aplicar** usa el mismo motor con
  autorización derivada de esa acción explícita. *Descartado:* un flag global
  de entorno que autorice cualquier escaneo.
- **D4 · SAST versionado y enmascarado.** Reglas exactas del slice:
  - `SEC-01 · sast-secret` (severidad crítica, confianza alta): AWS access key
    `AKIA[0-9A-Z]{16}`; PEM private key `-----BEGIN ... PRIVATE KEY-----`;
    token GitHub `gh[pousr]_[A-Za-z0-9]{20,}` / `github_pat_[A-Za-z0-9_]{20,}`;
    Stripe `sk_(live|test)_[A-Za-z0-9]{12,}`; Groq `gsk_[A-Za-z0-9]{20,}`;
    OpenAI/Anthropic `sk-[A-Za-z0-9_-]{20,}`; Google API key
    `AIza[0-9A-Za-z_-]{35}`; asignación genérica
    `(api[_-]?key|secret|token|password|passwd|pwd)\s*[:=]\s*["']([^"']{8,})["']`
    excluyendo valores con `process.env`, `example`, `placeholder`, `changeme`,
    `your_`, `xxxx`, `dummy` o `$`.
  - `SEC-02 · sast-pattern` (alto/medio según regla, confianza alta):
    `eval(` (alto), `new Function(` (alto), `.innerHTML =` (alto),
    `dangerouslySetInnerHTML` (medio).
  - Se ignoran líneas de comentario (`//`, `*`, `{/*`), archivos `.env*`,
    `node_modules`, locks, binarios y `storage`. La evidencia guarda solo el
    valor enmascarado (`maskSecret`: primeros 4 caracteres + `…` + últimos 2,
    o `***` si es corto), nunca el valor completo; la UI y los prompts reciben
    solo la máscara. *Descartado:* regex genéricas de baja señal que ahogan el
    reporte o guardar el match completo para "evidencia".
- **D5 · Pasivo acotado a la respuesta local.** Un solo `fetch` GET a la
  `baseUrl` (con redirects manuales validados) revisa:
  - headers faltantes: `Content-Security-Policy`, `X-Content-Type-Options`
    (`nosniff`), `Referrer-Policy`, `X-Frame-Options` (o `frame-ancestors` en
    CSP), `Permissions-Policy`; severidad media/baja y confianza alta; HSTS/TLS
    queda fuera.
  - cookies (`Set-Cookie`): `HttpOnly` faltante (alto/medio), `SameSite`
    faltante o `None` sin `Secure` (medio), `Secure` faltante (bajo/medio).
  - CORS: `Access-Control-Allow-Origin: *` (medio) o wildcard combinado con
    credentials (alto).
  - mixed content: solo si la página final es `https:` y aparecen recursos
    `http://` en el HTML (medio); en local `http:` no se reporta.
  Cada hallazgo incluye `route: "/"`, headers observados relevantes y un
  resumen legible; si no hay archivo:línea resoluble queda sin él y la UI
  deshabilita **Proponer parche** con motivo. *Descartado:* inspeccionar rutas
  ilimitadas — un request mantiene el pasivo barato y determinista.
- **D6 · XSS reflejado benigno con confianza graduada.** Payload corpus fijo y
  versionado: `<qa-xss-probe-{nonce}>`, `"><qa-xss-probe-{nonce}>`,
  `'><qa-xss-probe-{nonce}>`, sin `<script>`, `on*`, `javascript:` ni URLs
  externas. Se prueban parámetros GET explícitos presentes en las rutas
  mapeadas (query de los flujos/rutas) y campos de formularios `method="get"`
  (nunca POST, nunca submit con clicks: se navega al action con query). Por
  cada candidato se hace una navegación GET dentro del budget. Confianza
  **alta** si `document.querySelector("qa-xss-probe-*")` encuentra el elemento
  inyectado (señal de DOM roto); **media** si el texto crudo de la respuesta
  contiene el payload sin escapar pero no se materializa como elemento. Evidencia:
  método/URL/query (payload benigno visible), status, fragmento de DOM/HTML,
  captura PNG opcional en `storage/qa-screens/security/<projectId>/` y
  `archivo:línea` best-effort buscando el parámetro/ruta en archivos indexados.
  Nunca se reenvía a otro host y los redirects fuera de loopback se bloquean.
  *Descartado:* payloads con script/eventos o fuzzing de diccionarios.
- **D7 · Persistencia y dedupe por clave medida.** Tablas exactas:
  - `security_scans(id, project_id→projects cascade, status, modules jsonb,
    requests_used int, duration_ms int, summary jsonb, created_at)`;
    `status ∈ completed|partial|failed|rejected`.
  - `security_findings(id, project_id→projects cascade, scan_id→security_scans
    set null, code, kind, severity, confidence, title, rationale, remediation,
    file_path, line, route, finding_key, evidence jsonb, status
    pending|dismissed|resolved|patched, created_at, updated_at)` con índice
    único `(project_id, finding_key)`.
  - `security_patch_runs(id, finding_id→security_findings cascade, project_id→
    projects cascade, status proposed|applied|failed|reverted, provider, model,
    gate jsonb, patches jsonb, diff text, tokens jsonb, summary text,
    created_at, updated_at)`.
  Claves estables: `sast:<rule>:<filePath>:<hash-de-línea-normalizada>`
  (la línea normalizada enmascara secretos; no incluye el número de línea para
  que un parche que inserta líneas no parezca un hallazgo nuevo),
  `passive:<control>:<detalle>`, `xss:<method>:<route>:<param>`. En re-escaneo:
  clave nueva → insert `pending`; existente `pending` → actualiza evidencia/
  metadatos sin cambiar estado; existente `dismissed`/`resolved`/`patched` →
  no resucita ni duplica; `pending` ausente en un módulo que completó →
  `resolved`. Nunca se borran scans ni patch runs. *Descartado:* dedicar una
  tabla por tipo de hallazgo o borrar y reinsertar el lote (perdía descartados
  e historial).
- **D8 · Proponer parche aislado y determinista primero.** **Proponer** exige
  `file_path + line` y archivo indexado; si falta, `409` con motivo y la UI
  deshabilita el botón. Además es idempotente por hallazgo: si ya hay un run
  `proposed` activo se reutiliza esa fila (actualizándola) en vez de insertar
  otra; la UI deshabilita **Proponer parche** mientras exista uno activo. El patch se genera con fallback local determinista:
  secretos → reemplaza el literal por `process.env.<NOMBRE>` recordando rotar la
  clave; `.innerHTML =` → `.textContent =`; interpolaciones HTML simples → escape
  con `escapeHtml`/atributo; `eval`/`new Function`/JSX peligroso si no hay una
  transformación segura local intenta Groq solo con evidencia enmascarada (sin
  secretos) y, si no hay clave o el parche falla, queda `failed` con motivo. Se
  crea/reutiliza el worktree del proyecto, se siembra el archivo con el
  contenido actual, se escribe el candidato en el sandbox y se corre `tsc` del
  proyecto auditado (baseline + después). Se devuelve diff y gate; nunca se
  escribe la carpeta real. Si el sandbox no es worktree, el compilador falta o
  el gate agrega errores → run `failed`, sin tocar la carpeta real. *Descartado:*
  aplicar parches directo en disco o mandar el archivo completo a un proveedor
  cuando el hallazgo es un secreto.
- **D9 · Aplicar con gate, verificación y rollback.** **Aplicar** solo acepta un
  run `proposed` (409 si otro estado), con lock por proyecto y confirmación
  humana implícita en la acción. Verifica que el contenido actual coincida con
  `beforeContent`; promueve con `promotePatch` (compila antes/después y restaura
  si agrega errores). Luego re-escanea con los módulos del scan original
  (autorización derivada de la acción explícita), persiste el nuevo scan y exige:
  (1) el `finding_key` objetivo ya no aparece; (2) no hay claves nuevas con
  severidad `critico` o `alto` respecto de los hallazgos existentes. Además,
  para archivos que pertenecen a `involvedFiles` de flujos mapeados, re-ejecuta
  esos flujos con `reverifyFileFlows` (best-effort, mismo motor que Mejoras); si
  un flujo empeora de estado, revierte. Si el gate o la verificación fallan,
  restaura `beforeContent` en disco y DB, marca run `reverted` (o `failed` si el
  gate rechazó) y reporta el motivo; el hallazgo no queda `patched`. Si todo
  pasa, run `applied`, hallazgo `patched` y se guarda resumen/verificación.
  **Revertir** restaura `beforeContent`, actualiza DB y devuelve el hallazgo a
  `pending`. *Descartado:* dejar un parche propuesto escribiendo en la carpeta
  real "porque compiló en el sandbox" — el worktree sale de `HEAD` y puede no
  incluir cambios locales; la compilación real tiene la última palabra.
- **D10 · UI fiel al mockup, honesta con estados.** La pestaña **Seguridad** se
  agrega al nav principal y mobile solo si `project.mode === "folder"`, con
  badge de hallazgos pendientes. Sigue el mockup: ribbon de métricas
  (hallazgos por severidad, requests usados/límite, alcance loopback), banner
  de autorización con checkbox "Confirmo que soy dueño de este entorno local",
  scope con módulos incluidos y excluidos visibles/deshabilitados, **Escanear
  ahora (0 tok)**, filtros por severidad, tarjetas con chip de severidad/
  confianza/módulo/código/ruta, `archivo:línea`, evidencia desplegable (request,
  respuesta/DOM, captura), remediación, **Descartar/Restaurar** y **Proponer
  parche** (deshabilitado con motivo si falta archivo:línea o hay otro run/lock),
  sección de patch runs con diff, gate, tokens y **Aplicar parche/Revertir**.
  Estados vacíos explícitos: sin escaneo ("todavía no escaneaste"), sin
  hallazgos ("el último escaneo no encontró hallazgos en los módulos
  ejecutados"). No se muestra nada de seguridad en modo URL. Sin overflow
  horizontal en 375x812.

## 6. Plan de verificación

- **Qué ejecuta `fx-test`:**
  - `tests/security-scope.test.ts`: loopback acepta `127.0.0.1`, `localhost`,
    `[::1]`; rechaza dominios externos, IPs privadas, metadata
    `169.254.169.254`, `file:`, `data:`, credenciales en URL; redirects
    relativos/absolutos validan destino; budget consume requests/tiempo y corta
    por 5xx; `authorized !== true` falla; `mode=url` falla el guard de proyecto.
  - `tests/security-sast.test.ts`: detecta secreto hardcodeado (AWS, Stripe,
    genérico) y `eval`/`innerHTML`, da archivo:línea, enmascara el valor (el
    texto completo nunca aparece en el resultado), ignora comentarios,
    `.env*`, `node_modules` y no reporta nada sobre el fixture sano.
  - `tests/security-passive.test.ts`: fixture HTTP local vulnerable (headers/
    cookie/CORS faltantes) reporta los hallazgos con evidencia; fixture sano no
    reporta; redirect externo se bloquea; mixed content se detecta solo en
    HTTPS simulado; timeout/límites se respetan.
  - `tests/security-xss.test.ts` (o integración con fixture HTTP real): contra
    `tests/fixtures/security-vulnerable` detecta XSS reflejado en
    `GET /search?q=` o formulario GET con confianza alta y evidencia; contra
    `security-healthy` no reporta; payload sin `<script>`/eventos/external;
    el route handler aborta un request a `http://example.com` y lo registra;
    no se envía POST; respeta límites; sin navegador degrada con motivo.
  - `tests/security-dedupe.test.ts`: mismas claves no duplican, descartados no
    resucitan, pendientes ausentes de módulo completo pasan a `resolved`,
    historial de scans/runs no se borra (funciones puras).
  - `tests/security-patch.test.ts`: **Proponer** para secreto genera parche
    `process.env.*`, corre gate en sandbox falso/real y no toca carpeta real;
    gate fallido → `failed` y carpeta real intacta; **Aplicar** promueve y
    re-escanea hallazgo desaparecido; parche que no resuelve o agrega crítico/
    alto revierte y no queda aplicado; rollback restaura bytes; secreto nunca
    aparece en prompt/evidencia/patch run (test con proveedor stub).
  - Guards de API: `mode=url` devuelve 400 en todos los endpoints de seguridad;
    `authorized` faltante o `baseUrl` no-loopback devuelve 400; lock responde
    409 (test de handlers o funciones de guard).
  - `tests/security-fixtures.test.ts`: el servidor local sirve vulnerable/sano
    y tiene el secreto/header/XSS esperados por los tests.
  - Suite completa `npm run test`, `npm run lint`, `npm run typecheck`,
    `npm run build`, `python scripts/ci_checks.py`.
  - Verificación funcional real: levantar entorno local con DB, `drizzle-kit
    push --force`, app en `:3110` (o `qa-env.ps1`), crear proyecto de carpeta
    con fixture vulnerable git + su server local, correr **Escanear ahora**,
    **Proponer parche**, **Aplicar**, verificar hallazgo `patched`/re-scan
    limpio/rollback y capturas Playwright en desktop 1280x720 y mobile 375x812.
- **Qué revisa `my-review`:** separación de capas (scope puro sin `@/`,
  scanners puros, persistencia solo en rutas/store), que el LLM nunca reciba
  secretos ni genere payloads, que el guard loopback se aplique en redirects y
  `context.route`, que **Proponer** no escriba en `rootPath`, que **Aplicar**
  verifique lock/gate/regresión y revierta en todos los caminos de error, que
  no haya duplicados/resurrecciones y que la UI no rompa mobile ni el modo URL.
  **Auditoría rol 3 (`my-review-security`)** obligatoria por tocar rutas,
  inputs, filesystem, redirects y seguridad: revisar SSRF/loopback, path escape
  en patches, exposición de secretos en DB/logs/UI, autorización y
  `scripts`/pipeline.

## 7. Criterio de aceptación

En un proyecto local `mode=folder`, la pestaña Seguridad aparece solo ahí,
Escanear ahora detecta hallazgos reales (secreto hardcodeado, header/cookie
faltante y XSS reflejado en el fixture vulnerable) sin tocar URLs externas,
re-escanear no duplica filas ni resucita descartados, y Proponer parche +
Aplicar deja el hallazgo resuelto con gate `tsc` verde, re-escaneo limpio y
rollback disponible; el proyecto URL no muestra la pestaña y sus endpoints
devuelven 400.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado **[GENERAL]**: la identidad de un hallazgo SAST no puede
  incluir el número de línea: un parche que inserta líneas (por ejemplo, un
  helper de escape) mueve los hallazgos siguientes y los convierte en
  "críticos/altos nuevos" falsos, haciendo que **Aplicar** revierta un parche
  válido. Se normaliza la línea con secretos enmascarados y se hashea; un
  desplazamiento de líneas conserva la clave. Qué sección cambia: §5 D7
  (`sast:<rule>:<filePath>:<hash-de-línea-normalizada>`). Test anti-regresión:
  `tests/security-sast.test.ts` ("finding identity survives a line shift").
- Fix aplicado **[LOCAL]**: el parche de secreto debe reemplazar el literal
  entre comillas completo, no solo el token interior; si no, dejaba
  `"process.env.KEY"` como string inerte y el secreto seguía en disco sin
  usarse la variable de entorno. Qué sección cambia: §5 D8. Test
  anti-regresión: `tests/security-patch.test.ts` (assert
  `export const STRIPE_KEY = process.env.STRIPE_KEY;`).
- Fix aplicado **[GENERAL]**: validar el host *resuelto* y no solo el literal;
  una entrada de hosts para `localhost` podía resolver fuera de loopback y
  convertir el escáner en SSRF. `checkLoopbackResolution` consulta DNS antes
  de escanear (literal `127.0.0.1`/`::1` no requiere DNS) y se repite en cada
  redirect pasivo, candidato XSS, request interceptado por Playwright y
  WebSocket (`routeWebSocket`). Qué sección cambia: §5 D2. Test anti-regresión:
  `tests/security-scope.test.ts` ("resolved host validation blocks a localhost
  hijacked outside loopback", "WebSocket subresources are validated...").
- Fix aplicado **[LOCAL]**: toda falla posterior a la promoción en **Aplicar**
  (actualización de índice, re-escaneo, verificación de flujos, persistencia)
  revierte el archivo, el hallazgo y el run; un error no puede dejar bytes
  parcheados con el run todavía `proposed`. Qué sección cambia: §5 D9. Test
  anti-regresión: verificación funcional real de **Aplicar** de un parche XSS
  que no resuelve el fixture (`422`, archivo restaurado).
- Fix aplicado **[GENERAL]**: el archivo real en disco es la verdad en
  **Proponer/Aplicar/Revertir**: se lee con `readProjectFile` y se compara
  normalizado contra `beforeContent`/`afterContent` antes de escribir; si el
  humano editó el archivo después del mapeo o del apply, la operación responde
  409 en vez de pisar cambios. Qué sección cambia: §5 D9. Test anti-regresión:
  verificación funcional + revisión de `service.ts`; pendiente test de
  integración con DB.
- Fix aplicado **[GENERAL]**: un PEM privado es un bloque multilínea; enmascararlo
  solo por el header (o por mitades, al recortar `searchBlock`/prompt antes de
  redactar) dejaba el cuerpo base64 en disco, en el diff o en el prompt y
  oculto al siguiente SAST. Se redacta el bloque completo por líneas con estado
  `BEGIN`→`END` (o hasta EOF) **antes** de recortar contexto/diff/prompt, y
  **Proponer** rechaza el parche local para PEM en vez de tocar solo el header.
  Qué sección cambia: §5 D4/D8. Test anti-regresión: `tests/security-sast.test.ts`
  (PEM completo) y `tests/security-patch.test.ts` (PEM parcial en searchBlock y
  prompt Groq).
- Fix aplicado **[LOCAL]**: las mutaciones de seguridad rechazan requests
  cross-site (`Origin` distinto o `Sec-Fetch-Site: cross-site`) con 403, y un
  array `modules` inválido o vacío se rechaza como `rejected`; no cae al
  default de todos los módulos. Qué sección cambia: §4/§5 D3. Test
  anti-regresión: `tests/security-scope.test.ts` (cross-site y módulos vacíos).
- Fix aplicado **[LOCAL]**: apretar **Proponer parche** dos veces creaba dos
  runs `proposed` para el mismo hallazgo. El endpoint es idempotente por
  hallazgo: reutiliza/actualiza el run `proposed` existente (mismo id) y la UI
  deshabilita el botón mientras haya una propuesta activa. Qué sección cambia:
  §4/§5 D8. Test anti-regresión: `tests/security-dedupe.test.ts`
  (`findActiveProposedRun`) + verificación real en `:3300` de doble
  proposición con un solo run.

- **L5 (verificación en test y publicación, 2026-12-20):** la verificación
  funcional se repitió en el entorno de test obligatorio (`qa-test.ps1`,
  `:3300`, `app_db_test` en `:5433`, `verify/seguridad-local@ef99ed4`) y luego
  se sumó `security_knowledge` (spec propio) + propuesta idempotente; 395 tests
  (394 pass / 1 skip), typecheck/lint/build/ci_checks verdes. PR #30 mergeado en
  `main` (`dcf8bd4`); `docs/CHANGELOG.md` y replan registrados, lecciones
  generales promovidas a `.ai/context.md`. Próximos slices: resolver
  headers/cookies pasivos a `archivo:línea`; actualización OSV/Semgrep/ZAP.

## 9. Log del cambio

- **L1 (humano, 2026-12-19):** "lo que si se puede hacer localmente (proyectos
  locales) es algo de esto" y confirmación de que **Proponer parche** y el probe
  DAST de XSS reflejado entran en el primer slice.
- **L2 (humano, 2026-12-19):** implementar el plan en sesión limpia: primero
  spec + FICHA, luego T1–T6, sin tocar `main` ni publicar PR sin OK.
- **L3 (decisiones del spec):** cerradas las 3 preguntas abiertas del plan:
  nombres/columnas/endpoints en §4 y §5 D7; patrones SAST en §5 D4; **Aplicar**
  re-ejecuta flujos mapeados del archivo con `reverifyFileFlows` además del
  re-escaneo de seguridad (§5 D9).
- **L4 (implementación y medición, 2026-12-19):** T1–T6 implementadas en
  `develop`. `npm run test`: 390 tests, 389 pass / 1 skip; `npm run typecheck`,
  `npm run lint` (0 errores; 6 warnings preexistentes de `<img>`) y
  `npm run build` en verde. Prueba real en `:3110` con proyecto vulnerable
  (12 hallazgos, 4 requests, 3 requests externos bloqueados) y sano (0
  hallazgos): re-escaneo con `created=0`, descarte que no resucita, **Proponer**
  con diff enmascarado y carpeta real intacta, **Aplicar** con gate `tsc` ok y
  hallazgo `patched`, **Revertir** con bytes restaurados; un parche XSS que no
  resolvió el fixture devolvió `422` y revirtió; proyecto URL 118 devolvió 400
  y ocultó la pestaña; verificación Playwright desktop 1280x720 y mobile
  375x812 (scrollWidth 375 = viewport) con capturas en
  `storage/qa-screens/security-ui-*.png`. Endurecimientos pedidos por la
  auditoría rol 3 (que dictaminó APRUEBA): comparación contra disco real,
  DNS resuelto en redirects/subrecurso/WebSocket, rechazo cross-site, PEM
  parcial fuera de diffs/prompts y rollback de fallas post-promoción. Queda
  una observación menor no bloqueante: envolver persistencia + estado final
  del apply en una transacción DB para deshacer también el merge de hallazgos
  si fallara el último update.
