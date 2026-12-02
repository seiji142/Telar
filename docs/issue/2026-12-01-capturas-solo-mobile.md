# La evidencia PNG de la UI es mobile aunque el veredicto sea desktop

Reportado por el humano el 2026-12-01, mirando la pestaña de capturas del caso de
uso de interacciones:

> "y esto muestra lo mismo???"

Tenía razón: las dos imágenes del par son idénticas, mientras el flujo dice
`FALLIDO`.

## Capturas

Adjunto 3 capturas.

- `I-3-1.png` — la pantalla como la vio el humano: el flujo en `FALLIDO` a la
  izquierda y el par mobile idéntico a la derecha.
- `I-3-2.png` — desktop antes: sin tooltip.
- `I-3-3.png` — desktop después: el tooltip abierto y cortado en el borde derecho.

## Qué pasa

La pestaña **UI · Mobile · PNG** muestra siempre el par mobile (375×812), porque
`visualEvidence` se arma con la captura mobile:

```ts
const evidence = {
  viewport: "mobile",
  dimensions: "375×812",
  beforePath: `/api/snapshots/${flowId}/before.png`,
  afterPath:  `/api/snapshots/${flowId}/after.png`,
  ...
};
```

En un defecto que solo existe mientras una interacción está activa, el par mobile
no puede mostrarlo: `hover` es `OMITIDO` en mobile (no hay puntero), así que las
dos capturas son la misma página en reposo. En el caso medido pesan lo mismo
(25.866 bytes cada una).

**Lo que debería mostrarse es la comparación del viewport donde se midió el
defecto**: desktop antes (sin tooltip) contra desktop después (tooltip abierto y
cortado). Eso es `I-3-2.png` contra `I-3-3.png`, que es justamente lo que la
pantalla no ofrece.

El backend ya lo soporta: `GET /api/snapshots/:flowId/:phase` acepta
`?viewport=desktop` (`src/app/api/snapshots/[flowId]/[phase]/route.ts:46`) y lee
`flw-01-antes-desktop.png` / `flw-01-despues-desktop.png` del disco. La UI nunca
pide ese parámetro: arma las URLs fijas a mobile en `MapperControlView.tsx`.

Las capturas desktop **sí existen** en disco:

```
storage/qa-screens/18/flw-01-antes-desktop.png     10.024 bytes  sin tooltip
storage/qa-screens/18/flw-01-despues-desktop.png   11.849 bytes  tooltip abierto y cortado
```

La de después muestra el defecto. No hay forma de verla desde la UI.

## Por qué importa

El veredicto dice `FALLIDO` y la evidencia visual que se ofrece dice "todo bien".
Quien audita no puede corroborar con los ojos lo que el motor afirma, y la lectura
natural es que el veredicto está mal. Un veredicto que no se puede verificar
visualmente pierde la mitad de su valor.

## Cómo comprobarlo

1. Proyecto `18 · Interacciones · hover`, flujo 46.
2. Pestaña **UI · Mobile · PNG** → antes y después idénticas.
3. Pestaña **Pasos y editor** → `FALLIDO`, paso `hover` con `+144px`.
4. Comparar los dos archivos desktop en `storage/qa-screens/18/`: el tooltip
   aparece solo en el de después.

## Salidas posibles

- Que la pestaña muestre el par del viewport donde se midió el defecto —basta con
  pasar `?viewport=desktop` a las URLs que ya existen— y rotule cuál está viendo.
- Si el defecto viene de un paso, capturar el estado que dejó ese paso y no solo
  el final del flujo.

La peor salida es la actual: dos imágenes que parecen desmentir el veredicto.
