---
titulo: Chequeo geométrico móvil de fase 2 (imágenes rotas y umbral real de tap targets)
estado: implementado
entradas:
  - Un flujo ejecutado en Chromium real (desktop 1280×720 y mobile 375×812)
salidas:
  - Las imágenes que terminan de cargar con ancho natural 0 son un check de la auditoría móvil y dejan el flujo en ADVERTENCIA
  - Los labels de la auditoría sintética dicen el mismo umbral que mide el runner (24px, WCAG 2.5.8)
  - El ítem de fase 2 del roadmap cierra con la decisión de umbral y CLS documentadas
dependencias:
  - src/lib/playwright-runner.ts
  - src/lib/flow-status.ts
  - src/lib/mapper-engine.ts
  - src/db/schema.ts
  - src/lib/architecture-audit.ts
tablas_impactadas: []
criterio_aceptacion: Un flujo con una imagen rota queda en ADVERTENCIA con el check "Imágenes cargadas" en rojo y dice cuántas imágenes y cuáles; un flujo limpio sigue en OK.
---

# Chequeo geométrico móvil de fase 2

> Ítem de roadmap: "Chequeo geométrico móvil + `web-vitals` (CLS, overflow,
> tap targets ≥44px)". Al abrirlo, la mayor parte ya existía (overflow,
> inputs < 16px, tap targets, CLS inline, meta viewport). Lo que faltaba era
> una detección descrita y nunca implementada, y dos afirmaciones del roadmap
> que no coincidían con lo medido.

## 1. Problema

La descripción del ítem pide detectar "imágenes rotas" y la auditoría no las
mira. Además el roadmap dice `tap targets ≥ 44px` (WCAG 2.5.5 AAA) mientras el
runner mide **24px** (WCAG 2.5.8 AA, decisión ya tomada en `MEASURED_MIN_TARGET_PX`
y en la aserción `targets>=24`), y la auditoría sintética de `mapper-engine`
todavía etiquetaba 44×44. Un panel que muestra dos umbrales distintos para la
misma métrica no es confiable.

### Fallas conocidas

- La regla de contraste usa el mismo recorrido de capturas por nodo (resuelto en
  el cambio anterior).
- El preset tablet 768×1024 sigue siendo opcional y fuera de este alcance.

## 2. Alcance

- **Incluye:** detección de imágenes rotas por viewport (con offender selector +
  `src`), check nuevo en la auditoría móvil, señal en `deriveFlowStatus`
  (ADVERTENCIA), campos opcionales en `MobileAuditResult`, y alineación del
  label/expected sintético a 24px.
- **Excluye (explícito):** preset tablet; incorporar la librería `web-vitals`
  (el CLS se mide inline con `PerformanceObserver`); hacer reparable una imagen
  rota (se reporta como check, no como blanco del reparador).

## 3. Módulos / piezas

| Archivo | Qué hace |
|---|---|
| `src/lib/playwright-runner.ts` | `measureGeometry` cuenta `img` con `complete && naturalWidth === 0` (ignora `data:` y las que no terminaron de cargar), guarda hasta 3 offenders; check `broken-images`; suma al veredicto. |
| `src/lib/flow-status.ts` | `brokenImages?: number` (opcional, ausente = 0) → ADVERTENCIA. |
| `src/db/schema.ts` | `MobileAuditResult.brokenImages?` y `brokenImageOffenders?` (opcionales). |
| `src/lib/mapper-engine.ts` | La auditoría sintética informa `brokenImages: 0` y etiqueta el umbral real (24px). |
| `src/lib/architecture-audit.ts` | Ítem de fase 2 cerrado con notas de umbral y CLS. |

## 4. Stack y dependencias

Chromium real vía `playwright-core`; `PerformanceObserver` nativo para CLS;
sin dependencias nuevas.

## 5. Diseño

- **D1 · Rota = `complete && naturalWidth === 0`.** Una imagen que aún no
  terminó de cargar no es una imagen rota: contarla daría un falso ADVERTENCIA
  en páginas con `loading="lazy"`. Un `data:` nunca falla y no se evalúa.
- **D2 · El umbral medido manda.** 24px es la decisión vigente (AA 2.5.8); el
  roadmap y la auditoría sintética se alinean a lo que el runner mide en vez de
  prometer 44px que nadie verifica.
- **D3 · Detección, no reparación.** Una imagen rota puede ser un asset ausente
  o una URL mal escrita; resolver el archivo de markup sería adivinar. Se
  reporta con selector y `src` para que el humano o el asesor decidan.
- **D4 · Offenders acotados a 3.** Igual que los tap targets: tres alcanzan para
  actuar y el resto repetiría el mismo arreglo.

## 6. Plan de verificación

- `tests/flow-status.test.ts`: sin imágenes rotas sigue OK; con 1 pasa a
  ADVERTENCIA.
- `tests/flow-status.test.ts` (existentes) y suite completa + `lint` +
  `typecheck` + `build`.
- Corrida en `:3300`: un flujo sin imágenes rotas sigue en su estado; con una
  imagen `src` inexistente, el check `broken-images` aparece en rojo y el flujo
  pasa a ADVERTENCIA.

## 7. Criterio de aceptación

Un flujo con una imagen rota queda en ADVERTENCIA con el check "Imágenes
cargadas" en rojo y dice cuántas imágenes y cuáles; un flujo limpio sigue en OK.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado **[LOCAL]**: una imagen que no terminó de cargar no está rota;
  solo `complete && naturalWidth === 0` cuenta.
- Fix aplicado **[GENERAL]**: dos umbrales para la misma métrica (roadmap 44px,
  runner 24px, label sintético 44px) hacen que el panel mienta en una de las dos
  vistas; el valor medido es la fuente de verdad y los textos se alinean.
- Qué sección de este spec cambia por el fix: ninguna.
- Test anti-regresión: `tests/flow-status.test.ts#una imagen rota es ADVERTENCIA
  y no se confunde con un flujo limpio`.

## 9. Log del cambio

- **L1 (pedido original, literal):** "fase 2".
- **L2:** el ítem ya tenía overflow, inputs < 16px, tap targets, CLS inline y
  meta viewport; el alcance se acotó a lo que faltaba y a las inconsistencias
  medidas.
