---
titulo: Aislamiento del parche en un worktree antes de tocar el proyecto
estado: implementado  # borrador | aprobado | implementado
entradas:
  - `docs/specs/gate-typecheck.md` D1: hoy el orden es escribir → compilar → revertir, y ese spec documentó la ventana en que el archivo roto está en disco.
  - Roadmap fase 4 (`src/lib/architecture-audit.ts`): "Aislamiento con git worktree, gate tsc --noEmit y rollback atómico", prioridad crítica. El gate ya está; falta el aislamiento.
  - Medición 2026-12-02: `npm install` por worktree 54-60 s (`.ai` ya descartó el junction de node_modules).
  - Entorno de test con 7 targets, incluido `qa-demo-shop` (Next real, 4 rutas) para medir.
salidas:
  - El parche se aplica primero en un worktree del proyecto auditado, se compila ahí, y solo si compila se copia al proyecto real.
  - Un proyecto que no es repo git sigue funcionando como hoy, y el veredicto lo dice.
dependencias:
  - src/lib/repair-sandbox.ts (nuevo)
  - src/app/api/repairs/run/route.ts (usa el sandbox para aplicar el parche)
  - src/lib/repair-agent.ts (el hook de escritura apunta al sandbox)
  - src/db/schema.ts (tipo del veredicto, sin migración: `patches` es `jsonb`)
tablas_impactadas: []
criterio_aceptacion: Con un proyecto auditado git, durante una reparación la carpeta real no cambia hasta que el parche compila en el worktree; si no compila, el archivo real nunca se modificó. Un proyecto sin git se comporta como hoy y el panel lo informa.
---

# Aislamiento del parche en un worktree antes de tocar el proyecto

## 1. Problema

Hoy el reparador escribe el parche directo en la carpeta del proyecto auditado y
recién después compila; si falla, restaura. El spec del gate documentó esa
ventana a propósito, porque un worktree sin `node_modules` cuesta 54-60 s de
instalación y el loop tiene 14 turnos.

El resultado es una promesa a medias: el build no queda roto al final, pero
durante segundos el proyecto del usuario sí lo estuvo, y un corte en el medio
(matar el proceso, cerrar la terminal, un timeout) deja el archivo roto sin
nadie que lo restaure.

### Fallas conocidas

- La restauración depende de que el proceso siga vivo: no hay transacción.
- Playwright puede medir la página con el archivo roto en disco si el navegador
  llega antes que el gate.
- El roadmap promete "cero riesgo en la rama principal del desarrollador", y hoy
  el riesgo está mitigado, no eliminado.

## 2. Alcance

- **Incluye:** un sandbox por proyecto con `git worktree`, el parche aplicado ahí,
  `tsc --noEmit` en el sandbox, y la copia al proyecto real solo si compila. El
  veredicto viaja en el parche (igual que el gate).
- **Excluye (explícito):**
  - **Servir el worktree para correr Playwright ahí.** Decisión humana del
    2026-12-11: el veredicto sigue midiendo el proyecto real; aislar la
    verificación visual pide levantar un servidor por reparación y cambia el
    significado de "verde". Queda como fase posterior.
  - El junction de `node_modules` entre el proyecto y el sandbox (rompe
    Turbopack; ya descartado).
  - Aislamiento para proyectos que no son repo git: no existe worktree sin git.
    Se comportan como hoy.
  - **Contener código malicioso.** `npm ci` en el sandbox ejecuta los scripts de
    instalación del proyecto auditado: el sandbox aísla *archivos*, no procesos.
    Es el mismo riesgo que correr el proyecto, y los proyectos son rutas locales
    que eligió el humano.
  - Concurrencia: dos reparaciones simultáneas sobre el mismo proyecto comparten
    sandbox; la app es de un solo usuario y no se resuelve acá.

## 3. Módulos / piezas

- `src/lib/repair-sandbox.ts` (nuevo): `ensureSandbox`, `sandboxPathFor`,
  `seedSandbox`, `writeInSandbox`, `isolationActive`.
