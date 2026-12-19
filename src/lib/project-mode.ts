import type { ProjectRecord } from "../db/schema.ts";

/**
 * External URL projects are audited from the rendered page only: there is no
 * source folder to patch, so repair and apply flows must stay off.
 */
export function isUrlProject(project: Pick<ProjectRecord, "mode"> | null | undefined): boolean {
  return project?.mode === "url";
}

export const URL_ONLY_DIAGNOSIS_MESSAGE =
  "Los proyectos de URL externa son solo diagnóstico: no admiten reparación ni aplicación de parches.";
