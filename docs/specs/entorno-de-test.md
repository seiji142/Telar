---
titulo: Entorno de test único, con URL fija y catálogo de proyectos
estado: implementado  # borrador | aprobado | implementado
entradas:
  - El 2026-12-11 la URL de trabajo sirvió un build viejo del checkout principal (`next start` desde `...\telar`), mientras el cambio se medía en un worktree. Hubo que levantar otro puerto para probar el gate de compilación.
  - `scripts/qa-env.ps1` fija puertos (app 3110, demo 3200, fixtures 3314/3316/3319) y crea los proyectos de fixture por nombre, pero depende del checkout desde donde se corre.
  - `scripts/dev-db.mjs` guarda el cluster en `<checkout>/.pgdata`, puerto `PGD_PORT` (5432) y base `PGD_DATABASE` (app_db).
  - `DELETE /api/projects/[id]` existe y arrastra flujos, archivos y reparaciones.
  - Decisión humana 2026-12-11: la base de test es propia; los proyectos que se testean viven en `C:\dev\wt\` y se borran.
salidas:
  - `scripts/qa-test.ps1` que deja el entorno de test arriba, idempotente, con `-Status`, `-Stop` y `-Prune`.
  - `qa/projects.json`: catálogo versionado de los proyectos que se testean.
  - Una carpeta reusable (`QA_TEST_ROOT`, defecto `C:\dev\qa-test`) con el checkout, su base, su estado y sus logs.
dependencias:
  - scripts/qa-test.ps1 (nuevo)
  - scripts/qa-lib.ps1 (nuevo, funciones compartidas con qa-env.ps1)
  - qa/projects.json (nuevo)
  - scripts/qa-env.ps1 (pasa a usar la lib, sin cambiar su comportamiento)
  - .env.example (documenta `QA_TEST_ROOT` y la base de test)
tablas_impactadas: []
criterio_aceptacion: Un comando deja `http://127.0.0.1:3300` sirviendo una revisión impresa (sha) con su catálogo de proyectos mapeado, sin tocar el entorno de desarrollo (3110/5432); correrlo dos veces no duplica nada; `-Stop` baja solo lo suyo y `-Prune` borra los proyectos cuya carpeta ya no existe.
---

# Entorno de test único, con URL fija y catálogo de proyectos

## 1. Problema

Hoy no existe un entorno de test. Existe un script que levanta la app **desde el
checkout donde lo corrés**, sin importar qué build está compilado, y una URL que
cualquier proceso puede tomar. El 2026-12-11 eso costó una sesión entera: la app
en `:3110` era el build de ayer del checkout principal y el cambio bajo prueba no
estaba ahí.

