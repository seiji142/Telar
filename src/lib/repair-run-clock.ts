/**
 * Clock and deadline for a repair run, kept out of the component so it can be
 * tested with plain `node --test`.
 *
 * A repair can legitimately spend minutes waiting on Groq's per-minute limit,
 * and the panel used to show the same static label the whole time: a slow run
 * and a hung one looked identical. The server keeps working after the browser
 * gives up, so cancelling only stops the wait — never the run.
 */

/** How long the panel waits before it stops showing a spinner. */
export const REPAIR_DEADLINE_MS = 10 * 60 * 1000;

export type RepairAbortReason = "timeout" | "manual";

/** `mm:ss`, clamped at zero. */
export function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Math.floor(Math.max(0, elapsedMs) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** True once the wait has reached the deadline. */
export function shouldGiveUp(elapsedMs: number, deadlineMs: number = REPAIR_DEADLINE_MS): boolean {
  return elapsedMs >= deadlineMs;
}

/**
 * What the panel says after it stopped waiting. It never claims the run is
 * over: aborting the request does not stop the server.
 */
export function abortMessage(reason: RepairAbortReason, elapsedMs: number): string {
  const at = formatElapsed(elapsedMs);
  if (reason === "timeout") {
    return (
      `Se cortó la espera a los ${at}: el panel no va a seguir esperando. ` +
      "La corrida puede seguir en el servidor, así que revisá el historial antes de reintentar."
    );
  }
  return `Cancelaste la espera a los ${at}. La corrida puede seguir en el servidor: revisá el historial.`;
}
