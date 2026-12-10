# Un selector inválido del proyecto auditado degrada la corrida entera a la heurística

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P2-1 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

Los probes derivan selectores de la página auditada tomando el primer token de
`class`. En un proyecto Tailwind ese token puede ser `.sm:px-4` o `.w-[10px]`:
son clases válidas y **selectores inválidos** hasta escaparlas.

`document.querySelector(".sm:px-4")` y `page.locator(".sm:px-4")` tiran
`SyntaxError`. El throw salía de `expandDiscovery`, `verifyFlow` lo atrapaba y
reemplazaba toda la corrida real por la heurística estática, que el propio
archivo define como "no es evidencia". El flujo quedaba `OK`.

## Medición antes/después

Mismo fixture (una página con `sm:px-4`, `w-[10px]`, un bloque de 1400 px y un
control tapado), dos builds:

| Build | Proyecto | `heuristicNotes` | Ítems de descubrimiento | Veredicto |
|---|---|---|---|---|
| `next start` viejo | 83 `tw-antes-159` | sin notas (heurística) | 0 | `OK` |
| rama `feature/safe-selectors` | 85 `tw-limpio-168` | `Ejecución real con PATH · …chrome-headless-shell.exe` | 9 | `ADVERTENCIA` |

Con el fix, los selectores guardados son `.sm\:px-4` y `.w-\[10px\]` y el
desborde del bloque de 1400 px aparece como hallazgo.

## Reproducción mínima

1. Servir una página con `<div class="sm:px-4">` y `<div class="w-[10px]">`.
2. Mapear el proyecto.
3. Antes del fix: el log no dice "Chromium real", el flujo queda `OK` sin pasos
   descubiertos. Después: corrida real con los selectores escapados.

## Fix aplicado

- `CSS.escape` para clases e ids y escape de comillas para `data-testid`, en
  `readSnap`, `readCensus`, `readRevealedCoverage`, `readClippedText`,
  `readUnreachableControls` y `readFocus`.
- `try/catch` alrededor de los `querySelector` que reciben un selector guardado.
- `readCensus`, `excludeDescendants`, los dos `readSnap` y `readClickTarget` del
  runtime devuelven vacío/null en vez de propagar el error: un selector
  ilegible es "no se pudo medir", no una razón para tirar la corrida.

Cubre también el P3-1 (un `data-testid` con comillas armaba una cadena de
engines de Playwright).