Los proyectos, además, envejecen mal: la mayoría de los que se testean viven en
`C:\dev\wt\` y se borran al cerrar la tarea. Las filas quedan apuntando a rutas
muertas y el panel sigue mostrando flujos de código que ya no existe. Hoy hay tres
así (`tienda-norte-web`, `clinica-pulse-portal`, `finflow-billing` → `~/proyectos/...`).

### Fallas conocidas

- `qa-env.ps1` compila el checkout desde donde corre. Si ese checkout es un
  worktree temporal, el proyecto de fixture queda apuntando a una carpeta que se
  va a borrar.
- El puerto 3110 no tiene dueño único: el script se niega si está ocupado, pero
  nada impide que otra sesión lo ocupe con un build distinto.
- No hay forma de saber qué revisión está sirviendo la URL.
- Borrar una carpeta de `C:\dev\wt` no borra el proyecto, ni avisa.

## 2. Alcance

- **Incluye:** el entorno de test como carpeta reusable, su base propia, el
  catálogo de proyectos, el alta/actualización/poda de proyectos, y los estados
  `-Status` / `-Stop` acotados a sus propios PIDs.
- **Excluye (explícito):**
  - Docker o contenedores: no están instalados en esta máquina y el producto
    escanea rutas Windows (decisión ya tomada en `entorno-de-verificacion.md`).
  - Copiar los targets de `C:\dev\wt` a una carpeta estable: `npm install` de
    54-60 s por copia y una copia que envejece al primer commit. Se auditan donde
    están, mientras existen.
  - Migrar o tocar la base de desarrollo. El entorno de test tiene su propio
    cluster en otro puerto.
  - CI. El entorno es local.
  - Cambiar los puertos ni el comportamiento de `qa-env.ps1` (sigue siendo el
    helper de desarrollo). Sí cambia **qué registra**: deja de crear los
    proyectos de fixture por su cuenta; lo que se testea se declara en el
    catálogo del entorno de test.

## 3. Módulos / piezas

- `scripts/qa-test.ps1` (nuevo): deploy idempotente, `-Status`, `-Stop`, `-Prune`,
  `-NoMap`, `-Ref <rama|sha>`, `-Root <ruta>`.
- `scripts/qa-lib.ps1` (nuevo): `Test-Port`, `Get-PortOwner`, `Wait-Health`,
  `Wait-Port`, estado (`Save-State`/`Get-State`), `Stop-Env`. Las mismas funciones
  que hoy viven dentro de `qa-env.ps1`, que pasa a hacer dot-source de la lib.
- `qa/projects.json` (nuevo): catálogo versionado.
- `.env.example`: documenta `QA_TEST_ROOT` y que la base de test es otra.

## 4. Stack y dependencias

PowerShell 5.1+, `node`/`npm`, `git`, `embedded-postgres` (ya está). Sin
dependencias nuevas de Node.

## 5. Diseño

### D1 — La carpeta reusable es el entorno

`QA_TEST_ROOT` (defecto `C:\dev\qa-test`, documentado, nunca derivado de dónde
corrés el script):

```
C:\dev\qa-test\
  app\           checkout propio del repo (rama o sha fijado por el deploy)
  app\.pgdata\   cluster del entorno (dev-db.mjs siempre lo pone dentro del checkout)
  logs\          salida de cada proceso que levantó
  .qa-env.json   PIDs y proyectos que levantó/creó
  projects.json  catálogo local opcional (suma o pisa el del repo)
