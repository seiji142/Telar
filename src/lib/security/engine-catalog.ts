/**
 * Versioned catalog of local security engines. Versions are exact pins updated
 * only by an intentional commit; runtime never downloads or auto-updates a
 * binary, a rule bundle or a database.
 */
export const ENGINE_CATALOG_VERSION = "2026-12-24.1";
export const SEMGREP_RULES_VERSION = "2026-12-24.2";
export const SEMGREP_RULES_RELATIVE_PATH = "resources/security/semgrep-rules.yml";

export type SecurityEngineId = "osv-scanner" | "npm-audit" | "semgrep" | "gitleaks" | "zap-baseline";
export type SecurityEngineModuleId = "deps" | "engines";

export interface SecurityEngineDescriptor {
  id: SecurityEngineId;
  label: string;
  module: SecurityEngineModuleId;
  /** Executable name searched on PATH (npm-audit resolves npm-cli.js instead). */
  binary: string;
  /** Machine-local override with a pinned copy of the executable (or a .js wrapper). */
  envPath: string;
  /** Exact tested version accepted before a scan runs. */
  version: string;
  /**
   * "exact" (default) requires detected === version. "major" pins the major
   * line (used by npm audit, which travels with the Node installation) while
   * still recording the exact detected version.
   */
  versionPolicy?: "exact" | "major";
  versionArgs: string[];
  /** First capture group must be the numeric version. */
  versionPattern: string;
  timeoutMs: number;
  outputLimitBytes: number;
  maxFindings: number;
  /** Network metadata allowed only for the dependency audit chain. */
  network: boolean;
  okExitCodes: number[];
}

const TWO_MIB = 2 * 1024 * 1024;

export const SECURITY_ENGINE_CATALOG: readonly SecurityEngineDescriptor[] = [
  {
    id: "osv-scanner",
    label: "OSV-Scanner",
    module: "deps",
    binary: "osv-scanner",
    envPath: "QA_OSV_SCANNER_PATH",
    version: "2.8.1",
    versionArgs: ["--version"],
    versionPattern: "v?(\\d+\\.\\d+\\.\\d+)",
    timeoutMs: 30_000,
    outputLimitBytes: TWO_MIB,
    maxFindings: 200,
    network: true,
    okExitCodes: [0, 1],
  },
  {
    id: "npm-audit",
    label: "npm audit",
    module: "deps",
    binary: "npm",
    envPath: "QA_NPM_PATH",
    version: "11.19.1",
    versionPolicy: "major",
    versionArgs: ["--version"],
    versionPattern: "(\\d+\\.\\d+\\.\\d+)",
    timeoutMs: 30_000,
    outputLimitBytes: TWO_MIB,
    maxFindings: 200,
    network: true,
    okExitCodes: [0, 1],
  },
  {
    id: "semgrep",
    label: "Semgrep",
    module: "engines",
    binary: "semgrep",
    envPath: "QA_SEMGREP_PATH",
    version: "1.190.0",
    versionArgs: ["--version"],
    versionPattern: "(\\d+\\.\\d+\\.\\d+)",
    timeoutMs: 60_000,
    outputLimitBytes: TWO_MIB,
    maxFindings: 200,
    network: false,
    okExitCodes: [0, 1],
  },
  {
    id: "gitleaks",
    label: "gitleaks",
    module: "engines",
    binary: "gitleaks",
    envPath: "QA_GITLEAKS_PATH",
    version: "8.30.1",
    versionArgs: ["version"],
    versionPattern: "(\\d+\\.\\d+\\.\\d+)",
    timeoutMs: 30_000,
    outputLimitBytes: TWO_MIB,
    maxFindings: 200,
    network: false,
    okExitCodes: [0, 1],
  },
  {
    id: "zap-baseline",
    label: "ZAP baseline",
    module: "engines",
    binary: "zap-baseline.py",
    envPath: "QA_ZAP_PATH",
    version: "2.17.1",
    versionArgs: ["--version"],
    versionPattern: "(\\d+\\.\\d+\\.\\d+)",
    timeoutMs: 300_000,
    outputLimitBytes: TWO_MIB,
    maxFindings: 200,
    network: false,
    okExitCodes: [0, 1, 2],
  },
];

export const DEPS_ENGINE_CHAIN: readonly SecurityEngineId[] = ["osv-scanner", "npm-audit"];
export const ENGINES_ENGINE_CHAIN: readonly SecurityEngineId[] = ["semgrep", "gitleaks", "zap-baseline"];

export function engineById(id: SecurityEngineId): SecurityEngineDescriptor {
  const found = SECURITY_ENGINE_CATALOG.find((entry) => entry.id === id);
  if (!found) throw new Error(`Motor de seguridad desconocido: ${id}`);
  return found;
}

export function expectedVersionLabel(descriptor: SecurityEngineDescriptor): string {
  if (descriptor.versionPolicy === "major") {
    return `${descriptor.version.split(".")[0]}.x`;
  }
  return descriptor.version;
}

export function enginesForModule(module: SecurityEngineModuleId): SecurityEngineDescriptor[] {
  return SECURITY_ENGINE_CATALOG.filter((entry) => entry.module === module);
}
