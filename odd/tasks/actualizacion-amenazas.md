# Actualización de detección de amenazas con adaptadores locales versionados

Objetivo: sumar detección actualizable sin acoplar Telar a un proveedor SaaS ni
autoactualizar binarios en runtime. Los adaptadores ejecutan herramientas
locales de versión fijada (OSV-Scanner/npm audit, Semgrep, gitleaks y ZAP
baseline), normalizan su salida a hallazgos de seguridad con evidencia
enmascarada y estado honesto por motor; el catálogo de reglas/payloads propio
sigue versionado con fixtures vulnerable/sano. No hay descarga ni update de
herramientas ni reglas remotas en tiempo de ejecución.

Rama: `develop`. Entrega: **SDD** (toca seguridad, ejecución de procesos,
filesystem, red de auditoría de dependencias, contratos de API y UI).
Spec: `docs/specs/actualizacion-amenazas.md`. Runner: `npm run test`.

## Por qué

El slice local actual detecta solo lo que Telar sabe buscar en su catálogo
versionado (`sast-rules.ts`, `payloads.ts`, `knowledge.ts`). Las reglas de
dependencias, secretos y motores comunitarios cambian más rápido que el repo;
copiarlas a mano envejece la detección. La estrategia acordada el 2026-12-19 es:
catálogo propio versionado con fixtures + adaptadores locales a motores
mantenidos, con versión fijada y sin autoactualización en runtime.

## Decisiones (cerradas por el spec)

- **D1 · Catálogo de motores versionado.** `src/lib/security/engine-catalog.ts`
  declara id, binario, variable de entorno de override, versión exacta probada,
  argumentos fijos, timeout y parser. Nada de `npm install`, descarga o
  `npx` remoto en runtime; si el binario falta o la versión no coincide, el
  motor se reporta `unavailable`/`version-mismatch` y no se ejecuta.
- **D2 · Dos módulos nuevos opt-in.** `deps` (dependencias: OSV-Scanner
  preferido, npm audit fallback) y `engines` (Semgrep, gitleaks, ZAP
  baseline). El default histórico `sast, passive, xss` no cambia; los nuevos
  se piden explícitos por API y la UI los muestra desmarcados por defecto.
- **D3 · Ejecución local sin shell y con límites.** `child_process.spawn`
  directo con args en array, `shell: false`, cwd en la raíz auditada, timeout,
  tope de salida y entorno mínimo sin secretos. Versión verificada antes de
  correr; códigos de salida 0/1 con JSON parseable son válidos para auditores
  que devuelven 1 cuando hay hallazgos.
- **D4 · Red acotada a dependencias.** `deps` puede consultar el registry npm
  configurado / API OSV con metadatos del lockfile (sin código fuente ni
  secretos) y solo cuando el módulo se pide explícitamente con
  `authorized: true`. Semgrep usa reglas locales versionadas (`--metrics=off`),
  gitleaks escanea solo el directorio local y ZAP baseline solo apunta a
  `baseUrl` loopback validada; se descartan alertas de URLs no loopback.
- **D5 · Normalización y dedupe sin migración.** Los adaptadores producen
  `SecurityFindingDraft` con `findingKey` estable por
  `engine:<id>:<regla>:<archivo|ruta>:<hash normalizado>` (para dependencias:
  `deps:<ecosistema>:<paquete>@<versión>:<advisoryId>`), evidencia enmascarada
  y procedencia (`engine`, `engineVersion`). `SecurityScanSummary` gana
  `engines` (estado/versión/motivo/duración/hallazgos) en el JSONB existente;
  sin cambios de esquema.
- **D6 · Diagnóstico honesto, sin parche automático.** Hallazgos de motores
  externos y dependencias no habilitan **Proponer parche** en este slice
  (motivo visible en UI/API); la remediación sugerida viaja redactada. Los
  contadores/listas/“En simple” siguen siendo coherentes y la UI muestra el
  estado real de cada motor (instalado/faltante/versión incorrecta/error).

## Specs

- **S1 (catálogo de motores):** catálogo versionado con versión exacta por
  motor; resolución por variable de entorno propia o PATH; verificación de
  versión previa a ejecutar; ausente/mismatch no se ejecuta y se informa sin
  inventar hallazgos.
- **S2 (adaptadores):** OSV-Scanner, npm audit, Semgrep, gitleaks y ZAP
  baseline parsean sus JSON reales a borradores normalizados, con severidad
  mapeada, rutas relativas validadas dentro del proyecto y secretos siempre
  enmascarados/nunca persistidos en crudo.
- **S3 (módulos y orquestación):** `deps` y `engines` se integran a
  `guardSecurityScan`, `runSecurityScan`, dedupe y summary; el default
  `sast/passive/xss` conserva su comportamiento y tests; motores ausentes o
  con error dejan estado explícito sin romper el resto del escaneo.
- **S4 (límites y seguridad):** spawn sin shell, timeout/kill, cap de salida,
  entorno sin secretos, validación loopback/DNS antes de motores, sin
  auto-update ni descarga de reglas/binarios, red solo de metadatos en `deps`,
  ZAP solo baseline contra loopback.
- **S5 (UI y conocimiento):** checkboxes de módulos nuevos, estado por motor,
  filtros/contadores coherentes, “En simple”/remediación visible con texto
  redactado, Proponer parche deshabilitado con motivo en hallazgos de
  motores/dependencias; sin overflow desktop 1280×720 y mobile 375×812.
