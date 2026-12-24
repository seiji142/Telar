# Comandos Personalizados

## Comandos slash custom

Este proyecto **no define comandos slash**. Crear uno requiere un archivo en
`.opencode/commands/<nombre>.md` o una sección `command` en `opencode.json`; ninguno
de los dos existe. Los built-in de OpenCode son `/init`, `/undo`, `/redo`, `/share`, `/help`.

## Worktrees (una rama por sesión)

Un checkout tiene **un solo `HEAD`**: si una sesión se cambia a `feature/x`,
la otra commitea sobre esa rama sin enterarse. Por eso toda feature va en un
worktree, que trae carpeta, rama y `HEAD` propios.

- **La carpeta principal vive en `develop`.** No se checkoutea una
  `feature/*` ahí, nunca.
- **Toda `feature/*` se trabaja en un worktree**, y el orden importa:
  1. `worktree_create` (MCP opencode). Nace *detached*: todavía no tiene rama.
  2. `session_move` (MCP opencode) a la carpeta que devolvió. **La sesión se
     muda ahí.** Saltear este paso deja la sesión en la carpeta compartida:
     el `git -C` commitea en la rama correcta mientras las rutas relativas,
     los permisos y `grep`/`glob` siguen apuntando a `develop`.
  3. `git_crear_rama` (MCP git_publisher) ya desde adentro: crea la rama **y**
     posiciona. Desde la carpeta principal ese mismo tool es el que roba el
     `HEAD` de la otra sesión; desde el worktree no toca a nadie.
- **La ruta no se escribe acá**: la resuelve la config global
  (`worktree.directory`). Una ruta hardcodeada se rompe en silencio al mudar
  de máquina.
- **Una tarea por worktree**, una sola rama.
- Trabajos independientes sobre `develop` no necesitan worktree: van en la
  carpeta principal, que ya está en `develop`.

Guard de rama (ver `.ai/rules.md` §10): al empezar, declarar
`git rev-parse --show-toplevel` y `git branch --show-current`; en la carpeta
principal, `git_ver_estado` antes de **cada** commit.

**`session_move` no mueve al MCP git_publisher.** El server resuelve el repo
desde su propio cwd, que puede ser el worktree anterior: pasó el 2026-12-11 —
`git_crear_rama` después de `session_move` creó la rama en el worktree vecino y
dejó la sesión detached. Después de crear la rama, `git_ver_ramas` muestra en
qué carpeta quedó cada una (`(ruta)` al lado): si no es la tuya, se corrige con
`git -C <otro-worktree> checkout <su-rama>` y `git checkout <la-tuya>` desde el
tuyo, antes de commitear.

Al cerrar la tarea, el worktree se borra con `git_worktree_eliminar`
(MCP git_publisher): rehúsa por defecto (árbol sucio / carpeta no vacía). No
borrar a mano con `Remove-Item`/`rm`.

`force` está autorizado para un cierre limpio (decisión humana del 2026-12-10):
tras el merge, con la rama ya integrada y el árbol sin cambios, la carpeta sigue
teniendo `node_modules/`, `.env.local` y `.next/`, y sin `force` la tool no la
borra. `force` **no** autoriza descartar trabajo: si hay cambios sin commitear o
la rama no está mergeada, se investiga antes de tocar nada.

Cada worktree necesita su propio `.env.local` (está en `.gitignore`): sin
`DATABASE_URL`, `npm run build` falla con `DATABASE_URL is required`.

**Antes** de borrar, la sesión vuelve a la carpeta principal con
`session_move`. Si no, su cwd vive dentro del worktree y el borrado en Windows
choca con un proceso vivo: la propia tool lo documenta (hace evict de los
hijos que tienen cwd adentro). El orden es: merge → `session_move` → borrar.

## Entornos: desarrollo y test

Dos entornos, dos propósitos, cero solapamiento de puertos:

| | Desarrollo | Test |
|---|---|---|
| Comando | `.\scripts\qa-env.ps1` | `.\scripts\qa-test.ps1` |
| Qué sirve | el checkout donde lo corrés (`next start`) | una revisión fija de `C:\dev\qa-test\app` (`develop` o `-Ref`) |
| URL | `http://127.0.0.1:3110` | `http://127.0.0.1:3300` |
| Base | `app_db` en `:5432` (cluster del checkout) | `app_db_test` en `:5433` (cluster propio) |
| Proyectos | lo que mapees | `qa/projects.json` de la revisión desplegada |

Reglas:

- **La app no se levanta a mano.** Un `next start` manual compitió con el
  entorno real el 2026-12-11 y la URL sirvió un build viejo de otro checkout
  mientras el cambio se medía en un worktree. Se usa `qa-env.ps1` (desarrollo)
  o `qa-test.ps1` (test).
