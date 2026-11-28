<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Agentes

Punto de entrada para instrucciones del modelo IA en TramaQA.

El bloque de Next.js de arriba lo gestiona `next dev`: no editarlo a mano.
Todo lo demas de este archivo es del proyecto.

## Archivos de comportamiento

Se cargan via `opencode.json` (`instructions`); no hace falta abrirlos a mano.

| Archivo | Proposito |
|---------|-----------|
| `.ai/system.md` | Rol, tono, postura epistemica, uso de git |
| `.ai/rules.md` | Seguridad, calidad, verificacion obligatoria |
| `.ai/context.md` | Stack, esquema de BD, arquitectura, ramas |
| `.ai/agents.md` | Roles del flujo (implementador, auditor, investigador) |
| `.ai/commands.md` | Worktrees, ODD/SDD, validacion pre-PR, publicacion |
| `.ai/MEMORY.md` | Estado estable del proyecto (la memoria viva es Engram) |

## Nucelo del framework

Adoptado el 2026-11-28 desde `personalizar-comportamiento-01`
(`FRAMEWORK_VERSION: 2026.11.27.1`), adaptado a este repo:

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
`fx-changelog`, `fx-replan`, `fx-git`.
