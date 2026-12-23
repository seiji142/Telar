import type { SecurityEvidence, SecurityFindingDraft } from "../../db/schema.ts";

export const PASSIVE_SECURITY_HEADERS: Record<
  string,
  { headerName: string; value: string }
> = {
  "header:content-security-policy": {
    headerName: "Content-Security-Policy",
    value: "default-src 'self'; frame-ancestors 'none'",
  },
  "header:x-content-type-options": {
    headerName: "X-Content-Type-Options",
    value: "nosniff",
  },
  "header:referrer-policy": {
    headerName: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  "header:x-frame-options": {
    headerName: "X-Frame-Options",
    value: "DENY",
  },
  "header:permissions-policy": {
    headerName: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
};

const COOKIE_ATTRIBUTE_BY_RULE: Record<
  string,
  { attribute: string; flag: string }
> = {
  "cookie:httponly": { attribute: "HttpOnly", flag: "HttpOnly" },
  "cookie:samesite": { attribute: "SameSite", flag: "SameSite=Lax" },
  "cookie:secure": { attribute: "Secure", flag: "Secure" },
  "cookie:samesite-none": { attribute: "Secure", flag: "Secure" },
};

export interface PassiveSourceEdit {
  filePath: string;
  line: number;
  pattern: "headers-object" | "set-header" | "write-head" | "cookie-literal";
  afterContent: string;
  explanation: string;
}

export interface PassiveFindingInput {
  kind: string;
  title?: string;
  evidence?: SecurityEvidence;
}

export interface PassiveSourceFile {
  filePath: string;
  content: string;
}

export interface PassiveSourceResolution {
  filePath: string;
  line: number;
  pattern: PassiveSourceEdit["pattern"];
}

export function isExcludedPassiveSourcePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const segments = normalized.split("/");
  if (
    segments.includes("node_modules") ||
    segments.includes(".git") ||
    segments.includes(".next") ||
    segments.includes("storage") ||
    segments.includes("dist") ||
    segments.includes("build") ||
    segments.includes("__tests__") ||
    segments.includes("tests") ||
    segments.includes("test")
  ) {
    return true;
  }
  const base = segments[segments.length - 1] ?? "";
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base === "package-lock.json" || base.endsWith(".lock")) return true;
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(base)) return true;
  if (/\.(png|jpe?g|woff2?|ico|pdf)$/.test(base)) return true;
  return false;
}

function cookieNameFor(finding: PassiveFindingInput): string | null {
  const evidence = finding.evidence ?? {};
  if (typeof evidence.cookieName === "string" && evidence.cookieName.trim()) {
    return evidence.cookieName.trim();
  }
  const match = /cookie\s+"([^"]+)"/i.exec(finding.title ?? "");
  return match ? match[1] : null;
}

function lineNumberAt(content: string, index: number): number {
  return content.slice(0, index).split("\n").length;
}

function indentOf(line: string): string {
  return /^(\s*)/.exec(line)?.[1] ?? "";
}

function skipQuoted(content: string, start: number): number {
  const quote = content[start];
  let index = start + 1;
  while (index < content.length) {
    if (content[index] === "\\") {
      index += 2;
      continue;
    }
    if (content[index] === quote) return index + 1;
    index += 1;
  }
  return index;
}

