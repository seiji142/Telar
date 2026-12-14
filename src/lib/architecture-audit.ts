export interface AuditFinding {
  id: string;
  severity: "critica" | "alta" | "media" | "fortaleza";
  layer:
    | "Capa 1 · Mapeador"
    | "Capa 1 · UI & Mobile"
    | "Capa 2 · Control UI"
    | "Capa 3A · Reparador"
    | "Capa 3B · Mejoras IA"
    | "Contrato / Infra";
  title: string;
  diagnosis: string;
  solution: string;
  tokenImpact: string;
}

export interface ModuleNode {
  id: string;
  path: string;
  name: string;
  layer: "contrato" | "capa-1" | "capa-2" | "capa-3" | "infra";
  tokenPolicy: "0 tokens" | "Bajo demanda" | "Opcional post-verde";
  role: string;
  files: string[];
  stack: string[];
  keyInterface: string;
  scalingNote: string;
}

export interface UiLibraryRec {
  pkg: string;
  role: string;
  status: "validada" | "recomendada";
  tokens: "0 tokens";
  detects: string[];
  whyItFits: string;
  snippet: string;
}

export interface ImprovementTimingStage {
  stage: string;
  label: string;
  when: string;
  runAi: boolean;
  goal: string;
  payload: string;
  recommendedModel: string;
}

export const AUDIT_SUMMARY = {
  score: "9.2 / 10",
  verdict: "Arquitectura madura: 0 tokens en QA/UI/Mobile + IA quirúrgica y asesor post-verde",
  headline:
    "Sumar `@axe-core/playwright`, verificación mobile (375×812 con touch), capturas PNG antes/después con `pixelmatch` y dividir Capa 3 en **3A (Reparador de fallos)** y **3B (Asesor de mejoras Código + UI/UX post-verde)** cierra el ciclo completo sin disparar tokens. Toda detección visual, de accesibilidad y mobile ocurre con 0 tokens; la IA solo entra para corregir errores confirmados o, cuando el proyecto ya está en verde y el humano lo pide, proponer mejoras de código y UI/UX sobre un resumen compacto.",
  benchmarks: [
    { label: "Ahorro típico de tokens", value: "93–97%", note: "vs enviar el repo completo" },
    { label: "Capa 1 (axe + mobile + PNG)", value: "0 tokens", note: "100% local y determinista" },
    { label: "Disparador Capa 3B", value: "Post-Verde", note: "opcional, nunca en fallos" },
    { label: "Evidencia visual", value: "PNG Antes/Después", note: "pixelmatch + rollback" },
  ],
};

