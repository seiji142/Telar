import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Local HTTP fixture for the security tests. It never listens on anything but
 * 127.0.0.1 and has two modes:
 * - vulnerable: missing security headers, cookie without flags, wildcard CORS
 *   and raw reflection of ?q= into HTML.
 * - healthy: security headers, hardened cookie and escaped reflection.
 */
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] || ch));
}

function page(qHtml, formAction = "/search", withExternalAsset = false) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Search</title></head>
<body>
  <main>
    <h1>Search</h1>
    <form action="${formAction}" method="get">
      <label for="q">Query</label>
      <input id="q" name="q" type="search" value="${formAction === "/" ? qHtml : ""}" />
      <button type="submit">Search</button>
    </form>
    <div class="results">${qHtml}</div>
    ${withExternalAsset ? '<img src="http://example.com/qa-external.png" alt="" />' : ""}
  </main>
</body>
</html>`;
}

export function startSecurityFixture(kind = "vulnerable", port = 0) {
  const healthy = kind === "healthy";
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/redirect-external") {
      response.writeHead(302, { Location: "http://example.com/steal" });
      response.end();
      return;
    }
    if (url.pathname === "/status-503") {
      response.writeHead(503, { "content-type": "text/plain" });
      response.end("unavailable");
      return;
    }
    if (request.method !== "GET") {
      response.writeHead(405, { "content-type": "text/plain" });
      response.end("method not allowed");
      return;
    }
    const rawQ = url.searchParams.get("q") ?? "";
    const qHtml = healthy ? escapeHtml(rawQ) : rawQ;
    const body = page(qHtml, url.pathname === "/" ? "/search" : url.pathname, !healthy);
    const headers = {
      "content-type": "text/html; charset=utf-8",
      "set-cookie": healthy
        ? "session=abc123; Path=/; HttpOnly; Secure; SameSite=Lax"
        : "session=abc123; Path=/",
    };
    if (healthy) {
      headers["content-security-policy"] = "default-src 'self'; frame-ancestors 'none'";
      headers["x-content-type-options"] = "nosniff";
      headers["referrer-policy"] = "no-referrer";
      headers["x-frame-options"] = "DENY";
      headers["permissions-policy"] = "camera=(), microphone=(), geolocation=()";
    } else {
      headers["access-control-allow-origin"] = "*";
    }
    response.writeHead(200, headers);
    response.end(body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        url: `http://127.0.0.1:${actualPort}`,
        port: actualPort,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}

const invokedDirectly =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const kind = process.argv[2] ?? "vulnerable";
  const port = Number(process.argv[3] ?? 3312);
  startSecurityFixture(kind, port).then((fixture) => {
    console.log(`security fixture "${kind}" on ${fixture.url}`);
  });
}
