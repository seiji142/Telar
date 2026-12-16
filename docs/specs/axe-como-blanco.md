---
titulo: Una violación axe como blanco reparable
estado: implementado
entradas:
  - Un flujo con violaciones axe-core medidas y un proyecto mapeado con sus selectores extraídos
salidas:
  - Cada violación axe (regla + elemento) es un blanco del reparador, con archivo y línea cuando el selector lo resuelve
  - El agente recibe la regla, el selector y el fragmento del elemento, no solo el conteo
dependencias:
  - src/lib/axe-targets.ts (nuevo)
  - src/lib/repair-targets.ts
  - src/lib/repair-routing.ts
  - src/lib/repair-agent.ts
  - src/app/api/repairs/run/route.ts
tablas_impactadas: []
criterio_aceptacion: En el panel, un flujo que quedó en ADVERTENCIA solo por una violación axe ofrece esa violación como fallo reparable; al repararlo, la corrida aplica el parche en el elemento que axe nombra y el flujo sale de ADVERTENCIA.
---

# Una violación axe como blanco reparable

> Cierra `I-23`. Descubierto al medir el router de modelos: la corrida aplicó su
> parche, el probe quedó resuelto y el flujo siguió en ADVERTENCIA por dos
> violaciones `scrollable-region-focusable` que nadie podía reparar.

## 1. Problema

`remainingTargets` arma los blancos con hallazgos de discovery, tap targets y
pasos fallidos. Las violaciones axe se miden, se guardan en
`diagnostics.axeViolations` y se muestran en el panel, pero **nunca** se
convierten en blanco: un flujo cuya única alerta es axe queda con 0 blancos, el
botón dice "sin fallos por reparar" y el agente no tiene a qué apuntar.

Una violación axe ya trae lo necesario para repararla (regla, selector del
elemento, resumen del arreglo). Lo que falta es **dónde vive ese elemento en el
fuente**.

### Fallas conocidas

- El recorte del offender para hallazgos de auditoría solo existe para probes.
- Un error de consola real no trae archivo:línea y sigue sin ser un blanco.

## 2. Alcance

- **Incluye:** violación axe → blanco (`kind: "a11y"`), dedupe por regla+selector,
  resolución de archivo/línea por los selectores extraídos del mapeo, sección
  `diagnostico.accesibilidad` en el payload y guía de arreglo en el prompt.
- **Excluye (explícito):** capturar más nodos que `nodes[0]` por violación;
  reparar reglas que no se cierran en el markup del elemento (por ejemplo
  `color-contrast`, que vive en una regla compartida); tocar el runner.
  → *Resuelto después (2026-12-14):* `runAxe` emite una entrada por nodo (tope 5
  por violación) y `axeTargets` resuelve selectores de clase por el texto del
  archivo; `color-contrast` ya tiene archivo:línea y fragmento.

## 3. Módulos / piezas

| Archivo | Qué hace |
|---|---|
| `src/lib/axe-targets.ts` (nuevo) | `axeTargets(violations, files)` puro: dedupe y resolución de archivo/línea; `fileSelectors` adapta los archivos del mapeo. |
| `src/lib/repair-targets.ts` | Suma los blancos axe; dedupe por selector con el resto. |
| `src/lib/repair-routing.ts` | `TargetOrigin` gana `"a11y"` (lógica: se cierra en el markup). |
| `src/lib/repair-agent.ts` | Payload con `accesibilidad` (regla, impacto, selector, arreglo, fragmento) y guía en el prompt. |
| `src/app/api/repairs/run/route.ts` | Pasa los archivos del proyecto a `remainingTargets`. |

## 4. Stack y dependencias

Next 16, `@axe-core/playwright` 4.14.1 (el runner ya extrae `ruleId`,
`selector`, `failureSummary`), TypeScript estricto, `node --test`.

## 5. Diseño

- **D1 · El archivo se resuelve, no se adivina.** El mapeo extrae un selector
  estable por elemento y no siempre es el que axe reporta (`#list` en el DOM,
  `[data-testid="list"]` en el fuente). Se resuelve por **valor** del selector
  (`#x`, `[id="x"]`, `[data-testid="x"]` nombran el mismo elemento) y solo si
  **un único** archivo lo reclama; con dos candidatos el blanco queda sin
  archivo. Un parche en el archivo equivocado es peor que ninguno.
  *Descartado:* tomar el primer archivo de markup de `involvedFiles` — es una
  suposición y el error no se ve hasta que el parche no coincide.
- **D2 · Un blanco por regla+elemento.** Desktop y mobile reportan el mismo
  defecto sobre el mismo elemento; el arreglo es uno.
- **D3 · `a11y` es lógica, no geometría.** Se cierra en el markup del elemento
  (`tabindex`), no en una regla de estilo, así que va al modelo grande.
- **D4 · El arreglo viaja en el payload.** La violación aporta su
  `failureSummary` y el fragmento del elemento, así que el agente no necesita
  leer.

## 6. Plan de verificación

- `tests/axe-targets.test.ts`: valor de selector, resolución exacta y por valor,
  ambigüedad sin archivo, dedupe desktop/mobile, dos reglas = dos blancos.
- `tests/repair-targets.test.ts`: una violación axe es blanco; dedupe contra un
  hallazgo del mismo selector.
- `tests/repair-routing.test.ts`: `a11y` clasifica como lógica.
- Suite completa + `lint` + `typecheck` + `build`.
- Corrida medida en `:3300` sobre `scroll-overflow`: el panel ofrece la
  violación, el parche cae en `index.html` y el flujo sale de ADVERTENCIA.

## 7. Criterio de aceptación

En el panel, un flujo que quedó en ADVERTENCIA solo por una violación axe ofrece
esa violación como fallo reparable; al repararlo, la corrida aplica el parche en
el elemento que axe nombra y el flujo sale de ADVERTENCIA.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado **[GENERAL]**: un módulo que un test de `node --test` importa no
  puede tener imports de runtime con alias `@/`; el import relativo con
  extensión (`.ts`, habilitado por `allowImportingTsExtensions`) es el puente.
- Fix aplicado **[LOCAL]**: la coincidencia exacta de selector gana sobre la
  coincidencia por valor; solo la ambigüedad entre valores deja el blanco sin
  archivo.
- Qué sección de este spec cambia por el fix: ninguna.
- Test anti-regresión: `tests/axe-targets.test.ts#una coincidencia exacta gana
  sobre una por valor`.

## 9. Log del cambio

- **L1 (pedido original, literal):** "lo corri pero porque quedo en parcial??"
  → `I-23` registrado con la corrida 91 como evidencia.
- **L2:** el humano decidió arreglarlo en la misma rama (descubierto por esta
  medición, la rama todavía no está mergeada).
