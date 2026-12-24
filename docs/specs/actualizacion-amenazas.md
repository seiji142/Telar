---
titulo: Actualización de detección de amenazas con adaptadores locales de versión fijada
estado: borrador  # borrador | aprobado | implementado
entradas:
  - Plan `odd/tasks/actualizacion-amenazas.md` (decisión humana 2026-12-24)
  - Estrategia acordada el 2026-12-19 (memoria `security/detection-update-strategy`): reglas/payloads propios versionados con fixtures + adaptadores locales a motores mantenidos
  - Slice actual de Seguridad local (`src/lib/security/*`, `SecurityView.tsx`, `security_scans/findings/patch_runs`)
  - Entorno de test con catálogo versionado de targets (`scripts/qa-test.ps1`, `:3300`, `app_db_test` en `:5433`)
  - Motores locales candidatos: OSV-Scanner, `npm audit`, Semgrep, gitleaks y ZAP baseline (no instalados en esta máquina al especificar)
salidas:
  - Catálogo de motores versionado y runner común sin shell, con verificación de versión exacta y estado honesto por motor
  - Adaptadores de entrada JSON para OSV-Scanner, `npm audit`, Semgrep, gitleaks y ZAP baseline normalizados a `SecurityFindingDraft`
  - Módulos opt-in `deps` y `engines` integrados a `guardSecurityScan`, `runSecurityScan`, dedupe y summary sin migrar tablas
  - UI con módulos nuevos, estado por motor visible, textos de alcance actualizados y Proponer parche deshabilitado con motivo para hallazgos de motores/dependencias
  - Fixtures JSON por motor, tests unitarios/integración y verificación real en el entorno de test con targets del catálogo
dependencias:
  - src/lib/security/engine-catalog.ts (nuevo)
  - src/lib/security/engine-runner.ts (nuevo)
  - src/lib/security/engines/{adapters,osv,npm-audit,semgrep,gitleaks,zap}.ts (nuevos)
  - resources/security/semgrep-rules.yml (nuevo, reglas locales versionadas)
  - src/db/schema.ts (tipos de módulo/evidencia/summary; sin migración)
  - src/lib/security/{scope,scan,dedupe,service,patch}.ts
  - src/app/api/projects/[id]/security/scan/route.ts
  - src/components/SecurityView.tsx
  - tests/security-engines.test.ts, tests/security-engine-adapters.test.ts (nuevos) y fixtures tests/fixtures/engines/*
tablas_impactadas: []
criterio_aceptacion: Con el módulo `engines` pedido explícitamente, los motores Semgrep, gitleaks y ZAP baseline solo corren si su binario local coincide con la versión exacta fijada y nunca se autoactualizan; sus hallazgos normalizados aparecen con archivo:línea/ruta, evidencia redactada y estado por motor, sin habilitar parche automático. Con `deps`, OSV-Scanner o `npm audit` reportan vulnerabilidades del lockfile con clave estable sin duplicar en re-escaneos. Motores ausentes o con versión distinta quedan como `unavailable`/`version-mismatch` explícitos en la UI; el default `sast/passive/xss` y los flujos existentes de escanear/proponer/aplicar/revertir siguen intactos, verificado en el entorno de test `:3300`.
---

# Actualización de detección de amenazas con adaptadores locales de versión fijada

## FICHA SDD

| Campo | Valor |
|---|---|
| Modo | SDD (seguridad, ejecución de procesos locales, filesystem, red acotada de dependencias, contratos de API y UI) |
| Rama | `develop` (sin tocar `main` ni publicar PR sin OK humano) |
| Motores | `osv-scanner` (preferido) y `npm audit` (fallback) para dependencias; `semgrep`, `gitleaks` y `zap-baseline` para motores locales |
| Versión | Exacta y declarada en `engine-catalog.ts`; se verifica con `--version` antes de ejecutar; sin descargas ni auto-update en runtime |
| Módulos | Existentes `sast`, `passive`, `xss` (default sin cambios); nuevos `deps` y `engines` opt-in explícitos |
| Red | `deps` únicamente consulta metadatos del lockfile a registry npm configurado / API OSV; `engines` solo local y ZAP solo contra `baseUrl` loopback validada |
| Ejecución | `spawn` directo (`shell: false`), args en array, cwd raíz auditada, timeout, cap de salida y entorno mínimo sin secretos |
| Persistencia | Sin migración: `security_scans.summary` JSONB gana `engines`; evidencia JSONB gana procedencia (`engine`, `engineVersion`, paquete/advisory/plugin); `findingKey` estable |
| Parcheo | Sin parche automático para hallazgos `deps`/`engine` en este slice; botón deshabilitado con motivo visible |
| Reglas propias | Catálogo actual (`sast-rules.ts`, `payloads.ts`, `knowledge.ts`) sigue versionado y con fixtures vulnerable/sano; Semgrep usa `resources/security/semgrep-rules.yml` local |
| Verificación | Tests con runner inyectado y fixtures JSON por motor + suite completa + verificación real en entorno de test `:3300`/`app_db_test` con targets del catálogo + auditoría rol 3 |

## 1. Problema

Telar ya detecta SAST propio, pasivo HTTP y XSS reflejado, pero su detección
quedó encerrada en reglas escritas a mano en el repo. Las reglas de
dependencias, secretos y motores comunitarios cambian más rápido y obligan a
actualizaciones frecuentes; hacerlas depender de un SaaS o de binarios que se
autoactualizan rompe la reproducibilidad y la auditabilidad. Además el primer
slice dejó explícitamente fuera `npm audit`/OSV y motores externos.

La estrategia acordada el 2026-12-19 es mantener el catálogo propio versionado
con fixtures vulnerable/sano y sumar adaptadores locales a motores mantenidos
con versión fijada, parseando JSON/SARIF a los mismos hallazgos accionables y
respetando los guardrails de scope, límites y autorización existentes.

### Fallas conocidas

- `SECURITY_MODULES` solo contiene `sast`, `passive`, `xss`; no hay forma de
  pedir detección de dependencias ni de invocar motores locales.
- No existe catálogo de binarios externos ni validación de versión; no hay
  runner común con timeout, cap de salida ni entorno sin secretos.
- `SecurityScanSummary` no tiene estado por motor: un motor faltante no puede
  reportarse honestamente como no disponible en vez de silenciarse.
- `moduleOfKind` no reconoce hallazgos de motores/dependencias y la UI no
  muestra qué motores corrieron ni por qué se saltaron.
- Los textos de alcance de la UI todavía listan dependencias (`npm audit`/OSV)
  como excluidas.

## 2. Alcance

- **Incluye:**
  - Catálogo versionado `engine-catalog.ts` con descriptor por motor: `id`,
    `module` (`deps`/`engines`), `binary`, `envPath`, versión exacta `version`,
    `versionArgs`, `versionPattern`, `args` fijos, `timeoutMs`, `outputLimitBytes`
    y parser asociado.
  - Runner común `engine-runner.ts`: resuelve binario desde la variable de
    entorno (`QA_OSV_SCANNER_PATH`, `QA_NPM_PATH` o npm del Node actual,
    `QA_SEMGREP_PATH`, `QA_GITLEAKS_PATH`, `QA_ZAP_PATH`) o PATH; verifica que
    sea archivo; ejecuta versión y compara exacta; ejecuta el motor con
    `child_process.spawn` sin shell, argumentos en array, `cwd` raíz auditada,
    timeout con kill, cap de stdout/stderr y entorno mínimo sin variables de
    secretos.
  - Adaptadores de parseo y normalización para:
    - **OSV-Scanner** (lockfile `package-lock.json`): `results[].vulnerabilities[]`
      con `id`, `summary`, `severity`, `aliases`, `affected[].ranges`/`database_specific`.
    - **`npm audit`** (`--json --package-lock-only`, sin escribir archivos):
      `vulnerabilities` map (`name`, `severity`, `via`, `range`, `fixAvailable`).
    - **Semgrep** (`--json --metrics=off --config resources/security/semgrep-rules.yml`
      sobre la raíz auditada): `results[]` con `check_id`, `path`,
      `start.line`, `end.line`, `extra.message`, `extra.severity`.
    - **gitleaks** (directorio local, reporte JSON con `--redact`, sin historial
      git): entradas `RuleID`, `File`, `StartLine`, `EndLine`, `Secret`,
      `Match`, `Description`.
    - **ZAP baseline** (solo `baseUrl` loopback; reporte JSON `site[].alerts[]`):
      `pluginid`, `name`, `riskcode`/`riskdesc`, `desc`, `solution`,
      `instances[].uri/method/param/evidence`; se descartan URLs fuera de
      loopback.
  - Módulos nuevos `deps` y `engines` en `SECURITY_MODULES`:
    - `deps`: cadena `osv-scanner` (si resuelve y versión exacta) → fallback
      `npm audit`. Si no hay lockfile o ningún motor disponible, módulo
      `skipped` con motivo.
    - `engines`: corre en orden fijo Semgrep, gitleaks y ZAP baseline; cada uno
      informa `ok`, `skipped` o `failed`; ausencia/mismatch no rompe el resto.
  - `SecurityScanSummary.engines` con estado por motor
    (`status: ok|skipped|failed`, `version?`, `reason?`, `durationMs?`,
    `findings?`) y `skippedModules`/`moduleStatus` coherentes.
  - Claves estables y normalización de severidades/confianza; evidencia con
    procedencia y redacción de secretos; paths relativos validados dentro de
    `rootPath`.
  - Guardrails: default histórico `["sast","passive","xss"]`; `deps`/`engines`
    solo si se piden explícitamente; `guardSecurityScan` valida módulos y
    loopback; ZAP solo tras `checkLoopbackResolution`; sin auto-update.
  - UI: módulos nuevos desmarcados por defecto, descripción de alcance
    actualizada, panel/chips de estado por motor con versión y motivo, hallazgos
    de motores/dependencias sin **Proponer parche** (deshabilitado con motivo),
    contadores/listas coherentes en desktop 1280×720 y mobile 375×812.
  - Fixtures versionados de salida JSON por motor (vulnerable/sano/error) y
    tests con runner inyectado; verificación real en test `:3300`.
- **Excluye (explícito):**
  - Autoactualización o descarga de motores, reglas o bases en runtime;
    instalación de dependencias nuevas en `package.json`.
  - Escaneo activo de URLs externas o de hosts fuera de loopback.
  - Parcheo automático de hallazgos de motores/dependencias o generación de
    actualizaciones de lockfile (`npm audit fix`, etc.).
  - Reglas personalizadas subidas por UI o base de datos.
  - SARIF genérico completo o integración con SaaS de terceros.
  - Cambiar el esquema de BD o migrar filas existentes.
  - Reemplazar el catálogo propio de reglas/payloads o el flujo de parches
    actuales.

## 3. Módulos / piezas

- `src/lib/security/engine-catalog.ts` (nuevo): versión del catálogo, lista de
  descriptores de motores con versión exacta fijada, env override, args,
  timeout, límite de salida y parser id.
- `src/lib/security/engine-runner.ts` (nuevo): resolución de binario, chequeo
  de versión, spawn sin shell con entorno mínimo, timeout/cap, resultado
  estructurado `{ status, version, reason, durationMs, stdout/stderr acotado }`
  y seam `EngineRunner` inyectable para tests.
- `src/lib/security/engines/adapters.ts` (nuevo): normalización pura de JSON de
  cada motor a `SecurityFindingDraft[]`, mapeo de severidad/confianza, claves
  `findingKey`, redacción/enmascarado y validación de paths/URLs.
- `src/lib/security/engines/{osv,npm-audit,semgrep,gitleaks,zap}.ts` (nuevos):
  parsers específicos por formato y armado de argumentos/evidencia; pueden
  agruparse en `adapters.ts` si queda más claro, sin perder separación pura.
- `resources/security/semgrep-rules.yml` (nuevo): reglas Semgrep locales
  versionadas (config fija, sin `p/...` remoto).
- `src/db/schema.ts`: `SECURITY_MODULES` suma `deps` y `engines`; tipos
  `SecurityEngineStatus`, `SecurityEngineSummary`; `SecurityEvidence` suma
  campos opcionales de procedencia (`engine`, `engineVersion`, `packageName`,
  `packageVersion`, `advisoryId`, `fixedVersion`, `pluginId`, `engineRule`).
  Sin columnas nuevas.
- `src/lib/security/scope.ts`: `ALLOWED_MODULES` y mensaje de módulos;
  `guardSecurityScan` mantiene default histórico `sast/passive/xss`; nuevos
  módulos solo explícitos.
- `src/lib/security/scan.ts`: integra `deps` y `engines` con `SecurityScanResult`
  y `summary.engines`; estado por motor y findings; sin cambiar semántica de
  `sast`/`passive`/`xss`.
- `src/lib/security/dedupe.ts`: `moduleOfKind` reconoce `deps*` → `deps` y
  `engine*` → `engines` para resolver/actualizar sin duplicar; el resto igual.
- `src/lib/security/service.ts`: `executeAndPersistScan` pasa runners por
  defecto (o inyectados en tests) y persiste `summary.engines`/evidencia;
  `proposeFindingPatch` rechaza kinds de motor/dependencia con 400/409 y motivo
  claro; no se envían a Groq.
- `src/lib/security/patch.ts`: `buildLocalSecurityPatch` devuelve `null` honesto
  para kinds `deps-*`/`engine-*`; nunca parchea salida de motor externo.
- `src/app/api/projects/[id]/security/scan/route.ts`: `VALID_MODULES` suma
  `deps` y `engines`; validación de módulos existente; sin campos nuevos en el
  body.
- `src/components/SecurityView.tsx`: módulos nuevos (default desmarcados),
  estados por motor, “En simple”/remediación, Proponer parche deshabilitado con
  motivo y textos de alcance/filtros actualizados.
- `tests/security-engines.test.ts` y `tests/security-engine-adapters.test.ts`:
  catálogo, resolución/versión/runner con límites, parsers, normalización,
  dedupe, integración con scan/guard/summary y no-parcheo de motores.
- `tests/fixtures/engines/`: JSON de muestra por motor (vulnerable, sano, error)
  y lockfiles/paquetes de fixture sin instalar nada.

## 4. Stack y dependencias

Node 24 / TypeScript 5.9 estricto; `node:child_process` (`spawn` con
`shell:false`), `node:fs`, `node:path`; `fetch` no se usa para motores (los
motores manejan su propia red/configuración). Sin dependencias nuevas de npm ni
`npx` remoto. Tests con `node --test` y type stripping (imports relativos con
extensión `.ts`). UI Next.js 16 + Tailwind 4 existentes. PostgreSQL/Drizzle sin
cambios de esquema (`tablas_impactadas: []`). PowerShell no se toca en este
slice.

## 5. Diseño

- **D1 · Catálogo de motores con versión exacta y fallback honesto.** Se
  descarta resolver por `npx`/última versión o aceptar cualquier versión
  instalada. `ENGINE_CATALOG` declara por motor la versión exacta probada
  (actualizada solo por commit humano), el binario y su variable de entorno de
  override. Resolución: env var si existe → si no, PATH; debe ser archivo
  ejecutable; se corre `versionArgs` y se busca `versionPattern`; si no
  coincide exactamente el motor queda `skipped` con motivo
  `version-mismatch` y `detectedVersion`, **sin ejecutar el escaneo**. Si no
  hay binario: `skipped` con `not-installed`. El catálogo de motores está
  versionado (`ENGINE_CATALOG_VERSION`) y viaja en el summary/evidencia para
  reproducibilidad.
- **D2 · Dos módulos opt-in, sin romper el default.** Se descarta meter los
  motores dentro de `sast`/`passive` (cambiaría el veredicto histórico y
  mezclaría fallas de binarios con hallazgos propios) y también agregarlos al
  default (todo escaneo existente pasaría a `partial` si no están instalados).
  `SECURITY_MODULES = ["sast","passive","xss","deps","engines"]`; si la API no
  recibe `modules`, sigue usando `["sast","passive","xss"]`. En la UI los
  checkboxes `deps` y `engines` arrancan desmarcados y se explican en la lista
  de módulos; el usuario los activa por corrida.
- **D3 · `deps`: OSV preferido, `npm audit` fallback, red solo de metadatos.**
  Se descarta correr ambos siempre y duplicar advisories con IDs distintos
  (GHSA vs OSV) o descargar bases locales en runtime. `deps` requiere
  `package-lock.json` en la raíz auditada (si falta → módulo `skipped` motivo
  `sin-lockfile`, sin ejecutar). Si `osv-scanner` está instalado con su versión
  exacta, corre:
  `osv-scanner --format json --lockfile package-lock.json` con cwd raíz; si no,
  intenta `npm audit --json --package-lock-only` usando el npm del Node actual
  (o `QA_NPM_PATH`), sin `--fix` ni escritura. Ambos solo envían nombres/
  versiones de paquetes del lockfile al registry/API configurados; nunca código
  fuente ni variables de entorno. Red permitida solo con módulo `deps` explícito
  + `authorized: true`; si la red falla/timeout el motor queda `failed` con
  motivo acotado sin romper el resto del scan ni persistir el lockfile.
  Severidades npm (`critical/high/moderate/low`) → `critico/alto/medio/bajo`;
  OSV usa `database_specific.severity`/CVSS si existe, default `medio`.
  Evidencia: `packageName`, `packageVersion`, `advisoryId`, `fixedVersion?`,
  `engine`, `engineVersion`, resumen/remediación redactados (sin URLs externas
  clicables ni código). Hallazgo: kind `deps-vulnerability`, code `SEC-05`,
  sin `filePath`/`line` (no parcheable).
- **D4 · `engines`: tres motores locales fijos, sin shell, con caps.** Se
  descarta shell (`exec`/string), ejecución de scripts de usuarios o reglas
  remotas. Orden fijo: Semgrep → gitleaks → ZAP baseline. Runner común:
  - `spawn(binary, argsArray, { cwd: rootPath, shell: false, windowsHide: true, env: minimalEnv })`;
    `minimalEnv` conserva solo `PATH`, `PATHEXT`, `SystemRoot`, `ComSpec`,
    `TEMP`, `TMP`, `HOME`, `USERPROFILE`, `LANG`, `LC_ALL`, `NODE_*` mínimos
    necesarios; elimina `GROQ_API_KEY`, `DATABASE_URL`, tokens y cualquier
    variable que matchee secreto; el motor no recibe credenciales de Telar.
  - timeout por motor (Semgrep 60 s, gitleaks 30 s, ZAP 120 s, deps 30 s) con
    kill del árbol del proceso hijo; cap de salida 2 MiB por stream y cap de
    200 hallazgos por motor (orden determinista); exit codes 0 o 1 son válidos
    si el JSON parsea (herramientas suelen devolver 1 al encontrar hallazgos).
  - Salida cruda no se persiste ni se manda a la UI/LLM; solo se parsea y se
    guardan hallazgos normalizados y `reason` acotado (sin secretos).
  - **Semgrep**: `--json --metrics=off --config <ruta recurso versionado>
    --no-git-ignore` (o flags equivalentes de la versión fijada, documentados
    en el descriptor); solo archivos del proyecto; `check_id`, `path`
    relativo seguro dentro de `rootPath`, línea, mensaje; severidad
    `ERROR→alto`, `WARNING→medio`, `INFO→bajo`; kind `engine-sast`, code
    `SEC-06`; `filePath`/`line` para mostrar, sin Proponer parche.
  - **gitleaks**: directorio local sin historial (`--no-git`/`dir`, reporte
    JSON con `--redact`), reglas built-in de la versión fijada; nunca guarda
    `Secret`/`Match` crudos: `maskedValue = maskSecret(secret)` y snippet
    redactado; severidad `alto`, confianza `media`; kind `engine-secret`,
    code `SEC-06`; `filePath`/`line` para mostrar, sin parche.
  - **ZAP baseline**: solo si `checkLoopbackResolution(baseUrl)` ya pasó; se
    invoca baseline (no active scan) contra `baseUrl` con reporte JSON a
    archivo temporal dentro de la carpeta temporal del proceso (nunca dentro
    del proyecto auditado) y timeout 120 s; el parser descarta instancias cuyo
    host no sea loopback (`127.0.0.1`/`localhost`/`::1`), mapea
    `riskcode` 3→alto, 2→medio, 1→bajo, 0→bajo/informativo omitido, y arma
    kind `engine-zap`, code `SEC-06`, severity/confidence media, route/method/
    param y `engineRule=pluginid`, sin `filePath`; no se persisten URLs
    externas ni headers/cookies de la respuesta.
- **D5 · Normalización, dedupe y estado sin migración.** Se descarta agregar
  columnas o tabla de motores. `SecurityScanSummary` suma
  `engines?: Record<string, { status, version?, reason?, durationMs?, findings? }>`
  y `skippedModules` mantiene motivos de módulo cuando el módulo entero quedó
  `skipped`/`failed`. Claves estables:
  - `deps:<ecosystem>:<packageName>@<packageVersion>:<advisoryId>` (sin línea).
  - `engine:semgrep:<check_id>:<filePath>:<hash(normalized message+snippet)>`.
  - `engine:gitleaks:<RuleID>:<filePath>:<hash(masked match)>`.
  - `engine:zap:<pluginid>:<route>:<method>:<param>`.
  `moduleOfKind`: `deps` → `deps`; `engine` → `engines`. Un re-escaneo con el
  mismo motor/versión reutiliza claves y no duplica; un módulo `ok` resuelve
  pendientes ausentes según dedupe existente; un módulo `skipped`/`failed` no
  resuelve. La versión del motor viaja en `evidence.engineVersion` y en summary
  para que un cambio de versión no parezca un hallazgo nuevo si la clave es
  estable.
- **D6 · Seguridad de paths, secretos y parcheo.** Se descarta aceptar paths
  absolutos o `..` de la salida del motor: se normalizan a relativos al
  `rootPath` y se descartan (con conteo en `reason`) los que escapen o sean
  `.env*`/`node_modules`/`storage`/`.git`. Semgrep/gitleaks pasan por
  redacción/enmascarado antes de crear el borrador (nunca secreto completo en
  `evidence`, DB, log, UI ni prompt). `Proponer parche` para kinds `deps*`/
  `engine*` devuelve 400/409 con motivo y `buildLocalSecurityPatch` devuelve
  `null`; la UI deshabilita el botón con el motivo visible. No se envían
  hallazgos de motores al LLM. ZAP no recibe URLs externas y su evidencia solo
  conserva ruta/método/param local.
- **D7 · UI honesta y compatible.** Se descarta mostrar “sin hallazgos” cuando
  el motor no corrió. `SecurityView` agrega:
  - dos módulos nuevos en la lista de selección (desmarcados por defecto),
    descripción de `deps`/`engines`; quita dependencias de la lista de
    “Excluidos” y actualiza el texto de alcance (TLS/HSTS sigue excluido);
  - bloque **Motores** con una fila por motor: nombre, versión detectada/
    esperada, estado (`ok`, `skipped`, `failed`), motivo y cantidad de
    hallazgos; motores no pedidos no aparecen; estados vacíos explícitos si no
    hubo corrida;
  - tarjetas de hallazgos de motores/dependencias con chip de motor/regla,
    evidencia desplegable redactada, “En simple” (rationale/remediation) y
    botón **Proponer parche** deshabilitado con motivo; filtros y contadores
    siguen sumando sobre lo persistido y “Ver cerrados” se mantiene.
  - Sin overflow horizontal en 1280×720 ni 375×812.

## 6. Plan de verificación

- **Qué ejecuta `fx-test` / `npm run test`:**
  - `tests/security-engine-adapters.test.ts`: parseo de fixtures JSON por
    motor (OSV, npm audit, Semgrep, gitleaks, ZAP) vulnerable/sano/error;
    severidades mapeadas; paths seguros y descarte de escapes/excluidos;
    secreto de gitleaks enmascarado y nunca presente en el draft; URLs
    externas de ZAP descartadas; claves estables/findingKey deterministas;
    límite de hallazgos y redacción de mensajes.
  - `tests/security-engines.test.ts`: catálogo de versiones exactas; resolución
    env/PATH; binario ausente `not-installed`; versión mismatch no ejecuta;
    runner con `spawn` sin shell (args array/entorno mínimo sin secretos),
    timeout/cap; `deps` prefiere OSV y cae a npm audit, sin lockfile skipea;
    `engines` corre Semgrep/gitleaks/ZAP con runner inyectado y resume estados;
    `guardSecurityScan` acepta los módulos nuevos solo explícitos y mantiene el
    default `sast/passive/xss` (tests existentes de scope verdes); dedupe no
    duplica y no resuelve con módulo saltado; `proposeFindingPatch` y
    `buildLocalSecurityPatch` rechazan/devolken `null` para motores sin tocar
    archivos.
  - Suite completa `npm run test`, `npm run typecheck`, `npm run lint`,
    `npm run build`, `python scripts/ci_checks.py`.
- **Verificación funcional real (entorno de test, nunca dev):**
  1. Deploy en `scripts/qa-test.ps1` con revisión local y targets del catálogo
     (`verificación` en `:3300`, fixtures de seguridad `:3326`-`:3329`).
  2. Proyecto de target con `package-lock.json`/código y un motor simulado con
     versión fijada (o motores reales si están instalados en la máquina) para
     escanear `deps`/`engines` de punta a punta; verificar hallazgos en UI,
     `En simple`, estado por motor, contadores y Proponer parche deshabilitado
     con motivo; sin secretos en respuestas/UI/DB.
  3. Con motores ausentes: `deps`/`engines` quedan `skipped` con motivos
     `not-installed`, la UI lo muestra y el scan/resto de módulos no rompe.
  4. Re-escaneo con mismas salidas no duplica; módulo saltado no resuelve
     pendientes; versión distinta no ejecuta y queda reportada.
  5. Regresión de Seguridad: proyecto pasivo `:3329` ciclo 9→8→9, CSP/HttpOnly
     con request real, aplicar/revertir y contadores siguen intactos; proyecto
     vulnerable/sano con módulos viejos sin cambios.
  6. UI desktop 1280×720 y mobile 375×812 sin overflow con motores/hallazgos.
- **Auditoría rol 3 (`my-review-security`):** obligatoria por ejecución de
  procesos, filesystem y red de dependencias. Revisar: resolución de binarios
  sin shell ni `npx`; que un binario/versión no fijada nunca se ejecute; args
  fijos sin interpolación de datos no confiables; entorno hijo sin secretos;
  timeout/kill y caps de salida; paths de salida dentro de `rootPath`; ZAP solo
  loopback y descarte de URLs externas; gitleaks/Semgrep sin secretos crudos en
  DB/UI/logs; `deps` sin código fuente ni secretos fuera de metadatos del
  lockfile y solo con autorización/módulo explícito; sin auto-descarga/update;
  parcheo deshabilitado para motores; tests nuevos y suite previa verdes.

## 7. Criterio de aceptación

Con el módulo `engines` pedido explícitamente, los motores Semgrep, gitleaks y
ZAP baseline solo corren si su binario local coincide con la versión exacta
fijada y nunca se autoactualizan; sus hallazgos normalizados aparecen con
archivo:línea/ruta, evidencia redactada y estado por motor, sin habilitar
parche automático. Con `deps`, OSV-Scanner o `npm audit` reportan
vulnerabilidades del lockfile con clave estable sin duplicar en re-escaneos.
Motores ausentes o con versión distinta quedan como
`unavailable`/`version-mismatch` explícitos en la UI; el default
`sast/passive/xss` y los flujos existentes de escanear/proponer/aplicar/revertir
siguen intactos, verificado en el entorno de test `:3300`. Lo confirma el humano
en el chat antes del PR.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado [LOCAL/GENERAL]: pendiente de implementación.
- Qué sección de este spec cambia por el fix: pendiente.
- Test anti-regresión que lo cubre: pendiente.

## 9. Log del cambio

- **L1 (humano, 2026-12-24):** eligió el próximo slice a especificar:
  actualización de la detección de amenazas con adaptadores locales de versión
  fijada (OSV/npm audit, Semgrep, gitleaks y ZAP) más catálogo/fixtures, sin
  autoactualización en runtime.
- **L2 (spec, 2026-12-24):** spec + FICHA en borrador. Decisiones cerradas:
  catálogo versionado con versión exacta y fallback honesto; módulos opt-in
  `deps`/`engines` sin cambiar el default; `deps` con OSV preferido y npm audit
  fallback, red solo de metadatos del lockfile; `engines` con runner sin shell,
  entorno mínimo, timeout/caps y reglas Semgrep locales; ZAP solo baseline
  loopback; summary/evidencia sin migración; hallazgos de motores/dependencias
  diagnóstico sin parche automático; fixtures JSON y tests con runner inyectado.
