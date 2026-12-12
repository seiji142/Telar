# La reparación con Groq tarda minutos y el panel no muestra progreso

## Síntoma (texto del humano, 2026-12-11)

> "Le di al botón reparar y quedó trancado en ese proceso 'aplicando parche...'"

Captura del panel durante la espera: pestaña **Reparador**, botón en
"Aplicando parche y verificando…" deshabilitado, sin tiempo ni paso en curso.

## Qué pasó

Una reparación sobre `QA · teclado-tapado` (proyecto 8 del entorno de test)
terminó a los **193.333 ms** con estado `failed`:

> "La reparación con Groq se interrumpió: El turno 9 necesita esperar 60s más y
> la espera acumulada supera 180s (límite de 8000 tok/min por organización)."

Durante esos ~3 minutos el panel mostró el mismo texto estático. El resultado
apareció recién al terminar el request; si el humano no refresca, parece colgado.

## Qué se esperaba

Mientras corre: que el panel diga que sigue vivo (tiempo transcurrido, paso o
turno en curso) y permita cancelar. La corrida 35 está en `repair_runs` con
`durationMs: 193333`, así que el dato existe del lado del servidor: falta
mostrarlo.

## Dónde mirar

- `src/components/RepairAgentView.tsx` — `running` solo cambia el label del botón.
- `src/app/api/repairs/run/route.ts` — la respuesta llega recién al final.
- `runSurgicalRepair` ya registra `toolCalls` con duración por paso: hay material
  para un progreso real, no para una barra decorativa.