```

El checkout se actualiza con `git fetch` + `git checkout <ref>`; si el árbol está
sucio se niega, salvo `-Force` explícito. Al final imprime `sirviendo <ref>@<sha>`.
Es la diferencia entre "URL fija" y "URL fija con revisión fija".

### D2 — Puertos propios, sin solaparse con desarrollo

| Qué | Desarrollo | Test |
|---|---|---|
| App | 3110 | **3300** |
| Demo | 3200 | **3301** |
| Fixtures | 3314, 3316, 3319 | **3320, 3321, 3322, 3323, 3324** |
| Postgres | 5432 | **5433** |

Ese bloque no se pisa con el de desarrollo, así que los dos entornos pueden estar
arriba a la vez y comparar. Si un puerto del bloque de test está tomado por un
proceso ajeno, el script falla y dice PID y comando (misma regla que hoy).

### D3 — Base de test propia, en su propio cluster

Cluster separado (`PGD_PORT=5433`, `PGD_DATABASE=app_db_test`) y no otra base
dentro del cluster de desarrollo: así `-Stop` del entorno de test no puede
tumbar la sesión de Postgres que desarrollo está usando, y un `git clean` en el
checkout de desarrollo no se lleva los datos de test.

El deploy corre `npx drizzle-kit push --force` (el proyecto no crea tablas solo).

### D4 — Catálogo declarativo, con proyectos efímeros de primera clase

`qa/projects.json`:

```json
{
  "targets": [
    {
      "slug": "fixture-interacciones",
      "name": "QA · interacciones",
      "root": "tests/fixtures/interacciones",
      "baseUrl": "http://127.0.0.1:3321",
      "framework": "HTML estático",
      "serve": {
        "program": "node", "cwd": ".", "port": 3321,
        "args": ["tests/fixtures/serve.mjs", "interacciones", "3321"]
      },
      "ephemeral": false
    },
    {
      "slug": "demo-shop",
      "name": "QA · demo shop",
      "root": "${QA_DEMO_ROOT}",
      "baseUrl": "http://127.0.0.1:3301",
      "framework": "Next.js",
      "serve": {
        "program": "node", "cwd": "${QA_DEMO_ROOT}", "port": 3301,
        "args": ["node_modules/next/dist/bin/next", "dev", "-p", "3301"]
      },
      "ephemeral": false
    },
    {
      "slug": "wt-mi-feature",
      "name": "QA · mi feature en curso",
      "root": "C:\\dev\\wt\\mi-feature",
      "baseUrl": "http://127.0.0.1:3302",
      "framework": "Next.js",
      "ephemeral": true
    }
  ]
}
```

Reglas:
- `root` relativo al checkout cuando no es absoluto; admite `${VAR}` (si la
  variable no existe, el target se saltea con aviso, no se inventa una ruta).
- `serve` es **programa + argumentos**, nunca un string de shell: el catálogo es
  configuración local, y `Start-Process powershell` convertiría un error de tipeo
  en ejecución arbitraria. Sin `serve`, el script asume que el target ya está
  arriba y solo verifica `baseUrl`.
- `ephemeral: true` = puede desaparecer. Si falta: aviso, no se mapea, y `-Prune`
  lo borra de la base (DELETE con cascada). Si es `false` y falta: el deploy falla
  **antes** de mapear, para no auditar un fantasma.
- `linkTypescript: true` enlaza (junction) el `node_modules/typescript` del
  checkout dentro del target. Existe por el gate: compila con el `tsc` del
  proyecto auditado, y un fixture del repo no puede traer `node_modules` en git.
  Solo se aplica a un target **dentro** del checkout; uno externo no se toca.
- El catálogo del repo es el piso; `projects.json` en `QA_TEST_ROOT` suma/override
  por `slug` para no commitear rutas de tu máquina.

Alta: se busca por `name` y se crea con `POST /api/projects`; si ya existe, se
actualiza `rootPath`/`baseUrl` (PATCH si el deploy lo necesita, si no se recrea) y
se re-mapea con `POST /api/projects/<id>/map`.

### D5 — Una lib compartida, no dos copias

`qa-env.ps1` tiene ~100 líneas de utilidades (puertos, estado, health, stop). El
entorno de test necesita exactamente lo mismo. Se extraen a `scripts/qa-lib.ps1`
y ambos scripts la consumen. La alternativa (copiar el bloque) garantiza que en
tres meses arregles un bug en uno y no en el otro.

### D6 - Un entorno de desarrollo no levanta la app del test

`qa-env.ps1` se queda como helper de desarrollo (fixtures + demo en sus puertos).
La app de test la levanta **solo** `qa-test.ps1`. Regla operativa que se escribe en
`.ai/commands.md`: no se arranca `next start` a mano en `:3110` - es el error del
2026-12-11.

Y no registra proyectos por su cuenta: `-Projects` quedó como opción. Con los dos
entornos separados, el auto-registro solo producía tres filas `QA · <fixture>` con
ids distintos en cada base, para los mismos fixtures que el catálogo de test ya
declara — y mezclaba datos de prueba con el código en progreso. Desarrollo arranca
con lo que el humano conecte.

### Alternativas descartadas

- **Segunda base en el mismo cluster:** `-Stop` del test tendría que apagar el
  Postgres de desarrollo o dejarlo huérfano. Cluster propio es más simple de
  razonar y de matar.
- **Docker:** no instalado; y bind-mount de OneDrive con el watcher de Turbopack
  es la peor combinación (ya documentado).
- **Copiar targets de `C:\dev\wt`:** caro y se desactualiza. Se auditan in situ.
- **Catálogo solo en el repo:** cada prueba con un worktree en curso obligaría a
  commitear una ruta efímera. De ahí el override local.

## 6. Plan de verificación

- **Que ejecuta `fx-test`:**
  - Deploy dos veces seguidas: misma URL, mismo sha, cero proyectos duplicados.
  - Con el entorno de desarrollo arriba (3110 + 5432), el de test levanta en 3300
    + 5433 sin tocar nada.
  - `-Prune` tras borrar la carpeta de un target `ephemeral`: el proyecto
    desaparece de `/api/projects` y sus flujos con él.
  - Target `ephemeral` ausente sin `-Prune`: aviso y no se mapea.
  - Target estable ausente: el deploy falla antes de mapear.
  - `-Stop`: baja sus PIDs, no toca 3110 ni 5432.
  - Un puerto del bloque ocupado por un proceso ajeno: falla con PID y comando.
- **Auditoría (rol 3):** obligatoria, el cambio toca `scripts/` y ejecuta procesos.
  Puntos a auditar: que no haya `Start-Process powershell`/shell con datos del
  catálogo, que `-Stop` nunca mate por puerto, que no se escriban secretos en el
  checkout de test, y que la poda no pueda borrar un proyecto por nombre
  ambiguo (se poda por id y por `ephemeral: true`).
- **Que revisa `my-review`:** duplicación entre `qa-env.ps1` y `qa-test.ps1` (debe
  quedar cero), y que el catálogo no tenga rutas hardcodeadas de esta máquina en
  el archivo versionado.

## 7. Criterio de aceptación

`.\scripts\qa-test.ps1` deja `http://127.0.0.1:3300` sirviendo una revisión
impresa, con el catálogo mapeado, sin tocar el entorno de desarrollo; correrlo dos
veces no duplica nada; `-Stop` baja solo lo suyo; `-Prune` borra los proyectos
cuya carpeta desapareció. Lo confirma el humano en el chat antes del PR.

