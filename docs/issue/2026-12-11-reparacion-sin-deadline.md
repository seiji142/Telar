# La reparación no tiene deadline: el request puede quedarse minutos sin final

## Síntoma (texto del humano, 2026-12-11)

> "quedo trancado en ese proceso 'aplicando parche...'"

## Qué pasó

La misma corrida del issue de progreso (`repair_runs` id 35, proyecto 8 del
entorno de test) duró **193.333 ms** y terminó `failed` por el límite de
8000 tok/min de Groq. El request siguió abierto todo ese tiempo: el panel no
tiene forma de cortarlo, y el servidor no tiene tope de tiempo total.

## Qué se esperaba

Un tope explícito, en algún lado:

- cliente: `fetch` con `AbortController` y un mensaje de "se cortó por tiempo";
- o servidor: presupuesto total por reparación, no solo por turno.

Hoy el límite es por espera de turno (`MAX_TOTAL_WAIT_MS = 180_000`) con
`for (turn = 0; turn < 14)`, así que el peor caso teórico ronda los 42 minutos.

## Por qué importa

Un request colgado parece una app rota y bloquea al humano que está probando.
Además deja el botón deshabilitado: no se puede reintentar ni cambiar de flujo
sin recargar.

## Dónde mirar

- `src/lib/repair-agent.ts` — `MAX_TOTAL_WAIT_MS`, el loop de 14 turnos.
- `src/components/RepairAgentView.tsx` — `handleRun` sin `AbortController`.
