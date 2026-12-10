---
titulo: Entorno de verificación sin ceremonia (script, stack fijo y tests en CI)
estado: implementado
entradas:
  - Mediciones de la sesión 2026-12-02: `npm run test` 2,2 s · `typecheck` 5,8 s · `lint` 13,5 s contra `npm install` 54-60 s por worktree.
  - `.github/workflows/ci.yml` con `npm test` comentado en la línea 39.
  - Decisión humana del 2026-12-02: camino barato ahora; pnpm y sandbox quedan fuera.
salidas:
  - `scripts/qa-env.ps1` que levanta y baja fixture + demo + app con puertos fijos y un `-Stop` seguro.
  - CI que corre la suite completa.
  - `docs/specs/` con este spec en `aprobado` y el detalle de lo que quedó afuera.
dependencias:
  - scripts/qa-env.ps1 (nuevo)
  - .github/workflows/ci.yml
  - package.json (script `env` opcional)
  - .env.example / .env.local
tablas_impactadas: []
criterio_aceptacion: Un solo comando deja fixture, demo y app arriba y verificados por health, `-Stop` los baja sin tocar el 3000 del checkout principal, y el CI corre la suite completa en verde.
---

# Entorno de verificación sin ceremonia

Borrador. No se implementa en esta sesión: la decisión fue dejarlo escrito primero
porque toca `scripts/` y CI, que son escaladores duros (`.ai/commands.md`).

## 1. Problema

Verificar un cambio medido —el loop externo, no el interno— exige levantar servidores,
reconfigurar y reinstalar en cada worktree. El costo medido el 2026-12-02:

| Acción | Tiempo medido | ¿Hace falta? |
|---|---|---|
| `npm run test` (110 casos) | 2,2 s | No, y ya es barato |
| `npm run typecheck` | 5,8 s | No |
| `npm run lint` | 13,5 s | No |
| `npm install` por worktree | 54–60 s | **Sí hoy**, y no debería |
| `next build` + `next start` | 1,6–9,5 s + 0,5 s | Solo antes del PR |
| Esperar fixture y demo | 8–14 s | Sí, inherente |

Tres worktrees en una sesión = tres instalaciones, tres `.env.local`, cuatro puertos
inventados (`3100`–`3103`, `3314`/`3316`) porque el `3000` lo ocupa el checkout
principal.

### Fallas conocidas

- **El CI no corre los tests.** `.github/workflows/ci.yml:39` tiene
  `# npm test se agrega cuando exista suite` comentado, y la suite existe hace rato.
  Los "CI en verde" de esa sesión cubrían `ci_checks`, `lint`, `typecheck` y `build`,
  no los 110 casos.
- **`npm install` reescribe `package-lock.json`.** Cambia `name` entre
  `nextjs-postgresql-template` y `telar`. Pasó tres veces; las tres hubo que revertirlo
  a mano antes de commitear. No es de este cambio, pero ensucia cada instalación.
- **La DB de `:5432` es del checkout principal.** Cuando su proceso termina, el cluster
  se cae y la app de cualquier worktree deja de responder. Pasó una vez y costó ~2 min
  de diagnóstico.
- **Los puertos no están reservados en ningún lado.** El `3000` está tomado siempre, y
  cualquier worktree nuevo inventa el siguiente libre.

## 2. Alcance

- **Incluye:** un script de entorno idempotente con `-Stop`; documentar `next dev` para
  iterar y `next start` como gate previo al PR; descomentar `npm run test` en CI y
  borrar el comentario obsoleto; generar `.env.local` desde `.env.example` si falta.
- **Excluye (explícito):** migrar a pnpm; Docker o devcontainer; junction de
  `node_modules` entre worktrees; tocar el runner, la DB o el esquema. Cada uno tiene
  su motivo en §5.

## 3. Módulos / piezas

- `scripts/qa-env.ps1` (nuevo): levanta y baja los tres procesos, verifica health,
  guarda PIDs. Si `:5432` no está escuchando, arranca el Postgres embebido
  (`scripts/dev-db.mjs`) y lo anota como propio; si ya está arriba, lo reutiliza y
  no lo baja en `-Stop`.
- `.github/workflows/ci.yml`: descomentar `npm run test`, corregir el comentario.
- `.env.example`: sigue siendo la fuente; el script no lo edita.
- `package.json`: opcional, `"env": "powershell -File scripts/qa-env.ps1"`.

## 4. Stack y dependencias

PowerShell 5.1+ (ya presente en la máquina, y el repo ya tiene `scripts/gh-publish.ps1`
en ese lenguaje). Ninguna dependencia nueva de Node. No se agrega nada al
`package.json` que obligue a reinstalar.

## 5. Diseño

### D1 — Puertos fijos, verificados antes de levantar

**Recomendación:** `3316` fixture, `3200` demo, `3110` app. Si un puerto está tomado, el
script falla con el PID y el comando que lo ocupa, en vez de elegir otro en silencio:
un puerto que cambia por corrida rompe la fila `baseUrl` de la DB y los `repro` del
registro de issues. El `3000` nunca se toca.

