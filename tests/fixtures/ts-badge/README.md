# Fixture `ts-badge`

Es el único target del catálogo que **es TypeScript**, para poder ver el badge
verde del gate de compilación: el parche se aplica, `tsc --noEmit` lo aprueba y
el panel dice `compilación OK · Xs` en vez de `sin compilar`.

El defecto es el de `hover-overflow` (un tooltip de 1400px que desborda el
viewport desktop), así que cualquier motor de reparación lo puede cerrar; lo
que cambia es que acá el proyecto compila.

## Requisito: el `tsc` del proyecto

El gate resuelve el compilador **del proyecto auditado**
(`<root>/node_modules/typescript`), nunca el de Telar: compilar con los tipos
del repo equivocado reporta errores fantasma. Este fixture no puede traer
`node_modules` en git, así que el deploy crea un junction al TypeScript del
checkout cuando el catálogo declara `"linkTypescript": true`.

Sin ese link el gate no miente: reporta `skipped · sin-typescript-instalado`.

## Para probarlo a mano

```powershell
.\scripts\qa-test.ps1 -Ref develop      # lo registra, lo sirve y lo mapea
# http://127.0.0.1:3300/?project=<id>  ->  Reparador  ->  Reparar con IA
```

Con el motor local (sin `GROQ_API_KEY`) tarda segundos y no gasta tokens.
