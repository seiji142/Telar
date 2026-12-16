import { resolveUrlFlowTarget } from "./route-url.ts";

export interface ParsedExternalTarget {
  url: string;
  origin: string;
  route: string;
}

export type ParseExternalUrlsResult =
  | { ok: true; targets: ParsedExternalTarget[]; baseUrl: string }
  | { ok: false; error: string };

/** Validates and normalizes the URL list of an external URL project. */
export function parseExternalUrls(values: string[]): ParseExternalUrlsResult {
  const urls = values.map((value) => value.trim()).filter(Boolean);
  if (urls.length === 0) {
    return { ok: false, error: "Indicá al menos una URL." };
  }

  const targets: ParsedExternalTarget[] = [];
  for (const url of urls) {
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, error: `La URL tiene que empezar con http:// o https://: ${url}` };
    }
    const target = resolveUrlFlowTarget(url);
    if (!target) {
      return { ok: false, error: `No se pudo interpretar la URL indicada: ${url}` };
    }
    targets.push({ url, origin: target.origin, route: target.route });
  }

  return { ok: true, targets, baseUrl: targets[0].origin };
}

/** A base URL is stored as the origin that flows without an absolute goto fall back to. */
export function normalizeUrlBaseUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  const target = resolveUrlFlowTarget(trimmed);
  return target?.origin ?? null;
}
