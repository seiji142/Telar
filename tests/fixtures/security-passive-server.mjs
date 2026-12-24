import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] || ch));
}

/**
 * Dynamic local fixture: reloads `security-config.mjs` from the target folder
 * on every request so a patch applied to that file changes the real HTTP
 * response observed by the next security scan.
 */
export function startPassiveSecurityFixture(targetDir, port = 0) {
  const configPath = path.resolve(targetDir, "security-config.js");
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method !== "GET") {
      response.writeHead(405, { "content-type": "text/plain" });
      response.end("method not allowed");
      return;
    }
    try {
      // Read and evaluate the config on every request so an applied patch is
      // visible immediately without restarting this fixture process.
      const source = await readFile(configPath, "utf8");
      const moduleObject = { exports: {} };
      vm.runInNewContext(source, { module: moduleObject, exports: moduleObject.exports }, { filename: configPath });
      const config = moduleObject.exports;
      const headers = {
        "content-type": "text/html; charset=utf-8",
        ...(config.securityHeaders && typeof config.securityHeaders === "object"
          ? config.securityHeaders
          : {}),
      };
      if (typeof config.corsHeader === "string") headers["access-control-allow-origin"] = config.corsHeader;
      if (typeof config.sessionCookie === "string") headers["set-cookie"] = config.sessionCookie;
      const q = escapeHtml(url.searchParams.get("q") ?? "");
      response.writeHead(200, headers);
      response.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>Passive fixture</title></head>
<body><main><h1>Search</h1>
<form action="/search" method="get"><label for="q">Query</label><input id="q" name="q" type="search" /><button type="submit">Search</button></form>
<div class="results">${q}</div>
</main></body></html>`);
    } catch (error) {
      response.writeHead(500, { "content-type": "text/plain" });
      response.end(`config error: ${error instanceof Error ? error.message : String(error)}`);
    }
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
  const targetDir = process.argv[2] ?? path.resolve("tests/fixtures/security-passive-app");
  const port = Number(process.argv[3] ?? 3414);
  startPassiveSecurityFixture(targetDir, port).then((fixture) => {
    console.log(`security passive fixture on ${fixture.url} (config: ${targetDir})`);
  });
}
