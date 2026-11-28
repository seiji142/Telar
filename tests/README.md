# tests

Suite de tests del proyecto. Hoy no existe: ver `.ai/rules.md` §4 (el codigo
nuevo entra con test, sin retroactividad).

Convenciones previstas:

| Tipo | Destino |
|---|---|
| Unitarios de logica (`src/lib`) | `tests/unit/` |
| API / route handlers | `tests/api/` |
| Flujos de UI (Playwright) | `tests/e2e/` |

Comandos: `npm run test` (cuando exista), `npm run typecheck`, `npm run lint`.
