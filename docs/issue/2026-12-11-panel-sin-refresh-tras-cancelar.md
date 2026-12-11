# El panel no refresca tras cancelar: el botón sigue habilitado sobre un flujo en OK

## Síntoma (texto del humano, 2026-12-11)

> "le di reparar, luego cancelar y luego reparar"
> "Este flujo ya está en estado OK. Capa 3 solo se activa sobre flujos FALLIDO o ADVERTENCIA para ahorrar tokens."

## Qué pasó

Al cancelar la espera, el panel corta el request y **no recarga el proyecto**:
el flujo se queda con el estado que tenía en pantalla. Pero la corrida siguió en
el servidor y terminó en `OK` (o el pedido fue rechazado con 400 porque ya
estaba en OK). Resultado: el botón "Reparar FLW-01 con IA" seguía habilitado
sobre un flujo que ya no necesita Capa 3, y el segundo clic devolvía el error.

El mensaje del servidor es correcto; el que mentía era el panel.

## Qué se esperaba

Que después de cualquier intento —cancelado, rechazado o fallido— el panel
relea el proyecto y muestre el estado real: si el flujo pasó a OK, el botón se
deshabilita y el historial muestra la corrida que terminó sola.

## Arreglo

`handleRunRepair` envuelve el pedido en `try/finally` y recarga el proyecto en el
`finally`, así el refresh ocurre también cuando el request se aborta o responde
400. La lección es la misma de I-21: abortar el fetch no aborta la corrida, y el
panel tiene que asumirlo en vez de quedarse con la foto vieja.

## Límite conocido (decisión del 2026-12-11)

El refresh ocurre **al cortar**, y en ese momento la corrida puede seguir en
vuelo. Si termina en `OK` medio minuto después, el panel lo refleja en el
próximo clic o al recargar, no solo. Se decidió cerrarlo así: el síntoma
original (quedarse con la foto vieja después de interactuar) está resuelto, y un
chequeo periódico cada 15 s quedó como mejora opcional, no como requisito.

