/**
 * Static server for the interaction fixtures.
 *
 * The use case needs a page whose defect only exists while an interaction is
 * active, so it has to be served over HTTP. Not part of the app: start it, map
 * the fixture project in Telar, stop it.
 *
 *   node tests/fixtures/serve.mjs [fixture] [port]
 *   node tests/fixtures/serve.mjs hover-overflow 3312   # defaults
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = process.argv[2] ?? "hover-overflow";
const port = Number(process.argv[3] ?? process.env.FIXTURE_PORT ?? 3312);
const root = path.resolve(here, fixture);
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

if (!root.startsWith(here + path.sep)) {
  console.error(`fixture fuera de tests/fixtures: ${fixture}`);
  process.exit(1);
}

createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const relative = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
  const file = path.resolve(root, relative);

  // Never serve anything outside the selected fixture folder.
  if (!file.startsWith(root + path.sep)) {
    response.writeHead(403).end("forbidden");
    return;
  }

  try {
    const body = await readFile(file);
    response.writeHead(200, { "content-type": types[path.extname(file)] ?? "text/plain" });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`fixture "${fixture}" on http://127.0.0.1:${port}`);
});
