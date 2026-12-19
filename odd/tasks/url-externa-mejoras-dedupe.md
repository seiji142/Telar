# Mejoras IA sin duplicados: una corrida agrega solo lo nuevo

Objetivo: que pulsar **Analizar mejoras (Groq)** varias veces no acumule recomendaciones semánticamente repetidas. Cada nueva corrida **agrega solo lo nuevo** y **conserva intacto lo viejo que no se implementó**; nunca reemplaza ni borra el lote anterior.

Rama: `develop`. Entrega: ODD/SDD según D4 (si se agrega columna/migración → SDD por escalador de datos). Runner: `npm run test`.

## Decisiones

- **D1 (confirmada por el humano, 2026-12-19):** una nueva corrida **agrega solo lo nuevo** y **conserva lo viejo que no se implementó** (pendientes). No reemplaza el lote ni limpia recomendaciones anteriores. Textual: "una nueva corrida: agrega solo lo nuevo quedando lo viejo que no se implemento".
- **D2 (propuesta):** "lo nuevo" se identifica por **hallazgo medido**, no por título ni texto de la recomendación. En modo URL la clave es origen+URL/flow + tipo de hallazgo + ancla (`regla axe + selector`, check móvil + selector/medida, error de consola con archivo/línea, respuesta de red con método/URL/estado). En modo carpeta, `filePath + señal/regla + bloque afectado` (a confirmar si esta tarea también aplica a carpeta; ver §Preguntas abiertas).
- **D3 (propuesta):** todos los estados cuentan como cubiertos para no volver a proponer lo mismo: `pending` (queda pendiente, no se toca), `dismissed` (sigue descartada, no resucita) y `applied` (ya implementada, no se repite). La corrida sólo inserta filas nuevas; no actualiza estados ajenos.
- **D4 (abierta):** persistencia de la identidad del hallazgo:
  - **A (recomendada):** columna nullable `finding_key` en `improvement_suggestions`, con backfill de filas existentes cuando se pueda derivar; cambio de esquema → **SDD**.
  - **B:** derivar la clave de columnas existentes (`route`/`sourceSignal` canónicos) sin migración → **ODD**, pero deja filas legadas ambiguas y acopla la clave al texto mostrado.
  - **C:** sólo deduplicar en memoria contra lo generado en la corrida → no sirve para lo persistido; descartada.

## Huecos verificados (2026-12-19)

1. **Filtro sólo por título exacto.** `src/lib/advisor-agent.ts` recibe `existingTitles: Set<string>` y descarta una sugerencia únicamente si `existingTitles.has(title)` (Groq) o si coincide el título del diccionario local. Dos frases distintas para el mismo hallazgo pasan como nuevas.
2. **La ruta inserta todo lo devuelto.** `src/app/api/projects/[id]/improvements/route.ts` arma `existingTitles` con todas las filas del proyecto, llama al asesor e inserta cada sugerencia con código nuevo (`IMP-XX`) sin comparar contra hallazgos ya cubiertos.
3. **El asesor no ve lo ya cubierto.** El payload de `buildUrlAdvisorPrompt`/`buildCompactAdvisorPrompt` no incluye las recomendaciones previas ni los hallazgos ya cubiertos, así que el modelo puede volver a proponer lo mismo con otras palabras.
4. **Evidencia real en proyecto URL (118, 2026-12-19):** dos corridas produjeron 7 filas: `IMP-01`/`IMP-04` (contraste de enlaces), `IMP-02`/`IMP-05` (label del buscador), `IMP-03` descartada, `IMP-06`/`IMP-07` (hallazgos nuevos de la segunda URL). Las 4 primeras nacieron de la primera URL; la segunda corrida agregó duplicados semánticos además de lo nuevo.
5. **Sin tope ni limpieza.** No hay cota de filas ni poda; con el filtro actual el crecimiento es indefinido en la práctica.

## Specs

