/**
 * Which model answers a repair turn, and in what order it escalates.
 *
 * A repair turn patching several findings is one request, so one model answers
 * it: the most demanding target in the batch decides. Geometry work (a tap
 * target too small, a hover that does not reveal) is a short, measurable rule
 * and a small model gets it right; anything that needs to reason about
 * handlers, focus order or a failing step goes to the larger one.
 *
 * The chain is cheap first on purpose: when a patch comes back rejected, the
 * caller escalates to the next route instead of paying the large model for work
 * a rule already describes.
 */

/** What answering this target demands from the model. */
export type TargetKind = "geometry" | "logic";

/** Where the target was measured; the origin, not the file name, classifies it. */
export type TargetOrigin =
  | "tap-target"
  | "hover"
  | "scroll"
  | "click"
  | "tab"
  | "focus"
  | "text"
  | "step"
  | "a11y"
  | "console";

export interface ModelRoute {
  provider: "groq" | "gemini";
  model: string;
}

export interface RoutingOptions {
  /** Provider that sends the audited project's code to a third party. */
  geminiEnabled?: boolean;
  /** Operator's explicit choice: disables classification for the whole run. */
  pinned?: ModelRoute;
}

/** Cheap first; the last entry is the one that should always answer. */
const GEOMETRY_CHAIN: ModelRoute[] = [
  { provider: "groq", model: "openai/gpt-oss-20b" },
  { provider: "groq", model: "openai/gpt-oss-120b" },
];

const LOGIC_CHAIN: ModelRoute[] = [
  { provider: "groq", model: "openai/gpt-oss-120b" },
  { provider: "groq", model: "openai/gpt-oss-20b" },
];

/** Capacity, not quality: it only joins the chain when the operator allows it. */
const GEMINI_ROUTE: ModelRoute = { provider: "gemini", model: "gemini-3.5-flash-lite" };

const GEOMETRY_ORIGINS: ReadonlySet<TargetOrigin> = new Set(["tap-target", "hover", "scroll"]);

const CSS_EXTENSIONS = [".css", ".scss", ".sass", ".less"];

function isStylesheet(filePath: string | undefined): boolean {
  if (!filePath) return false;
  const lower = filePath.toLowerCase();
  return CSS_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * Classifies one target. The origin wins when it is known: a tap target is
 * geometry even when it lives in a component, and a failing step is logic even
 * when its file happens to be a stylesheet.
 */
export function classifyTarget(target: { kind?: TargetOrigin; filePath?: string }): TargetKind {
  if (target.kind) return GEOMETRY_ORIGINS.has(target.kind) ? "geometry" : "logic";
  return isStylesheet(target.filePath) ? "geometry" : "logic";
}

/**
 * One batch, one request: any logic target makes the whole turn logic, because
 * the same message carries every patch and the model that answers is one.
 */
export function classifyBatch(targets: Array<{ kind?: TargetOrigin; filePath?: string }>): TargetKind {
  return targets.some((target) => classifyTarget(target) === "logic") ? "logic" : "geometry";
}

/** The escalation chain for a batch, cheap first. */
export function routeChain(kind: TargetKind, options: RoutingOptions = {}): ModelRoute[] {
  if (options.pinned) return [options.pinned];
  const chain = kind === "geometry" ? [...GEOMETRY_CHAIN] : [...LOGIC_CHAIN];
  if (options.geminiEnabled) chain.push(GEMINI_ROUTE);
  return chain;
}

/**
 * Whether the audited project's code may leave the machine. A free tier that
 * trains on the content it receives is a decision the operator has to make on
 * purpose, so this needs two things: the key and an explicit opt-in. With
 * either missing, the router stays inside the local providers.
 */
export function externalProviderEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const key = (env.GEMINI_API_KEY ?? "").trim();
  const optIn = (env.REPAIR_ALLOW_EXTERNAL_PROVIDER ?? "").trim().toLowerCase();
  return key.length > 0 && optIn === "true";
}

/**
 * The per-project switch on top of the machine switch: the operator opts the
 * machine in once, and each project decides whether its code may go out. Both
 * are required; the project flag alone never enables anything.
 */
export function externalProviderForProject(input: {
  projectAllows: boolean;
  env?: Record<string, string | undefined>;
}): boolean {
  return input.projectAllows === true && externalProviderEnabled(input.env);
}

/**
 * A provider refusing the model's own output is a model failure, not the end of
 * the run. Measured on `openai/gpt-oss-20b`: HTTP 400 "Failed to parse tool
 * call arguments as JSON". The next model in the chain gets the same turn.
 */
export function isModelOutputRejection(status: number, body: string): boolean {
  return status === 400 && /tool call/i.test(body);
}

/**
 * Next route after a rejection, or undefined when the chain is exhausted and the
 * caller should report what the last model could not close.
 */
export function escalate(chain: ModelRoute[], current: ModelRoute | undefined): ModelRoute | undefined {
  if (!current) return chain[0];
  const index = chain.findIndex((route) => route.provider === current.provider && route.model === current.model);
  if (index < 0) return chain[0];
  return chain[index + 1];
}