- `src/app/api/repairs/run/route.ts`: el hook `applyPatchToDisk` escribe en el
  sandbox; `gatePatch` compila el sandbox; al aprobar, se promueve el archivo.
- `src/lib/repair-agent.ts`: no cambia su contrato; sigue llamando al hook.
- `src/db/schema.ts`: `RepairPatch.isolation?: { kind, reason? }`.
- `src/lib/repair-status.ts` (nuevo): el veredicto de la corrida
  (`verified | partial | failed`) mira hallazgos resueltos **y** checks de
  auditoría que dejaron de fallar (solo si la verificación fue real).
- `src/lib/repair-promote.ts` (nuevo): copia el parche al proyecto y lo deja solo
  si el proyecto sigue compilando (D7).
- `src/components/StatusPill.tsx`: muestra el aislamiento junto al veredicto del
  gate (verde cuando el parche se probó en un worktree, gris con el motivo
  cuando no).

## 4. Stack y dependencias

`git worktree add` mediante `execFile` sin shell, con timeout. `npm` en Windows
es un `.cmd` y `execFile` no lo puede arrancar (`ENOENT`): se invoca su CLI con el
mismo `node` del proceso, así la llamada sigue siendo sin shell y el timeout mata
lo que arrancó. `node:fs` para copiar archivos. Nada nuevo en `package.json`.

## 5. Diseño

### D1 — El sandbox vive fuera del proyecto auditado

`<storage>/worktrees/<projectId>` (ya existe `storage/`, ignorado por git de
Telar). Un worktree **dentro** del proyecto del usuario le ensucia el árbol y le
aparece en su `git status`: inaceptable. Se crea con
`git worktree add --detach <ruta> HEAD` y se reutiliza entre reparaciones del
mismo proyecto; al reutilizarlo se mueve al `HEAD` actual del proyecto
(`checkout -f --detach`), porque un worktree que se queda en el commit con el que
nació juzga código viejo. El `-f` solo descarta lo que vive en el sandbox.

Como el sandbox cuelga de `storage/` del proyecto que lo hospeda y adentro hay
código de **otro** proyecto, `storage` queda excluido del `tsconfig.json` y del
lint de Telar: sin eso, el build propio compila ajena con nuestras rutas.

### D2 — `npm install` se paga una vez por proyecto, no por parche

La primera vez que se necesita el sandbox se instala (`npm ci` si hay lockfile).
Se repite solo si cambia el hash de `package-lock.json`. Es la diferencia con el
loop de 14 turnos: acá la instalación es por proyecto y por cambio de
dependencias, no por turno.

### D3 — El sandbox aproxima el estado del usuario, no lo clona

Un worktree sale de `HEAD`, no del árbol de trabajo. Si el usuario tiene cambios
sin commitear, el sandbox no los tiene. Por eso, antes de compilar, se copian al
sandbox **los archivos involucrados** con su contenido actual (el que el
reparador ya leyó). Limitación conocida y documentada: si un archivo no
involucrado tiene cambios locales que rompen el tipo, el sandbox puede reportar
un error que el proyecto real no tiene. Se prefiere ese falso negativo a tocar
la carpeta real.

### D4 — Promover es copiar, y solo tras compilar

Si el sandbox compila, el archivo se copia al proyecto real y **después** corre
la verificación de flujo, como hoy. Promover es una copia de archivo: no hay
commit, no hay merge, no se toca el índice del usuario.

### D5 — Sin git, se comporta como hoy y lo dice

`isProjectRepo` (ya existe `projects.framework`, no, se detecta `.git`). Sin git
no hay worktree: el parche se escribe en el proyecto, se compila y se restaura
como en `gate-typecheck.md`. El veredicto queda con `isolation: "none"` para que
el panel no sugiera una garantía que no existe.

### D6 — Sin compilador no hay aislamiento

Un parche dentro de un árbol que no puede compilar no puede ganar su salida: el
gate responde `skipped` y, si el sandbox fuese la única copia, el parche se
descartaría mientras el run dice que se aplicó. Por eso, si la línea base del
sandbox es `skipped` (sin `tsconfig` o sin TypeScript instalado), el aislamiento
se desactiva: se escribe en el proyecto como en D5 y el badge lo dice
(`sin compilador`). Lo mismo cuando las dependencias no se pudieron instalar
(`dependencias-fallaron`).