- **S1:** una corrida repetida agrega sólo sugerencias para hallazgos no cubiertos; las filas existentes no se modifican ni se borran. `pending` sigue `pending`, `dismissed` sigue `dismissed`, `applied` sigue `applied`. La respuesta informa cuántas se crearon y cuántas se omitieron por duplicado.
- **S2:** la identidad de una sugerencia es el hallazgo medido que la origina (clave estable), no su título. En modo URL se identifican al menos: violación axe (`URL/flow + ruleId + selector`), check de geometría móvil (`URL/flow + checkId + selector/medida`), overflow/tap targets, error de consola (`URL/flow + source + line + mensaje normalizado`) y fallo de red (`URL/flow + method + url + status/error`). El mismo hallazgo con otra redacción es duplicado.
- **S3:** el asesor recibe el catálogo de hallazgos medidos con su clave y cuáles ya están cubiertos; el modelo devuelve la referencia al hallazgo (`findingRef`) y se descarta toda respuesta que no apunte a un hallazgo nuevo válido. Si no hay hallazgos nuevos, no se llama al modelo y se devuelve `count: 0` con mensaje claro (0 tokens).
- **S4:** el fallback local del asesor URL produce claves deterministas para cada hallazgo; dos corridas locales seguidas dan 0 altas nuevas. Los duplicados dentro de una misma respuesta también se deduplican.
- **S5 (regresión, dura):** los proyectos de carpeta conservan el flujo actual de analizar/aplicar/revertir; las recomendaciones existentes siguen visibles y aplicables. Si D2 no incluye carpeta, el comportamiento de carpeta queda intacto.
- **S6 (legado):** las filas creadas antes del cambio (p. ej. las 7 del proyecto 118) no se borran ni se reescriben; una corrida nueva no debe duplicar sus hallazgos aunque no tengan `finding_key` (backfill si D4=A, o match por ancla/título normalizado como puente).

## Tasks

| ID | Specs | Ruta | Estado |
|----|-------|------|--------|
| T1 | S2 | inline | pendiente — helper puro de clave de hallazgo y normalización de diagnósticos (axe, móvil, consola, red) + tests |
| T2 | S2, S6 | inline | pendiente — persistir/derivar la clave según D4 y compatibilidad con filas legadas |
| T3 | S3, S4 | inline | pendiente — asesor URL y carpeta: catálogo de hallazgos cubiertos, `findingRef`, fallback local con claves, corte sin llamada si no hay nuevos |
| T4 | S1, S3 | inline | pendiente — ruta de mejoras: filtrar duplicados, insertar sólo nuevos, devolver `skippedDuplicates`; UI muestra "sin hallazgos nuevos" sin tocar lo pendiente |
| T5 | S5 | inline | pendiente — paridad/regresión de carpeta y aplicar/descartar/revertir |
| T6 | S1, S4, S6 | inline | pendiente — prueba real con dos URLs: correr dos veces seguidas y confirmar que la segunda no duplica; conservar pendientes/descartadas; 0 tokens cuando no hay nuevos |

## Preguntas abiertas

1. **D4:** ¿se aprueba la columna nullable `finding_key` (SDD) o preferís mantener ODD derivando la clave de columnas existentes?
2. **Alcance:** ¿la deduplicación por hallazgo aplica también a proyectos de carpeta o sólo a modo URL en esta entrega?
3. **Granularidad:** ¿alcanza con agrupar por `URL + regla/check + selector` (una recomendación por regla+selector) o querés separar también por viewport?

## Log

- **L1** (humano, 2026-12-19): "si armalo y una nueva corrida: agrega solo lo nuevo quedando lo viejo que no se implemento".
- **L2** (evidencia 2026-12-19): el filtro actual es sólo `existingTitles.has(title)`; la ruta inserta todo lo devuelto y no hay tope. En el proyecto 118, dos corridas dejaron 7 filas con duplicados semánticos (`IMP-01`↔`IMP-04`, `IMP-02`↔`IMP-05`) más 2 hallazgos nuevos (`IMP-06`, `IMP-07`) y 1 descartada (`IMP-03`).
- **L3** (pendiente): D2–D4 y preguntas abiertas antes de escribir spec/código; la clasificación final ODD/SDD depende de D4.
