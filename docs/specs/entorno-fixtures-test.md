---
titulo: Entorno de test con catálogo versionado de targets y fixtures mutables
estado: implementado  # borrador | aprobado | implementado
entradas:
  - Plan `odd/tasks/entorno-fixtures-test.md` (decisión humana 2026-12-23)
  - `scripts/qa-test.ps1`, `scripts/qa-lib.ps1`, `qa/projects.json` y el catálogo local `C:\dev\qa-test\projects.json`
  - Fixtures versionados `tests/fixtures/security-vulnerable`, `security-healthy`, `security-passive-app`, `security-fixture-server.mjs` y `security-passive-server.mjs`
  - Deuda del slice pasivo: proyecto 14 creado a mano en `app_db_test`, servidor `:3414` (PID 12200) y servidores `:3412`/`:3413` fuera del catálogo
salidas:
  - `qa/projects.json` con los targets de seguridad en `:3326`-`:3329`, `healthPath`, `healthTimeoutSec` y `setup` declarativo para copias mutables
  - `scripts/qa-test.ps1` prepara/resetea targets mutables en `<QA_TEST_ROOT>\targets\<slug>`, espera salud, levanta y mapea todos los targets del catálogo y muestra `ref@sha` y URLs
  - `-Status` lista todos los targets del catálogo con puerto y dueño; `-Stop` baja los árboles de procesos registrados y deja libres los puertos reservados
  - Catálogo local limitado a overrides de slugs declarados en el versionado; proyecto 14, filas ad hoc de seguridad (`11`-`14`) y servidores manuales (`:3412`/`:3413`/`:3414`) limpiados del entorno de test
  - `tests/qa-catalog.test.ts` y documentación en `.ai/commands.md`, `.ai/context.md` y `docs/CHANGELOG.md`
dependencias:
  - `qa/projects.json`
  - `scripts/qa-test.ps1`
  - `scripts/qa-lib.ps1`
  - `tests/qa-catalog.test.ts` (nuevo)
  - `.ai/commands.md`, `.ai/context.md`, `docs/CHANGELOG.md`
tablas_impactadas: []
criterio_aceptacion: El entorno de test se despliega desde cero con `scripts/qa-test.ps1` sirviendo una revisión impresa y mapeando todos los targets del catálogo versionado (incluidos los de seguridad `:3326`-`:3329`); `-Status` lista cada target con su puerto y dueño; un segundo deploy no duplica proyectos ni deja archivos mutables sucios; `-Stop` libera todos los puertos reservados y deja sin procesos huérfanos; y el ciclo escanear→proponer→aplicar→verificar header→revertir→reset corre completo sobre el target pasivo del catálogo.
---

# Entorno de test con catálogo versionado de targets y fixtures mutables

## FICHA SDD

| Campo | Valor |
|---|---|
| Modo | SDD (toca `scripts/`, catálogo de entorno, fixtures de test y limpieza de base de test) |
| Rama | `develop` (sin tocar `main` ni publicar PR sin OK humano) |
| Entorno | Test único `scripts/qa-test.ps1`: app `:3300`, `app_db_test` en `:5433`, revisión fija `ref@sha` |
| Catálogo versionado | `qa/projects.json`: targets existentes `3301` y `3320`-`3325` + seguridad `3326`-`3329` |
| Targets nuevos | `fixture-security-vulnerable` (`3326`), `fixture-security-propose` (`3327`), `fixture-security-healthy` (`3328`), `fixture-security-passive` (`3329`) |
| Copias mutables | `<QA_TEST_ROOT>\targets\<slug>` recreadas desde el fixture versionado en cada deploy; reset por defecto, sin flag |
| TypeScript en mutables | Copia del `node_modules/typescript` del checkout al target mutable, incluida en el commit base git (no junction externo) |
| Salud por target | `healthPath` sobre `baseUrl`; `healthTimeoutSec` opcional (default 60 s) |
| Catálogo local | Solo pisa targets con `slug` declarado en el versionado; un slug desconocido se avisa y se ignora |
| `-Status` / `-Stop` | Puertos derivados del catálogo; `-Stop` baja árbol de descendientes de los PIDs guardados (nunca por puerto) y espera puertos libres |
| Limpieza | Se eliminan de `app_db_test` el proyecto 14 y las filas de seguridad ad hoc `11`-`13`; se bajan los servidores manuales `:3412`/`:3413`/`:3414`; se conservan `4`-`10` |
| Verificación | `npm run test`, `typecheck`, `lint`, `build`, `ci_checks.py` + deploy limpio real, `-Status`, segundo deploy idempotente, colisión de puerto y ciclo completo en `:3329` |
| Excluye | Cambiar el flujo de `qa-env.ps1` (desarrollo), Docker/CI, lógica de escaneo/parche de seguridad, y conservar estado aplicado de targets mutables entre deploys |

