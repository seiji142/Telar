import { test } from "node:test";
import assert from "node:assert/strict";

import {
  decodeMappings,
  mapSourceToProjectPath,
  originalPositionFor,
  resolveConsoleErrorsViaSourceMaps,
  type SourceMapV3,
} from "../src/lib/source-map.ts";

// Line 1: col 0 -> Foo.tsx 1:1 ; col 10 -> Foo.tsx 5:1
// Line 2: col 0 -> page.tsx 7:1
const map: SourceMapV3 = {
  version: 3,
  sources: ["webpack://_N_E/./src/components/Foo.tsx", "src/app/page.tsx"],
  mappings: "AAAA,UAIA;ACEA",
};

test("los segmentos VLQ se decodifican a posiciones absolutas", () => {
  const segments = decodeMappings(map.mappings!);
  assert.deepEqual(segments, [
    { generatedLine: 0, generatedColumn: 0, sourceIndex: 0, originalLine: 0, originalColumn: 0 },
    { generatedLine: 0, generatedColumn: 10, sourceIndex: 0, originalLine: 4, originalColumn: 0 },
    { generatedLine: 1, generatedColumn: 0, sourceIndex: 1, originalLine: 6, originalColumn: 0 },
  ]);
});

test("una columna generada resuelve al segmento más cercano hacia atrás", () => {
  assert.deepEqual(originalPositionFor(map, 1, 1), {
    source: "webpack://_N_E/./src/components/Foo.tsx",
    line: 1,
    column: 1,
  });
  assert.deepEqual(originalPositionFor(map, 1, 12), {
    source: "webpack://_N_E/./src/components/Foo.tsx",
    line: 5,
    column: 1,
  });
  assert.deepEqual(originalPositionFor(map, 2, 1), { source: "src/app/page.tsx", line: 7, column: 1 });
});

test("una línea sin segmentos no inventa una posición de la línea vecina", () => {
  assert.equal(originalPositionFor(map, 3, 1), null);
});

test("un mapa sin mappings o con sections no se decodea", () => {
  assert.equal(originalPositionFor({ sources: ["a.ts"] }, 1, 1), null);
  assert.equal(originalPositionFor({ mappings: "AAAA", sections: [] }, 1, 1), null);
});

test("un source de bundler resuelve al archivo del proyecto", () => {
  const files = [{ filePath: "src/components/Foo.tsx" }, { filePath: "src/app/page.tsx" }];
  assert.equal(
    mapSourceToProjectPath("webpack://_N_E/./src/components/Foo.tsx", undefined, files),
    "src/components/Foo.tsx"
  );
  assert.equal(mapSourceToProjectPath("turbopack://[project]/src/app/page.tsx", undefined, files), "src/app/page.tsx");
  assert.equal(mapSourceToProjectPath("../src/components/Foo.tsx", undefined, files), "src/components/Foo.tsx");
});

test("un source que no es del proyecto no se inventa", () => {
  const files = [{ filePath: "src/components/Foo.tsx" }];
  assert.equal(mapSourceToProjectPath("webpack://_N_E/./node_modules/react/index.js", undefined, files), null);
  assert.equal(mapSourceToProjectPath("src/otro/NoExiste.tsx", undefined, files), null);
});

const mapJson = JSON.stringify({
  version: 3,
  sources: ["webpack://_N_E/./src/components/Foo.tsx"],
  mappings: "AAAA,UAIA",
});

test("un error en un chunk se resuelve con un mapa inline base64", async () => {
  const files = [{ filePath: "src/components/Foo.tsx" }];
  const inline = `//# sourceMappingURL=data:application/json;base64,${Buffer.from(mapJson).toString("base64")}`;
  const errors = [
    { source: "http://127.0.0.1:3301/_next/static/chunks/app.js", line: 1, column: 12 },
  ];

  const resolved = await resolveConsoleErrorsViaSourceMaps({
    errors,
    files,
    accept: () => true,
    fetch: async (url) => ({ ok: () => url.endsWith("app.js"), text: async () => inline }),
  });

  assert.equal(resolved, 1);
  assert.deepEqual(errors[0], { source: "src/components/Foo.tsx", line: 5, column: 1 });
});

test("un mapa externo se busca relativo al chunk y el chunk se pide una sola vez", async () => {
  const files = [{ filePath: "src/components/Foo.tsx" }];
  const errors = [
    { source: "http://127.0.0.1:3301/_next/static/chunks/app.js", line: 1, column: 1 },
    { source: "http://127.0.0.1:3301/_next/static/chunks/app.js", line: 1, column: 12 },
  ];
  const fetched: string[] = [];

  const resolved = await resolveConsoleErrorsViaSourceMaps({
    errors,
    files,
    accept: () => true,
    fetch: async (url) => {
      fetched.push(url);
      if (url.endsWith("/app.js")) {
        return { ok: () => true, text: async () => "console.log(1);\n//# sourceMappingURL=app.js.map" };
      }
      return { ok: () => url.endsWith("/app.js.map"), text: async () => mapJson };
    },
  });

  assert.equal(resolved, 2);
  assert.deepEqual(errors.map((event) => event.line), [1, 5]);
  assert.equal(fetched.filter((url) => url.endsWith("/app.js")).length, 1, "el chunk se pide una vez");
  assert.ok(fetched.includes("http://127.0.0.1:3301/_next/static/chunks/app.js.map"));
});

test("un chunk sin mapa o ajeno al origen se queda sin resolver", async () => {
  const files = [{ filePath: "src/components/Foo.tsx" }];
  const errors = [
    { source: "http://127.0.0.1:3301/_next/static/chunks/sin-mapa.js", line: 1, column: 1 },
    { source: "https://cdn.example.com/chunk.js", line: 1, column: 1 },
    { source: "http://127.0.0.1:3301/src/components/Foo.tsx", line: 3, column: 1 },
  ];
  let fetched = 0;

  const resolved = await resolveConsoleErrorsViaSourceMaps({
    errors,
    files,
    accept: (url) => url.startsWith("http://127.0.0.1:3301/"),
    fetch: async () => {
      fetched += 1;
      return { ok: () => true, text: async () => "console.log(1);" };
    },
  });

  assert.equal(resolved, 0);
  assert.equal(fetched, 1, "solo se pide el chunk del mismo origen sin resolver");
  assert.equal(errors[0].source, "http://127.0.0.1:3301/_next/static/chunks/sin-mapa.js");
});
