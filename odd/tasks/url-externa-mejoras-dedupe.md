# Mejoras IA sin duplicados: una corrida agrega solo lo nuevo

Objetivo: que pulsar **Analizar mejoras (Groq)** varias veces no acumule recomendaciones semánticamente repetidas. Cada nueva corrida **agrega solo lo nuevo** y **conserva intacto lo viejo que no se implementó**; nunca reemplaza ni borra el lote anterior.

Rama: `develop`. Entrega: **ODD** (D4 resuelta sin migración). Runner: `npm run test`.

## Decisiones

- **D1 (confirmada por el humano, 2026-12-19):** una nueva corrida **agrega solo lo nuevo** y **conserva lo viejo que no se implementó** (pendientes). No reemplaza el lote ni limpia recomendaciones anteriores. Textual: "una nueva corrida: agrega solo lo nuevo quedando lo viejo que no se implemento".
- **D2 (resuelta para esta entrega):** "lo nuevo" se identifica por **hallazgo medido**, no por título. En **modo URL** la clave se deriva de columnas existentes: `route` lleva la URL completa en filas nuevas y `sourceSignal` la señal canónica; las filas legadas se normalizan resolviendo su ruta contra el `goto` de los flujos. **Los proyectos de carpeta conservan su flujo actual** (S5) en esta entrega.
- **D3 (confirmada):** todos los estados cuentan como cubiertos para no volver a proponer lo mismo: `pending` (queda pendiente, no se toca), `dismissed` (sigue descartada, no resucita) y `applied` (ya implementada, no se repite). La corrida sólo inserta filas nuevas; no actualiza estados ajenos.
- **D4 (resuelta por el humano, 2026-12-19):** derivar la clave **sin migración (ODD)** usando `route` + `sourceSignal`; sin columna nueva. Textual: "derivar la clave sin migración (ODD)".
- **D5 (resuelta):** una clave por ancla estable: axe por `regla + selector` (desktop/mobile agrupados), móvil por `check`, consola por `source:line + hash de mensaje` y red por `método + url + estado/error`; el viewport no multiplica claves.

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
- **S4:** el fallback local del asesor URL produce claves deterministas para cada hallazgo; una segunda corrida no repite ninguna clave ya cubierta. Si el tope de 10 por corrida dejó hallazgos nuevos fuera, la siguiente sólo agrega esos pendientes nuevos, nunca duplicados. Los duplicados dentro de una misma respuesta también se deduplican.
- **S5 (regresión, dura):** los proyectos de carpeta conservan el flujo actual de analizar/aplicar/revertir; las recomendaciones existentes siguen visibles y aplicables. Si D2 no incluye carpeta, el comportamiento de carpeta queda intacto.
- **S6 (legado):** las filas creadas antes del cambio (p. ej. las 7 del proyecto 118) no se borran ni se reescriben; una corrida nueva no debe duplicar sus hallazgos aunque no tengan `finding_key` (backfill si D4=A, o match por ancla/título normalizado como puente).

## Tasks

| ID | Specs | Ruta | Estado |
|----|-------|------|--------|
| T1 | S2 | inline | hecho — `src/lib/improvement-dedupe.ts`: claves por ancla, parser canónico/legado y wildcard de reglas antiguas; tests en `tests/improvement-dedupe.test.ts` |
| T2 | S2, S6 | inline | hecho — D4=B sin migración: filas nuevas guardan URL completa en `route` y señal canónica en `sourceSignal`; filas legadas (proyecto 118) se normalizan desde `route` + `sourceSignal` |
| T3 | S3, S4 | inline | hecho — `collectUrlFindings`/`catalogoHallazgos` con `ref` y `cubierto`; system prompt exige `findingRef`; se descartan refs inválidas/cubiertas/repetidas; fallback local filtra por clave; sin hallazgos nuevos en el alcance devuelve 0 tokens sin llamar al modelo |
| T4 | S1, S3 | inline | hecho — la ruta pasa `existingSuggestions`, inserta sólo nuevas y devuelve `skippedDuplicates`; el toast de URL informa "No hay hallazgos nuevos: se conservan las recomendaciones existentes" |
| T5 | S5 | inline | hecho — carpeta conserva el camino por título exacto y aplicar/descartar/revertir; suite completa en verde |
| T6 | S1, S4, S6 | inline | hecho — prueba real en proyecto 118 (Wikipedia, 2 URLs): corrida `ui_ux` local agregó `IMP-08` (1 nueva, 3 cubiertas), segunda corrida devolvió `count=0, tokens=0` con las 8 filas previas intactas; corrida Groq live agregó 4 nuevas con `skippedDuplicates=11` y señal canónica/URL completa; `IMP-01..07` no se tocaron |

## Log

- **L1** (humano, 2026-12-19): "si armalo y una nueva corrida: agrega solo lo nuevo quedando lo viejo que no se implemento".
- **L2** (evidencia 2026-12-19): el filtro actual es sólo `existingTitles.has(title)`; la ruta inserta todo lo devuelto y no hay tope. En el proyecto 118, dos corridas dejaron 7 filas con duplicados semánticos (`IMP-01`↔`IMP-04`, `IMP-02`↔`IMP-05`) más 2 hallazgos nuevos (`IMP-06`, `IMP-07`) y 1 descartada (`IMP-03`).
- **L3** (humano, 2026-12-19): "derivar la clave sin migración (ODD)". D4 y D5 cerradas; alcance modo URL con carpeta intacta.
- **L4** (evidencia de cierre 2026-12-19): sin migración ni columna nueva; `route` + `sourceSignal` derivan la clave y normalizan filas viejas. En `:3110` sobre proyecto 118: filas legadas `IMP-01..07` intactas; `ui_ux` local agregó sólo `IMP-08` y repitió con `count=0, skipped=4, tokens=0`; Groq live agregó 4 nuevas (`IMP-09..12`) con `skipped=11`, `sourceSignal` canónica y URL completa en `route`. Tests nuevos de keys/legado/dedupe local y catálogo cubierto en verde.
- **L5** (resuelto 2026-12-19): CI del PR #29 en verde y mergeado a `main` (`73733aa`); changelog y replan registrados.