## 1. Problema

Las validaciones funcionales de seguridad del slice pasivo se corrieron sobre
proyectos creados a mano en `app_db_test` y un servidor `:3414` levantado con
`Start-Process` fuera del catálogo. Eso deja procesos huérfanos, puertos sin
dueño declarado en el repo y pasos de verificación que solo existen en el chat.
El catálogo versionado `qa/projects.json` declaraba solo los fixtures HTML y el
demo; los targets de seguridad vivían como overrides del catálogo local
(`:3412`/`:3413`) o directamente fuera de todo catálogo (`:3414`). Además los
targets que **escriben** archivos durante Proponer/Aplicar/Revertir no pueden
apuntar al fixture versionado dentro del checkout, y el script tenía una lista
fija de puertos que ya no representaba al catálogo real.

### Fallas conocidas

- `qa-test.ps1` reservaba puertos con `$targetPorts = @(3301, 3320..3325)`
  escrito a mano, ajeno a `qa/projects.json`; cualquier target nuevo quedaba
  fuera de `-Status` y de la reserva.
- El catálogo local `C:\dev\qa-test\projects.json` podía agregar targets que
  no existían en el versionado (fixtures de seguridad en `:3412`/`:3413`), y
  el script los aceptaba sin aviso.
- No había preparación reproducible de copias mutables: `security-propose-ready`
  y `security-passive-propose` se armaron a mano y conservaban parches mutados.
- Los servidores de target solo esperaban apertura de puerto; no verificaban
  salud HTTP ni fallaban el deploy si el target no respondía.
- `-Stop` mataba solo los PIDs raíz guardados: un hijo de `next dev`
  (`start-server.js`) quedaba vivo ocupando el puerto.
- La verificación real no tenía un target pasivo declarado en el catálogo:
  dependía del proyecto 14 y del proceso manual `:3414`.

## 2. Alcance

- **Incluye:**
  - Esquema declarativo de `qa/projects.json`: `healthPath`, `healthTimeoutSec`
    y `setup` (`from`, `gitInit`, `tsconfig`, `copyTypescript`).
  - Declarar los cuatro targets de seguridad con puertos fijos `3326`-`3329`,
    su `serve`, su salud y el modo mutable de `3327` y `3329`.
  - Preparar/resetear en cada deploy las copias mutables bajo
    `<QA_TEST_ROOT>\targets\<slug>` desde el fixture versionado (fixture +
    `tsconfig` + TypeScript copiado + commit base git), con guard de ruta para
    no borrar nada fuera de `<QA_TEST_ROOT>\targets`.
  - Derivar puertos reservados desde el catálogo; validar colisiones con
    dueño/PID; esperar puerto y salud de cada target con `serve`.
  - `-Status` con todos los targets del catálogo y `-Stop` con árbol de
    descendientes, espera de procesos y liberación de puertos registrados.
  - Mapeo de todos los targets del catálogo en `app_db_test`, reutilizando IDs y
    sin duplicar en el segundo deploy; impresión de `ref@sha`, links de UI y
    URLs fijas de target.
  - Restringir el catálogo local a overrides de slugs versionados.
  - Limpiar del entorno de test el proyecto 14, las filas ad hoc `11`-`13` y
    los servidores manuales `:3412`/`:3413`/`:3414`.
  - Test de invariantes del catálogo, documentación operativa y verificación
    funcional real completa en `:3300`/`:3329`.
