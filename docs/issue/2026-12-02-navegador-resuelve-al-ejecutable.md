# El navegador ya resuelve al ejecutable, no a la carpeta

Cierre del defecto descrito en
[`2026-12-01-navegador-resuelve-a-directorio.md`](2026-12-01-navegador-resuelve-a-directorio.md).
Aquí queda qué cambió y con qué se midió.

## El cambio

`resolveBrowser` aceptaba cualquier candidato que `existsSync` confirmara. Ahora
acepta solo lo que `statSync(...).isFile()` confirme, para las tres fuentes: la
variable de entorno, el `PATH` y el binario que trae Playwright.

Un enlace roto o un error de permisos devuelven `false`: significa "esto no es un
binario usable", nunca "asumamos que sí". `statSync` sigue enlaces, así que un
symlink a un archivo real sigue funcionando.

`isBrowserAvailable()` ahora también dice la verdad, porque se apoya en la misma
función.

## Prueba determinista

`tests/browser.test.ts` aísla `PATH` en una carpeta temporal y limpia las tres
variables de entorno, así que el resultado depende de los archivos que creó el
test y no de esta máquina:

| Caso | Código viejo | Código nuevo |
|---|---|---|
| carpeta `chrome-headless-shell/` en PATH | devuelve la carpeta | la rechaza |
| carpeta + `.exe` en el mismo PATH | devuelve la carpeta | devuelve el `.exe` |
| `QA_BROWSER_PATH` apuntando a una carpeta | la acepta | la rechaza |
| `QA_BROWSER_PATH` apuntando a un archivo | lo usa | lo usa |

Medido: con el código viejo restaurado a mano, `node --test tests/browser.test.ts`
sale 1 con `pass 1 / fail 3`; con el nuevo, 4 de 4. La suite completa queda en
95 casos, 0 fallos.

## Corrida real, sin `QA_BROWSER_PATH`

Proyecto 23 ("Fixture Browser Fix"), mapeado con el código de `develop`, app en
`:3101`, fixture en `:3314`:

| | Antes | Después |
|---|---|---|
| `heuristicNotes` | `Falló la ejecución real: ... spawn C:\dev\tools\chrome-headless-shell ENOENT` | `Ejecución real con PATH · C:\dev\tools\chrome-headless-shell\chrome-headless-shell.exe` |
| Duración | 390 ms | 6.135 ms |
| Veredicto | `ADVERTENCIA` de la heurística | `ADVERTENCIA` medida en Chromium real |
| Axe | 0 (nadie lo corrió) | 2 (el fixture los tiene) |

Corrida: `real-20261202-105626`.

## Cómo lo prueba un humano

1. Dejar `QA_BROWSER_PATH` vacío en `.env.local`.
2. Arrancar la app y mapear cualquier proyecto cuya carpeta y URL existan.
3. El log del flujo debe decir `Chromium real` y `heuristicNotes` debe citar la
   ruta terminada en `chrome-headless-shell.exe`. Si dice `heurística estática`,
   el entorno no tiene el binario y este arreglo no lo inventa.