- **S6 (fixtures y verificación real):** fixtures JSON por motor + fixtures
  vulnerable/sano versionados; tests unitarios/integración con runner
  inyectado; verificación en entorno de test `:3300`/`app_db_test` con targets
  del catálogo, mostrando motores ausentes como saltados honestos y el flujo
  completo sin romper los slices previos.

## Tasks

| ID | Specs | Ruta | Estado |
|----|-------|------|--------|
| T1 | S1 | inline | hecho — `engine-catalog.ts` con pins exactos (`osv-scanner 2.8.1`, `npm audit 11.19.1`, `semgrep 1.190.0`, `gitleaks 8.30.1`, `zap-baseline 2.17.1`), resolución env/PATH/npm-cli, chequeo de versión exacta y summary `engines` |
| T2 | S2, S4 | inline | hecho — `engine-runner.ts` con spawn sin shell, entorno allowlist, timeout + kill de árbol POSIX/Windows + fallback duro, cap de stdio/reporte; adaptadores OSV/npm audit/Semgrep/gitleaks/ZAP con redacción, paths seguros y CVSS v3 |
| T3 | S3 | inline | hecho — módulos `deps`/`engines` en schema/scope/scan/dedupe/service; default `sast/passive/xss` intacto; summary y estados por motor; sin resolución con módulo partial/skipped; apply/rollback re-escanea solo módulos locales |
| T4 | S5 | inline | hecho — UI con módulos nuevos desmarcados, panel Motores (versión/estado/motivo/hallazgos), “En simple” y Proponer parche deshabilitado con motivo para deps/engines |
| T5 | S6 | inline | hecho — fixtures JSON por motor + `tests/security-engine-adapters.test.ts` y `tests/security-engines.test.ts` (incluye tree-kill, pin npm real, cap de reporte, CVSS, excepción aislada) |
| T6 | S6 | inline | hecho — verificación real en test `verify/amenazas@34b0e28` (`:3300`/`app_db_test`), UI desktop/mobile sin overflow, auditoría rol 3 APRUEBA tras fixes, spec §8/§9, CHANGELOG y replan |

## Guardrails

- No tocar `main` ni publicar PR sin OK humano.
- Toda verificación funcional usa `scripts/qa-test.ps1` (`:3300`,
  `app_db_test` en `:5433`, revisión fija `ref@sha`); nunca dev `:3110`.
- Sin autoactualización en runtime: no `npm install`, `npx`, `git clone`,
  descarga de reglas/configs remotas ni ejecución de binarios no fijados.
- Secretos de gitleaks/Semgrep nunca se guardan completos en DB, logs, UI ni
  prompts; se enmascaran antes de salir del adaptador.
- Rutas reportadas por motores se relativizan y validan dentro de `rootPath`;
  nunca se escribe fuera del proyecto auditado.
- PowerShell scripts existentes (si se tocan) mantienen UTF-8 con BOM y salida
  controlada; tests nuevos en `tests/` con `node --test`.
- Hallazgos de motores/dependencias no generan parche automático en este slice.

## Preguntas abiertas para el spec

Cerradas en `docs/specs/actualizacion-amenazas.md` §5: forma del catálogo de
motores, política de red de `deps`, contrato de estado/versión y alcance de
parcheo.

## Log

- **L1 (humano, 2026-12-24):** eligió el slice de actualización de amenazas
  para especificar con adaptadores locales de versión fijada.
- **L2 (spec, 2026-12-24):** `docs/specs/actualizacion-amenazas.md` en borrador
  con preguntas cerradas; plan sin implementar. Humano aprobó con "dale".
- **L3 (implementación y cierre, 2026-12-24):** T1–T6 hechos en commits
  `c93da3c`, `34b0e28`, `aac0a72` (locales en `develop`). Auditoría rol 3
  devolvió 3 bloqueantes (tree-kill, pin npm, cap de reporte), se corrigieron y
  re-auditoría dictaminó APRUEBA (432 pass / 1 skip). Verificación real en
  `verify/amenazas@34b0e28`: 8 hallazgos deps/engines, idempotencia, mismatch
  versionado, Proponer parche 409, UI sin overflow y sin secretos crudos.
  Spec actualizado a `implementado` con §8/§9. PR #33 mergeado en `main`
  (`a352741`) vía `scripts/gh-publish.ps1 -Merge` tras CI en verde; `develop`
  al día con `origin/develop` (`1817a3a`).
- **L4 (motores reales, 2026-12-24):** instalados OSV-Scanner 2.8.1, Semgrep
  1.190.0, gitleaks 8.30.1 y ZAP 2.17.1 + JRE 17 + zaproxy 0.6.0 en
  `C:\dev\qa-tools\`; variables de usuario `QA_*_PATH` configuradas. Fixes de
  compatibilidad real en `66ac7cb` (reglas Semgrep YAML/check_id, args OSV
  v2, probe 15 s, ZAP wrapper `.cjs` con `-z -silent` y timeout 300 s).
  Verificación real en `:3300`/target 48: `completed`, `deps:ok`,
  `engines:ok`, OSV 4 / Semgrep 1 / gitleaks 1 / ZAP 30 hallazgos reales,
  sin procesos Java/ZAP huérfanos. Publicado en PR #34 mergeado en `main`
  (`1c2dd69`) vía `scripts/gh-publish.ps1 -Merge` tras CI verde; entorno de
  test redeployado desde `main` (`1c2dd69`) con motores reales.
