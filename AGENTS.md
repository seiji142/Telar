<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Agentes

Punto de entrada para instrucciones del modelo IA en Telar.

El bloque de Next.js de arriba lo gestiona `next dev`: no editarlo a mano.
Todo lo demas de este archivo es del proyecto.

## Archivos de comportamiento

Los cuatro primeros los carga `opencode.json` (`instructions`) en cada turno.
Los otros se leen **solo cuando la tarea los toca**: este archivo es el indice.

| Archivo | Proposito | Cuando leerlo |
|---------|-----------|---------------|
| `.ai/system.md` | Rol, tono, postura epistemica, uso de git | siempre (viene en `instructions`) |
| `.ai/rules.md` | Seguridad, calidad, verificacion obligatoria | siempre (viene en `instructions`) |
| `.ai/context.md` | Stack, esquema de BD, arquitectura, ramas | siempre (viene en `instructions`) |
| `.ai/agents.md` | Roles del flujo (implementador, auditor, investigador) | siempre (viene en `instructions`) |
| `.ai/commands.md` | Worktrees, ODD/SDD, validacion pre-PR, publicacion | antes de trabajo grande, tocar worktrees, commitear o publicar |
| `.ai/MEMORY.md` | Estado estable del proyecto (la memoria viva es Engram) | antes de guardar o buscar memoria |
| `docs/issue/LISTA-ISSUES.md` | Registro de issues: que esta abierto y que se arreglo | cuando la tarea pregunte "que falta" o "que esta abierto" (skill `fx-issue`) |
| `odd/` y `docs/` | Trabajo en curso, specs y mediciones | cuando la tarea nombra ese tema |

## Nucelo del framework

Adoptado el 2026-11-28 desde `personalizar-comportamiento-01`
(`FRAMEWORK_VERSION: 2026.12.01.1`, alineado el 2026-12-01), adaptado a este repo:

- Reglas de idioma y de secretos ajustadas a la configuracion global.
- `.ai/context.md` reescrito para este stack (Next 16 + PostgreSQL + Playwright).
- Sin MCP `brain-ai`: la memoria persistente es Engram.
- Tests: obligatorios para codigo nuevo, sin retroactividad (repo sin suite aun).

## Flujo de trabajo

- Ramas: `develop` es la rama de trabajo; `main` solo recibe PRs.
- Publicacion via `scripts/gh-publish.ps1` (nunca `gh pr create` directo).
- Detalle: `.ai/commands.md` y `.ai/context.md` §Ramas del Proyecto.

## Skills disponibles

`.agents/skills/`: `my-review`, `my-review-security`, `fx-test`,
`fx-changelog`, `fx-replan`, `fx-git`, `fx-issue`.
