---
titulo: Gate de compilacion antes de aceptar un parche
estado: implementado  # borrador | aprobado | implementado
entradas:
  - Fase 4 del roadmap (`architecture-audit.ts`): "Aislamiento con `git worktree`, gate `tsc --noEmit` y rollback atomico", prioridad critica, sin implementar.
  - `src/app/api/repairs/run/route.ts:101` escribe el parche directo en `project.rootPath` y no compila nada.
  - Medicion del 2026-12-02: `npm run typecheck` 5,8 s sobre este repo.
  - Medicion del 2026-12-02: `npm install` por worktree 54-60 s (`.ai` ya descarto el junction de `node_modules`).
salidas:
  - `src/lib/project-typecheck.ts` que corre `tsc --noEmit` dentro del proyecto auditado y devuelve un veredicto honesto.
  - El agente recibe los errores de compilacion como error de herramienta y puede corregir dentro del presupuesto de turnos.
  - Un parche que no compila se restaura en disco antes de seguir.
dependencias:
  - src/lib/project-typecheck.ts (nuevo)
  - src/lib/repair-agent.ts (hook nuevo)
  - src/app/api/repairs/run/route.ts (cablea el hook)
  - src/db/schema.ts (tipo `RepairPatch`, sin migracion: `patches` ya es `jsonb`)
tablas_impactadas: []
criterio_aceptacion: Un parche que rompe la compilacion del proyecto auditado nunca queda escrito en disco ni se reporta como "verified"; el panel muestra el error de `tsc` que lo tumbo, y un parche que si compila se comporta igual que hoy.
---

# Gate de compilacion antes de aceptar un parche

## 1. Problema

El reparador de Capa 3 escribe el parche en la carpeta real del proyecto
(`repairs/run/route.ts:101`) y lo unico que despues mira es el flujo en el
navegador. Un error de TypeScript **no rompe `next dev`**: la pagina sigue
sirviendo, el flujo cierra OK y el proyecto del usuario queda sin compilar. Es
el mismo falso verde que cerro la auditoria de las etapas 0-1, un piso mas
abajo: el veredicto dice "reparado" sobre un repo que ya no hace `build`.

### Fallas conocidas

- La unica verificacion del parche es Playwright o, peor, la heuristica: un
  flujo sin navegador declarado jamas ve el tipo roto.
- `rollback` existe (restaura desde `repair_runs`), pero es manual: nadie lo
  aprieta si el veredicto dice OK.
- Un proyecto auditado puede no ser TypeScript o no tener `node_modules`
  instalado. Hoy no se distingue "compila" de "no se pudo compilar".

## 2. Alcance

- **Incluye:** un modulo que corre `tsc --noEmit` en el proyecto auditado; el
  gate cableado al `apply_surgical_patch` del motor Groq y al motor local; el
  rollback del archivo cuando el gate falla; el veredicto persistido por
  parche; el error devuelto al modelo como `ok: false` para que corrija.
- **Excluye (explicito):**
  - **Aislamiento con `git worktree`.** Es la otra mitad de la fase 4 y pide
    su propia decision: un worktree sin `node_modules` cuesta 54-60 s de
    `npm install` por corrida (medido el 2026-12-02) y el junction esta
    descartado porque rompe Turbopack. Ese coste no entra en un loop de 14
    turnos.
  - Correr `npm run build` del proyecto auditado (minutos, no segundos) o
    ESLint: el gate es de tipos, no de estilo ni de bundle.
  - Typecheck de proyectos que no son TypeScript.
  - Migraciones: el veredicto va dentro de `patches` (`jsonb`).

## 3. Modulos / piezas

- `src/lib/project-typecheck.ts` (nuevo): `typecheckProject({ rootPath, timeoutMs })`
  devuelve `{ status: "ok" | "failed" | "skipped", reason?, errors?, durationMs }`.
  Resuelve el `tsc` **local del proyecto auditado**
  (`<root>/node_modules/typescript/bin/tsc` con el `node` que corre la app), no
  el de Telar y no un `npx` que pueda bajar paquetes de la red.