export const UI_UX_LIBRARIES: UiLibraryRec[] = [
  {
    pkg: "@axe-core/playwright",
    role: "Accesibilidad y calidad UI (WCAG 2.1 / 2.2)",
    status: "validada",
    tokens: "0 tokens",
    detects: [
      "Contraste insuficiente (`color-contrast`, AA 4.5:1 / AAA 7:1)",
      "Inputs sin `<label>`, botones sin nombre accesible (`button-name`)",
      "ARIA inválido, jerarquía de headings y landmarks (`main`, `nav`)",
      "Tamaño de targets táctiles (`target-size`) y `meta-viewport` bloqueado",
    ],
    whyItFits:
      "Ya la usas y es el estándar de oro de Deque: devuelve JSON exacto con `ruleId`, `impact`, `nodes[].target` (selector estable) y motivo, ideal para mapear a archivo fuente sin usar VLMs.",
    snippet: `const AxeBuilder = require('@axe-core/playwright').default;
const results = await new AxeBuilder({ page })
  .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
  .analyze();
// 0 tokens: solo guardas results.violations compactadas en mapa-proyecto.json`,
  },
  {
    pkg: "pixelmatch + pngjs (o sharp)",
    role: "Capturas PNG antes/después y diff visual exacto",
    status: "recomendada",
    tokens: "0 tokens",
    detects: [
      "Regresiones visuales pixel a pixel entre `antes.png` y `despues.png`",
      "Porcentaje exacto de píxeles modificados tras aplicar un parche de Groq",
      "Genera imagen `diff.png` resaltando en magenta las zonas cambiadas",
      "Acompaña `page.screenshot({ fullPage, animations: 'disabled' })`",
    ],
    whyItFits:
      "Confirma visualmente que el parche resolvió exactamente el componente fallido (y no movió el resto de la pantalla) sin gastar ~1,500 tokens/imagen en modelos de visión.",
    snippet: `await page.screenshot({ path: '.telar/shots/FLW-04-antes.png', animations: 'disabled' });
// ... después de reparar y re-ejecutar:
const diffPx = pixelmatch(imgA.data, imgB.data, diff.data, w, h, { threshold: 0.1 });`,
  },
  {
    pkg: "Playwright Geometry + Mobile Auditor",
    role: "Layout, reflow móvil y ergonomía táctil (nativo)",
    status: "recomendada",
    tokens: "0 tokens",
    detects: [
      "Overflow horizontal en 375×812 (`scrollWidth > clientWidth`)",
      "Botones/enlaces táctiles menores a 44×44px (iOS HIG / WCAG 2.5.8)",
      "Inputs con `font-size < 16px` (provoca auto-zoom molesto en iOS Safari)",
      "Imágenes rotas (`naturalWidth === 0`), texto cortado y colisión de cajas",
    ],
    whyItFits:
      "Cero dependencias extra: corre en `page.evaluate()` usando `devices['iPhone 14']` (`375×812`, `hasTouch: true`, `deviceScaleFactor: 2`). Captura el 80% de fallos mobile en <40ms.",
    snippet: `const mobile = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);`,
  },
  {
    pkg: "lighthouse / web-vitals",
    role: "Rendimiento perceptivo, CLS, LCP y UX móvil",
    status: "recomendada",
    tokens: "0 tokens",
    detects: [
      "CLS (saltos inesperados de layout al cargar imágenes o fuentes)",
      "LCP lento, recursos bloqueantes e imágenes sin `width`/`height`",
      "Tap targets apretados, legibilidad de fuente y SEO técnico básico",
      "Audita en perfil mobile throttled (4G simulado) y desktop",
    ],
    whyItFits:
      "Complementa perfectamente a `@axe-core/playwright`: axe valida accesibilidad/semántica y Lighthouse/web-vitals mide experiencia real de carga y estabilidad visual para alimentar al Asesor 3B.",
    snippet: `import { playAudit } from 'playwright-lighthouse';
await playAudit({ page, port: 9222, thresholds: { accessibility: 90, performance: 80 } });`,
  },
  {
    pkg: "html-validate + eslint-plugin-jsx-a11y",
    role: "Análisis estático UI antes de abrir el navegador",
    status: "recomendada",
    tokens: "0 tokens",
    detects: [
      "HTML inválido (botones dentro de links, IDs duplicados, tags sin cerrar)",
      "`<img alt>` faltante, `onClick` en `<div>` sin soporte de teclado",
      "Auto-focus abusivo y roles ARIA incompatibles directamente en TSX/JSX",
    ],
    whyItFits:
      "Detecta fallos UI con archivo y línea exacta en milisegundos durante el indexado AST, antes siquiera de lanzar `chrome-headless-shell`.",
    snippet: `// Se ejecuta en packages/source-indexer/ junto a ts-morph (0 tokens)
// Complementa axe-core en tiempo de compilación con línea exacta.`,
  },
];

