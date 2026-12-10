# El reloj de 2,5 s no acota la corrida

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P2-3 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

El presupuesto de 2,5 s por viewport se consultaba **solo entre probes**
(`left() < 200`), y cada acción esperaba hasta 4 s:

```ts
await page.locator(selector).hover({ timeout: 4000 });
```

Un solo probe podía consumir más que el presupuesto entero, y la serie de Tabs
(8 pulsaciones) arrancaba con un único chequeo y corría completa.

## Medición

Página con tres hovers tapados por sendas capas, así que cada uno expira:

| Build | Proyecto | `hover .h1` | Flujo |
|---|---|---|---|
| `next start` viejo | 96 | `OMITIDO absent · 4115 ms` | 8054 ms |
| rama `feature/clock-budget` | 97 | `OMITIDO unactionable · 2618 ms` | 6737 ms |

El probe ya no espera 4 s: espera lo que queda del reloj (2,5 s menos el arranque
del bloque), y el resto de la cola se corta con `budget`.

## Fix

- `probeTimeoutMs(remainingMs)` en `plan.ts`: `min(4000, max(250, remaining))`.
  El hover, el click y el segundo click de un toggle usan ese valor.
- La serie de Tabs chequea el reloj en cada iteración, no una vez al entrar.

## Lo que no se midió

El corte por iteración de la serie de Tabs no tiene corrida propia: el fixture
mide el clamp del probe, no el reloj agotado en medio de los Tabs. El guard está
en el código y el clamp tiene su test unitario.
