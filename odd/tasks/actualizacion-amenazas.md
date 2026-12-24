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
| T1 | S1 | inline | pendiente — catálogo de motores versionado, resolución de binario, chequeo de versión exacta y modelo de estado |
| T2 | S2, S4 | inline | pendiente — runner común (spawn sin shell, timeout, cap, entorno mínimo) y parsers OSV/npm audit/Semgrep/gitleaks/ZAP con redacción y paths seguros |
| T3 | S3 | inline | pendiente — módulos `deps`/`engines` en schema/guard/scan/dedupe, summary `engines`, claves estables y compatibilidad del default |
| T4 | S5 | inline | pendiente — UI de módulos/motores, estado honesto, Proponer parche deshabilitado con motivo y textos de alcance actualizados |
| T5 | S6 | inline | pendiente — fixtures de salida por motor y tests unitarios/integración |
| T6 | S6 | inline | pendiente — verificación real en entorno de test `:3300` con targets del catálogo, documentación, spec §8 y replan |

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
