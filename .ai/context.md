# Contexto adicional (stack, esquema de BD, etc.)

## Stack Tecnologico
- Framework: **Next.js 16.4.6** (App Router, Turbopack, Route Handlers)
- Lenguaje: TypeScript 5.9 estricto + React 19.2
- Estilos: Tailwind CSS 4 (via `@tailwindcss/postcss`)
- Base de datos: **PostgreSQL 18** local (embedded-postgres), acceso con Drizzle ORM 0.45
- Automatizacion: **playwright-core 1.65.1** contra un `chrome-headless-shell` del sistema
- Accesibilidad: **@axe-core/playwright 4.14.1**
- IA: Groq API (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`)
- Memoria del agente: Engram (MCP)

## Esquema de Base de Datos

`src/db/schema.ts` define las tablas; `npx drizzle-kit push --force` las crea
(el proyecto NO crea tablas automaticamente).

| Tabla | Rol |
|---|---|
| `projects` | Proyecto conectado: ruta local, URL, estado, tokens del repo |
| `project_files` | Archivos indexados: contenido, `original_content`, `is_patched`, selectores |
| `qa_flows` | Flujos detectados por ruta: pasos, estado, diagnostico, archivos involucrados |
| `repair_runs` | **Historial de cambios**: parches con `before_content`/`after_content`, proveedor, tokens, veredictos |
| `improvement_suggestions` | Mejoras IA: `before_snippet`/`after_snippet`, estado `pending|applied|dismissed` |
| `audit_tasks` | Roadmap curado del producto (no analiza el repo del usuario) |

## Arquitectura del Sistema

Monolito Next.js con cuatro capas:

1. **Capa 1 — Mapeo (0 tokens IA).** `src/lib/project-scanner.ts` recorre la
   carpeta, deriva una ruta por archivo de pagina, y `mapper-engine.ts` extrae
   selectores estables. `planRouteInvolvement` arma, por ruta, la pagina + sus
   imports + los `layout` que la envuelven.
2. **Capa 1b — Verificacion real.** `src/lib/playwright-runner.ts` ejecuta cada
   flujo en Chromium (desktop 1280x720 y mobile 375x812), mide geometria, corre
   axe y guarda capturas en `storage/qa-screens/<projectId>/`.
3. **Capa 3 — Reparacion.** `src/lib/repair-agent.ts` (tool calling Groq, con
   motor local de respaldo) escribe el parche **en disco** via
   `src/lib/project-writer.ts` y re-verifica con `src/lib/flow-verifier.ts`.
4. **Historial.** Cada cambio queda en `repair_runs`, incluidas las mejoras
   (`provider: mejora-ia`); el rollback restaura el archivo en disco.

## Dependencias Principales

- `next`, `react`, `react-dom`, `drizzle-orm`, `pg`, `zod`
- `playwright-core`, `@axe-core/playwright` (externas al bundler: `serverExternalPackages`)
- `embedded-postgres` (dev), `drizzle-kit`, `typescript`, `eslint`

## Variables de Entorno Requeridas

Ver `.env.example`. Nunca commitear `.env.local`.

| Variable | Uso |
|---|---|
| `DATABASE_URL` | Conexion PostgreSQL local (`postgresql://...@127.0.0.1:5432/app_db`) |
| `GROQ_API_KEY` | Opcional: agente reparador y mejoras. El mapeador NO la usa |
| `QA_BROWSER_PATH` | Ruta a `chrome-headless-shell`. Sin ella: PATH → bundled → heuristica estatica |

## Convenciones de Archivos

| Tipo | Destino |
|---|---|
| Codigo de aplicacion | `src/` (`app/` rutas, `components/` UI, `lib/` logica, `db/` esquema) |
| Specs de cambios no triviales | `docs/specs/<tema>.md` (plantilla en `docs/specs/PLANTILLA.md`) |
| Changelog de cambios mergeados | `docs/CHANGELOG.md` |
| Tests | `tests/` (aun sin suite: ver `.ai/rules.md` §4) |
| Scripts de desarrollo | `scripts/` (`dev-db.mjs`, `gh-publish.ps1`, `ci_checks.py`) |
| Capturas reales | `storage/qa-screens/` (ignorado por git) |

## Notas de Desarrollo

- El server reescribe `AGENTS.md` (bloque Next entre marcadores) en cada
  `next dev`. Ese bloque no se edita a mano: se respeta.
- Turbopack sirve modulos de ruta en cache: tras crear o renombrar un export,
  **reiniciar** el dev server antes de concluir que algo falla.
- `window.innerWidth` no sirve para medir overflow movil: bajo emulacion
  Chromium ensancha el layout viewport. Se mide contra el ancho del dispositivo.
- Los proyectos demo sembrados apuntan a rutas ficticias: en ellos el mapeo cae
  a la heuristica estatica, y el log lo dice.
- Playwright deja el puntero sobre lo ultimo que clickeo: antes de medir un
  estado, parkealo en `(1, 1)` o el hover residual enmascara el probe o le
  atribuye su propio overflow.
- Un `<details>` cerrado conserva el ancho de sus hijos: "¿aparecio algo?" se
  mide en alto.
- `page.evaluate` serializa solo la funcion que recibe: un helper de modulo
  queda renombrado por el minificador y muere en la pagina. Hoy sobrevive solo
  si el bundler lo inlinea (un call site); con dos, o sin bundle, tira
  `ReferenceError`. Las page functions van autocontenidas y viven en
  `src/lib/discovery/page-probes.ts`.
- Un identificador no es prosa: `deleteAccount` no tiene limite de palabra, asi
  que un lexico comparado por `[^a-z0-9]` no ve `delete`. Normaliza camelCase y
  separadores antes de comparar.
- Una clase de Tailwind (`sm:px-4`, `w-[10px]`) es un nombre valido y un selector
  invalido: escapala con `CSS.escape` o `querySelector` tira y se lleva la
  corrida entera.
- El veredicto del flujo no prueba el probe: para decir que un parche sirvio,
  re-medi el mismo `id` de paso.
- El snapshot de un probe tiene que alcanzar lo que cuelga fuera del root: un
  overlay abierto (portal en el `body` o hermano en la misma seccion) desaparece
  del delta si solo miras el subtree, y el probe se reporta `effect=none`.
- `next dev` sirve un archivo con error de tipos: el flujo cierra OK sobre un
  repo que no compila. Para decir que un parche sirvio, compile primero (con el
  `tsc` del proyecto auditado) y guarde una linea base, o un proyecto ya roto
  rechazaria todos los parches.
- Una URL de prueba sin revision fija no es un entorno: el puerto lo toma
  cualquier checkout y sirve un build viejo. El entorno de test se despliega
  aparte (`scripts/qa-test.ps1`, `:3300`, base propia) y anuncia `ref@sha`.
- Windows PowerShell 5.1 lee un `.ps1` o un JSON sin BOM como ANSI: los scripts
  van en UTF-8 con BOM, el JSON se lee con `-Encoding UTF8` y la salida se fija
  a UTF-8, o los acentos llegan como `Ã³` a la consola y a los logs.
- `execFile("npm")` en Windows da `ENOENT`: `npm` es un `.cmd`. Invocá
  `npm-cli.js` con el `node` del proceso (sigue sin shell y el timeout mata lo
  que arrancó). Y `npm ci` bajo `NODE_ENV=production` **omite devDependencies**:
  un sandbox de compilación necesita `--include=dev`.
- Un checkout que se escribe dentro del árbol de la app lo compila su
  `tsconfig` (`**/*.ts`): excluí esa carpeta (`storage`) del `tsconfig` y del
  lint, o el build propio compila código ajeno con tus rutas.
- Un `git worktree` se queda en el commit con el que nació: al reusarlo, movedlo
  al `HEAD` del proyecto. Si ese `checkout` falla, no compiles: juzgarías ayer.
- Un timeout de motor externo debe matar el árbol de procesos (process group
  POSIX / `taskkill /T /F` Windows) y tener un fallback duro que resuelva si un
  nieto retiene los pipes; `child.kill()` al hijo directo no alcanza.
- Un pin de motor debe coincidir con el binario que el resolver realmente
  elige: `npm audit` usa el `npm-cli.js` del Node actual (nodeDir → lib →
  `npm_execpath`), no el `npm` de PATH. Fijá el test contra
  `createDefaultHost()` para detectar el drift. Para `npm audit` (viaja con
  Node) fijá la línea mayor `11.x` y registrá la versión exacta detectada: un
  parche de Node cambia el npm empaquetado y un pin exacto rompe CI/local.
- La salida de un motor externo (stdout/stderr y archivo de reporte) es dato no
  confiable: verificá versión exacta antes de ejecutar, acotá tamaño de stream y
  de reporte antes de parsear, normalizá paths dentro de `rootPath` con largo
  máximo y redactá/enmascará secretos antes de crear hallazgos. `spawn` directo
  sin shell y entorno allowlist sin credenciales.
- Los motores reales tienen contratos que un stub no muestra: Semgrep antepone
  el path de la config al `check_id` (normalizá el prefijo local), sus reglas
  YAML necesitan comillas y `pattern-regex` para JSX, y en Windows `--version`
  tarda ~4,5 s (probe ≥15 s y `--disable-version-check`). OSV v2 usa
  `scan source --lockfile package-lock.json --format json` y devuelve
  `packages[].vulnerabilities[]`; ZAP local necesita JRE 17 + wrapper `.cjs`
  con `-z -silent` y ~145 s (timeout 300 s).
- Al re-escanear tras Aplicar/Revertir, excluí `deps`/`engines` del último scan:
  un rollback no debe redisparar red ni binarios externos; mantené solo los
  módulos locales que verifican el parche.
- Un sandbox no prueba el árbol real (sale de `HEAD`, no de tu árbol de trabajo):
  después de copiar el parche, compilá el proyecto y revertí si agregó un error.
- Dos corridas que comparten sandbox se pisan: la segunda resetea y la primera
  compila sin su parche. Candado por proyecto.
- "Corrida exitosa" no es "flujo OK": un parche que arregla una métrica medida es
  `partial`, no `failed`. Y solo compará métricas si la verificación fue la real:
  el heurístico devuelve todo verde por construcción.
- Windows: `rmSync` de un archivo recién escrito puede dar `EPERM`; usá
  `maxRetries` o el rojo cae sobre un test que pasó.
- Un ledger de cuota que cobra los tokens cacheados hace esperar por cuota que
  el proveedor no cobra. Y recortar el **medio** de la conversación invalida la
  caché de prefijo justo cuando más rinde: el historial va append-only y el
  recorte, por la cola. Medí `usage`: si no trae `prompt_tokens_details.cached_tokens`,
  no hay ahorro de caché que reclamar (en la cuenta free de Groq con `gpt-oss`
  la clave no aparece aunque la doc diga que está soportada; la caché es
  automática y best-effort, no hay nada que activar ni programar de nuestro lado).
- `gpt-oss` razona antes de cada tool call y su esfuerzo por defecto (`medium`)
  puede llenar `max_tokens` sin emitir la llamada: mandá `reasoning_effort: "low"`
  (solo a Groq; Gemini no documenta el campo).
- Un bloque de parche que el modelo escribe con LF no coincide con un checkout
  Windows CRLF: se compara tolerando el final de línea y se aplica con el EOL
  del archivo (`src/lib/patch-match.ts`).
- En `node --test` con type stripping, un módulo que un test importa no puede
  tener imports de runtime con alias `@/`: el relativo con extensión `.ts`
  (`allowImportingTsExtensions` está prendido) es el puente.
- Una violación axe trae regla, selector y arreglo pero no el archivo: se
  resuelve por los selectores extraídos del mapeo (mismo valor: `#x`,
  `[id="x"]`, `[data-testid="x"]`) y solo si un archivo lo reclama.
- El límite gratuito de Groq es por organización y por modelo; el TPM combinado
  es por organización. Y el tier gratuito de Gemini entrena con el contenido que
  recibe: clave sola no alcanza, hace falta opt-in explícito.
- Verificá la URL efectiva guardada y medí el viewport CSS real; no tapes un
  overflow con `overflow: hidden` (lo esconde, no lo arregla).
- Medí el estado que deja cada interacción: el defecto que solo existe con un
  tooltip abierto desaparece antes de la medición final si no lo re-medís.
- Un test que no falla contra el código viejo no prueba nada: restaurá el bug,
  mirá el rojo y volvé.
- Un modo sin carpeta ni archivos no puede colgar del asesor que exige
  `beforeSnippet` literal en un archivo indexado ni de la reparación que escribe
  en `rootPath`: cada endpoint necesita guard por modo, y el discovery pasivo se
  configura en el plan de probes (p. ej. `allowClicks=false`), no en el llamador.
- Una recomendación del modelo no es identidad: deduplicá por clave estable del
  hallazgo medido. Si no hay columna nueva, guardala en las existentes
  (`route`/`sourceSignal`) y normalizá las filas legadas al leerlas.
- Toda verificación funcional o pre-PR va por `qa-test.ps1` (`:3300`,
  `app_db_test` en `:5433`, revisión fija). Nunca uses `:3110`/dev para
  proyectos de prueba; si el commit es local, servilo en test con un ref local
  del checkout de test sin tocar `main`.
- La identidad de un hallazgo SAST no incluye el número de línea: hasheá la
  línea normalizada con secretos enmascarados, o insertar líneas con un parche
  crea falsos "críticos/altos nuevos". Compará siempre contra el archivo real en
  disco y revertí ante cualquier falla posterior a la promoción.
- Validá el host **resuelto** (DNS) y no solo el literal en loopback, redirects,
  subrecursos de Playwright, WebSocket y candidatos XSS; las mutaciones de
  seguridad rechazan requests cross-site por `Origin`/`Sec-Fetch-Site`.
- Un PEM privado se redacta por bloques con estado `BEGIN→END` antes de recortar
  diff/prompt; un parche de secreto reemplaza el literal completo y nunca se
  envía al proveedor. Los secretos nunca salen completos en UI/evidencia/prompt.
- **Proponer parche** es idempotente por hallazgo: el backend reutiliza el run
  `proposed` activo (mismo id) y la UI deshabilita el botón mientras exista.
- Para mantener detección al día: reglas/payloads propios versionados con
  fixtures vulnerable/sano y catálogo humano en `security_knowledge` (la tabla
  explica, no detecta); luego adaptadores locales a OSV/npm audit, Semgrep,
  gitleaks y ZAP con versión fijada, sin autoactualización en runtime.
- Un fixture no debe llevar una clave fake con formato real: GitHub push
  protection bloquea el push. Usá un valor por debajo del patrón (p. ej.
  `sk_live_FAKE1234567ef`) y, si ya está en commits locales no pusheados,
  reescribí la historia con rama de backup, sin `push --force`.
- Un parche que arregla un control no debe cubrir en silencio otro hallazgo
  separado (el CSP por defecto va sin `frame-ancestors`); si un parche resuelve
  algo colateralmente, **Revertir** re-escanea y reabre todo lo medido de nuevo.
- La lista activa de Seguridad muestra solo pendientes; aplicados/resueltos/
  descartados van en “Ver cerrados (N)” y los contadores deben sumar:
  `pendientes + aplicados + resueltos = total`.
- Un fixture que sirve configuración debe leerla en cada request y usar una
  extensión que el project-scanner indexe (`.js`, no `.mjs`); si cachea el
  módulo, el re-escaneo ve el estado viejo.
- Los targets mutables del entorno de test son copias desechables en
  `<QA_TEST_ROOT>\targets\<slug>` (por defecto `C:\dev\qa-test\targets\<slug>`),
  se recrean desde el fixture versionado en cada deploy y no viven dentro del
  checkout. `setup` es declarativo (`from`, `gitInit`, `tsconfig`,
  `copyTypescript`): no hay scripts por target. Copiá TypeScript dentro del
  target antes del commit base git; un junction o `node_modules` sin trackear
  no aparece en el `git worktree` del sandbox y el gate cae en
  `sin-typescript-instalado`.
- El catálogo versionado `qa/projects.json` es el piso: el catálogo local
  (`<QA_TEST_ROOT>\projects.json`) solo pisa campos de slugs ya declarados y
  nunca inventa targets. Los puertos reservados (app `3300`, base `5433`, demo
  `3301`, fixtures `3320`-`3325`, seguridad `3326`-`3329`) se derivan del
  catálogo, no de una lista fija; toda validación funcional usa esos targets.
- `-Stop` de un entorno de test debe bajar el árbol de descendientes de los
  PIDs que registró (p. ej. `start-server.js` hijo de `next dev` y el postgres
  hijo), esperar procesos y puertos liberados, y nunca matar por puerto. Si un
  puerto reservado está ocupado por un proceso ajeno, el deploy falla con
  dueño/PID y comando sin tocarlo.

## Ramas del Proyecto

> Setup gitflow 28/11/2026 (fuente: `Proyecto AI/templates/gitflow-scaffold`,
> version `2026.11.27`). Registro original de la adopcion.

| Rama | Proposito | Sale de | Vuelve a | Proteccion |
|------|-----------|---------|----------|------------|
| `main` | Produccion (estable) | — | — | Requiere PR, SIN "Require approvals" |
| `develop` | Desarrollo diario (rama por defecto) | `main` | `main` (PR al publicar) | No |
| `feature/<desc>` | Cada tarea o experimento | `develop` | `develop` (PR) | No |

Reglas de comportamiento:
- Trabajar SIEMPRE en `develop`. Antes de modificar, verificar la rama actual;
  si se esta en `main`, no trabajar ahi.
- `main` solo se toca para publicar, via PR desde `develop`.
- Tareas grandes o experimentos: crear `feature/<desc>` desde `develop` y
  mergear de vuelta a `develop`.
- La proteccion de `main` es "Requerir PR" SIN "Require approvals": en repo
  personal el autor no puede aprobar su propio PR (bloqueo permanente).
- Este repo es una app Next con servidor: **no usa GitHub Pages**. No hay
  `deploy.yml`; la validacion pre-prod es local (checklist en `.ai/commands.md`).
- Aun sin remoto: hasta que el repo se publique en GitHub, los PRs y la
  proteccion de ramas no se pueden ejercitar. El trabajo local va en `develop`.
