/**
 * Validation for the flow payloads the API accepts.
 *
 * The enums come from the arrays in `src/db/schema`, so they cannot drift from
 * the TypeScript unions again. They did once: the PATCH rejected every flow that
 * carried a discovered `inspect` step, and the only symptom was a red toast that
 * disappeared in four seconds.
 *
 * The import is relative on purpose: it keeps this module loadable by
 * `node --test`, which does not resolve the `@/` alias.
 */

import { z } from "zod";
import { FLOW_ACTIONS, PROBE_KINDS, PROBE_SOURCES, SKIP_REASONS } from "../db/schema.ts";

export const stepMeasurementSchema = z.object({
  viewport: z.enum(["desktop", "mobile"]),
  overflowPx: z.number().int(),
  offenderSelector: z.string().nullable(),
  offenderTag: z.string().nullable(),
  seriousAxe: z.number().int(),
  tapTargetViolations: z.number().int(),
  axeSkipped: z.boolean().optional(),
});

export const stepSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().min(1),
  action: z.enum(FLOW_ACTIONS),
  selector: z.string().min(1),
  selectorStrategy: z.enum(["data-testid", "id", "name", "aria-label", "role", "url", "css"]).default("data-testid"),
  label: z.string().min(1),
  value: z.string().default(""),
  fieldType: z.string().optional(),
  heuristicRule: z.string().optional(),
  expected: z.string().optional(),
  status: z.enum(["OK", "ADVERTENCIA", "FALLIDO", "OMITIDO"]).default("OK"),
  durationMs: z.number().int().min(1).default(120),
  errorMsg: z.string().optional(),
  measurement: stepMeasurementSchema.optional(),
  origin: z.enum(["discovered", "declared"]).optional(),
  probe: z.object({ kind: z.enum(PROBE_KINDS), source: z.enum(PROBE_SOURCES) }).optional(),
  skipReason: z.enum(SKIP_REASONS).optional(),
  probeEffect: z.enum(["changed", "none"]).optional(),
  matchNote: z.string().optional(),
});

export const patchFlowSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  route: z.string().trim().min(1).max(140).optional(),
  category: z.enum(["happy_path", "validation", "navigation", "visual", "custom"]).optional(),
  businessRule: z.string().max(1000).optional(),
  steps: z.array(stepSchema).min(1).optional(),
  involvedFiles: z.array(z.string()).optional(),
  rerun: z.boolean().optional(),
});
