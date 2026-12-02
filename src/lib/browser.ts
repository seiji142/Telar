import { statSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

export interface BrowserResolution {
  executablePath: string;
  /** Where the path came from, so the run log can say it out loud. */
  source: "env:QA_BROWSER_PATH" | "env:CHROME_HEADLESS_SHELL" | "env:PLAYWRIGHT_CHROMIUM_EXECUTABLE" | "PATH" | "playwright-bundled";
}

const ENV_VARIABLES = [
  "QA_BROWSER_PATH",
  "CHROME_HEADLESS_SHELL",
  "PLAYWRIGHT_CHROMIUM_EXECUTABLE",
] as const;

const PATH_CANDIDATES = [
  "chrome-headless-shell",
  "chrome-headless-shell.exe",
  "chromium",
  "chromium.exe",
];

/**
 * A directory can carry the binary's name: the Chrome for Testing layout keeps
 * `chrome-headless-shell.exe` inside a folder called `chrome-headless-shell`.
 * Accepting the folder hands Playwright a path it cannot spawn, the launch
 * fails with ENOENT and the run falls back to the static heuristic while still
 * reporting OK and zero violations, so the failure looks like a clean page.
 *
 * `statSync` follows symlinks and throws on a broken one or a permission error:
 * both mean "not a usable binary", never "assume it is".
 */
function isExecutableFile(candidate: string): boolean {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/**
 * Finds the Chromium binary without hardcoding a machine-specific path.
 * Order: explicit env var, then PATH, then whatever Playwright bundles.
 * Only regular files are accepted; returns null when nothing usable exists, so
 * callers can fall back.
 */
export function resolveBrowser(): BrowserResolution | null {
  for (const name of ENV_VARIABLES) {
    const candidate = process.env[name]?.trim();
    if (candidate && isExecutableFile(candidate)) {
      return { executablePath: candidate, source: `env:${name}` };
    }
  }

  const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const binary of PATH_CANDIDATES) {
    for (const dir of pathDirs) {
      const candidate = path.join(dir, binary);
      if (isExecutableFile(candidate)) {
        return { executablePath: candidate, source: "PATH" };
      }
    }
  }

  try {
    const bundled = chromium.executablePath();
    if (bundled && isExecutableFile(bundled)) {
      return { executablePath: bundled, source: "playwright-bundled" };
    }
  } catch {
    // playwright-core without a downloaded browser: nothing to fall back to.
  }

  return null;
}

/** True when a real browser can be launched in this process. */
export function isBrowserAvailable(): boolean {
  return resolveBrowser() !== null;
}
