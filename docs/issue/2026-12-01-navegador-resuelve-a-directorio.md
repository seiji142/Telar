# El navegador resuelve a un directorio y la corrida cae a la heurística estática

Lo encontró la verificación medida del descubrimiento de interacciones
(2026-12-01), no un reporte de uso: el mapa del fixture respondió `OK` con
`durationMs=390` y el log confesaba, dos líneas más abajo, que no había
ejecutado nada.

## Síntoma

Con `QA_BROWSER_PATH` vacío, `POST /api/projects/:id/map` responde 200, el flujo
queda `OK` y la captura `antes.png` se genera a partir de una corrida que nunca
existió:

```
[Aviso FLW-01] Falló la ejecución real: browserType.launch: Failed to launch:
Error: spawn C:\dev\tools\chrome-headless-shell ENOENT
[FLW-01] / → heurística estática → Desktop:OK → Mobile:OK → axe:0 → PNG:antes.png (390ms)
```

`C:\dev\tools\chrome-headless-shell` es un **directorio** (el build de Chrome
for Testing), y en esta máquina `C:\dev\tools` está en `PATH`.

## Causa

`src/lib/browser.ts` recorre `PATH_CANDIDATES` y acepta el primer candidato que
`existsSync` confirme, sin mirar si es un archivo:

```ts
const candidate = path.join(dir, binary);   // binary = "chrome-headless-shell"
if (existsSync(candidate)) {
  return { executablePath: candidate, source: "PATH" };
}
```

En Windows, `chrome-headless-shell` aparece antes que `chrome-headless-shell.exe`
en `PATH_CANDIDATES`, así que la carpeta gana la carrera. Playwright recibe una
carpeta como `executablePath`, `spawn` falla con `ENOENT` y el runner degrada a
`heuristic` —el camino documentado para "no hay navegador"— aunque sí lo haya.

`isBrowserAvailable()` miente en la misma dirección: devuelve `true` con un
directorio, así que ningún llamador puede sospechar.

## Por qué importa

El mapa no distingue "no medí porque no hay navegador" de "medí y está bien".
El veredicto `OK` y las violaciones axe `0` son la heurística, no una corrida.
Todo el descubrimiento de interacciones (etapas 0 y 1) solo existe con navegador
real: sin esto, la feature entera no puede funcionar en el entorno por defecto.

## Workaround usado en la verificación

Arrancar el server con la ruta al ejecutable:

```powershell
$env:QA_BROWSER_PATH="C:\dev\tools\chrome-headless-shell\chrome-headless-shell.exe"
```

Con eso, el mismo proyecto pasa de `390 ms` de heurística a `12,3 s` de corrida
real y devuelve `ADVERTENCIA` con los defectos que el fixture tiene.
