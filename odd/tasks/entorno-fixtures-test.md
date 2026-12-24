# Entorno de test con catálogo versionado de targets

Objetivo: que toda verificación funcional use **targets declarados en el catálogo del entorno de test**, con su carpeta, URL/puerto fijo, servidor, dependencias y estado inicial preparados por script. Nada de levantar fixtures a mano con `Start-Process` ni crear proyectos ad hoc por API en `app_db_test`.

Rama: `develop`. Estado: **plan escrito, sin implementar** (decisión del humano 2026-12-23). Entrega: **SDD** (toca `scripts/`, catálogo de entorno, contratos de verificación y base de test). Runner: `npm run test`.

## Por qué

En el slice de headers/cookies pasivos se creó el proyecto 14 y el servidor `:3414` a mano, fuera del catálogo. Eso deja procesos huérfanos, puertos sin dueño declarado en el repo y pasos de verificación que viven solo en el chat. El repo ya tiene `scripts/qa-test.ps1`, `qa/projects.json` (versionado) y `C:\dev\qa-test\projects.json` (solo rutas locales de esta máquina), pero los fixtures nuevos y los targets mutables de seguridad quedaron afuera.

## Decisiones propuestas

- **D1 (propuesta):** no crear un entorno nuevo. Formalizar el **entorno de test existente** (`scripts/qa-test.ps1`, app `:3300`, `app_db_test` en `:5433`) como única fuente de targets de verificación.
- **D2 (propuesta):** el catálogo versionado `qa/projects.json` declara los targets; el catálogo local (`C:\dev\qa-test\projects.json`) solo pisa rutas/valores que dependen de la máquina (p. ej. `C:\dev\qa-demo-shop`), nunca inventa targets nuevos.
- **D3 (propuesta):** los fixtures que necesitan escribir archivos durante **Proponer/Aplicar/Revertir** se preparan en una **copia de trabajo mutable** bajo `C:\dev\qa-test\targets\<slug>` (git init + `tsconfig` + TypeScript enlazado/copiado), generada por el script desde el fixture versionado; el repo no guarda `node_modules` ni estado mutado.
- **D4 (propuesta):** puertos fijos reservados para los targets de seguridad, fuera del bloque de dev:
  - `3326` security vulnerable
  - `3327` security propose-ready (copia git + `tsconfig` + TypeScript)
  - `3328` security healthy
  - `3329` security passive-propose (`security-config.js` dinámico)
  El catálogo declara los puertos; el script deja de usar una lista fija ajena al catálogo.
- **D5 (propuesta):** `qa-test.ps1` prepara/resetea targets mutables antes del deploy, levanta cada `serve`, espera salud, crea/mapea los proyectos en `app_db_test`, imprime `ref@sha` y URLs fijas, y `-Stop` baja solo los PIDs que registró (incluidos targets nuevos). Debe ser idempotente en dos deploys seguidos.
- **D6 (propuesta):** cualquier verificación funcional de seguridad (o de otro slice) que no use un target del catálogo no cuenta como evidencia. La UI de test no recibe proyectos creados a mano por API.

## Specs

- **S1 (catálogo):** `qa/projects.json` incluye los targets de seguridad con `root`, `baseUrl`, `serve`, puerto, `healthPath`/check y modo (`setup`/`linkTypescript`/`reset`). El catálogo local no puede agregar targets no declarados en el versionado.
- **S2 (preparación de mutables):** al desplegar, los targets con setup se recrean/limpian desde el fixture versionado; `security-config.js` y el archivo de Stripe quedan en su estado inicial. Un segundo deploy no duplica proyectos ni deja estado sucio.
- **S3 (servidores y salud):** cada target con `serve` aparece en `-Status`; `-Stop` baja todos los procesos del entorno (incluidos los targets nuevos) y deja libres los puertos reservados; si un puerto está ocupado por un proceso ajeno, el script falla con dueño/PID claro.
- **S4 (mapeo y URLs):** el script crea/mapea los proyectos de todos los targets en `app_db_test` y muestra sus URLs; el deploy fresco es reproducible con `ref@sha` y sin pasos manuales.
- **S5 (regresión y documentación):** los targets existentes (fixtures 3314/3316/3319 están en dev; en test 3320-3325, demo shop 3301) siguen funcionando; `.ai/commands.md`/`.ai/context.md` documentan que toda validación usa el catálogo; verificación real `-Stop` + deploy desde cero + ciclo completo en target pasivo del catálogo (escanear, proponer, aplicar, verificar header con request real, revertir, reset).