- `src/lib/repair-agent.ts`: hook `gatePatch(patch)`, llamado justo despues de
  `applyPatchToDisk`, en los dos motores.
- `src/app/api/repairs/run/route.ts`: cablea `gatePatch` con el `rootPath` del
  proyecto.
- `src/db/schema.ts`: `RepairPatch.gate?` con `status`, `reason`, `errors`,
  `durationMs`.

## 4. Stack y dependencias

`node:child_process.execFile` (sin shell, argumentos fijos, `cwd` = root del
proyecto auditado, `timeout` propio). Cero dependencias nuevas: `typescript`
ya es devDependency de un proyecto Next y el binario se toma del auditado.

## 5. Diseno

### D1 — El gate corre despues de escribir, y revierte si falla

El archivo tiene que estar en disco para que el navegador lo sirva, asi que el
orden es escribir → compilar → revertir si fallo. La alternativa (compilar
antes de escribir) exige un arbol aparte, que es justo el worktree que este
spec excluye. La ventana entre escritura y rollback se documenta; el registro
en `repair_runs` conserva el `before` por si el proceso muere en el medio.

### D2 — `failed` devuelve los errores al modelo, no solo al panel

El `apply_surgical_patch` responde `{ ok: false, error: "no compila", errores }`
y el turno sigue: el modelo corrige sobre el `search` que ya conoce. Si se
agotan los turnos, el archivo queda restaurado y el parche se registra como
`rejected` con el error. Un gate que solo avisa al humano desperdicia la unica
parte del loop que puede arreglarlo sola.

### D3 — `skipped` es un estado con nombre, nunca un OK

Si falta `tsconfig.json` o el `tsc` local, el veredicto es `skipped` con
`reason` (`sin-tsconfig`, `sin-typescript-instalado`) y el panel lo dice. El
parche se aplica igual —es el comportamiento de hoy— pero la UI deja de
sugerir que algo compilo. Honestidad de estados, la misma regla de la etapa 0.

### D3b — La linea base separa "lo rompiste" de "ya estaba roto"

Compilar antes del primer parche es lo que evita el efecto contrario al
problema: un proyecto que **ya** no compilaba habria rechazado todos los
parches y el reparador se habria vuelto inutil en silencio. El gate compara
por identidad de diagnostico (`archivo + codigo + mensaje`, sin linea ni
columna: una linea corrida no es un error nuevo) y solo rechaza lo que el
parche introdujo. Si el proyecto ya fallaba y el parche no agrega nada, se
acepta con estado `preexisting`, que el panel muestra en ambar: *no agrega
errores · el proyecto ya no compilaba*.

### D4 — Proyecto entero, no el archivo parcheado

`tsc --noEmit` sin argumentos, con el `tsconfig` del auditado: un cambio en un
prop compartido rompe a un vecino. Coste medido 5,8 s (repo de este tamano);
tope duro `timeoutMs = 120_000` y, si expira, `failed` con `reason: "timeout"`
—un gate que no termino no aprobo nada—.

### D5 — Los errores que viajan son pocos y cortos

Primeros 8 diagnosticos, formato `archivo:linea:col error TS<code>: mensaje`,
rutas relativas al root, recorte a ~1.200 caracteres: el presupuesto de tokens
del turno lo comparten el prompt, el parche y este texto.

### Alternativas descartadas

- **Gate solo en el panel (despues de la corrida):** el parche ya quedo escrito
  y el usuario tiene que apretar rollback a mano. Es lo que hoy no pasa.
- **`tsc` de Telar sobre el archivo del auditado:** resuelve tipos contra el
  `node_modules` equivocado y reporta errores fantasma.
- **`npx tsc`:** puede descargar `typescript` de la red en un proyecto que no lo
  tiene y bloquear la corrida por algo que no es del usuario.