**Confirmado el 2026-12-11**: el humano vio el selector con solo los proyectos
del catálogo, el badge ámbar `sin compilar: el proyecto no tiene tsconfig.json`
sobre un fixture HTML y, sobre `QA · ts-badge`, el verde del gate:
`compilación OK · 1.8s`.

## 8. Lecciones del fix (DESPUES de implementar, obligatorio)

- Fix aplicado [LOCAL]: `Stop-QaEnv` borra el archivo de estado y con él el hash
  del lockfile, así que la segunda corrida reinstalaba dependencias aunque el
  `package-lock.json` no hubiera cambiado. El reinicio ahora guarda el hash
  antes de bajar los procesos y lo vuelve a poner. Medido en la tercera corrida:
  `dependencias al día`.
- Fix aplicado [LOCAL]: probar el guard de "puerto ocupado" con el propio
  entorno arriba no prueba nada — el `:3320` lo tenía nuestro fixture, y el
  script lo libera al reiniciar. La prueba válida necesita el entorno abajo y un
  proceso ajeno escuchando (hecho con un listener aparte en `:3320`): el script
  falló con `exit 1`, PID y comando, sin tocar nada más.
- Fix aplicado [LOCAL]: cuando el guard aborta, el reinicio ya bajó lo propio.
  El mensaje ahora dice "el entorno de test que estaba arriba quedó abajo" en
  vez de dejar creer que sigue arriba.
- Fix aplicado [GENERAL]: el MCP `git_publisher` no sigue a `session_move`:
  `git_crear_rama` creó la rama en el worktree anterior y dejó la sesión
  detached. Quedó documentado en `.ai/commands.md` §Worktrees y en memoria.
- Fix aplicado [LOCAL]: el checkout de test se clonaba desde la carpeta donde
  corría el script. Con un worktree efímero como origen, el `git fetch` falla
  cuando ese worktree se borra y el entorno queda clavado en una revisión vieja
  —que además puede no traer `qa/projects.json`—. Ahora clona desde el remoto
  del repo (`origin`) y reapunta un checkout que ya exista con otro remoto.