### D7 — La promoción vuelve a compilar el proyecto real

El sandbox es un primer filtro, no una prueba sobre el árbol real: sale de `HEAD`
más los archivos involucrados (D3), mientras el proyecto puede tener cambios
locales en otros archivos y sus propios `node_modules`. El spec de D3 admitía la
dirección benigna (el sandbox reporta un error que el proyecto no tiene); la otra
—compila en el sandbox y rompe el proyecto al copiarse— dejaría al humano con el
árbol roto y el panel en verde.

Por eso, al promover, se compila el proyecto **antes** de copiar (línea base),
se copia, y se compila otra vez: si el parche agregó un error ahí, el archivo
vuelve a sus bytes anteriores y el parche se rechaza con
`reason: "errores-en-el-proyecto"`. Cuesta dos compilaciones por parche
aceptado; es el invariante que `gate-typecheck.md` ya había comprado, y el
sandbox solo saca el caso común de la carpeta real.

### D8 — Una reparación a la vez por proyecto

Dos corridas del mismo proyecto comparten sandbox y la segunda lo reinicia: la
primera compilaría un árbol sin su propio parche y promovería bytes que nadie
verificó (medido por el auditor). El route rechaza la segunda con 409 y el
candado se libera en `finally`. Es estado del proceso: sirve para un `next start`
de un usuario, que es lo que es la app; un despliegue multi-worker pediría un
candado real.

### Alternativas descartadas

- **Copiar el proyecto entero a un temporal:** duplica `node_modules` y datos en
  cada corrida; el worktree comparte los objetos de git y eso es gratis.
- **Junction de `node_modules`:** ya medido, rompe Turbopack.
- **Servir el worktree y medir ahí:** excluido en alcance (decisión humana).

## 6. Plan de verificación

- **Que ejecuta `fx-test`:** unitarios del módulo con un runner inyectable
  (sandbox creado/reutilizado, install una sola vez por hash, promote solo tras
  ok, proyecto sin git → `isolation: "none"`). Corrida real en el entorno de
  test con `QA · ts-badge` y `QA · demo shop`.
- **Corrida medida:** hash del archivo real antes y después de un parche que no
  compila → **idéntico**; el mismo archivo con un parche sano → cambia una vez,
  cuando el veredicto del sandbox es `ok`.
- **Auditoría (rol 3):** toca filesystem de proyectos ajenos y ejecuta `git`.
  Puntos: el sandbox no puede escribirse dentro del proyecto auditado; rutas
  validadas contra el root del sandbox; symlinks que escapan; `git worktree
  remove` sin `--force` si hay cambios; nunca `git clean`.

  **Resultado (2026-12-12): aprueba, sin bloqueantes.** El auditor reprodujo los
  tres vectores con código real (escape de ruta por `..`/absoluta/UNC/junction,
  inyección de comandos, veredicto falso por parche no aplicado) y ninguno pasó.
  Dejó seis menores; cuatro se corrigieron en este cambio: concurrencia entre dos
  corridas del mismo proyecto (D8), `partial` sobre datos heurísticos (ahora
  exige `engine === "playwright"`), `checkout -f` fallido que se ignoraba (D3) y
  la promoción sin re-compilar el proyecto real (D7). Quedan dos anotados como
  deuda: `writeProjectFile` no tiene el guard de symlink del sandbox (pre-existente,
  ahora en el camino de promoción) y `storage/worktrees/<id>` no se limpia al
  borrar el proyecto (disco, no seguridad). *(Ambas resueltas el 2026-12-14:
  guard de symlink por ruta real en `project-writer.ts` y poda del worktree en
  `DELETE /api/projects/[id]`.)*
- **Que revisa `my-review`:** que el fallback sin git no mienta, que el promote
  no copie archivos fuera del proyecto, y que el veredicto de aislamiento no se
  renderice como éxito cuando es `none`.

### Medido el 2026-12-11

