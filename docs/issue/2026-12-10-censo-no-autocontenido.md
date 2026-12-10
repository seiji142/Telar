# `readCensus` no es autocontenida: depende de que el bundler inline un helper de módulo

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P1-1 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

`src/lib/discovery/runtime.ts:813` define `readCensus`, que se pasa a
`page.evaluate` (`runtime.ts:79`). Adentro llama a `describeInteraction`
(`runtime.ts:804`), una función de módulo.

Playwright serializa **solo** la función que recibe: no viaja su clausura. Al
importar el módulo sin bundle, la evaluación tira:

```
page.evaluate: ReferenceError: describeInteraction is not defined
    at readCensus (eval at evaluate ...)
```

## Por qué hoy no explota (y por qué igual es un defecto)

`describeInteraction` tiene un solo call site, así que SWC la inlinea en el
bundle de producción. Por eso el re-mapeo del 2026-12-10 sobre `next start` sí
ejercitó el descubrimiento completo. Es suerte del optimizador: un segundo call
site, o un cambio del minificador, rompe producción igual.

Cuando el throw sale de `expandDiscovery`, `verifyFlow` lo atrapa
(`src/lib/flow-verifier.ts:87-91`) y **degrada toda la corrida a la heurística
estática**, que el propio archivo define como "no es evidencia".

## Reproducción

Evaluar `readCensus` con Chromium real sobre el fixture `teclado-tapado`,
importando el módulo sin bundle:

```
[1] readCensus THREW: page.evaluate: ReferenceError: describeInteraction is not defined
```

## Qué se esperaba

Toda page function autocontenida: la lambda `describe` va adentro de
`readCensus`, como ya hace `readFocus` (`runtime.ts:887`). Falta además un test
que evalúe la page function sobre el fixture; los tests de DOM actuales solo
cubren `page-probes.ts`.
