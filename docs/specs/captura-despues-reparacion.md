---
titulo: La captura "después" de una reparación es la que produjo esa corrida
estado: implementado  # borrador | aprobado | implementado
entradas:
  - El panel sirve las dos capturas del par desde el archivo vivo; un mapeo posterior las pisa y el historial muestra una página que no es la del parche.
  - Reporte del humano 2026-12-12: la imagen de "después" del run 16 no mostraba el cambio aunque el parche estaba aplicado.
salidas:
  - Cada corrida de reparación congela su par antes/después bajo un id propio y el panel sirve esa copia; el archivo vivo queda de respaldo.
dependencias:
  - src/lib/screens.ts (nombres de captura y candidatos)
  - src/app/api/repairs/run/route.ts (congela el par al cerrar la corrida)
  - src/app/api/snapshots/[flowId]/[phase]/route.ts (sirve la copia congelada)
tablas_impactadas: []
criterio_aceptacion: Reparar un flujo, re-mapear el proyecto y volver al historial muestra la misma imagen "después" de esa corrida (no la del mapeo); y con el inspector de píxeles esa imagen difiere de la "antes" en la zona del cambio.
---

# La captura "después" de una reparación es la que produjo esa corrida

## 1. Problema

El panel mostraba pares antes/después que no pertenecían a la reparación. La
causa no era el tamaño del cambio (8 px, invisible en una captura de página
entera): era que **ambas** imágenes se servían del archivo vivo
(`flw-03-inicio.png`, `flw-03-fin.png`), que cualquier mapeo posterior
reemplaza. El "antes" tenía una copia preservada, pero nadie la usaba; el
"después" directamente no se congelaba.

Resultado medido el 2026-12-12: las dos PNG del run 16 eran de las 08:56, cinco
minutos después de la reparación, y en la zona del botón tenían **0 píxeles
distintos** — eran la misma página, sin el parche.

### Fallas conocidas

- El `pixelDiffPercent` que muestra el panel es el par del flujo (inicio vs fin
  de la corrida), no el efecto del parche: para arreglos de métrica es ~0,3% y
  no sirve como prueba del cambio. No se toca en este spec.

## 2. Alcance

- **Incluye:** id de captura por corrida, copia congelada del par
  (`inicio-reparacion-<id>`, `fin-reparacion-<id>`) para mobile y desktop,
  URLs del historial con `?repair=<id>`, y resolución en la ruta de snapshots
  (congelada primero, viva de respaldo).
- **Excluye (explícito):** recortes del offender para hallazgos de auditoría
  (hoy solo existen para probes) y limpieza de capturas viejas. Los recortes
  por hallazgo (`copyFindingPhase`) siguen con nombre por flujo: se pisan entre
  reparaciones, la misma clase de bug, fuera de este alcance.

## 3. Módulos / piezas

- `src/lib/screens.ts`: `repairCaptureFileName`, `isCaptureId`,
  `snapshotCandidates`.
- `src/app/api/repairs/run/route.ts`: genera el id antes de la reparación,
  congela el antes y, al cerrar, el después que escribió la verificación.
- `src/app/api/snapshots/[flowId]/[phase]/route.ts`: acepta `?repair=` y prueba
  primero la copia congelada.

## 4. Stack y dependencias

`node:fs/promises` (`copyFile`, `readFile`), Next route handlers. Nada nuevo.

## 5. Diseño

### D1 — El id lo genera la corrida, no la base

`Date.now().toString(36)` antes de tocar los archivos. Evita insertar la fila
primero para conocer su id y hace imposible que dos corridas compartan nombre.
Se valida con `^[a-z0-9]{6,16}$` antes de armar una ruta.

### D2 — Congelar es copiar, y el vivo sigue existiendo

El par vivo conserva su significado ("el flujo como está ahora"); la copia
congelada es la evidencia de la corrida. Si la copia falla (un viewport que la
verificación no cubrió), la ruta cae al archivo vivo: nunca deja de mostrar algo.

### D3 — El respaldo no puede mentir para siempre

