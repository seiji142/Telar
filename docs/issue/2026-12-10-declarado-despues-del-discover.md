# Un paso declarado después del bloque `discover` queda fuera del veredicto

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P2-7 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

El runner congelaba los contadores "declarados" en el instante en que entraba al
bloque `discover`:

```ts
const declared = { failures, uncaught, console }; // al entrar al bloque
```

y el veredicto miraba solo ese prefijo (`sameOriginFailures.slice(0, declared.failures)`).
Un flow editado a mano puede ordenar un paso declarado **después** del marcador
(el runner obedece el orden del array). Ese paso corría, producía su 4xx y el
veredicto lo ignoraba. Peor: un flujo sin marcador `discover` dejaba los
contadores en cero y no contaba ningún fallo de red.

## Medición

Página con un ancla `#boom` que hace `fetch('/missing-404')`. Flow editado por
PATCH a `[goto, discover, click #boom]`, re-ejecutado:

| Build | Proyecto | Veredicto | Resumen |
|---|---|---|---|
| `next start` viejo | 94 | **`OK`** | "3 pasos OK, sin overflow" |
| rama `feature/declared-counters` | 95 | **`FALLIDO`** | "la app respondió con error en 2 pedido(s) propios (GET /missing-404 → 404)" |

El ancla se eligió para que el descubrimiento no la sondee: así el único 404 es
el del paso declarado y la diferencia es solo la del veredicto.

## Fix

`declaredCounters(total, discovery)` en `flow-status.ts`: total de eventos menos
lo que produjo el bloque de descubrimiento, sin importar el orden. Se calcula al
terminar el flujo, antes del axe de cierre, y se recorta a cero porque los
listeners capan sus listas.