- **Excluye (explícito):**
  - Cambiar puertos, comportamiento o catálogo de desarrollo (`qa-env.ps1`,
    `:3110`, `:5432`, `3314`/`3316`/`3319`/`3200`).
  - Agregar contenedores, CI o dependencias nuevas de Node.
  - Cambiar el motor de escaneo, parcheo o UI de Seguridad.
  - Conservar cambios aplicados en targets mutables entre deploys: el deploy
    siempre parte del estado inicial versionado.
  - Publicar en `main` o abrir PR.

## 3. Módulos / piezas

- `qa/projects.json`: catálogo versionado. Agrega `healthPath` a los targets
  existentes y declara los cuatro targets de seguridad; `3327` y `3329` usan
  `setup` y root bajo `${QA_TEST_ROOT}\targets\<slug>`.
- `scripts/qa-test.ps1`: resolución de `${QA_TEST_ROOT}`, merge del catálogo
  local con rechazo de slugs desconocidos, puertos derivados del catálogo,
  preparación/reset de mutables, espera de salud por target, registro/mapeo,
  `-Status` con targets y `-Stop` con árbol de procesos.
- `scripts/qa-lib.ps1`: `Stop-QaEnv` ampliado para bajar descendientes de los
  PIDs guardados, esperar salida y puertos liberados; utilidades de dueño de
  puerto siguen siendo la fuente única de diagnóstico.
- `tests/qa-catalog.test.ts`: invariantes del catálogo versionado (slugs y
  puertos únicos, targets de seguridad presentes, rangos fuera del bloque de
  desarrollo, `setup` completo con `tsconfig` y `from` existente, `healthPath`
  y `serve` coherentes).
- `.ai/commands.md` y `.ai/context.md`: regla de que toda validación funcional
  usa targets del catálogo del entorno de test y registro de lecciones.
- `docs/CHANGELOG.md`: entrada del cambio mergeado/verificado.
- Entorno local de máquina (fuera de git): `C:\dev\qa-test\projects.json`
  reducido a override de `demo-shop`; `C:\dev\qa-test\targets\<slug>` como
  copias mutables generadas.

## 4. Stack y dependencias

PowerShell 5.1 (scripts UTF-8 con BOM y salida UTF-8), `git`, `node`/`npm` y
PostgreSQL embebido existentes. Los fixtures HTTP ya viven en `tests/fixtures/`
(`security-fixture-server.mjs` para vulnerable/sano y
`security-passive-server.mjs` para la app pasiva dinámica). No hay
dependencias nuevas ni cambios de esquema (`tablas_impactadas: []`).

## 5. Diseño