export const IMPROVEMENT_TIMING_GUIDE: ImprovementTimingStage[] = [
  {
    stage: "1",
    label: "Mapeo + axe-core + Mobile + PNG",
    when: "Siempre primero (en cada cambio local)",
    runAi: false,
    goal: "Detectar fallos funcionales, violaciones WCAG, layout móvil 375×812 y guardar `antes.png`.",
    payload: "No llama IA — 0 tokens garantizados.",
    recommendedModel: "Ninguno (Playwright + axe-core + pixelmatch)",
  },
  {
    stage: "2",
    label: "Revisión humana (Control UI)",
    when: "Antes de activar cualquier IA",
    runAi: false,
    goal: "Corregir pasos/datos de negocio, aprobar qué errores valen la pena reparar y revisar `antes.png`.",
    payload: "Edita `mapa-proyecto.json` / `mapa-overrides.json` (0 tokens).",
    recommendedModel: "Ninguno (Human-in-the-Loop)",
  },
  {
    stage: "3A",
    label: "Reparador Quirúrgico (Bugs)",
    when: "Solo cuando hay flujos FALLIDO o ADVERTENCIA",
    runAi: true,
    goal: "Aplicar parche mínimo exacto, re-verificar con Capa 1 (0 tok) y capturar `despues.png` + diff.",
    payload: "Únicamente diagnóstico del flujo + 1–3 archivos involucrados (800–2,000 tok).",
    recommendedModel: "Llama 3.1 8B (CSS/axe) · Llama 3.3 70B (lógica JS/TS)",
  },
  {
    stage: "3B",
    label: "Asesor de Mejoras (Código + UI/UX)",
    when: "SOLO Post-Verde / Pre-Release (bajo demanda humana)",
    runAi: true,
    goal: "Proponer mejoras proactivas de código limpio, rendimiento y UI/UX/mobile SIN mezclarlas con bugfixes.",
    payload: "Resumen compacto axe-core + métricas mobile/CLS + 2–4 archivos elegidos (1,000–2,500 tok).",
    recommendedModel: "Llama 3.3 70B o Qwen 3 32B (con filtro Código / UI-UX)",
  },
];

export const AUDIT_FINDINGS: AuditFinding[] = [
  {
    id: "AUD-01",
    severity: "fortaleza",
    layer: "Capa 1 · UI & Mobile",
    title: "`@axe-core/playwright` + geometría móvil multiplican detección con 0 tokens",
    diagnosis:
      "Combinar AxeBuilder con métricas nativas de viewport móvil (375×812, `hasTouch: true`), `pixelmatch` y `web-vitals` cubre accesibilidad WCAG, contraste, overflow, tap targets y CLS sin llamar a un modelo de visión.",
    solution:
      "Correr cada ruta en 2 contextos paralelos (`desktop: 1280×720` y `mobile: 375×812`), adjuntar violaciones de axe-core al contrato `mapa-proyecto.json` y capturar `antes.png` únicamente en rutas con hallazgos.",
    tokenImpact: "0 tokens vs ~1,500 tok/captura en un VLM",
  },
  {
    id: "AUD-02",
    severity: "fortaleza",
    layer: "Capa 3B · Mejoras IA",
    title: "Separar Reparador (3A) de Asesor de Mejoras Código + UI/UX (3B)",
    diagnosis:
      "Pedirle mejoras a la IA durante el mapeo desperdiciaría tokens; pedirlas mientras hay bugs rotos mezclaría refactors con hotfixes y arriesgaría regresiones. Hacerlo como pase opcional **Post-Verde** bajo demanda mantiene diffs limpios y costo acotado.",
    solution:
      "Activar Capa 3B solo cuando el humano pulsa 'Generar sugerencias' (idealmente con 0 flujos `FALLIDO`), eligiendo alcance (`Código`, `UI/UX` o `Ambas`), alimentando el prompt con resultados de axe-core + mobile + archivos puntuales, y aplicando cada sugerencia individualmente con confirmación humana.",
    tokenImpact: "Presupuesto opt-in: 0 tok automáticos · ~1.4k tok bajo demanda",
  },
  {
    id: "AUD-03",
    severity: "critica",
    layer: "Capa 1 · Mapeador",
    title: "Vinculación exacta DOM / axe-core selector → archivo fuente multi-archivo",
    diagnosis:
      "En apps React/Next.js reales, `@axe-core/playwright` reporta un selector como `.slot-pill.selected`, no el archivo `.css` o `.tsx` que lo define. Sin índice inverso terminarías enviando decenas de archivos a Groq.",
    solution:
      "Combinar índice AST (`ts-morph`/`oxc-parser`) para selectores TSX/JSX, `CSS.getMatchedStylesForNode` vía CDP para localizar la hoja exacta de cada regla visual y Source Maps (`.map`) para errores JS.",
    tokenImpact: "Reduce archivos enviados de ~40 a 1–3 archivos (-95%)",
  },
  {
    id: "AUD-04",
    severity: "critica",
    layer: "Contrato / Infra",
    title: "Sandbox en `git worktree` + verificación PNG antes/después atómica",
    diagnosis:
      "Aplicar parches o mejoras UI/UX directamente sobre el repo del usuario puede introducir errores de TypeScript o regresiones visuales invisibles en otra pantalla.",
    solution:
      "Parchar en `git worktree` temporal, validar `tsc --noEmit`, re-correr Playwright Desktop + Mobile + `AxeBuilder`, generar `despues.png`, medir `pixelmatch` vs `antes.png` y exponer rollback atómico en 1 clic.",
    tokenImpact: "Evita cascadas de reintentos y falsas reparaciones",
  },
  {
    id: "AUD-05",
    severity: "alta",
    layer: "Capa 1 · UI & Mobile",
    title: "Estabilidad de capturas `.png` (evitar falsos diffs por animaciones)",
    diagnosis:
      "Si una página tiene spinners CSS, cursores parpadeantes o fechas dinámicas, `antes.png` y `despues.png` marcan diff aunque el layout no haya cambiado.",
    solution:
      "Pasar `animations: 'disabled'` en Playwright, esperar `document.fonts.ready`, fijar `deviceScaleFactor`, congelar `page.clock` en banners dinámicos y enmascarar (`mask`) avatars/anuncios antes de ejecutar `pixelmatch`.",
    tokenImpact: "Diffs PNG limpios, fiables y 100% reproducibles",
  },
  {
    id: "AUD-06",
    severity: "alta",
    layer: "Capa 3A · Reparador",
    title: "Enrutamiento de modelos Groq y límite estricto de turnos",
    diagnosis:
      "Usar siempre un modelo 70B para cambiar un color CSS de `color-contrast` o un `width: 100%` móvil desperdicia cuota y latencia. Además, un bucle sin tope puede agotar TPM en Groq.",
    solution:
      "Enrutar automáticamente `visual_layout` / `color-contrast` / `axe-core` simples a `llama-3.1-8b-instant`, reservar `llama-3.3-70b-versatile` para bugs de lógica multi-archivo y mejoras 3B, leer solo ventanas de ±60 líneas y cortar en `maxTurns = 4`.",
    tokenImpact: "-60% costo/latencia adicional en issues UI/CSS",
  },
  {
    id: "AUD-07",
    severity: "media",
    layer: "Contrato / Infra",
    title: "Sesiones autenticadas (`storageState.json`) y overrides humanos separados",
    diagnosis:
      "En apps con login o formularios con emails únicos, un segundo mapeo falla por sesión expirada o clave duplicada y podría pisar reglas editadas a mano.",
    solution:
      "Persistir `storageState.json` por rol, generar inputs heurísticos con seed por ejecución y separar `mapa-overrides.json` + carpeta `.telar/snapshots/{flowId}-{antes|despues}.png` fuera del JSON principal.",
    tokenImpact: "Elimina falsos positivos y mantiene `mapa-proyecto.json` <200 KB",
  },
];