/** Finds the closing brace matching the first `{` at or after `from`. */
function matchingBrace(content: string, from: number): number {
  const open = content.indexOf("{", from);
  if (open < 0) return -1;
  let depth = 0;
  let index = open;
  while (index < content.length) {
    const ch = content[index];
    if (ch === '"' || ch === "'" || ch === "`") {
      index = skipQuoted(content, index);
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
    index += 1;
  }
  return -1;
}

function insertIntoHeadersObject(
  headerName: string,
  value: string,
  content: string
): PassiveSourceEdit | null {
  const declaration = /(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*\{/;
  const lines = content.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const match = declaration.exec(lines[index]);
    if (!match || !/header/i.test(match[1])) continue;
    const declarationOffset = lines.slice(0, index).join("\n").length + (index > 0 ? 1 : 0);
    const openOffset = declarationOffset + lines[index].indexOf("{");
    const closeOffset = matchingBrace(content, openOffset);
    if (closeOffset < 0) continue;
    const block = content.slice(openOffset, closeOffset + 1);
    if (new RegExp(`["']${headerName}["']\\s*:`, "i").test(block)) return null;
    const closeLineIndex = lineNumberAt(content, closeOffset) - 1;
    const closeLine = lines[closeLineIndex] ?? "};";
    const propertyIndent =
      lines.slice(index + 1, closeLineIndex).find((line) => line.trim()) !== undefined
        ? indentOf(lines.slice(index + 1, closeLineIndex).find((line) => line.trim()) ?? "")
        : `${indentOf(lines[index])}  `;
    const newLine = `${propertyIndent}"${headerName}": "${value.replace(/"/g, '\\"')}",`;
    lines.splice(closeLineIndex, 0, newLine);
    return {
      filePath: "",
      line: index + 1,
      pattern: "headers-object",
      afterContent: lines.join("\n"),
      explanation: `Agregar el header ${headerName} al objeto de headers de respuesta.`,
    };
  }
  return null;
}

function insertAtAnchor(
  edit: (lines: string[], index: number, indent: string) => number,
  content: string
): { line: number; afterContent: string } | null {
  const lines = content.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const result = edit(lines, index, indentOf(lines[index]));
    if (result >= 0) return { line: result + 1, afterContent: lines.join("\n") };
  }
  return null;
}

function buildHeaderEdit(
  header: { headerName: string; value: string },
  content: string
): Omit<PassiveSourceEdit, "filePath"> | null {
  if (new RegExp(`["'\`]?${header.headerName}["'\`]?\\s*[:=]`, "i").test(content)) {
    return null;
  }
  const objectEdit = insertIntoHeadersObject(header.headerName, header.value, content);
  if (objectEdit) return objectEdit;

  const setHeaderResult = insertAtAnchor((lines, index, indent) => {
    const line = lines[index];
    const lower = line.match(/([A-Za-z_$][\w$.]*)\.setHeader\(\s*["']/);
    const next = line.match(/([A-Za-z_$][\w$.]*)\.headers\.set\(\s*["']/);
    if (!lower && !next) return -1;
    const call = lower
      ? `${lower[1]}.setHeader("${header.headerName}", "${header.value.replace(/"/g, '\\"')}");`
      : `${next![1]}.headers.set("${header.headerName}", "${header.value.replace(/"/g, '\\"')}");`;
    lines.splice(index + 1, 0, `${indent}${call}`);
    return index;
  }, content);
  if (setHeaderResult) {
    return {
      line: setHeaderResult.line,
      pattern: "set-header",
      afterContent: setHeaderResult.afterContent,
      explanation: `Agregar el header ${header.headerName} en la configuración de respuesta existente.`,
    };
  }

  const writeHeadResult = insertAtAnchor((lines, index, indent) => {
    const match = lines[index].match(/([A-Za-z_$][\w$.]*)\.writeHead\(/);
    if (!match) return -1;
    const call = `${match[1]}.setHeader("${header.headerName}", "${header.value.replace(/"/g, '\\"')}");`;
    lines.splice(index, 0, `${indent}${call}`);
    return index;
  }, content);
  if (writeHeadResult) {
    return {
      line: writeHeadResult.line,
      pattern: "write-head",
      afterContent: writeHeadResult.afterContent,
      explanation: `Agregar el header ${header.headerName} antes de writeHead.`,
    };
  }
  return null;
}

function addCookieFlag(
  literal: string,
  rule: string
): { literal: string; flag: string } | null {
  const spec = COOKIE_ATTRIBUTE_BY_RULE[rule];
  if (!spec) return null;
  const attributes = literal
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  const lower = attributes.map((part) => part.toLowerCase());
  const has = (name: string) => lower.some((part) => part === name.toLowerCase() || part.startsWith(`${name.toLowerCase()}=`));
  if (rule === "cookie:samesite-none") {
    if (has("Secure")) return null;
    return { literal: `${literal.trimEnd()}; Secure`, flag: "Secure" };
  }
  if (rule === "cookie:httponly") {
    if (has("HttpOnly")) return null;
    return { literal: `${literal.trimEnd()}; HttpOnly`, flag: "HttpOnly" };
  }
  if (rule === "cookie:samesite") {
    if (has("SameSite")) return null;
    return { literal: `${literal.trimEnd()}; SameSite=Lax`, flag: "SameSite=Lax" };
  }
  if (rule === "cookie:secure") {
    if (has("Secure")) return null;
    return { literal: `${literal.trimEnd()}; Secure`, flag: "Secure" };
  }
  return null;
}

function buildCookieEdit(
  rule: string,
  cookieName: string,
  content: string
): Omit<PassiveSourceEdit, "filePath"> | null {
  const lines = content.split("\n");
  const literalRegex = /(["'`])((?:\\.|(?!\1)[^\\])*?)\1/g;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!/cookie|set-cookie/i.test(line)) continue;
    for (const match of line.matchAll(literalRegex)) {
      const literal = match[2];
      if (!new RegExp(`(?:^|;\\s*)${cookieName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}=`).test(literal)) {
        continue;
      }
      const updated = addCookieFlag(literal, rule);
      if (!updated) return null;
      const whole = match[0];
      const replacement = `${whole[0]}${updated.literal}${whole[0]}`;
      lines[index] = line.replace(whole, replacement);
      return {
        line: index + 1,
        pattern: "cookie-literal",
        afterContent: lines.join("\n"),
        explanation: `Agregar el atributo ${updated.flag} a la cookie ${cookieName}.`,
      };
    }
  }
  return null;
}

/**
 * Deterministic transform for passive findings. Returns null when no safe,
 * unique edit pattern exists for this file so the resolver never points to an
 * unpatchable location.
 */
export function buildPassiveSourceEdit(
  finding: PassiveFindingInput,
  filePath: string,
  content: string
): PassiveSourceEdit | null {
  if (finding.kind !== "passive") return null;
  if (isExcludedPassiveSourcePath(filePath)) return null;
  const normalized = content.replace(/\r\n/g, "\n");
  const rule = typeof finding.evidence?.rule === "string" ? finding.evidence.rule : "";
  if (!rule) return null;

  const headerSpec = PASSIVE_SECURITY_HEADERS[rule];
  if (headerSpec) {
    const headerName =
      typeof finding.evidence?.headerName === "string" && finding.evidence.headerName.trim()
        ? finding.evidence.headerName.trim()
        : headerSpec.headerName;
    const edited = buildHeaderEdit({ headerName, value: headerSpec.value }, normalized);
    if (!edited) return null;
    return { ...edited, filePath };
  }

  if (COOKIE_ATTRIBUTE_BY_RULE[rule]) {
    const cookieName = cookieNameFor(finding);
    if (!cookieName) return null;
    const edited = buildCookieEdit(rule, cookieName, normalized);
    if (!edited) return null;
    return { ...edited, filePath };
  }

  // CORS wildcard and mixed content stay without automatic patch.
  return null;
}

/**
 * Resolves a passive finding to exactly one indexed source location when a
 * deterministic edit is possible. Ambiguous matches are left unresolved.
 */
export function resolvePassiveSource(
  finding: PassiveFindingInput,
  files: PassiveSourceFile[]
): PassiveSourceResolution | null {
  if (finding.kind !== "passive") return null;
  const candidates: PassiveSourceResolution[] = [];
  for (const file of files) {
    const edit = buildPassiveSourceEdit(finding, file.filePath, file.content);
    if (!edit) continue;
    candidates.push({ filePath: edit.filePath, line: edit.line, pattern: edit.pattern });
  }
  return candidates.length === 1 ? candidates[0] : null;
}

export function attachPassiveSources<T extends SecurityFindingDraft>(
  findings: T[],
  files: PassiveSourceFile[]
): T[] {
  return findings.map((finding) => {
    if (finding.kind !== "passive") return finding;
    const resolution = resolvePassiveSource(finding, files);
    if (!resolution) return finding;
    return {
      ...finding,
      filePath: resolution.filePath,
      line: resolution.line,
      evidence: {
        ...finding.evidence,
        filePath: resolution.filePath,
        line: resolution.line,
        sourcePattern: resolution.pattern,
      },
    };
  });
}
