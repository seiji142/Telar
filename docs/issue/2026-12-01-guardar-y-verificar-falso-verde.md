# "Guardar y verificar" devuelve OK sin ejecutar el navegador

Reportado por el humano el 2026-12-01, verificando la feature de interacciones
declaradas:

> "ya edite mapa, borre hover y di en guardar y verificar"

Resultado observado: el flujo pasó a `OK`, el paso `assert_visual` quedó en
verde con `1ms`, y el encabezado mostró `Desktop: OK · Mobile: OK`.

## Qué pasa

El botón **"Guardar y verificar (0 tok)"** guarda con `rerun: true`, y esa rama
de `PATCH /api/flows/:id` no ejecuta Playwright:

```ts
if (data.rerun) {
  const files = await db.select()...;
  const res = evaluateFlowDeterministically(merged, files);   // route.ts:110
  nextStatus = res.status;
  ...
}
```

`evaluateFlowDeterministically` solo aplica reglas hardcodeadas para los slugs
sembrados (Tienda Norte, Clínica Pulse, FinFlow). Para cualquier otro flujo cae
al retorno final:

```ts
return {
  status: "OK",
  steps: makeStepsStatus(null, "OK"),        // mapper-engine.ts:1117
  diagnostics: { ... summary: "Flujo ... OK en Desktop ... @axe-core 0 violaciones (0 tokens IA)." }
};
```

Ningún paso se ejecuta y el resumen afirma cero violaciones de axe que nadie
midió. Los `1ms` por paso son el tiempo de construir el objeto.

## Por qué importa

El botón se llama "verificar" y el producto entero se sostiene sobre verificación
real. Un flujo con un `assert_visual` que debería fallar queda en verde porque la
ruta eligió un evaluador que no mira la página.

## Cómo comprobarlo

1. Abrir un flujo de un proyecto real (no sembrado).
2. **Editar mapa** → **Guardar y verificar (0 tok)**.
3. Los pasos quedan `OK` con `1ms` cada uno, sin medición.
4. Tocar **"Probar (0 tok)"** (que sí va a `POST /api/projects/:id/map` y corre
   Chromium): el mismo flujo tarda segundos y puede cambiar de estado.

## Salidas posibles

- Que `rerun` llame a `verifyFlow` con el runner real, igual que `/map`.
- Que el botón diga lo que hace ("Guardar sin verificar") y el verde deje de
  afirmar algo que no se midió.

La peor salida es la actual: un verde producido por el evaluador determinista
que se confunde con el verde del navegador.
