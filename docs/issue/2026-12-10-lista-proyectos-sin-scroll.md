# La lista de proyectos no scrollea y no se llega a los últimos

Reportado por el humano el 2026-12-10 mientras verificaba los issues. Texto literal:
"encontre un problema no puedo hacer scroll para ver luego del pryecto: audit I-9
scroll-bottom".

## Síntoma

El desplegable "Proyectos locales" del encabezado crece con la cantidad de
proyectos y no tiene altura máxima ni scroll. Con 18 proyectos mide 851 px,
arranca en y=49 y termina en y=902: con una ventana de 640, los últimos seis
proyectos quedan fuera de la pantalla y no hay manera de alcanzarlos.

## Medición

Medido con Chromium sobre `http://127.0.0.1:3110/?project=109`, con la ventana
abierta:

```
overflow-y: visible
max-height: none
scrollHeight: 851   clientHeight: 851
top: 49   bottom: 902   viewport: 640
items: 18
```

`scrollHeight` igual a `clientHeight` confirma que la lista no scrollea: el
recorte lo hace la ventana, no el contenedor.

## Qué se esperaba

Que el desplegable tenga una altura máxima y scrollee adentro, para poder elegir
cualquier proyecto con la ventana que sea.

## Impacto

Bloquea la selección de proyectos cuando la lista supera el alto de la ventana:
es el único selector de proyecto de la UI.