- **D1 · `setup` declarativo, sin scripts por target.** Se descarta
  `scripts/targets/<slug>.ps1` (configuración ejecutable difícil de auditar).
  El catálogo declara acciones acotadas:
  ```json
  "setup": {
    "from": "tests/fixtures/security-vulnerable",
    "gitInit": true,
    "tsconfig": { "compilerOptions": { "...": "..." }, "include": ["**/*.ts"] },
    "copyTypescript": true
  }
  ```
  `from` es relativo al checkout y se valida que quede dentro de él. El script
  recrea el directorio, copia el fixture, escribe `tsconfig.json`, copia
  `node_modules/typescript` del checkout si corresponde y hace un commit base
  git con identidad local explícita. El root del target es el declarado en el
  catálogo (`${QA_TEST_ROOT}\targets\<slug>`), y la eliminación solo se permite
  si la ruta resuelta queda estrictamente dentro de `<QA_TEST_ROOT>\targets\`.
- **D2 · Reset de mutables en cada deploy, sin flag.** Se descarta resetear
  solo con `-ResetTargets`/`-Force`: dejaría el segundo deploy con archivos
  sucios si el primero terminó un ciclo Aplicar/Revertir y volvería no
  reproducible la verificación fresca. Cada deploy recrea el estado inicial
  (`security-config.js` y `app/search/page.ts` con el literal de Stripe del
  fixture) antes de levantar servidores y mapear. Un segundo deploy seguido
  produce los mismos archivos, los mismos IDs de proyecto y los mismos puertos.
  El root mutable no se borra en `-Stop`; solo se recrea al desplegar.
- **D3 · TypeScript copiado al target mutable, no junction externo.** Se
  descarta crear un junction dentro de `targets` apuntando al checkout: el
  gate `Proponer/Aplicar` usa un `git worktree` del target mutable, que solo
  materializa archivos versionados en git; un `node_modules` enlazado o no
  rastreado no aparece en el worktree y el gate caería en
  `sin-typescript-instalado`. Se copia `node_modules/typescript` (132 archivos,
  ~22,5 MB) dentro del target antes del commit base, igual que el flujo manual
  ya verificado. La regla `linkTypescript` existente sigue aplicando solo a
  targets dentro del checkout (`fixture-ts-badge`).
- **D4 · Puertos y salud desde el catálogo.** Puertos reservados = app `3300` +
  `5433` + los puertos de todos los targets con `serve`/`baseUrl` del catálogo
  efectivo (`3320`-`3329`, demo `3301`). Se elimina la lista fija del script.
  Cada target con `serve` se arranca con programa + args (nunca shell string
  armado con datos del catálogo), se espera que abra su puerto y que
  `baseUrl + healthPath` responda 200 dentro de `healthTimeoutSec` (default
  60 s; demo 120 s). Si un target no abre o no responde salud, el deploy falla
  y baja lo que ya levantó. Un puerto ocupado por un proceso ajeno falla con
  dueño/PID y comando antes de levantar nada.
- **D5 · El catálogo versionado es el piso; el local solo pisa rutas.** El
  merge por `slug` acepta overrides locales únicamente para slugs declarados en
  `qa/projects.json`; un slug local desconocido se avisa y se ignora. En esta
  máquina `C:\dev\qa-test\projects.json` queda con el override de `demo-shop`
  (`C:\dev\qa-demo-shop`), sin targets de seguridad inventados.
- **D6 · `-Status` y `-Stop` completos y acotados.** `-Status` lee el catálogo
  efectivo (checkout de test o repo como fallback) y muestra cada target con
  puerto/URL y dueño. `-Stop` guarda/lee los puertos en `.qa-env.json`, baja
  primero los descendientes vivos de cada PID registrado (para cubrir el hijo
  `start-server.js` de `next dev` y el postgres hijo) y luego los raíces,
  espera que terminen y que los puertos registrados queden libres. Nunca busca
  ni mata un proceso por puerto: si un puerto sigue ocupado por un ajeno, lo
  informa con dueño/PID sin tocarlo.
- **D7 · Mapeo y salida reproducibles.** El deploy crea o reutiliza proyectos
  por nombre; si cambió ruta/URL exige `-Force` como antes. Re-mapea los
  targets registrados y al final imprime `Entorno de TEST listo · sirviendo
  <ref>@<sha>`, cada link `http://127.0.0.1:3300/?project=<id>` con la URL fija
  del target y los targets salteados. Sin `-NoMap` y con el catálogo completo,
  un entorno fresco mapea los 11 targets (7 existentes + 4 de seguridad).
- **D8 · Limpieza de la deuda manual.** Se borran por API los proyectos 14 y
  las filas de seguridad `11`-`13` creadas desde el catálogo local viejo, se
  bajan los servidores manuales `:3412`/`:3413`/`:3414` y se verifica que los
  IDs `4`-`10` del catálogo previo sigan intactos. El catálogo local se
  ajusta para no reintroducir `:3412`/`:3413`.

## 6. Plan de verificación