## Tasks

| ID | Specs | Ruta | Estado |
|----|-------|------|--------|
| T1 | S1 | inline | hecho — `qa/projects.json` extiende esquema (`healthPath`, `healthTimeoutSec`, `setup`); `qa-test.ps1` deriva puertos del catálogo y `tests/qa-catalog.test.ts` valida invariantes |
| T2 | S1, S2 | inline | hecho — targets de seguridad `3326`-`3329` (vulnerable, propose, healthy, passive) y preparación/reset de copias mutables en `C:\dev\qa-test\targets\<slug>` desde fixtures versionados (git + tsconfig + TypeScript copiado) |
| T3 | S3, S4 | inline | hecho — `-Status`/`-Stop` completos (árbol de procesos y puertos libres), salud HTTP por target, mapeo automático de 11 targets, URLs fijas, idempotencia y colisión con dueño/PID |
| T4 | S5 | inline | hecho — regla documentada en `.ai/commands.md`/`.ai/context.md`; proyecto 14, filas ad hoc `11`-`13` y servidores manuales `:3412`/`:3413`/`:3414` limpiados del entorno de test |
| T5 | S5 | inline | hecho — verificación real `-Stop`, deploy limpio `verify/entorno-fixtures@db75279`, `-Status`, segundo deploy idempotente, ciclo pasivo completo y reset sobre `:3329` |

## Guardrails

- No tocar `main` ni publicar PR sin OK humano.
- No correr validaciones funcionales en dev (`:3110`, base de dev); dev queda solo para desarrollo.
- Toda verificación funcional que se reporte en un PR debe indicar el target del catálogo y la revisión `ref@sha` servida por `qa-test.ps1`.
- Los scripts PowerShell mantienen UTF-8 con BOM y salida controlada (Windows PowerShell 5.1).
- No guardar `node_modules`, repos git ni logs de targets dentro del checkout versionado.

## Preguntas abiertas para el spec SDD

1. Forma exacta del campo `setup`/`reset` en el catálogo: script versionado por target en `scripts/targets/` vs acciones declarativas (`copy`, `gitInit`, `linkTypescript`, `resetFiles`).
2. Si el reset de targets mutables corre siempre en cada deploy o solo con `-ResetTargets`/`-Force`.
3. Cómo enlazar TypeScript en targets fuera del checkout (`C:\dev\qa-test\targets`) sin violar la regla actual de `linkTypescript` ("solo dentro del checkout"): copiar carpeta o crear junction dentro de `C:\dev\qa-test\targets`.

## Log

- **L1 (humano, 2026-12-23):** al notar que el fixture `:3414` se levantaba a mano, pidió un entorno fijo con proyectos, URLs y recursos de despliegue establecidos, y solicitó dejarlo escrito como plan.
- **L2 (implementación, 2026-12-23):** SDD `docs/specs/entorno-fixtures-test.md` + T1–T5 implementadas; preguntas abiertas cerradas (setup declarativo, reset en cada deploy, TypeScript copiado al commit base del mutable). Verificación real en test `:3300`/`app_db_test` con `verify/entorno-fixtures@db75279`: 11 targets, proyectos `4`-`10`+`47`-`50`, ciclo pasivo `:3329` completo (9→8→9, CSP y HttpOnly medidos con request real, rollbacks y reset byte a byte), colisión `:3326` con PID ajeno intacto y `-Stop` sin puertos huérfanos. Detalle en `docs/specs/entorno-fixtures-test.md` §9 y `docs/CHANGELOG.md`.
