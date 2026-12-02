---
titulo: Descubrimiento automático, etapa 2 — teclado y tapado
estado: borrador
entradas:
  - Etapas 0 y 1 mergeadas en develop (PR #4): marcador `discover`, runtime de probes, censo, delta y política de click.
  - Diseño aprobado en odd/tasks/diseno-descubrimiento-interacciones.md §2, §4, §7 y §8.
  - Fixture tests/fixtures/interacciones, servido con `node tests/fixtures/serve.mjs interacciones 3314`.
salidas:
  - Probes de teclado (`Tab`, tope 8) y de "tapado" (`elementFromPoint`) integrados al descubrimiento, solo desktop.
  - Cada hallazgo nuevo con su archivo y su selector, igual que los de la etapa 1.
  - La lista de qué no se probó cubre también lo que el teclado dejó afuera.
dependencias:
  - src/lib/discovery/ranker.ts, plan.ts, runtime.ts, labels.ts
  - src/lib/playwright-runner.ts (expansión, veredicto, capturas)
  - src/db/schema.ts (tipos de paso y de reporte)
  - src/components/MapperControlView.tsx (panel de descubrimiento)
  - tests/ y tests/fixtures/ (fixture nuevo)
tablas_impactadas: []
criterio_aceptacion: El fixture de teclado conectado sin pasos a mano da ADVERTENCIA señalando el control tapado y el foco que no cae en un control, qa-demo-shop sigue 4/4 OK con 0 axe, y el mapa no supera el techo de reloj re-medido.
---

# Descubrimiento automático, etapa 2 — teclado y tapado

Borrador para revisión humana. Las **decisiones D1-D5** de §5 son las que faltan
para aprobar: no las resuelve el pedido ni el `git diff`, así que este cambio es
SDD y no ODD.

## 1. Problema

Las etapas 0 y 1 miden lo que la geometría puede ver: overflow, axe, tap targets.
Un control que existe, no desborda y **no se puede alcanzar ni ver** sigue dando
verde. El diseño lo dice en §2: "experiencia medible que NO entra en el veredicto
de esta etapa (etapa 2): foco que no cae en `body`; el centro de un control recién
visible no está tapado (`elementFromPoint`); texto recién visible con
`scrollWidth > clientWidth`".

Para quién: para quien mapea un proyecto y necesita que "4/4 OK" signifique algo
más que "no hay overflow".

### Fallas conocidas

- Los tres huecos de la etapa 0-1 (§2 excepciones y 4xx por probe, §3 toggles, C6
  sin corrida medida) siguen abiertos. **No los cierra este spec**: son su propio
  cambio. Si aparecen durante la verificación, no se le atribuyen a la etapa 2.

## 2. Alcance

- **Incluye:** probes de `Tab` sobre la página del flujo (solo desktop); lectura de
  `document.activeElement` después de cada `Tab`; `elementFromPoint` en el centro
  de los controles que el probe anterior hizo visibles; texto recién visible con
  `scrollWidth > clientWidth`; entrada en el `DiscoveryReport` y en la UI.
- **Excluye:** mobile (el teclado no aplica, y el doc lo dice); re-medición después
  de reparar (etapa 4); diff de capturas (etapa 3); cualquier cambio al veredicto
  de overflow de la etapa 1.

## 3. Módulos / piezas

- `src/lib/discovery/ranker.ts`: el censo deja de ser solo `hover | scroll | click`;
  suma los controles alcanzables por teclado (orden del documento).
- `src/lib/discovery/plan.ts`: presupuesto de 8 Tabs y su corte por reloj.
- `src/lib/discovery/runtime.ts`: `applyProbe` gana `tab`; la lectura de foco y de
  `elementFromPoint` vive acá, no en el runner.
- `src/lib/playwright-runner.ts`: sólo pasa el contexto y sigue capturando la
  evidencia con el probe peor activo.
- `src/components/MapperControlView.tsx`: nuevas filas con su motivo.
- `tests/fixtures/teclado-tapado/`: fixture con (a) un control cubierto por un
  overlay y (b) un `<div role="button" tabindex="-1">` que el teclado nunca alcanza.

## 4. Stack y dependencias

Ninguna dependencia nueva (el diseno §7 lo prohíbe explícitamente). `playwright-core`
y `@axe-core/playwright` ya están. `Tab` es `page.keyboard.press("Tab")`.

## 5. Diseño

### D1 — ¿El hallazgo entra al veredicto o queda como evidencia?

**Recomendación:** entra como `ADVERTENCIA`, nunca `FALLIDO`, con la misma escalera
de la etapa 1. Un control tapado es un defecto real; un `FALLIDO` obligaría a
declarar "el flujo está roto" por una medida nueva y no medida todavía contra el
censo en reposo.

*(Alternativa descartada: dejarlo solo como evidencia en el reporte — repetiría el
defecto que el propio diseño critica, una UI que dice OK sobre algo que nunca se
probó.)*

### D2 — ¿Qué es un "control recién visible"?

**Recomendación:** los nodos que **aparecieron en el delta del censo del probe
inmediatamente anterior** (el mismo `offenderFromDelta` de la etapa 1) y que son
interactivos (`button`, `a[href]`, `input`, `select`, `textarea`, `summary`,
`[role=button|link|checkbox|tab]`), con `rect` mayor que cero. Se mide el centro de
esos, no de toda la página.

*(Alternativa descartada: todos los controles de la página. En una app real son
cientos y el centro de un control siempre visible no aporta nada nuevo.)*

### D3 — ¿Qué cuenta como "tapado"?

**Recomendación:** `document.elementFromPoint(centroX, centroY)` devuelve algo que
**no es** el control ni un descendiente suyo. Si el punto cae fuera del viewport, no
se evalúa y se dice. Solo desktop.

### D4 — ¿Cómo se apuntan los 8 Tabs?

**Recomendación:** por flujo, después de los probes de hover/scroll/click, desde el
estado que dejó el flujo. Cada `Tab` se registra como paso con el `activeElement`
resultante. Un `Tab` que deja `activeElement === body` es el hallazgo "foco perdido";
un `Tab` que no cambia el foco dos veces seguidas corta la serie (se dice, no se
inventan 8 pasos iguales).

### D5 — ¿El foco se mide tras cada Tab o al final?

**Recomendación:** tras cada uno. Al final sólo sobrevive el último, que es
exactamente el defecto que la etapa 1 ya arregló para el hover (medir el estado que
deja cada interacción, no el reposo).

### Presupuesto

8 Tabs + los 2,5 s por viewport de la etapa 1. **No hay número medido del costo de 8
Tabs**: se mide en la implementación y, si rompe el techo de C2 (~60 s para los 4
flujos del demo), se recorta primero el scroll de documento, después los hovers, y
recién entonces los Tabs — con el corte reportado.

## 6. Plan de verificación

- **Unitario (`fx-test`):** el plan corta a 8 Tabs; un `Tab` que no mueve el foco
  corta la serie; el selector del control tapado se atribuye al nodo correcto.
- **Corrida real:** fixture nuevo → `ADVERTENCIA` con el control tapado y el foco
  perdido; `qa-demo-shop` → sigue 4/4 `OK` con 0 axe (si la etapa 2 convierte en
  advertencia un flujo sano, la medida está mal, no la app).
- **Reloj:** cronómetro sobre el demo, comparado contra el techo de C2.
- **`my-review`:** que el veredicto de overflow de la etapa 1 no haya cambiado; que
  no entre ninguna dependencia.

## 7. Criterio de aceptación

El fixture de teclado conectado sin pasos a mano da `ADVERTENCIA`, señala el control
tapado y el foco que no cae en un control, y nombra el archivo y la línea de la regla
que lo explica. `qa-demo-shop` sigue 4/4 `OK` con 0 violaciones axe y el mapa no
supera el techo de reloj re-medido. La UI muestra qué quedó sin probar por
presupuesto.

**Requiere confirmación humana en el chat antes del PR.**

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado [LOCAL/GENERAL]:
- Qué sección de este spec cambia por el fix:
- Test anti-regresión que lo cubre:
