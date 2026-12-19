import type { SecurityConfidence, SecuritySeverity } from "../../db/schema.ts";

/**
 * High-signal SAST rules for the first slice. Versioned here and exercised by
 * tests; values are always masked before leaving this module.
 */
export const SAST_RULES_VERSION = "2026-12-19.1";

export interface SastRule {
  id: string;
  code: string;
  kind: string;
  severity: SecuritySeverity;
  confidence: SecurityConfidence;
  title: string;
  rationale: string;
  remediation: string;
  pattern: RegExp;
  /** Secret rules never send the matched literal to a prompt or the UI. */
  secret: boolean;
  /** For generic secret assignments: 1 = key name, 2 = value. */
  keyGroup?: number;
  valueGroup?: number;
}

export const SAST_RULES: SastRule[] = [
  {
    id: "aws-access-key",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "Secreto hardcodeado en el código (AWS access key)",
    rationale: "Una credencial de acceso AWS quedó escrita en el código fuente y puede filtrarse por git, logs o el bundle.",
    remediation: "Mover la clave a una variable de entorno o gestor de secretos, agregar la variable a .env.example sin valor y rotar la clave expuesta.",
    pattern: /\bAKIA[0-9A-Z]{16}\b/,
    secret: true,
  },
  {
    id: "private-key-pem",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "Clave privada PEM hardcodeada",
    rationale: "Una clave privada embebida en el repositorio permite firmar o descifrar tráfico ajeno.",
    remediation: "Sacar la clave del código, cargarla desde un secreto de entorno o gestor y rotar el par de claves.",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
    secret: true,
  },
  {
    id: "github-token",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "Token de GitHub hardcodeado",
    rationale: "Un token de GitHub en el código puede dar acceso a repositorios, paquetes o acciones.",
    remediation: "Revocar el token, moverlo a una variable de entorno y rotar el secreto.",
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
    secret: true,
  },
  {
    id: "stripe-secret-key",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "Clave secreta de Stripe hardcodeada",
    rationale: "La secret key de Stripe permite crear cargos y leer datos de pago.",
    remediation: "Mover la clave a una variable de entorno (STRIPE_SECRET_KEY), dejar .env.example sin valor y rotar la clave.",
    pattern: /\bsk_(?:live|test)_[A-Za-z0-9]{12,}\b/,
    secret: true,
  },
  {
    id: "groq-api-key",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "API key de Groq hardcodeada",
    rationale: "Una API key de proveedor de IA en el código consume cuota ajena y puede filtrarse.",
    remediation: "Mover la clave a GROQ_API_KEY en el entorno, agregarla a .env.example sin valor y rotar la clave.",
    pattern: /\bgsk_[A-Za-z0-9]{20,}\b/,
    secret: true,
  },
  {
    id: "openai-anthropic-key",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "API key de proveedor de IA hardcodeada",
    rationale: "Una clave `sk-...` de un proveedor de modelos puede consumir cuota y exponer datos.",
    remediation: "Mover la clave a una variable de entorno, agregarla a .env.example sin valor y rotar la clave.",
    pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/,
    secret: true,
  },
  {
    id: "google-api-key",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "critico",
    confidence: "alta",
    title: "API key de Google hardcodeada",
    rationale: "Una API key de Google puede habilitar servicios facturables desde el código expuesto.",
    remediation: "Restringir la key, moverla a una variable de entorno y rotarla.",
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/,
    secret: true,
  },
  {
    id: "generic-secret-assignment",
    code: "SEC-01",
    kind: "sast-secret",
    severity: "alto",
    confidence: "media",
    title: "Secreto hardcodeado en el código",
    rationale: "Una asignación de clave, token o contraseña contiene un literal en lugar de leerlo del entorno.",
    remediation: "Leer el valor desde process.env / variables de entorno, documentar la variable en .env.example sin valor y rotar el valor expuesto.",
    pattern:
      /\b(api[_-]?key|secret|token|password|passwd|pwd)\s*[:=]\s*["']([^"']{8,})["']/i,
    secret: true,
    keyGroup: 1,
    valueGroup: 2,
  },
  {
    id: "eval-usage",
    code: "SEC-02",
    kind: "sast-pattern",
    severity: "alto",
    confidence: "alta",
    title: "Uso de eval() sobre datos dinámicos",
    rationale: "eval() ejecuta texto como código y suele convertir entradas del usuario en ejecución arbitraria.",
    remediation: "Reemplazar eval() por una operación explícita (JSON.parse, un mapa de funciones o lógica tipada).",
    pattern: /\beval\s*\(/,
    secret: false,
  },
  {
    id: "new-function",
    code: "SEC-02",
    kind: "sast-pattern",
    severity: "alto",
    confidence: "alta",
    title: "Uso de new Function()",
    rationale: "new Function() compila y ejecuta código dinámico con el mismo riesgo que eval().",
    remediation: "Reemplazar new Function() por funciones tipadas o un dispatcher explícito.",
    pattern: /\bnew\s+Function\s*\(/,
    secret: false,
  },
  {
    id: "inner-html-assignment",
    code: "SEC-02",
    kind: "sast-pattern",
    severity: "alto",
    confidence: "alta",
    title: "Asignación directa a innerHTML",
    rationale: "Escribir innerHTML con datos dinámicos permite inyectar HTML/script (XSS).",
    remediation: "Usar textContent cuando sea texto, o sanitizar con una allowlist/DOM API segura antes de insertar HTML.",
    pattern: /\.innerHTML\s*=\s*(?!["'`]?\s*;)/,
    secret: false,
  },
  {
    id: "dangerously-set-inner-html",
    code: "SEC-02",
    kind: "sast-pattern",
    severity: "medio",
    confidence: "alta",
    title: "Uso de dangerouslySetInnerHTML",
    rationale: "Inyectar HTML crudo en React saltea el escape automático y puede habilitar XSS si el contenido no es confiable.",
    remediation: "Renderizar el contenido como texto/JSX y, si se necesita HTML, sanitizarlo con una allowlist estricta.",
    pattern: /\bdangerouslySetInnerHTML\b/,
    secret: false,
  },
];

const GENERIC_SECRET_RULE_ID = "generic-secret-assignment";
const GENERIC_EXCLUSIONS =
  /^(?:process\.env|import\.meta\.env|example|placeholder|changeme|change-me|your[_-]|xxx+|dummy|fake|sample|test-key)/i;

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-2)}`;
}

export function isExcludedSastPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const segments = normalized.split("/");
  if (segments.includes("node_modules") || segments.includes(".next") || segments.includes("storage")) {
    return true;
  }
  if (segments.includes(".git")) return true;
  const base = segments[segments.length - 1] ?? "";
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base === "package-lock.json" || base === "yarn.lock" || base === "pnpm-lock.yaml") return true;
  if (base.endsWith(".lock") || base.endsWith(".png") || base.endsWith(".jpg") || base.endsWith(".woff2")) {
    return true;
  }
  return false;
}

export function isCommentOnlyLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("<!--") ||
    trimmed.startsWith("{/*")
  );
}

/** Excludes generic placeholders and env references from the generic rule. */
export function isGenericSecretExcluded(key: string, value: string): boolean {
  if (GENERIC_EXCLUSIONS.test(value.trim())) return true;
  if (key.trim().toLowerCase().startsWith("process")) return true;
  return false;
}

export { GENERIC_SECRET_RULE_ID };