- `qa-test.ps1` imprime `sirviendo <ref>@<sha>`: si algo se rompe, sabés qué
  revisión estabas mirando.
- **Toda validación funcional o pre-PR usa targets del catálogo**
  (`qa/projects.json` de la revisión desplegada). No se crean proyectos por
  API a mano en `app_db_test` ni se levantan fixtures con `Start-Process` fuera
  del entorno; si falta un target, se declara en el catálogo y se despliega.
  Los catálogos locales (`<QA_TEST_ROOT>/projects.json`) solo pisan campos de
  slugs ya declarados en el versionado, nunca agregan targets nuevos.
- Puertos reservados del test, derivados del catálogo: app `3300`, base `5433`,
  demo `3301`, fixtures `3320`-`3325`, seguridad `3326`-`3329` (vulnerable,
  propose, healthy, passive). El bloque de desarrollo
  (`3110/3200/3314/3316/3319/5432`) no se toca.
- Los targets con `setup` son copias mutables en
  `<QA_TEST_ROOT>\targets\<slug>` (por defecto `C:\dev\qa-test\targets\...`)
  que el deploy recrea y resetea desde el fixture versionado en cada corrida
  (fixture + `tsconfig` + TypeScript copiado + commit base git). No se editan a
  mano ni se guardan dentro del checkout versionado; `-Stop` no las borra.
  La regla `linkTypescript` sigue valiendo solo para targets dentro del
  checkout; los mutables usan `setup.copyTypescript`.
- `-Status` muestra cada target del catálogo con su puerto y dueño.
- `-Stop` baja solo los PIDs que anotó el script y sus descendientes vivos
  (p. ej. el `start-server.js` de `next dev` o el postgres hijo), espera que
  los puertos queden libres y nunca mata por puerto. `-Prune` borra los
  proyectos cuya carpeta ya no existe; sin `-Prune` no se borra nada.
- Un target del catálogo con `ephemeral: true` ausente es un aviso; uno estable
  ausente aborta el deploy antes de mapear. Un puerto reservado ocupado por un
  proceso ajeno falla con dueño/PID y comando.
- Las funciones compartidas (puertos, estado, health, stop) viven en
  `scripts/qa-lib.ps1`; si arreglás un bug ahí, arregla los dos entornos.

## Clasificacion del cambio: ODD por defecto, SDD cuando se dispara

Todo cambio autorizado se clasifica ANTES de escribir codigo. Por defecto va
en modo ODD: la evidencia vive en el commit. La spec
(`docs/specs/<tema>.md`) se escribe solo cuando se dispara. No hay tercera via.

### Prueba de reanudacion (decide; el tamano no)

ODD es el default cuando se cumplen las tres:
1. **Entendido**: no queda ninguna decision de producto abierta.
2. **Riesgo contenido**: no toca ningun escalador duro.
3. **Reanudable**: enumera las decisiones abiertas. Si alguna no se resuelve
   con el pedido o con `git diff` (incluida cualquier convencion que tengas
   que suponer), entonces el cambio no es reanudable.

### Disparador de SDD (dos clausulas, ambas verificables)

El cambio pasa a modo SDD -spec completo, y FICHA si hay entregable- cuando:
1. **Toca un escalador duro** de la lista de abajo, aunque sea una linea; o
2. **Falla alguna** de las tres preguntas de reanudacion.

Ninguna otra cosa dispara SDD: ni el tamano, ni la cantidad de archivos, ni
la sensacion de que el cambio "parece grande".

El conteo de archivos, lineas, tests o tareas NUNCA decide: un cambio de
una linea en auth es SDD; uno de 20 en un README puede ser ODD.

Al partir trabajo para un subagente, la unidad sugerida ronda las 400
lineas: con "cuatro ladrillos" no intenta una torre, hace una casita. Es un
freno a la sobreingenieria, no un limite de calidad ni un gate: una tarea
mas grande no falla el PR, solo se divide.

### Escaladores duros (siempre SDD)

Seguridad/auth, datos o migraciones, contratos de API que otros consumen,
dependencias nuevas, CI/workflows, crypto, permisos de `opencode.json`,
reglas y roles (`.ai/system.md`, `.ai/rules.md`, `.ai/commands.md`,
`.ai/agents.md`) o skills (`.agents/skills/`), operaciones irreversibles,
y `scripts/`.

La lista se cierra con su borde negativo: un escalador **cuenta cuando el
cambio lo modifica**. Si el pedido solo lo **menciona** -preguntar que dice
`.ai/commands.md`, reportar un bug del `ci.yml`, citar un skill para explicar
otra cosa- no es SDD: no hay nada del escalador que cambie. Mover o renombrar
si es SDD: rompe a sus lectores aunque su contenido no cambie.

