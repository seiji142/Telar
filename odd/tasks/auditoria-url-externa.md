# Auditoría de URL externa (modo pasivo)

Objetivo: auditar una app web por URL, sin carpeta y sin reparación, con veredicto honesto.
Rama: `develop`. Entrega: sin push ni PR (decisión del humano). Runner de tests: `node --test` (`npm run test`).

## Specs

- **S1**: "aplica solo a URLs externas". La política pasiva (sin `fill`/`select`/`click` auto-generados) aplica **únicamente** a proyectos creados por URL. Los proyectos escaneados desde carpeta conservan la generación actual de flujos.
- **S2**: un proyecto por URL acepta una o más URLs completas y audita cada una: navegación real en Chromium (desktop 1280×720 + mobile 375×812), capturas PNG, geometría (overflow, tap targets, font de inputs, CLS, meta viewport) y `@axe-core`. No tiene carpeta, no indexa archivos, no ofrece reparación.
- **S3**: la URL se usa **verbatim**, incluido el query string. Un token en `?t=...` debe sobrevivir el viaje; hoy la concatenación `base + ruta` lo corrompe (`playwright-runner.ts`).
- **S4**: una página que renderiza pero **no es la app** (cuerpo vacío o cartel de error) no puede reportar `OK`. Cubre el caso `mini-agent` sin token (`ui/app.js:1029-1033`: reemplaza el body y retorna, sin 4xx ni excepción).
- **S5** (regresión, dura): el camino validado no cambia. `qa-demo-shop` debe seguir dando `4/4 OK`, 27 selectores, 10 archivos, 0 violaciones axe, con `engine = playwright`.

## Tasks

| ID | Specs | Ruta | Estado |
|----|-------|------|--------|
| T1 | S1, S3 | inline | hecho — `projects.mode`/`urls`, `createUrlProject` en `POST /api/projects`; URL verbatim en el paso `goto` |
| T2 | S4 | inline | hecho — `isLikelyBlank` + `render_failure`; el runner mide elementos y texto del body |
| T3 | S2 | inline | hecho — `ProjectModal` con selector Carpeta local / URL externa; alta por URL probada desde la UI |
| T4 | S5, S2 | inline | hecho — baseline intacto; `mini-agent` auditado con hallazgos reales |

## Log

- **L1** (humano, 2026-11-27): "aplica solo a URLs externas".
- **L2** (contexto de la decisión): la alternativa era hacer pasivos también los proyectos de carpeta. Se descarta para no alterar el baseline validado.
- **L3** (evidencia previa): `flow-status.ts` ya cierra dos falsos verdes (4xx/5xx propio y excepción no capturada). 13/13 tests. Re-mapeo de `qa-demo-shop` con `:3200` arriba: 4/4 OK, 27 selectores, 10 archivos, 0 axe.
- **L4** (hueco declarado): el tercer falso verde (app que se blanquea a sí misma) requiere S4, que es T2.
- **L5** (evidencia T1+S3): proyecto `13 · mini-agent UI` con `?t=` en la URL → `GET / 200`, `/api/info 200`, `/api/projects 200`, `/api/tree 200`. El token sobrevivió.
- **L6** (evidencia S4): proyecto `12 · mini-agent sin token` → `FALLIDO / render_failure`. Antes de T2 ese mismo flujo habría dado `OK`.
- **L7** (evidencia S2): hallazgos reales en `mini-agent`: overflow móvil +82px, 1 tap target < 24px, inputs a 12px, axe serious `color-contrast` en `#localServer` y `scrollable-region-focusable` en `#treeItems`. Desktop OK. Dos corridas independientes dieron resultados idénticos.
- **L8** (evidencia S5): re-mapeo de `qa-demo-shop` después de T1+T2 → `4/4 OK`, 27 selectores, 10 archivos, 0 axe, `Chromium real`. Sin cambios contra el baseline.
- **L9** (resuelto 2026-12-15, commit `2d1fb14`): la heurística estática ya no lee `max-width: 720px` como overflow (`src/lib/heuristic-pattern.ts` exige un `width:` propio ≥ 450px) y `verifyFlow` estampa `diagnostics.engine` + `fallbackReason`; el panel muestra un chip ámbar "heurístico" cuando el veredicto no salió de Chromium.
- **L10** (resuelto 2026-12-15, commit `2d1fb14`): el `ProjectModal` asocia cada `<label>` con su input (`htmlFor`/`id`). Es accesibilidad del propio Telar, no del proyecto auditado.
- **L11** (feature 2, cerrada): modo carpeta ahora detecta de verdad. `joinRouteUrl` (`src/lib/route-url.ts`) respeta el query string del `baseUrl`; antes `?t=abc` + `/` daba `?t=abc/` y el token dejaba de valer.
- **L12** (feature 2, cerrada): `extractHtmlReferences` + `resolveHtmlReference` en `project-scanner.ts` resuelven `<link href>` y `<script src>` relativos al HTML. Sin esto, `involvedFiles` de una app vanilla quedaba en el `.html` y `app.css` nunca entraba en la allowlist de reparación.
- **L13** (evidencia): proyecto `15 · mini-agent` por carpeta con `baseUrl` con token → `involvedFiles = [ui/index.html, ui/app.css, ui/app.js]`, pasos = solo `goto:/`, `/api/*` todos 200, overflow 82px, inputs 12px, 3 axe serious. Detecta los 5 defectos y el CSS quedó reparable.
- **L14** (regresión): `qa-demo-shop` después de L11+L12 → 4/4 OK, 27 selectores, 10 archivos, Chromium real. Sin cambios.
- **L15** (pendiente conocido): el token de `mini-agent` es un GUID nuevo por arranque de su UI. Si se reinicia, el `baseUrl` guardado queda viejo y el flujo pasa a `FALLIDO / render_failure` (correcto, pero hay que actualizar la URL).
