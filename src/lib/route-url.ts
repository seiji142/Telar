/**
 * Builds the absolute URL a flow navigates to, from the project's base URL and
 * a route like `/cart`.
 *
 * String concatenation is not enough: a base URL that carries a query string
 * (`http://host/?t=<token>`) turned `?t=abc` into `?t=abc/` the moment a route
 * was appended, and the token stopped matching. The route belongs in the path;
 * the query string belongs to the base and must survive untouched.
 */
export function joinRouteUrl(baseUrl: string, route: string): string {
  const trimmedBase = baseUrl.trim();
  const normalizedRoute = route.startsWith("/") ? route : `/${route}`;

  let base: URL;
  try {
    base = new URL(trimmedBase);
  } catch {
    return `${trimmedBase.replace(/\/$/, "")}${normalizedRoute}`;
  }

  const basePath = base.pathname.replace(/\/+$/, "");
  base.pathname = normalizedRoute === "/" ? basePath || "/" : `${basePath}${normalizedRoute}`;
  return base.toString();
}

/** Route and origin that one external URL flow must verify against. */
export function resolveUrlFlowTarget(value: string): { origin: string; route: string } | null {
  try {
    const parsed = new URL(value);
    return { origin: parsed.origin, route: parsed.pathname || "/" };
  } catch {
    return null;
  }
}