### Que entrega cada modo

| | SDD | ODD |
|---|---|---|
| Documento | spec + FICHA | ninguno |
| Evidencia | §6, §7 y §8 del spec | commit + resultado observado en el chat |
| Verificacion pre-PR | obligatoria | obligatoria (identica) |
| Auditoria, si el proyecto la define | segun sus disparadores | segun sus disparadores |

La auditoria corre en un **proceso aparte** (rol 3 de `.ai/agents.md`): un
auditor que hereda el contexto del implementador revisa su propia version del
problema. Mientras no exista un agente auditor propio, el aislamiento minimo
es `opencode run --standalone` o una sesion nueva del humano, sin pegarle esta
conversacion.

En ODD la evidencia vive en el commit: asunto en imperativo y en el cuerpo
`ODD: <por que> / <que se observo>`. Sin esa linea no es ODD: es un cambio
sin evidencia.

### Prohibido

- Usar ODD para saltarse el criterio de aceptacion explicito del usuario.
- Declarar ODD despues de implementar para justificar la falta de spec.
- Partir un cambio SDD en varios ODD para esquivar el spec.

## Validacion pre-PR (obligatoria, bloqueante)

NINGUN PR se abre sin completar la checklist de su variante, sin excepciones
por "cambio chico". Este proyecto tiene UI (Next.js) y codigo de servidor, asi
que un cambio de interfaz usa **Variante A** y el resto **Variante B**.

### Variante A — cambio visual (rutas, componentes, estilos)

1. [ ] `npm run build` en verde (compila y typechea).
2. [ ] `npm run dev` + verificacion en navegador real: la pantalla tocada
   responde como se espera, en desktop 1280x720 y mobile 375x812.
3. [ ] Si el cambio toca un flujo mapeado: `Mapear` (0 tokens) y el flujo
   queda en `OK`, o el motivo del cambio de estado esta explicado.
4. [ ] Capturas antes/despues reales cuando el cambio es visual.
5. [ ] OK visual EXPLICITO del usuario (ver criterio mas abajo).

### Variante B — codigo no visual (scripts, tests, tooling)

1. [ ] Tests en verde en local: `npm run test` (cuando exista suite).
   1b. [ ] Si el cambio toca dependencias: `npm ci` limpio + suite verde
   (el "verde local" con entorno heredado es falso verde).
   1c. [ ] Si el producto corre en otro SO/entorno: pruebas alli (el
   verde en el SO del agente no transfiere).
2. [ ] Lint y tipos: `npm run lint`, `npm run typecheck` sin errores.
3. [ ] Suites que golpean servicios externos (Groq, Chromium) NO corren en CI;
   si el cambio las toca, corrida local + evidencia en el PR.
4. [ ] Criterio de aceptacion EXPLICITO del usuario en el chat.
   Sin ese mensaje, NO hay PR.
   Cuenta: una frase sobre el CAMBIO ("el endpoint devuelve 200", "el
   typo ya no esta", "el kit quedo integrado").
   No cuenta: la orden de publicar ("abre el PR", "mergea", "subilo"):
   autoriza la accion, no acepta el resultado.

### Cierre

5. [ ] Tras cada fix: repetir pruebas afectadas + auditoría si toca sus
   disparadores (ver `.ai/agents.md` rol 3). Un fix sin re-verificación
   no existe.
6. [ ] Abrir el PR via `scripts/gh-publish.ps1` (SIN `-Merge` todavia).
7. [ ] CI en verde en el PR (obligatorio; `main` lo exige por proteccion).
8. [ ] Recien entonces: merge via script (`-Merge`) -> verificar merge ->
   changelog + replan documentado.

Regla: el riesgo percibido NUNCA saltea pasos. Lo que no tiene evidencia
(segun su variante + CI verde) se considera NO verificado.

## Publicacion (PRs y merges)

OBLIGATORIO: NUNCA uses `gh pr create` / `gh pr merge` directos.
Todo PR y merge pasa por `scripts/gh-publish.ps1` (ejecutar desde la raiz del repo).

| Tarea | Comando |
|-------|---------|
| PR + merge `feature/x` -> `develop` | `.\scripts\gh-publish.ps1 -Rama feature/x -Base develop -Merge` |
| PR + merge `develop` -> `main` | `.\scripts\gh-publish.ps1 -Merge` |
| Solo crear PR (sin mergear) | Mismo comando sin `-Merge` |

Fuente del flujo: `Proyecto AI/templates/gitflow-scaffold` (kit 2026.11.27).