- **Qué ejecuta `fx-test` (y `npm run test`):**
  - `tests/qa-catalog.test.ts`: JSON válido; slugs y puertos únicos; los 4
    targets de seguridad presentes en `3326`-`3329` con `healthPath`, `serve`
    y sin colisión con desarrollo (`3110`, `3200`, `3314`, `3316`, `3319`,
    `5432`); `setup.from` existe en el repo; `tsconfig` presente en cada
    `setup`; targets mutables con root bajo `${QA_TEST_ROOT}\targets\`.
  - Suite completa `npm run test`, `npm run typecheck`, `npm run lint`,
    `npm run build`, `python scripts/ci_checks.py`.
- **Verificación funcional real (en el entorno de test, nunca dev):**
  1. `-Stop` previo; verificar puertos `3300`, `5433`, `3301`, `3320`-`3329`
     libres y sin procesos registrados vivos.
  2. Limpiar por API los proyectos `11`-`14` y bajar procesos manuales
     `:3412`/`:3413`/`:3414`; confirmar que el catálogo local solo tiene
     `demo-shop`.
  3. Deploy limpio con `scripts/qa-test.ps1`: prepara
     `C:\dev\qa-test\targets\fixture-security-propose` y
     `...\targets\fixture-security-passive`, imprime `ref@sha`, levanta y
     espera salud de los 11 targets, mapea y muestra URLs/IDs. Verificar
     `git status` limpio en mutables y contenido inicial (`security-config.js`
     sin CSP/HttpOnly; `app/search/page.ts` con `sk_live_FAKE1234567ef`).
  4. `-Status`: muestra app, postgres y cada target del catálogo con su dueño.
  5. Segundo deploy inmediato: mismo `ref@sha`, mismos IDs de proyecto, sin
     duplicados, mutables recreados en estado inicial, puertos libres al
     inicio y ocupados por los PIDs nuevos al final.
  6. Ciclo completo sobre `QA · security passive` (`:3329`): escanear (9
     hallazgos pasivos, 8 resolubles), **Proponer parche** y **Aplicar** CSP →
     request HTTP real muestra `Content-Security-Policy: default-src 'self'`;
     **Proponer/Aplicar** `HttpOnly` → `set-cookie` muestra `; HttpOnly`;
     re-escaneo sin críticos/altos nuevos; **Revertir** ambos → archivo vuelve
     al estado inicial y request real vuelve a no mostrar header/flag; deploy
     (o reset) deja de nuevo `security-config.js` idéntico al fixture.
  7. Colisión: con el entorno abajo, un proceso ajeno escuchando en un puerto
     reservado (p. ej. `:3326`) hace fallar el deploy con `exit 1`, PID y
     comando, sin matar al ajeno ni dejar procesos del script; liberar y
     reintentar.
  8. Regresión: targets `3320`-`3325` y demo `3301` siguen arriba y con sus
     proyectos `4`-`10` intactos; `-Stop` final deja libres los puertos y sin
     procesos huérfanos.
- **Qué revisa `my-review` / `my-review-security`:** borrado recursivo solo
  dentro de `<QA_TEST_ROOT>\targets\`; `from` sin escape del checkout; sin
  `Start-Process powershell`/shell con datos del catálogo; `-Stop` nunca mata
  por puerto; UTF-8 con BOM en `.ps1`; sin secretos reales ni `node_modules`/
  `.git`/logs dentro del checkout versionado; catálogo local ignorando slugs
  desconocidos; tests de catálogo en verde.

## 7. Criterio de aceptación

El entorno de test se despliega desde cero con `scripts/qa-test.ps1` sirviendo
una revisión impresa y mapeando todos los targets del catálogo versionado
(incluidos los de seguridad `:3326`-`:3329`); `-Status` lista cada target con
su puerto y dueño; un segundo deploy no duplica proyectos ni deja archivos
mutables sucios; `-Stop` libera todos los puertos reservados y deja sin
procesos huérfanos; y el ciclo escanear→proponer→aplicar→verificar
header→revertir→reset corre completo sobre el target pasivo del catálogo. Lo
confirma el humano en el chat antes del PR.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado **[LOCAL]**: el `git worktree` que usa el gate de parches solo
  materializa archivos versionados en el repo mutable; un junction o
  `node_modules` sin trackear no aparece en el sandbox y el gate cae en
  `sin-typescript-instalado`. Por eso `setup.copyTypescript` copia TypeScript
  dentro del target mutable antes del commit base git (y `linkTypescript` sigue
  restringido a targets dentro del checkout). Qué sección de este spec cambia:
  §5 D3. Test anti-regresión: `tests/qa-catalog.test.ts` exige
  `setup.copyTypescript` y el flujo real de Proponer/Aplicar en `:3329` dio
  `gate=ok`.
- Fix aplicado **[LOCAL]**: `-Stop` matando solo PIDs raíz dejaba vivo el hijo
  `start-server.js` de `next dev` ocupando `:3301` y el postgres hijo de
  `dev-db.mjs`. Ahora `Stop-QaEnv` recolecta el árbol de descendientes antes de
  matar, espera su salida y libera los puertos registrados en `.qa-env.json`.
  Qué sección de este spec cambia: §5 D6. Test anti-regresión: `-Stop` real
  dejó libres `3300`, `5433`, `3301` y `3320`-`3329` 13 procesos bajados; el
  segundo deploy reinició sin puertos huérfanos.
- Fix aplicado **[GENERAL]**: toda copia mutable que se edita con
  Proponer/Aplicar/Revertir debe recrearse desde el fixture en cada deploy (o
  el estado de una verificación contamina la siguiente); el reset por defecto
  vuelve reproducible el entorno y deja el archivo byte a byte igual al
  fixture. Qué sección de este spec cambia: §5 D2. Test anti-regresión: tercer
  deploy tras dejar `security-config.js` con CSP aplicada lo restauró byte a
  byte (`equalBytes=true`) y el header volvió a faltar.
- Fix aplicado **[LOCAL]**: un `git clone` de Windows con `core.autocrlf` puede
  dejar CRLF en el fixture mientras el rollback escribe LF; el flujo real de
  Revertir restaura contenido semántico y el reset de deploy restaura bytes
  exactos del fixture. Las variables se fuerzan locales al repo mutable
  (`core.autocrlf=false`) para que el baseline sea estable. Qué sección de
  este spec cambia: §5 D1/D2. Test anti-regresión: comparación de bytes del
  target reseteado contra el fixture (`equalBytes=true`).

## 9. Log del cambio

- **L1 (humano, 2026-12-23):** pidió dejar escrito el plan
  `odd/tasks/entorno-fixtures-test.md` para que toda validación funcional use
  targets del catálogo versionado, sin fixtures levantados a mano ni proyectos
  ad hoc en `app_db_test`.
- **L2 (spec, 2026-12-23):** cerradas las 3 preguntas abiertas del plan: D1
  `setup` declarativo en el catálogo (sin scripts por target); D2 reset de
  mutables en cada deploy (sin flag); D3 TypeScript copiado dentro del target
  mutable y versionado en su commit base (no junction fuera del checkout).
- **L3 (implementación y medición, 2026-12-23):** catálogo con los 4 targets de
  seguridad (`3326`-`3329`), `qa-test.ps1`/`qa-lib.ps1` con puertos derivados
  del catálogo, merge local restrictivo, `healthPath`, setup/reset mutable y
  `-Stop` por árbol de procesos; `tests/qa-catalog.test.ts` (5 tests nuevos,
  suite 407 tests: 406 pass / 1 skip). Verificación real en test (`:3300`,
  `app_db_test` en `:5433`, `verify/entorno-fixtures@db75279`): limpiados
  proyectos `11`-`14` y servidores manuales `:3412`/`:3413`/`:3414`; deploy
  fresco con 11 targets y proyectos `4`-`10` + `47`-`50`; `-Status` listó todos;
  segundo deploy reutilizó los mismos IDs y reseteó mutables; ciclo pasivo
  `:3329`: 9 hallazgos (8 resolubles), CSP aplicado → header real
  `Content-Security-Policy: default-src 'self'`; `HttpOnly` aplicado →
  `set-cookie: ...; HttpOnly`; rollbacks restauraron contenido y requests
  reales sin header/flag; deploy tras dejar CSP aplicada restauró bytes del
  fixture; colisión en `:3326` falló con `exit 1`, PID/comando ajeno intacto;
  `-Stop` dejó libres todos los puertos del test sin tocar dev
  (`3110`/`5432`/`3314`/`3316`/`3319`). `typecheck`, `lint`, `build` y
  `ci_checks.py` en verde.
- **L4 (publicación, 2026-12-24):** PR #32 creado y mergeado en `main`
  (`86bbc7e`) via `scripts/gh-publish.ps1 -Merge` tras CI del PR en verde
  (`artefactos`, `build`, GitGuardian); `develop` quedó en `b3a9296`
  (`origin/develop`) y este replan se registra localmente.