export const OPTIMAL_MODULES: ModuleNode[] = [
  {
    id: "core-contract",
    path: "packages/core-contract/",
    name: "Contrato Versionado v2.1 & Overrides",
    layer: "contrato",
    tokenPolicy: "0 tokens",
    role: "Valida con Zod `mapa-proyecto.json` v2.1 (flujos, desktop/mobile, violaciones axe-core, rutas a `.png` antes/después y mejoras 3B) fusionando `mapa-overrides.json` sin pisar cambios humanos.",
    files: [
      "schema/project-map.v2.ts",
      "schema/axe-violation.ts",
      "schema/mobile-audit.ts",
      "schema/visual-evidence.ts",
      "merge-human-overrides.ts",
    ],
    stack: ["TypeScript", "Zod", "JSON Schema"],
    keyInterface: "mergeProjectMap(freshScan, humanOverrides) => ProjectMapV21",
    scalingNote: "Guarda solo referencias a `.telar/snapshots/*.png` y hashes SHA-256 para mantener el JSON ligero.",
  },
  {
    id: "ui-auditor",
    path: "packages/ui-auditor/",
    name: "Auditor UI/UX, Mobile y Capturas PNG",
    layer: "capa-1",
    tokenPolicy: "0 tokens",
    role: "Ejecuta `@axe-core/playwright`, auditoría geométrica mobile (`375×812`, overflow, tap targets ≥44px, font ≥16px), `web-vitals` (CLS/LCP) y gestiona capturas `antes.png` / `despues.png` con `pixelmatch`.",
    files: [
      "axe-runner.ts",
      "mobile-viewport-audit.ts",
      "screenshot-capture.ts",
      "pixelmatch-diff.ts",
      "web-vitals-probe.ts",
      "css-origin-cdp.ts",
    ],
    stack: ["@axe-core/playwright", "pixelmatch", "sharp / pngjs", "web-vitals", "Lighthouse"],
    keyInterface: "auditPageUI(page, viewport: 'desktop'|'mobile') => { axe, mobile, pngPath }",
    scalingNote: "Desactiva animaciones CSS y espera `document.fonts.ready` para capturas 100% deterministas.",
  },
  {
    id: "source-indexer",
    path: "packages/source-indexer/",
    name: "Indexador Estático Multi-Archivo (AST)",
    layer: "capa-1",
    tokenPolicy: "0 tokens",
    role: "Mapea cada selector estable y cada regla CSS/a11y a `archivo:línea` con caché SHA-256, incorporando `eslint-plugin-jsx-a11y` y Source Maps para resolver errores JS al instante.",
    files: [
      "ast-selector-index.ts",
      "sourcemap-resolver.ts",
      "static-a11y-lint.ts",
      "route-graph-builder.ts",
      "file-hash-cache.ts",
    ],
    stack: ["ts-morph / oxc-parser", "eslint-plugin-jsx-a11y", "html-validate", "source-map", "ripgrep"],
    keyInterface: "resolveTargetToFiles(selector, stack, cssRule) => SourceRef[]",
    scalingNote: "Re-indexa un repo de 500 archivos en <120ms gracias a caché incremental por hash.",
  },
  {
    id: "mapper-engine",
    path: "packages/mapper-engine/",
    name: "Mapeador Multi-Viewport (Playwright)",
    layer: "capa-1",
    tokenPolicy: "0 tokens",
    role: "Orquesta `chrome-headless-shell` en Desktop (`1280×720`) y Mobile (`375×812`, `hasTouch: true`), genera flujos heurísticos (Happy Path + negativos) y recolecta DOM, red y consola.",
    files: [
      "browser-pool.ts",
      "viewport-matrix.ts",
      "crawler-bfs.ts",
      "heuristic-autofill.ts",
      "telemetry-collector.ts",
    ],
    stack: ["Playwright Core", "chrome-headless-shell", "storageState.json", "CDP"],
    keyInterface: "runProjectMap(root, url, ['desktop','mobile']) => ProjectMapV21",
    scalingNote: "Paraleliza contextos Desktop y Mobile por ruta en workers aislados sin perder estado.",
  },
  {
    id: "control-ui",
    path: "packages/control-ui/",
    name: "Consola Gráfica Human-in-the-Loop",
    layer: "capa-2",
    tokenPolicy: "0 tokens",
    role: "Control central: editar pasos/reglas de negocio, inspeccionar Desktop vs Mobile y hallazgos axe-core, comparar `antes.png` vs `despues.png` con slider, aprobar parches 3A y elegir mejoras 3B.",
    files: [
      "components/MapperControlView.tsx",
      "components/ScreenshotCompare.tsx",
      "components/RepairAgentView.tsx",
      "components/ImprovementsView.tsx",
      "db/schema.ts (PostgreSQL)",
    ],
    stack: ["Next.js App Router", "React 19", "Tailwind CSS", "Drizzle ORM + PostgreSQL"],
    keyInterface: "UI local · Exporta mapa-proyecto.json + descarga directa .png",
    scalingNote: "Persiste historial completo de reparaciones, consumo acumulado y decisiones de mejoras.",
  },
  {
    id: "repair-and-advisor",
    path: "packages/repair-agent/",
    name: "Capa 3A (Reparador) + 3B (Asesor Mejoras)",
    layer: "capa-3",
    tokenPolicy: "Bajo demanda",
    role: "Dos pipelines desacoplados sobre Groq API: **3A** repara bugs con tool calling mínimo + re-captura `despues.png`; **3B** se activa post-verde bajo demanda para sugerir mejoras de código y UI/UX aplicables con 1 clic.",
    files: [
      "repair/groq-repair-loop.ts",
      "repair/model-router.ts",
      "repair/tools/{read,patch,verify}.ts",
      "advisor/post-green-advisor.ts",
      "advisor/ui-ux-prompt.ts",
      "sandbox/git-worktree-guard.ts",
    ],
    stack: ["Groq API", "llama-3.1-8b-instant", "llama-3.3-70b-versatile", "simple-git", "tsc --noEmit"],
    keyInterface: "3A: repairFlow(diag, files) · 3B: suggestImprovements(axe, mobile, scope)",
    scalingNote: "3A jamás hace refactors; 3B jamás corre en automático y siempre requiere aprobación humana.",
  },
];

