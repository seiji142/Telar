# El léxico destructivo no ve identificadores camelCase

Encontrado por la auditoría antagonista de las etapas 0-1 del descubrimiento
(2026-12-10). Es el hallazgo P1-2 de
`odd/tasks/diseno-descubrimiento-interacciones.md` §Auditoría antagonista.

## Síntoma

La etapa 0 existe para que ningún click automático llegue a un control
destructivo. La política (`src/lib/discovery/click-policy.ts`) decide por léxico:
si el nombre accesible, el `id` o el `data-testid` contienen una palabra de
`DESTRUCTIVE_WORDS`, no se clickea. Pero la comparación exige un separador
`[^a-z0-9]` alrededor de la palabra (`click-policy.ts:52`), y los identificadores
camelCase no lo tienen.

Resultado: un `<button id="deleteAccount">`, un
`[data-testid="removeItem"]` o un botón "Vaciar carrito" pasan como seguros y se
clickean.

## Reproducción medida

Importando el módulo real con Node (sin bundle):

```
deleteAccount    false
removeItem       false
buyNow           false
payNow           false
logoutAll        false
Quitar           false
Vaciar carrito   false
Cerrar sesión    false
Sign out         false
borrar           true      <- único que matchea
```

Y la decisión de la política:

```
classifyClick({ tag:"button", type:"button", inForm:false, id:"deleteAccount" })
  -> { click: true }
classifyClick({ tag:"button", type:"button", inForm:false, testId:"removeItem", accessibleName:"Quitar" })
  -> { click: true }
classifyClick({ tag:"button", type:"button", inForm:false, accessibleName:"Vaciar carrito" })
  -> { click: true }
```

## Qué se esperaba

`hasDestructiveLexicon("deleteAccount") === true` y `classifyClick` con
`{ click: false, reason: "not-safe" }`. También deberían estar `quitar`,
`vaciar`, `cerrar sesión`, `sign out` y `purchase`, que hoy no figuran en la
lista.

## Fix mínimo propuesto

Normalizar antes de matchear: separar camelCase
(`value.replace(/([a-z])([A-Z])/g, "$1 $2")`) y tratar `[-_.:/]` como separador;
sumar las palabras faltantes. Test anti-regresión que falle contra el código
viejo.
