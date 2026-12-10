# Todo scroll se declara "changed" aunque no mueva nada

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P2-5 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

Un probe que no cambia DOM, visibilidad ni geometría no puede contarse como
"probado". El runtime lo respetaba para hover y click, pero tenía una excepción:

```ts
probeEffect: changed || probe.kind === "scroll" ? "changed" : "none"
```

Un scroll de una caja que ya estaba al fondo, o de un documento que no revela
nada, quedaba `probeEffect: "changed"` y el panel lo mostraba en verde como
"probado". Es el mismo falso verde que el diseño prohíbe, sobrevivido al cambio.

## Medición

Fixture con una caja que arranca al fondo (`scrollTop = scrollHeight`), un botón
que navega y una sección alta:

| Build | Proyecto | `scroll #box` | `budgetExhausted` |
|---|---|---|---|
| `next start` viejo | 86 | `effect=changed` | `true` |
| rama `feature/honest-report` | 87 | `effect=none` | `false` |

## Fix

Quitar la excepción: el efecto lo decide `probeChanged`, igual que en hover y
click. Un scroll que sí mueve algo sigue siendo `changed`.
