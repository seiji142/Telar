# TramaQA — Plataforma local de QA autonomo

Mapea un proyecto local, ejecuta sus flujos en un Chromium real, los repara con
IA cuando fallan y guarda el historial de cada cambio.

- Núcleo del framework: `FRAMEWORK_VERSION: 2026.11.27.1`
- Kit gitflow: `2026.11.27`
- Adopcion: `2026-11-28`

## Requisitos

- Node 24
- Python 3.10+ (solo para `scripts/ci_checks.py`)
- PostgreSQL local: lo levanta `npm run db` (embedded-postgres)
- Chromium: `chrome-headless-shell` en el PATH o en `QA_BROWSER_PATH`

## Puesta en marcha

```bash
npm install
npm run db          # cluster local en 127.0.0.1:5432
npx drizzle-kit push --force   # crea las tablas la primera vez
npm run dev         # http://localhost:3000
```

Variables en `.env.local` (ver `.env.example`): `DATABASE_URL`,
`GROQ_API_KEY` (opcional), `QA_BROWSER_PATH`.

## Scripts

| Comando | Que hace |
|---|---|
| `npm run db` | Levanta PostgreSQL embebido |
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Build de produccion (typecheck incluido) |
| `npm run lint` / `npm run typecheck` | Calidad |
| `python scripts/ci_checks.py` | Checks de CI en local |

## Flujo de trabajo

- `develop` es la rama de trabajo; `main` solo recibe PRs via
  `scripts/gh-publish.ps1`.
- Cambios: ODD por defecto (evidencia en el commit); SDD con spec cuando toca
  un escalador duro. Ver `.ai/commands.md`.
- CHANGELOG en `docs/CHANGELOG.md`.

## Estructura

```
src/         aplicacion (app/, components/, lib/, db/)
docs/        specs, changelog
tests/       suite (pendiente)
scripts/     dev-db, ci_checks, gh-publish
.ai/         comportamiento del agente y contexto
.agents/     skills (review, test, changelog, replan, git)
```