- `tests/repair-sandbox.test.ts`: 15 casos (sin git → `none`; worktree creado
  fuera del proyecto y reutilizado; install una vez y de nuevo al cambiar el
  lockfile; sandbox dentro del proyecto rechazado; escritura que escapa
  rechazada; **un symlink que apunta afuera no se escribe**; siembra de archivos
  involucrados; `isolationActive` solo con worktree listo; dependencias fallidas
  → `ready: false`; **install real de `npm` en Windows**; worktree reutilizado
  que sigue el `HEAD` nuevo del proyecto; **una corrida por proyecto**; **un
  worktree que no se puede mover no da veredicto**; `storage/` excluido del build
  propio).
- `tests/repair-promote.test.ts`: 6 casos (compila y se queda; el proyecto real
  agrega un error → vuelve el original; proyecto ya roto sin error nuevo; sin
  compilador se escribe y se dice; compilador que desaparece; duración sumada).
- `tests/repair-status.test.ts`: 7 casos (incluye "sin parche es `failed`",
  "sin medir no hay mejora").
- Corrida de integración con un repo git real (proyecto temporal, `tsconfig`,
  `typescript` por junction dentro del sandbox):

  | Paso | Resultado |
  |---|---|
  | `ensureSandbox` | `kind: "worktree"`, root fuera del proyecto, `ready: true` |
  | Parche roto escrito en el sandbox | gate `failed · TS2322` |
  | Promoción | `isolationActive` decide; el sandbox no listo no promueve |
  | **Hash del archivo real antes/después** | **idéntico** (`1 + 1` intacto) |
  | Archivo en el sandbox | con el parche roto |

- Suite completa: 200/200. `typecheck` y `build` limpios, `lint` 0 errores.

- **Corrida real en el entorno de test** (`QA · demo shop`, defecto plantado de
  16×16 que viola WCAG 2.5.8, `FLW-03 /checkout`):

  | Paso | Resultado |
  |---|---|
  | Hallazgo medido antes | `target-size: 1 elementos < 24px` |
  | `ensureSandbox` | `kind: "worktree"`, TypeScript presente tras el install |
  | Parche del modelo | `src/app/globals.css`, gate `ok` **dentro del worktree** |
  | `isolation` en el parche | `worktree` |
  | **Hash del CSS real antes/después** | **distinto** (se promovió al compilar) |
  | Re-medición del flujo | `target-size: pass=True` |

- **Medido el 2026-12-12, parche que NO compila en el sandbox real del entorno
  de test** (mismo `storage/worktrees/10`, heredado de la corrida anterior):

  | Paso | Resultado |
  |---|---|
  | `ensureSandbox` | `worktree`, `ready: true`, `isolationActive: true` |
  | Parche roto en `src/app/page.tsx` (tipos) | escrito **solo** en el sandbox |
  | Gate | `failed · TS2322` (`string` no asignable a `number`) |
  | **Hash de `page.tsx` real** | **idéntico** |
  | Contenido del sandbox | con el parche roto |
  | Sandbox restaurado | compila `ok` |

  La corrida anterior, sin `--include=dev`, había caído a
  `isolation=none/sin-compilador`: el sandbox no tenía compilador y el parche se
  escribió directo. Es la diferencia que el badge muestra, y por eso se mide.

## 7. Criterio de aceptación

Con un proyecto auditado git y un parche que **no compila**, la carpeta real no
se modifica (hash igual antes y después) y el panel informa el error del sandbox;
con un parche que compila, el archivo real se actualiza una sola vez y el flujo
se verifica como hoy. Un proyecto sin git se comporta como antes y el panel dice
`isolación: ninguna`. Lo confirma el humano en el chat antes del PR.

## 8. Lecciones del fix (DESPUES de implementar, obligatorio)

- Fix aplicado [LOCAL]: medir "el archivo real no cambió" pide comparar el hash,
  no mirar el contenido: el hash es la prueba que no se puede redactar a mano.
  La corrida de integración lo deja explícito (idéntico antes y después).