export const DEFAULT_AUDIT_TASKS = [
  {
    phase: 1,
    phaseTitle: "Fase 1 · Contrato v2.1 y Pool Multi-Viewport",
    layer: "contrato",
    title: "Esquema `mapa-proyecto.json` v2.1 con axe-core, mobile y rutas PNG",
    description:
      "Validación Zod de flujos, resultados Desktop/Mobile, violaciones `@axe-core/playwright`, referencias a `antes.png`/`despues.png` y overrides humanos separados.",
    modulePath: "packages/core-contract/schema/project-map.v2.ts",
    priority: "critica",
    effort: "2 días",
    completed: true,
    notes: "Contrato v2.1 activo y exportable desde Contrato JSON.",
  },
  {
    phase: 1,
    phaseTitle: "Fase 1 · Contrato v2.1 y Pool Multi-Viewport",
    layer: "capa-1",
    title: "Playwright + `chrome-headless-shell` en Desktop (1280×720) y Mobile (375×812)",
    description:
      "Contextos paralelos con `hasTouch: true`, `isMobile: true`, DPR 2x, timeouts deterministas y `storageState.json` para rutas con login.",
    modulePath: "packages/mapper-engine/viewport-matrix.ts",
    priority: "critica",
    effort: "2 días",
    completed: true,
    notes: "Cubre Desktop + Mobile iPhone 14 en cada ejecución (0 tokens).",
  },
  {
    phase: 2,
    phaseTitle: "Fase 2 · Auditor UI/UX (0 tokens) + Capturas PNG",
    layer: "capa-1",
    title: "Integrar `@axe-core/playwright` en cada ruta Desktop y Mobile",
    description:
      "Correr `new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21aa'])` en 0 tokens, filtrando y agrupando violaciones con selector y severidad.",
    modulePath: "packages/ui-auditor/axe-runner.ts",
    priority: "critica",
    effort: "2 días",
    completed: true,
    notes: "Biblioteca base validada; reporta contraste, labels, ARIA y reflow.",
  },
  {
    phase: 2,
    phaseTitle: "Fase 2 · Auditor UI/UX (0 tokens) + Capturas PNG",
    layer: "capa-1",
    title: "Capturas automáticas `antes.png` / `despues.png` + diff `pixelmatch`",
    description:
      "Congelar animaciones CSS, capturar PNG del issue detectado, volver a capturar tras la reparación y calcular % exacto de píxeles modificados con descarga directa.",
    modulePath: "packages/ui-auditor/screenshot-capture.ts",
    priority: "critica",
    effort: "2 días",
    completed: true,
    notes: "Visor comparativo con slider interactivo y descarga .png disponible.",
  },
  {
    phase: 2,
    phaseTitle: "Fase 2 · Auditor UI/UX (0 tokens) + Capturas PNG",
    layer: "capa-1",
    title: "Chequeo geométrico móvil (CLS, overflow, imágenes rotas, tap targets)",
    description:
      "Detectar `scrollWidth > clientWidth`, inputs `< 16px` (auto-zoom iOS), botones `< 24×24px` (WCAG 2.5.8 AA), imágenes rotas y saltos CLS sin consumir tokens.",
    modulePath: "packages/ui-auditor/mobile-viewport-audit.ts",
    priority: "alta",
    effort: "2 días",
    completed: true,
    notes:
      "CLS medido inline con PerformanceObserver (sin dependencia web-vitals). Tap targets en 24px (AA 2.5.8), no 44px (AAA 2.5.5). Pendiente opcional: preset tablet 768×1024 como tercer viewport.",
  },
  {
    phase: 3,
    phaseTitle: "Fase 3 · Indexador AST Multi-Archivo + Control UI",
    layer: "capa-1",
    title: "Indexador estático AST + CDP CSS + `eslint-plugin-jsx-a11y`",
    description:
      "Mapear cada selector de axe-core/DOM a su `archivo:línea` exacto con caché SHA-256 y Source Maps para enviar máximo 1–3 archivos a Groq.",
    modulePath: "packages/source-indexer/ast-selector-index.ts",
    priority: "critica",
    effort: "4 días",
    completed: false,
    notes:
      "Slices 1-3 hechos (2026-12-14): escáner de etiquetas tolerante a llaves/comillas/flechas + índice de selectores con caché SHA-256 (`src/lib/selector-index.ts`), CDP CSS: la regla que coincide con el elemento del overflow resuelve su `archivo:línea` real (`src/lib/css-origin.ts`), y `eslint-plugin-jsx-a11y` en proceso: los hallazgos estáticos entran como blancos y dejan el flujo en ADVERTENCIA (`src/lib/jsx-a11y-lint.ts`). Pendiente: Source Maps para stack frames de chunks compilados.",
  },
  {
    phase: 3,
    phaseTitle: "Fase 3 · Indexador AST Multi-Archivo + Control UI",
    layer: "capa-2",
    title: "Editor Human-in-the-Loop + visor comparativo PNG en consola",
    description:
      "Editar flujos/pasos/reglas de negocio, revisar hallazgos axe-core y mobile, y aprobar visualmente `antes.png` vs `despues.png` antes de consolidar.",
    modulePath: "packages/control-ui/components/ScreenshotCompare.tsx",
    priority: "alta",
    effort: "3 días",
    completed: true,
    notes: "Slider interactivo y edición persistida en PostgreSQL operativos.",
  },
  {
    phase: 4,
    phaseTitle: "Fase 4 · Capa 3A (Reparador) y Sandbox Git",
    layer: "infra",
    title: "Aislamiento con `git worktree`, gate `tsc --noEmit` y rollback atómico",
    description:
      "Aplicar parches sobre rama/carpeta aislada, verificar compilación y re-correr flujos vecinos antes de ofrecer aplicar o revertir.",
    modulePath: "packages/repair-agent/sandbox/git-worktree-guard.ts",
    priority: "critica",
    effort: "3 días",
    completed: true,
    notes:
      "El parche se escribe en un worktree del proyecto, compila ahí y se copia solo si compila y el proyecto real sigue compilando. Sin repo o sin compilador se cae al camino anterior y el panel lo dice.",
  },
  {
    phase: 4,
    phaseTitle: "Fase 4 · Capa 3A (Reparador) y Sandbox Git",
    layer: "capa-3",
    title: "Tool calling Groq con router de modelos (8B UI/CSS · 70B lógica)",
    description:
      "Limitar lectura por rango de líneas, `maxTurns = 4`, budget cap por flujo y captura automática `despues.png` al pasar a OK.",
    modulePath: "packages/repair-agent/repair/groq-repair-loop.ts",
    priority: "critica",
    effort: "3 días",
    completed: true,
    notes:
      "Router por origen del blanco con escalado (20B geometría · 120B lógica), 1-2 turnos con todos los parches, historial append-only para la caché de prefijo y corte por presupuesto medido (reemplaza el `maxTurns = 4` original).",
  },
  {
    phase: 5,
    phaseTitle: "Fase 5 · Capa 3B Asesor de Mejoras (Post-Verde)",
    layer: "capa-3",
    title: "Asesor opcional de mejoras Código + UI/UX disparado Post-Verde",
    description:
      "Activar bajo demanda tras estabilizar fallos: enviar resumen de axe-core, mobile/CLS y archivos elegidos a Groq; devolver mejoras aplicables o descartables con 1 clic.",
    modulePath: "packages/repair-agent/advisor/post-green-advisor.ts",
    priority: "alta",
    effort: "3 días",
    completed: true,
    notes: "Operativo en la pestaña Mejoras IA con filtro Código / UI-UX y gate post-verde.",
  },
];
