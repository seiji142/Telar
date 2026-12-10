# Un tooltip en portal se reporta "sin efecto" y el flujo queda OK

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P2-4 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

`readSnap` mide dos conjuntos: el subtree del elemento sondeado y los nodos
ocultos del body. Un tooltip de Radix o Headless UI se monta **fuera** del
subtree, en el body. Cerrado está `display:none`, así que entra por la pasada de
ocultos; al abrirse deja de ser oculto y no está en el subtree: se cae de los dos
conjuntos. `probeChanged` no ve cambio y el probe queda `no-effect`.

Consecuencia: el tooltip nunca se mide, el hallazgo no existe y el flujo queda
`OK`. Es cobertura que el motor promete y no entregaba.

## Medición antes/después

Fixture con un tooltip de 1500 px montado en el body, oculto hasta el hover:

| Build | Proyecto | `hover .host` | Flujo |
|---|---|---|---|
| `next start` viejo | 88 | `OK · effect=none` | `OK` |
| rama `feature/portal-reveal` | 89 | `ADVERTENCIA · effect=changed` | `ADVERTENCIA` |

## Fix

`readSnap` suma, después de la pasada de ocultos y con el mismo tope, las ramas
del body que no contienen al root y que parecen un overlay: posición
`fixed`/`absolute`, o contienen `[role=tooltip|dialog|menu]` / `[popover]`. El
tooltip abierto entra en el snapshot y el delta lo ve.
