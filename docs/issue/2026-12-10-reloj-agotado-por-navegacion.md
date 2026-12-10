# El panel dice "reloj agotado" cuando el corte fue por navegación

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P2-2 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

`expandDiscovery` llenaba la misma lista `cut` en dos casos distintos: se acabó
el reloj, o un click navegó y el censo quedó invalidado. El reporte se armaba
con `summarize(items, cut.length > 0)`, así que un corte por navegación marcaba
`budgetExhausted: true`.

El panel pinta "reloj agotado" cuando ese campo es verdadero, justo al lado de
"cortados por presupuesto: 0": se contradecía consigo mismo.

## Medición

Mismo fixture, un click que navega a otra ruta:

| Build | Proyecto | `budgetExhausted` | Paso cortado |
|---|---|---|---|
| `next start` viejo | 86 | **`true`** | `scroll document → OMITIDO navigation` |
| rama `feature/honest-report` | 87 | **`false`** | `scroll document → OMITIDO navigation` |

## Fix

`budgetExhaustedFrom(reason, cutCount)` en `plan.ts`: solo el motivo `budget`
declara el reloj agotado. La navegación conserva su propio motivo, que el paso
ya declaraba.
