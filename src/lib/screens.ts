import path from "node:path";

/** Where real captures are written, relative to the app working directory. */
export function screensDirectory(projectId: number): string {
  return path.join(process.cwd(), "storage", "qa-screens", String(projectId));
}

/**
 * Mobile keeps the plain `antes`/`despues` name because it is the primary
 * evidence the UI shows; desktop is suffixed so nothing is overwritten.
 */
export function screenFileName(
  flowCode: string,
  phase: "antes" | "despues",
  viewport: "desktop" | "mobile"
): string {
  const suffix = viewport === "mobile" ? "" : `-${viewport}`;
  return `${flowCode.toLowerCase()}-${phase}${suffix}.png`;
}