- Fix aplicado [LOCAL]: el sandbox necesita su propio `node_modules`; en un
  proyecto sin `package.json` no hay nada que instalar y el gate cae a
  `skipped`. Es correcto, pero conviene saberlo antes de leer un `skipped` como
  fallo del aislamiento.
- Fix aplicado [LOCAL]: la línea base se mide **en el sandbox**, no en el
  proyecto real. Medirla en un lado y compilar en el otro comparaba árboles
  distintos, justo lo que D3 admite como aproximación.
- Fix aplicado [LOCAL]: la primera versión de los tests no simulaba lo que hace
  `git worktree add` (checkout de HEAD) ni lo que deja `npm install`
  (`node_modules`), así que probaba un sandbox vacío. El stub ahora imita esas
  dos cosas.
- Fix aplicado [LOCAL]: `execFile("npm")` en Windows da `ENOENT` porque `npm` es
  `npm.cmd`. El sandbox quedaba sin `node_modules` y el gate decía `skipped`
  mientras el proyecto real sí tenía TypeScript: un verde falso. Se invoca
  `npm-cli.js` con el mismo `node`; lo cubre un test que **realmente instala**.
- Fix aplicado [LOCAL]: un sandbox sin compilador no puede promover nada. La
  primera versión aceptaba `skipped` sin copiar el parche al proyecto: el run lo
  contaba como aplicado. Ahora `skipped` en el sandbox desactiva el aislamiento
  (D6) y el parche va directo al proyecto, como antes.
- Fix aplicado [LOCAL]: un lockfile sin paquetes no deja `node_modules`; el
  marcador `.qa-deps` solo se confía junto a la carpeta, y la carpeta se crea
  vacía tras instalar para no reinstalar en cada corrida.
- Fix aplicado [LOCAL]: el sandbox cuelga de `storage/` del proyecto que lo
  hospeda, y el build propio compila `**/*.ts`: escaneaba el checkout del demo
  con las rutas de Telar y rompía `next build` en el entorno de test. `storage`
  queda excluido en `tsconfig.json` y `eslint.config.mjs`, con test que lo fija.
- Fix aplicado [LOCAL]: un worktree reutilizado se queda en el commit con el que
  nació; el veredicto juzgaba el árbol de ayer. El reuso ahora hace
  `checkout -f --detach` al `HEAD` del proyecto, con test real de git.
- Fix aplicado [LOCAL]: `npm ci` bajo `NODE_ENV=production` no instala
  devDependencies, así que el sandbox quedaba sin TypeScript y el aislamiento se
  apagaba solo. Ahora el install lleva `--include=dev` y las flags forman parte
  del marcador: cambiarlas fuerza reinstalar.
- Fix aplicado [LOCAL]: "corrida exitosa" no es "el flujo quedó OK". Un parche
  que arregló una métrica de auditoría (target de 16→24px) con el flujo aún en
  ADVERTENCIA por ruido de consola se reportaba `failed`, contradiciendo la
  pantalla. El veredicto vive en `repair-status.ts` y compara checks fallidos
  antes/después (`partial` cuando bajó), solo si la verificación fue la real:
  el heurístico devuelve todos los checks verdes por construcción.
- Fix aplicado [LOCAL]: el sandbox no prueba el árbol real. La promoción compila
  el proyecto antes y después de copiar y revierte si el parche agregó un error
  ahí (D7); sin eso, un cambio local en un archivo no involucrado podía dejar el
  árbol roto con el panel en verde.
- Fix aplicado [LOCAL]: dos corridas del mismo proyecto compartían sandbox y la
  segunda borraba el parche staged de la primera, que luego compilaba sin él y lo
  promovía (reproducido por el auditor con git real). El route responde 409 (D8).
- Fix aplicado [LOCAL]: un `checkout -f` fallido se ignoraba y el gate compilaba
  el commit anterior, aceptando contra código viejo. Ahora no hay veredicto (D3).
- Qué sección de este spec cambia por el fix: §3, §4, §5 (D1, D3, D6, D7, D8), §6 y §8.
- Test anti-regresión que lo cubre: `tests/repair-sandbox.test.ts` completo.