### D2 — `-Stop` mata solo lo que levantó

El script escribe `.qa-env.json` (gitignored) con los PIDs que arrancó. `-Stop` mata
esos y solo esos. Nunca un `Stop-Process` por puerto: eso es exactamente lo que hoy
podría matar el `:3000` de otra sesión.

### D3 — `next dev` para iterar, `next start` antes del PR

`next dev` no exige build y recarga solo; `next start` corre el bundle minificado, que
es donde apareció el bug de `page.evaluate` de la etapa 2. Por eso el gate de
producción se queda, pero como paso final y no en cada medición. El script expone
`-Prod` para ese caso.

### D4 — CI corre la suite, sin navegador

Descomentar `npm run test`. Los 110 casos actuales son puros (no abren navegador ni
DB), así que no hace falta instalar Chrome en CI. Un test que necesite navegador debe
saltarse si no hay binario, no fallar: se documenta en `tests/`.

### Alternativas descartadas

- **pnpm:** resuelve el `npm install` de raíz (store global + hardlinks), pero cambia
  lockfile y CI a la vez. Cambio propio, con su PR. No entra acá.
- **Docker / devcontainer:** no está instalado (sin Docker, WSL sin distro), y el
  producto escanea una **carpeta local**: `projects.rootPath` es una ruta Windows y
  `project-writer.ts` escribe parches ahí. Un contenedor Linux obliga a montar el
  objetivo y reescribir esas rutas. Además el checkout vive en OneDrive, que con
  bind-mount + watcher de Turbopack es la peor combinación. Donde sí paga es en CI y
  como contenedor del *objetivo* (fixture + demo), no de la plataforma.
- **Junction de `node_modules`:** cero instalación, pero rompe en silencio el día que
  una rama agrega una dependencia. No.

## 6. Plan de verificación

- `fx-test`: correr el script dos veces seguidas (idempotencia), `-Stop`, y verificar
  que `:3110`, `:3200` y `:3316` quedan abajo y que `:3000` sigue arriba.
- `my-review`: que el script no mate por puerto, que no toque el `:3000`, que los PIDs
  se guarden antes de usarse y que no haya rutas hardcodeadas dentro del script.
- CI: el run de `develop` tiene que mostrar `npm run test` en verde.

## 7. Criterio de aceptación

Un solo comando deja fixture, demo y app arriba y verificados por `health`; `-Stop` los
baja y no toca el `:3000` del checkout principal; el CI corre la suite completa en
verde. Requiere confirmación humana en el chat antes del PR.

**Implementado el 2026-12-02, a pedido explícito del humano** (el pedido pasó de
"dejalo en borrador" a "un humano no puede abrir tres terminales"). Medido:

- `.\scripts\qa-env.ps1` compiló, levantó 5 procesos, creó y mapeó los tres fixtures, y
  imprimió cuatro links con `?project=<id>`.
- Con `:5432` abajo, el mismo comando levantó **6** procesos (incluido el Postgres
  embebido) y la app respondió `health=true` sin abrir otra terminal. Con `:5432`
  ya arriba, imprime `db: :5432 ya estaba arriba, se reutiliza` y no lo toca.
- `http://127.0.0.1:3110/?project=33` abrió directamente "QA · teclado-tapado" ya
  mapeado, con `#buy` tapado por `.overlay` (`style.css:24`) y `[data-testid="skipped"]`
  en `index.html:6`.
- `.\scripts\qa-env.ps1 -Stop` bajó los 5 procesos, dejó `:3110`, `:3314`, `:3316`,
  `:3319` y `:3200` libres, borró `.qa-env.json` y no tocó nada más.
- El script **se negó a arrancar** cuando encontró `:3316` ocupado por un proceso que
  no había levantado: dice PID y comando en vez de pisarlo.
- CI: `npm run test` en `ci.yml`. Los casos con navegador se saltean solos si no hay
  binario.

Falta confirmación humana del criterio; lo de arriba es la corrida, no el cierre.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado [GENERAL]: `$ErrorActionPreference = "Stop"` convierte el stderr de un
  comando nativo (`npm`) en error terminante. Los scripts que invocan `npm` o `node`
  usan `"Continue"` y chequean `$LASTEXITCODE`, como ya hacía `gh-publish.ps1`.
- Fix aplicado [GENERAL]: un junction de `node_modules` hacia otro checkout hace que
  Turbopack rechace compilar ("files outside of the workspace root"). El atajo que
  ahorra el `npm install` rompe el build: no sirve para worktrees que tengan que
  compilar.
- Fix aplicado [LOCAL]: matar por puerto puede bajarse el `:3000` de otra sesión. El
  script guarda los PIDs que levantó y `-Stop` mata solo esos.
- Qué sección de este spec cambia por el fix: §5 (se agregaron `-Status`, `-NoMap`,
  `-Rebuild`, `-SkipDemo`, el alta automática de los proyectos y el link con
  `?project=`) y §7.
- Test anti-regresión que lo cubre: la negativa a arrancar con un puerto ocupado y el
  `-Stop` acotado por PID; ambos medidos en §7.
