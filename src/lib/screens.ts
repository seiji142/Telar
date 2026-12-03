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

/** Crops of the element each discovery finding is about, not the whole page. */
export function findingsDirectory(projectId: number): string {
  return path.join(screensDirectory(projectId), "findings");
}

/**
 * Step ids are already slugs (`disc-hover-cart-row`), but they come from the
 * data: the name is sanitized again so a weird selector cannot escape the
 * directory. The viewport belongs in the name because desktop and mobile run
 * the same probe id and would otherwise overwrite each other.
 */
export function findingFileName(
  flowCode: string,
  stepId: string,
  viewport: "desktop" | "mobile",
  phase?: "antes" | "despues"
): string {
  const safeId = stepId.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "probe";
  return `${flowCode.toLowerCase()}-${safeId}-${viewport}${phase ? `-${phase}` : ""}.png`;
}