Un run viejo cuya copia no exista (anterior a este cambio) sigue mostrando el
archivo vivo. Se acepta: es el comportamiento de hoy y el fallback está
documentado; las corridas nuevas ya no dependen de él.

## 6. Plan de verificación

- **`fx-test`:** unitarios de nombres y candidatos (id seguro, congelada antes
  que viva, viewports que no se pisan). Corrida real en el entorno de test:
  reparar `demo shop`, leer la URL `?repair=` del run, medir la zona del botón
  contra el "antes", y después mapear el proyecto y volver a pedir la misma
  imagen: hash idéntico.
- **Auditoría (rol 3):** la ruta de snapshots acepta un parámetro de query que
  arma un nombre de archivo. Punto: sin traversal (`isCaptureId`), sin lectura
  fuera de `storage/qa-screens/<projectId>`.

  **Resultado (2026-12-12): aprueba, sin bloqueantes.** El auditor probó 21 GETs
  hostiles contra la ruta (`../`, `..%5c`, ruta absoluta, `%00`, largo inválido)
  y un cruce de flujos: todos cayeron al archivo vivo del flujo pedido, sin 500
  ni eco de ruta. Confirmó con bytes en disco que el "antes" congelado es
  idéntico al vivo previo y que el "después" congelado conserva el parche aunque
  el vivo se haya revertido. De sus siete menores se cerraron cuatro: la URL
  `?repair=` solo se guarda si la copia congelada existe (si no, `null` en vez de
  mostrar el vivo como evidencia), el `Content-Disposition` usa el nombre real,
  el `flowCode` pasa por `path.basename` y el diff medido gana al sintético. Un
  mapeo ahora respeta el candado de reparación (409) para no pisar el frame que
  la corrida está por congelar. Quedan anotados: los recortes de hallazgo siguen
  siendo por flujo y no hay limpieza de capturas viejas.

### Medido el 2026-12-12

| Paso | Resultado |
|---|---|
| Reparación del demo (parche de 24 px) | run 17, URLs con `?repair=mxk806uw`, gate `ok` |
| Zona del botón, antes vs después congelados | **2237 de 19200 píxeles distintos** |
| Mapeo posterior **con el demo revertido al defecto** | el archivo vivo pasa de `bc3faa9b` a `efbed340` |
| La misma URL del run después de ese mapeo | `bc3faa9b`: **no cambió** |
| Suite | 216/216 |

Con el código final (candado de mapeo incluido) se repitió en el run 18: misma
zona con 2237/19200 píxeles distintos, y un mapeo lanzado mientras la reparación
corría respondió **409** en vez de pisar la captura.

Antes del fix, el panel servía el archivo vivo: por eso el par del run 16 mostraba
la página de un mapeo posterior y su zona del botón tenía **0 píxeles distintos**.
Esa es la comparación que este cambio separa.

## 7. Criterio de aceptación

Después de reparar y volver a mapear, el historial del run sigue mostrando la
imagen de esa corrida, y el par antes/después difiere en la zona del parche. Lo
confirma el humano en el panel antes del PR.

## 8. Lecciones del fix (DESPUES de implementar, obligatorio)

- Fix aplicado [GENERAL]: una evidencia servida desde un archivo vivo deja de
  ser evidencia en cuanto otra corrida lo pisa. Si el panel afirma "esto pasó en
  esta corrida", la imagen se congela al cerrarla.
- Fix aplicado [LOCAL]: el "antes" preservado existía desde antes pero nadie lo
  servía; tener la copia no alcanza si la URL sigue apuntando al vivo.
- Fix aplicado [LOCAL]: una URL `?repair=` guardada cuando la copia falló es peor
  que no tener URL: muestra el vivo (la página del mapeo siguiente) como
  evidencia del run. Ahora se guarda `null` y el panel no inventa el par.
- Qué sección de este spec cambia por el fix: §2, §6 (mediciones y auditoría) y §8.
- Test anti-regresión que lo cubre: `tests/screens-captures.test.ts`.