- Fix aplicado [LOCAL]: el catálogo se leía después de levantar app y Postgres.
  Una revisión sin catálogo abortaba dejando los dos procesos huérfanos en sus
  puertos, y la corrida siguiente los rechazaba como "puerto ajeno". Ahora se
  lee antes de arrancar nada.
- Fix aplicado [GENERAL]: PowerShell 5.1 decodifica la respuesta JSON como
  Latin-1 cuando no trae `charset`, así que `QA · x` llega como `QA Â· x`. El
  script comparaba ese nombre contra el catálogo, no coincidía y **creaba un
  proyecto duplicado**. No era cosmético. Ahora las respuestas se decodifican
  UTF-8 desde los bytes (`Invoke-WebRequest` + `RawContentStream`).
- Fix aplicado [LOCAL]: con los dos entornos separados, el auto-registro de
  fixtures en desarrollo es legado: duplica lo que declara el catálogo, con ids
  distintos por base, y mezcla datos de prueba con el código en progreso.
  `qa-env.ps1` ya no registra nada salvo `-Projects`.
- Fix aplicado [LOCAL]: una base de test nueva se siembra con tres proyectos demo
  de rutas ficticias (`~/proyectos/...`). No es un defecto del seed, pero deja el
  entorno sucio: `-Prune` los borra (o se borran por API).
- Qué sección de este spec cambia por el fix: §2, §5 (D1, D4, D6) y §8.
- Test anti-regresión que lo cubre: la corrida posterior al fix reutiliza los
  ids 4-8 sin duplicar; el helper devuelve el nombre con `U+00B7`; el deploy de
  `develop` sobre base nueva creó 4-9 y el gate respondió `ok` en 1.977 ms.

### Medido el 2026-12-11

| Corrida | Resultado |
|---|---|
| 1ª (`-NoMap`) | clona, `npm ci`, `build`, cluster `:5433`, app `:3300`, 5 fixtures arriba, proyectos 4-8 creados. `QA · demo shop` salteado por `${QA_DEMO_ROOT}` sin definir |
| 2ª (`-Prune`) | ids 4-8 intactos (sin duplicados), mismo sha, **mapeo real**: un flujo en ADVERTENCIA por fixture; poda borró los 3 zombis del seed (`~/proyectos/...`). Descubrió el `npm ci` repetido |
| 3ª (`-NoMap`) | `dependencias al día` (fix), sha nuevo servido (`af8021f`) |
| `-Stop` | bajó sus 7 procesos; `:3300`, `:5433` y `:3320-3324` libres; `:3110` (PID 15804) y `:5432` (PID 3708) intactos |
| `:3320` ajeno | `exit 1` con `:3320 -> PID 8244 · node ...port-holder.cjs`; el resto no se tocó |

Verificación posterior al deploy, por API: `GET /api/projects` devuelve solo los
5 del catálogo, cada uno con un flujo en ADVERTENCIA (Playwright corrió de
verdad), y `/api/health` OK.

### Medido el 2026-12-11 (target TypeScript)

Todos los targets eran HTML, así que el gate solo podía decir `skipped`. Se
agregó `tests/fixtures/ts-badge` (mismo defecto de overflow, fuentes TS reales,
`tsconfig` estricto) y el campo `linkTypescript`:

- Deploy de `feature/qa-ts-target@0a35f2b`: 6 targets arriba, `typescript del
  checkout enlazado en 'QA · ts-badge' para el gate`, proyecto creado.
- `typecheckProject` contra el fixture desplegado: `{"status":"ok","durationMs":1764}`.
- Reparación real (Groq, 8.077 tokens): `verified`, `verifiedAfter OK`, y el
  parche con **`gate=ok · 1727ms`** — el badge verde que faltaba ver.