- **Registrar el rechazo dentro de `patches`:** `patches` es material de
  rollback (`beforeContent`/`afterContent`); meter ahi un parche que nunca
  quedo aplicado hacia que el rollback "restaurara" algo que no estaba. El
  rechazo vive en `toolCalls`, que ya es el historial de la corrida.

## 6. Plan de verificacion

- **Que ejecuta `fx-test`:**
  - Unitarios del modulo con un runner inyectable: ok, failed con errores
    parseados, sin `tsconfig` → `skipped`, sin `tsc` local → `skipped`, timeout
    → `failed`.
  - Caso del agente: un `gatePatch` que falla deja el archivo con el contenido
    previo, el parche marcado `rejected` y el turno con `ok: false`.
  - Corrida real medida: fixture con un parche que rompe tipos (variable
    inexistente) → el archivo queda como estaba y el panel muestra el error de
    `tsc`; el mismo flujo con un parche sano → `verified` como hoy.
- **Que revisa `my-review`:** que el binario salga del proyecto auditado y no
  del de Telar, que no haya `shell: true`, que la ruta del error no escape del
  root, que `skipped` nunca se renderice como exito y que el rollback use el
  `before` real del parche (no el `originalContent` del mapa).

### Medido el 2026-12-11

- `tests/project-typecheck.test.ts`: 11 casos, incluidas las dos variantes del
  gate (falla → archivo restaurado en disco; salteado → parche aceptado con
  `skipped`).
- Corrida real del modulo contra un proyecto temporal con `tsconfig.json` y el
  `typescript` real (junction al `node_modules` del repo, solo lectura):

  | Escenario | Resultado |
  |---|---|
  | Proyecto sano | `ok` en 1,5 s |
  | Proyecto sano + parche con tipo roto | `failed`, `a.ts:1:14 error TS2322`, archivo restaurado a su contenido previo |
  | Proyecto ya roto + parche que agrega un error | `failed` con **solo** el error nuevo, archivo restaurado |
  | Proyecto ya roto + parche que no agrega errores | `preexisting`, parche aceptado |

- Suite completa: 176/176. `typecheck` limpio. `lint` 0 errores (6 warnings
  previos de `ScreenshotCompare`/`FindingEvidenceGallery`). `build` OK.

## 7. Criterio de aceptacion

Un parche que rompe la compilacion del proyecto auditado no queda escrito en
disco ni se reporta como `verified`; el panel muestra el error de `tsc` que lo
tumbo; un parche que compila se comporta igual que hoy. Lo confirma el humano
en el chat antes del PR.

Pendiente de confirmación humana en la fecha de este spec; la feature quedó en
`main` desde el PR #20 (la corrida de arriba es la evidencia).

## 8. Lecciones del fix (DESPUES de implementar, obligatorio)

- Fix aplicado [LOCAL]: el gate **no puede rechazar todo** en un proyecto que ya
  no compilaba. Sin linea base, un error de tipos preexistente bloquea todos los
  parches y el reparador deja de reparar sin que nadie lo entienda. Se compila
  antes del primer parche y se compara por identidad `archivo + TSxxxx +
  mensaje` (sin linea ni columna, porque un parche que corre una linea no
  introduce nada).
- Fix aplicado [LOCAL]: `node --test` importa los `.ts` sin resolver el alias
  `@/`, asi que el modulo del gate no puede vivir en `repair-agent.ts`. La
  logica de gate + rollback vive en `src/lib/patch-gate.ts`, sin imports con
  alias, y el agente la consume. Es la razon por la que un helper "chico" va a
  su propio archivo: la testabilidad decide el modulo, no el tamano.
- Fix aplicado [LOCAL]: el rechazo no entra en `patches` (material de rollback);
  vive en `toolCalls`, donde el panel ya lo muestra.
- Que seccion de este spec cambia por el fix: §5 (D3b nueva, alternativa
  descartada del registro en `patches`), §6 y §8.
- Test anti-regresion que lo cubre: `project-typecheck.test.ts` — gate que falla
  restaura el archivo, `skipped` no se confunde con exito, error que solo cambio
  de linea no cuenta como nuevo.
