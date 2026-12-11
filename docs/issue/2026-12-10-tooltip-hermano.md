# Un tooltip hermano (fuera del subtree, dentro de la página) sigue sin verse

Encontrado el 2026-12-10 mientras se montaba la verificación de I-3. Es el mismo
falso "sin efecto" que I-11, con otra forma: el fix de I-11 cubre las ramas del
`body` que parecen overlay (los portales de Radix y Headless UI), pero no un
tooltip que es **hermano** del host dentro de `main`.

## Reproducción medida

Misma página, dos variantes del tooltip:

1. **Hermano del host, dentro de `main`:**

```html
<div class="host" id="host">Pasa el mouse</div>
<div class="tip">Tooltip ancho que desborda</div>
```

```css
.host:hover .tip { display: block; }
.tip { display: none; position: absolute; width: 1500px; }
```

Mapa del proyecto: `hover .host -> OK · effect=none`, `overflow=0`,
`offender=null`, `visualEvidence: mobile`, `pixelDiffPercent: 0`. El tooltip de
1500 px se abrió y nadie lo midió.

2. **Adentro del host** (solo para comparar): el mismo mapa da
`hover .host -> ADVERTENCIA · overflow 222px · offender .tip` y
`visualEvidence: desktop`, diff 8.6 %.

## Por qué

`readSnap` con `scope: "self"` toma el subtree del host más los nodos ocultos y,
desde I-11, las ramas del `body` fuera del root que parecen overlay. Un hermano
dentro de `main` no está en el subtree, no está oculto después del hover y no es
una rama del `body`.

## Qué se esperaba

Que el tooltip abierto entre en el snapshot del hover, como cualquier reveal que
la interacción produce, y que el probe quede `ADVERTENCIA` con `.tip` como
offender.

## Nota de alcance

No entra en el fix de I-11 sin una decisión: incluir "hermanos del root" en el
snapshot puede meter medio layout en cada medición. La alternativa barata es
sumar los nodos cuyo `display` pasó de `none` a visible en el documento, con el
mismo tope de 200.
