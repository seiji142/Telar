---
titulo: Resolver hallazgos pasivos de headers/cookies a archivo:línea y proponer parche
estado: implementado
entradas:
  - Seguridad local primer slice implementado y mergeado (PR #30)
  - Hallazgos pasivos `header:*` y `cookie:*` con evidencia request/response
  - Archivos indexados del proyecto (`project_files`)
salidas:
  - Resolución best-effort y única de archivo:línea para headers faltantes y flags de cookie
  - Parche determinista local para headers/cookies que pasan por worktree + `tsc` + aplicar/revertir
  - UI con "Proponer parche" habilitado solo cuando la edición es segura y resoluble
  - Fixture dinámico y tests para resolución, ambigüedad, parche y re-escaneo
dependencias:
  - src/lib/security/passive-source.ts (nuevo)
  - src/lib/security/scan-passive.ts (evidencia estructurada de header/cookie)
  - src/lib/security/scan.ts (adjuntar resolución a drafts pasivos)
  - src/lib/security/patch.ts (delegar kind=passive)
  - tests/fixtures/security-passive-app/security-config.js, tests/fixtures/security-passive-server.mjs, tests/security-passive-source.test.ts
tablas_impactadas: []
criterio_aceptacion: En el entorno de test (`:3300`), sobre un proyecto con `security-config.js` indexado, los hallazgos pasivos de headers y cookies muestran archivo:línea resoluble; Proponer parche genera un diff que agrega el header o el flag de cookie; Aplicar modifica el archivo real, el servidor local lo sirve en el siguiente request y el re-escaneo marca el hallazgo como resuelto; Revertir restaura el archivo anterior y el header/flag vuelve a faltar; con configuración ambigua o no soportada, Proponer parche sigue deshabilitado con motivo.
---

# Resolver hallazgos pasivos a archivo:línea y proponer parche

## FICHA SDD

| Campo | Valor |
|---|---|
| Modo | SDD (pipeline de seguridad/parche, contrato de hallazgos) |
| Alcance | Headers faltantes (`CSP`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`) y flags de cookie (`HttpOnly`, `SameSite`, `Secure`, `SameSite=None sin Secure`) |
| Resolución | Solo si el patrón de edición es seguro y hay un único archivo candidato |
| Patrones soportados | Objeto de headers (`securityHeaders`/`headers`), `res.setHeader`/`response.headers.set`, `res.writeHead`, literal `Set-Cookie`/cookie con nombre |
| Fuera de alcance | CORS wildcard, mixed content, middleware Next complejo, options objects anidados; siguen sin auto-parche honesto |
| Modelo IA | No participa; parche determinista local, 0 tokens |
| Guardrails | Mismo worktree + `tsc`, aplicar contra disco real, re-escaneo y rollback ya existentes |

## 1. Problema

El escáner detecta headers faltantes y flags de cookie en la respuesta HTTP, pero
no sabía en qué archivo del proyecto se configuraban: la UI mostraba “Sin
archivo:línea resoluble” y deshabilitaba **Proponer parche**. El humano tenía la
falla y la evidencia, pero la remediación quedaba manual. Se necesita resolver
el origen de forma conservadora y habilitar el mismo flujo verificado de parche
para los patrones comunes, sin adivinar ni romper proyectos.

### Fallas conocidas

- `scan-passive.ts` no incluye nombre de header/cookie ni atributo en la
  evidencia estructurada.
- No existe resolvedor de fuente para hallazgos pasivos; CORS y mixed content
  seguirán sin parche automático en este slice.

## 2. Alcance

- **Incluye:**
  - Evidencia pasiva estructurada: `headerName` para headers; `cookieName` y
    `attribute` (`httponly|samesite|secure|samesite-none`) para cookies.
  - Resolvedor best-effort que prueba el mismo transformador determinista sobre
    cada archivo indexado elegible; si exactamente un archivo admite edición
    segura devuelve `archivo:línea` y patrón; si hay dos o más candidatos, no
    resuelve (ambiguo); si ninguno, no resuelve.
  - Patrones de edición determinista:
    1. Objeto literal nombrado `*headers*` (`securityHeaders`, `headers`,
       `responseHeaders`): insertar la propiedad faltante antes del cierre.
    2. Llamadas `receiver.setHeader("...", ...)` / `receiver.headers.set(...)`:
       insertar una llamada nueva después de la primera existente.
    3. `receiver.writeHead(...)` sin setHeader: insertar `setHeader` antes.
    4. Literal de cookie (`Set-Cookie`/`*cookie*` con `${name}=...`): agregar
       los atributos faltantes dentro del literal (`; HttpOnly`, `; SameSite=Lax`,
       `; Secure`).
  - Adjuntar `filePath`/`line` a los drafts pasivos en `runSecurityScan` (mismo
    camino que SAST/XSS) y persistir la evidencia.
  - `buildLocalSecurityPatch` delega `kind === "passive"` al transformador;
    `generateSecurityPatch`/pipeline no envían estos hallazgos al LLM.
  - Fixture `security-passive-app/security-config.js` + servidor local dinámico
    que recarga la config por request para que Aplicar cambie la respuesta real.
  - Tests unitarios/integración y verificación real en test `:3300`.
- **Excluye (explícito):**
  - CORS wildcard y mixed content (sin parche automático; se mantiene el aviso).
  - Middleware Next.js con lógica compleja/headers dinámicos, frameworks con
    options objects anidados o proxies externos; si el patrón no es seguro no se
    resuelve.
  - Ediciones de más de un archivo o de un archivo no indexado.

## 3. Módulos / piezas

- `src/lib/security/passive-source.ts` (nuevo): valores estándar de headers,
  `buildPassiveSourceEdit` (transformación determinista y línea), catálogo de
  valores y `resolvePassiveSource(finding, files)` con detección de ambigüedad.
- `src/lib/security/scan-passive.ts`: agrega `headerName`/`cookieName`/`attribute`
  a `evidence`.
- `src/lib/security/scan.ts`: tras el módulo pasivo, adjunta resolución a cada
  draft (`filePath`, `line`, `evidence.filePath/line/sourcePattern`).
- `src/lib/security/patch.ts`: `buildLocalSecurityPatch` delega `kind=passive`.
- `tests/fixtures/security-passive-app/security-config.js` y
  `tests/fixtures/security-passive-server.mjs`: fixture y servidor dinámico
  (lee y evalúa la config en cada request; `security-config.js` para que el
  project-scanner lo indexe).
- `tests/security-passive-source.test.ts`: resolución, ambigüedad, headers,
  cookies, `setHeader`, exclusión de tests/env y parche local.

## 4. Stack y dependencias

PostgreSQL/Drizzle no cambia esquema; reutiliza `security_findings.file_path/line`
y el pipeline `patch.ts`/`patch-pipeline.ts`. El fixture usa `node:http` y
`import()` con cache-busting para releer la config en cada request; sin
dependencias nuevas.

## 5. Diseño

- **D1 · Conservador: resolver solo si se puede parchear.** El resolvedor usa el
  mismo transformador que el generador de parche; si un archivo no produce una
  edición sólida no cuenta como candidato. Cero candidatos o más de uno ⇒ sin
  `archivo:línea` y botón deshabilitado con motivo. *Descartado:* heurística por
  nombre de archivo (`middleware.ts`) que marque líneas aunque el patcher no sepa
  editar.
- **D2 · Evidencia estructurada.** El nombre de header/cookie y el atributo se
  guardan en la evidencia del hallazgo para que la resolución no dependa de
  parsear títulos en español. *Descartado:* regex sobre `title`.
- **D3 · Insertar en el primer punto seguro.** Objetos de headers: propiedad antes
  del cierre del objeto; `setHeader`: llamada nueva después de una existente;
  `writeHead`: `setHeader` antes; cookie: flags dentro del literal. Se mantiene
  el EOL/sintaxis del archivo y se pasa por `tsc`/gate existente.
- **D4 · CORS/mixed content fuera.** No hay una transformación genérica segura
  para wildcard CORS ni reemplazo de URLs; se dejan sin resolución automática.
  *Descartado:* cambiar `Access-Control-Allow-Origin` a ciegas.
- **D5 · Fixture dinámico real.** El servidor del fixture importa la config con
  cache-busting en cada request: aplicar el parche cambia la respuesta HTTP y el
  re-escaneo prueba de verdad la desaparición del hallazgo.

## 6. Plan de verificación

- `fx-test`: `tests/security-passive-source.test.ts` con:
  - header faltante en objeto `securityHeaders` → resuelve archivo/línea y
    agrega `"Content-Security-Policy"`; aplicar el segundo/tercer header conserva
    los anteriores.
  - cookie sin `HttpOnly`/`SameSite`/`Secure` → resuelve literal y agrega solo
    los flags faltantes (idempotente si ya está).
  - `res.setHeader` y `writeHead` → insertan sin romper sintaxis.
  - dos archivos candidatos → no resuelve; archivo sin patrón → no resuelve;
    `.env`/`tests`/`node_modules` ignorados.
  - `runSecurityScan` con servidor fixture local (módulos `passive`) adjunta
    `filePath`/`line` a headers/cookies; CORS queda sin archivo:línea.
  - `buildLocalSecurityPatch` para un draft pasivo devuelve diff sin tokens.
  - Suite completa + lint + typecheck + build + ci_checks.
- Verificación real en **entorno de test** (`qa-test.ps1`, `:3300`,
  `app_db_test`): proyecto con copia git + `tsconfig` + TypeScript del fixture
  pasivo; escanear, ver 8/9 hallazgos con archivo:línea (CORS sin resolver),
  Proponer/Aplicar CSP y `HttpOnly`, comprobar `curl` que la respuesta cambia y
  el re-escaneo resuelve el hallazgo sin nuevos críticos/altos; Revertir y ver
  que el header/flag vuelve a faltar. UI desktop/mobile.
- `my-review` / `my-review-security`: que no haya paths que escapen, que solo se
  edite un archivo único y con patrón reconocido, que el parche no toque secretos
  ni envíe al modelo, que CORS/mixed sigan deshabilitados honestamente.

## 7. Criterio de aceptación

En el entorno de test, el proyecto pasivo indexado muestra archivo:línea en los
hallazgos de headers/cookies contemplados; **Proponer parche** genera el diff,
**Aplicar** cambia la respuesta real (verificado con request) y deja el hallazgo
resuelto en el re-escaneo; **Revertir** restaura el comportamiento anterior; si
hay ambigüedad o un patrón no soportado, el botón permanece deshabilitado con su
motivo.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado **[LOCAL]**: el project-scanner no indexa `.mjs`
  (`SOURCE_EXTENSIONS` no lo incluye): el fixture pasivo usa
  `security-config.js` (CJS) para que el archivo realmente entre a
  `project_files`; además el servidor dinámico lee y evalúa el archivo con
  `vm.runInNewContext` en cada request porque el import ESM con query no
  invalida el caché de CJS. Qué sección cambia: §3/§5 D5. Test anti-regresión:
  `tests/security-passive-source.test.ts` + verificación real de aplicar/revertir
  con request HTTP vivo.
- Fix aplicado **[GENERAL]**: para que un parche de configuración se pueda
  verificar contra una app local, la respuesta tiene que releer la configuración
  en cada request; si el servidor cachea el módulo, el re-escaneo ve la versión
  vieja y revierte un parche correcto. Qué sección cambia: §6. Test
  anti-regresión: flujo real `PASSIVE_FLOW_OK` en `:3300`.
- Fix aplicado **[LOCAL]**: **Revertir** restauraba bytes y target finding pero
  no re-escaneaba: un hallazgo colateral resuelto por el parche (p. ej.
  `X-Frame-Options` cubierto por `frame-ancestors` de CSP) quedaba `resolved`
  para siempre y el badge bajaba a 8 en vez de 9. Rollback ahora re-escanea con
  los módulos del último scan, persiste el estado restaurado y reabre a
  `pending` los hallazgos medidos de nuevo que estaban `resolved`/`patched`.
  Qué sección cambia: §5 D4/§6. Test anti-regresión:
  `tests/security-dedupe.test.ts` (`reopenedFindingKeys`) + flujo real en `:3300`.
- Fix aplicado **[LOCAL]**: el CSP por defecto del parche incluía
  `frame-ancestors 'none'`, lo que además resolvía en silencio el hallazgo
  separado `X-Frame-Options` (9 → 7 pendientes al aplicar un solo parche). El
  parche CSP ahora emite `default-src 'self'`; el escáner sigue aceptando
  `frame-ancestors` si el proyecto lo trae en su propio CSP, pero aplicar CSP no
  oculta el hallazgo de X-Frame-Options: 9 → 8 pendientes → 9 al revertir.
  Qué sección cambia: §5 D3/D4. Test anti-regresión:
  `tests/security-passive-source.test.ts` (CSP sin `frame-ancestors` y XFO
  sigue parcheable) + flujo real `:3300`.

## 9. Log del cambio

- **L1 (humano, 2026-12-23):** eligió continuar con cualquiera de los dos slices
  anotados; se toma el de resolver headers/cookies pasivos a `archivo:línea` para
  habilitar **Proponer parche** (el otro queda pendiente).
- **L2 (implementación y medición, 2026-12-23):** `passive-source.ts` resuelve
  con transformador determinista; proyecto 14 en test `:3300` con
  `security-config.js` indexado dio 9 hallazgos pasivos, 8 con archivo:línea
  (`security-config.js:1` en headers, literal de cookie), CORS sin resolver;
  Proponer/Aplicar CSP y `HttpOnly` cambió la respuesta real (`curl`/fetch vivo
  mostró el header y el flag), re-escaneo resolvió ambos sin nuevos
  críticos/altos y ambos rollbacks restauraron el archivo original; UI desktop y
  mobile sin overflow con Proponer habilitado en CSP y deshabilitado en CORS;
  suite 401 tests (400 pass / 1 skip), typecheck/lint/build/ci_checks verdes.
- **L3 (publicación 2026-12-24):** tras los fixes de contadores (CSP sin
  `frame-ancestors`: 9→8→9), lista activa con “Ver cerrados” y reapertura en
  rollback, PR #31 mergeado en `main` (`2582055`); 402 tests (401 pass / 1 skip),
  CI en verde (ajuste de presupuesto solo en test XSS para runner lento).
