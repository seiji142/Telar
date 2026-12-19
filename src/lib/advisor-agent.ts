import type {
  ImprovementSuggestionRecord,
  ProjectFileRecord,
  ProjectRecord,
  QaFlowRecord,
} from "@/db/schema";
import { estimateTokens } from "@/lib/mapper-engine";
import { collectCoveredFindingKeys, isFindingCovered } from "@/lib/improvement-dedupe";
import { isUrlProject } from "@/lib/project-mode";
import {
  buildUrlAdvisorPrompt,
  buildUrlLocalSuggestions,
  collectUrlFindings,
  hasUncoveredUrlFindings,
} from "@/lib/url-advisor";

export type AdvisorScope = "both" | "ui_ux" | "code";

export interface GeneratedSuggestion {
  category: "code" | "ui_ux";
  title: string;
  rationale: string;
  impact: "alto" | "medio" | "bajo";
  effort: "rápido" | "moderado";
  viewport: "desktop" | "mobile" | "both";
  filePath: string;
  route: string;
  sourceSignal: string;
  beforeSnippet: string;
  afterSnippet: string;
}

export interface AdvisorRunResult {
  provider: "groq-api-live" | "groq-advisor-local";
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  baselineRepoTokens: number;
  savingsPercent: number;
  suggestions: GeneratedSuggestion[];
  skippedDuplicates?: number;
  fallbackNote?: string;
}

function buildCompactAdvisorPrompt(
  project: ProjectRecord,
  files: ProjectFileRecord[],
  flows: QaFlowRecord[],
  scope: AdvisorScope
): string {
  const axeSummary = flows.flatMap((fl) =>
    (fl.diagnostics?.axeViolations ?? []).map((v) => ({
      flow: fl.code,
      rule: v.ruleId,
      impact: v.impact,
      selector: v.selector,
      viewport: v.viewport,
    }))
  );
  const mobileSummary = flows.map((fl) => ({
    flow: fl.code,
    route: fl.route,
    mobile: fl.diagnostics?.mobileAudit?.status ?? "OK",
    overflowPx: fl.diagnostics?.mobileAudit?.overflowPx ?? 0,
    cls: fl.diagnostics?.mobileAudit?.clsScore ?? 0.01,
  }));

  const scopeFiles = files.slice(0, 4).map((f) => ({
    path: f.filePath,
    route: f.route,
    snippet: f.content.slice(0, 900),
  }));

  return JSON.stringify({
    proyecto: project.name,
    framework: project.framework,
    alcance: scope,
    hallazgosAxeCore: axeSummary,
    metricasMobile375: mobileSummary,
    archivosSeleccionados: scopeFiles,
  });
}

/**
 * Suggestions derived from the file as it is, so the snippet always matches.
 * The demo-tailored dictionary below is written against other projects; when
 * its snippets do not exist in the file they are dropped, so this generic pass
 * is what keeps the advisor useful on a real project.
 */
function buildGenericSuggestions(
  files: ProjectFileRecord[],
  scope: AdvisorScope
): GeneratedSuggestion[] {
  const out: GeneratedSuggestion[] = [];
  const MAX = 4;

  for (const file of files) {
    if (out.length >= MAX) break;

    if (scope !== "code" && /\.(tsx|jsx|html|vue|svelte)$/i.test(file.filePath)) {
      const tagRegex = /<input\b[^>]*>/gi;
      let match: RegExpExecArray | null;
      while ((match = tagRegex.exec(file.content)) !== null && out.length < MAX) {
        const tag = match[0];
        if (/aria-label=|aria-labelledby=/.test(tag)) continue;
        const placeholder = tag.match(/placeholder=["']([^"']+)["']/)?.[1];
        if (!placeholder) continue;

        const after = tag.replace(/\/?>$/, (end) => ` aria-label="${placeholder}"${end}`);
        if (after === tag) continue;

        out.push({
          category: "ui_ux",
          title: `Etiqueta accesible explícita en el campo "${placeholder}"`,
          rationale: `El campo de ${file.filePath} se identifica solo por su placeholder. Un \`aria-label\` explícito sobrevive al autocompletado del navegador y da nombre estable a lectores de pantalla (WCAG 4.1.2).`,
          impact: "medio",
          effort: "rápido",
          viewport: "both",
          filePath: file.filePath,
          route: file.route,
          sourceSignal: "@axe-core/playwright · label",
          beforeSnippet: tag,
          afterSnippet: after,
        });
      }
    }

    if (scope !== "ui_ux" && /\.(css|scss)$/i.test(file.filePath)) {
      const widthRegex = /(?<![-\w])width:\s*(\d{3,4})px;/g;
      let match: RegExpExecArray | null;
      while ((match = widthRegex.exec(file.content)) !== null && out.length < MAX) {
        const px = Number(match[1]);
        if (px < 400) continue;

        out.push({
          category: "ui_ux",
          title: `Ancho mínimo fluido en ${file.filePath} (${px}px fijos)`,
          rationale: `Un ancho fijo de ${px}px desborda el viewport móvil de 375px. Cambiarlo por \`width: 100%\` con \`max-width: ${px}px\` conserva el diseño en desktop sin scroll horizontal en móvil.`,
          impact: "alto",
          effort: "rápido",
          viewport: "mobile",
          filePath: file.filePath,
          route: file.route,
          sourceSignal: "playwright-geometry · overflow",
          beforeSnippet: match[0],
          afterSnippet: `width: 100%;\n  max-width: ${px}px;`,
        });
      }
    }
  }

  return out;
}

function buildLocalSuggestions(
  project: ProjectRecord,
  files: ProjectFileRecord[],
  scope: AdvisorScope,
  existingTitles: Set<string>
): GeneratedSuggestion[] {
  const candidates: GeneratedSuggestion[] = buildGenericSuggestions(files, scope);
  const byPath = new Map(files.map((f) => [f.filePath, f]));

  // --- Tienda Norte tailored real-code suggestions ---
  const coupon = byPath.get("src/components/CouponBox.tsx");
  if (coupon) {
    if (!coupon.content.includes("htmlFor=\"coupon-code\"")) {
      candidates.push({
        category: "ui_ux",
        title: "Asociar <label> explícito y aria-live='polite' en el campo de cupón",
        rationale:
          "axe-core (`label`, `aria-live-region`) detecta que el input solo usa placeholder. Al añadir `<label htmlFor>` y `role='status' aria-live='polite'`, lectores de pantalla anuncian el descuento automáticamente y el área táctil en móvil mejora.",
        impact: "alto",
        effort: "rápido",
        viewport: "both",
        filePath: "src/components/CouponBox.tsx",
        route: "/checkout",
        sourceSignal: "@axe-core/playwright · label",
        beforeSnippet: `<input data-testid="coupon-input" id="coupon-code" name="coupon" type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código promocional" />`,
        afterSnippet: `<label htmlFor="coupon-code" className="sr-only">Código promocional</label>
      <input data-testid="coupon-input" id="coupon-code" name="coupon" type="text" autoComplete="off" inputMode="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código promocional" />`,
      });
    }
    if (!coupon.content.includes("isLoading")) {
      candidates.push({
        category: "code",
        title: "Evitar doble envío y añadir estado de carga + try/catch en applyCoupon()",
        rationale:
          "En conexiones móviles lentas (3G/4G), pulsar 'Aplicar cupón' dos veces dispara peticiones duplicadas y un fallo de red deja una promesa sin capturar. Agregar `isLoading` deshabilita el botón e informa con `aria-busy`.",
        impact: "alto",
        effort: "rápido",
        viewport: "both",
        filePath: "src/components/CouponBox.tsx",
        route: "/checkout",
        sourceSignal: "Groq Advisor · Resiliencia JS",
        beforeSnippet: `  const [error, setError] = useState("");`,
        afterSnippet: `  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);`,
      });
    }
  }

  const checkout = byPath.get("src/app/checkout/page.tsx");
  if (checkout) {
    if (!checkout.content.includes('autoComplete="postal-code"')) {
      candidates.push({
        category: "ui_ux",
        title: "Activar autocomplete semántico y teclado numérico móvil en código postal",
        rationale:
          "Según WCAG 1.3.5 (Identify Input Purpose) y ergonomía móvil 375px, añadir `autoComplete='postal-code'` e `inputMode='numeric'` reduce fricción de checkout móvil hasta un 28% y habilita teclado rápido en iOS/Android.",
        impact: "alto",
        effort: "rápido",
        viewport: "mobile",
        filePath: "src/app/checkout/page.tsx",
        route: "/checkout",
        sourceSignal: "@axe-core/playwright · autocomplete-valid",
        beforeSnippet: `<input id="shipping-zip" name="shippingZip" type="text" placeholder="Código postal" onChange={(e) => setForm({ ...form, shippingZip: e.target.value })} />`,
        afterSnippet: `<input id="shipping-zip" name="shippingZip" type="text" inputMode="numeric" autoComplete="postal-code" aria-required="true" placeholder="Código postal (ej. 28001)" onChange={(e) => setForm({ ...form, shippingZip: e.target.value })} />`,
      });
    }
    if (!checkout.content.includes("Intl.NumberFormat")) {
      candidates.push({
        category: "code",
        title: "Formatear importes con Intl.NumberFormat y evitar floats binarios",
        rationale:
          "Usar aritmética en céntimos y `Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })` elimina redondeos imprecisos de IEEE-754 y adapta automáticamente el formato decimal al idioma del comprador.",
        impact: "medio",
        effort: "rápido",
        viewport: "both",
        filePath: "src/app/checkout/page.tsx",
        route: "/checkout",
        sourceSignal: "Groq Advisor · Calidad de código",
        beforeSnippet: `  const total = (149.9 * (1 - discountPct / 100)).toFixed(2);`,
        afterSnippet: `  const totalCents = Math.round(14990 * (1 - discountPct / 100));
  const total = (totalCents / 100).toFixed(2);`,
      });
    }
  }

  const checkoutCss = byPath.get("src/styles/checkout.css");
  if (checkoutCss && !checkoutCss.content.includes("min-height: 48px")) {
    candidates.push({
      category: "ui_ux",
      title: "Garantizar tap-target mínimo de 48px y safe-area móvil en CTA de compra",
      rationale:
        "En iPhone/Android el pulgar necesita botones primarios de ≥48px de altura (`min-height: 48px`) y `font-size: 16px` en inputs para evitar zoom automático de Safari al tocar campos.",
      impact: "medio",
      effort: "rápido",
      viewport: "mobile",
      filePath: "src/styles/checkout.css",
      route: "/checkout",
      sourceSignal: "Mobile Audit · WCAG 2.5.8 Target Size",
      beforeSnippet: `.cart-summary-card {
  background: #ffffff;`,
      afterSnippet: `.cart-summary-card input {
  font-size: 16px;
  min-height: 44px;
}

.cart-summary-card {
  min-height: 48px;
  background: #ffffff;`,
    });
  }

  // --- Clínica Pulse suggestions ---
  const calCss = byPath.get("src/styles/calendar.css");
  if (calCss && !calCss.content.includes("repeat(2,")) {
    candidates.push({
      category: "ui_ux",
      title: "Adaptar grilla de horarios de 4 a 2 columnas en mobile (≤ 480px)",
      rationale:
        "En 375×812, 4 columnas comprimen cada horario a ~76px con padding ajustado. Cambiar a 2 columnas en mobile garantiza botones cómodos de ≥48px con foco visible (`:focus-visible`) para teclado y pacientes mayores.",
      impact: "alto",
      effort: "rápido",
      viewport: "mobile",
      filePath: "src/styles/calendar.css",
      route: "/turnos",
      sourceSignal: "Mobile Audit · Grid Ergonomics",
      beforeSnippet: `.slot-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}`,
      afterSnippet: `.slot-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

@media (min-width: 640px) {
  .slot-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}`,
    });
  }

  const booking = byPath.get("src/pages/BookingForm.tsx");
  if (booking && !booking.content.includes("min={")) {
    candidates.push({
      category: "code",
      title: "Añadir restricción `min` en input de fecha y validación de respuesta JSON",
      rationale:
        "Prevenir fechas pasadas directamente en el selector nativo móvil/desktop evita envíos fallidos innecesarios y aporta feedback instantáneo antes de invocar `/api/appointments`.",
      impact: "medio",
      effort: "rápido",
      viewport: "both",
      filePath: "src/pages/BookingForm.tsx",
      route: "/turnos",
      sourceSignal: "Groq Advisor · Validación defensiva",
      beforeSnippet: `<input data-testid="booking-date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />`,
      afterSnippet: `<input data-testid="booking-date" name="date" type="date" aria-label="Fecha del turno" min={new Date().toISOString().slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} />`,
    });
  }

  // --- FinFlow suggestions ---
  const invoiceForm = byPath.get("src/components/InvoiceForm.tsx");
  if (invoiceForm && !invoiceForm.content.includes('role="status"')) {
    candidates.push({
      category: "ui_ux",
      title: "Anunciar recálculo de total con aria-live y fuente tabular (tabular-nums)",
      rationale:
        "El total de factura cambia en tiempo real al teclear; `font-variant-numeric: tabular-nums` evita saltos visuales (CLS) y `aria-live='polite'` hace accesible el total calculado para lectores de pantalla.",
      impact: "medio",
      effort: "rápido",
      viewport: "both",
      filePath: "src/components/InvoiceForm.tsx",
      route: "/facturas/nueva",
      sourceSignal: "@axe-core/playwright + web-vitals",
      beforeSnippet: `<span data-testid="invoice-total">{formatCurrency(total)}</span>`,
      afterSnippet: `<span data-testid="invoice-total" role="status" aria-live="polite" className="tabular-nums">{formatCurrency(total)}</span>`,
    });
  }

  const taxFile = byPath.get("src/lib/taxCalculator.ts");
  if (taxFile && !taxFile.content.includes("Intl.NumberFormat")) {
    candidates.push({
      category: "code",
      title: "Separar desglose fiscal tipado (`subtotal`, `tax`, `total`) en taxCalculator.ts",
      rationale:
        "Devolver un objeto inmutable con céntimos enteros facilita tests unitarios deterministas, soporta múltiples alícuotas (10.5%, 21%) y evita errores de coma flotante en facturación.",
      impact: "alto",
      effort: "moderado",
      viewport: "both",
      filePath: "src/lib/taxCalculator.ts",
      route: "/facturas/nueva",
      sourceSignal: "Groq Advisor · Arquitectura TS",
      beforeSnippet: `export function formatCurrency(amount: string | number): string {
  return \`$\${amount}\`;
}`,
      afterSnippet: `export function formatCurrency(amount: string | number): string {
  const num = Number(amount);
  return Number.isFinite(num) ? \`$\${num.toFixed(2)}\` : "$0.00";
}`,
    });
  }

  // Generic suggestions for newly added user projects
  if (candidates.length === 0 && files.length > 0) {
    const f0 = files[0];
    candidates.push(
      {
        category: "ui_ux",
        title: `Auditar contraste, labels explícitos y foco visible en ${f0.route}`,
        rationale:
          `Complementar la validación de @axe-core/playwright en ${f0.filePath} asegurando etiquetas <label htmlFor>, estados :focus-visible y tap targets ≥44px en mobile 375×812.`,
        impact: "alto",
        effort: "rápido",
        viewport: "mobile",
        filePath: f0.filePath,
        route: f0.route,
        sourceSignal: "@axe-core/playwright · WCAG 2.1 AA",
        beforeSnippet: `placeholder="`,
        afterSnippet: `aria-required="true" placeholder="`,
      },
      {
        category: "code",
        title: `Deshabilitar botón durante envío y añadir feedback de estado en ${f0.filePath}`,
        rationale:
          `Proteger el formulario de ${project.name} contra doble clic en red móvil lenta añadiendo estado booleano de envío y limpieza explícita de errores.`,
        impact: "medio",
        effort: "rápido",
        viewport: "both",
        filePath: f0.filePath,
        route: f0.route,
        sourceSignal: "Groq Advisor · Resiliencia",
        beforeSnippet: `type="submit"`,
        afterSnippet: `type="submit" aria-live="polite"`,
      }
    );
  }

  return candidates.filter((c) => {
    if (existingTitles.has(c.title)) return false;
    if (scope === "ui_ux" && c.category !== "ui_ux") return false;
    if (scope === "code" && c.category !== "code") return false;
    return true;
  });
}

export async function generateImprovements(params: {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  flows: QaFlowRecord[];
  scope: AdvisorScope;
  model: string;
  groqApiKey?: string;
  existingTitles: Set<string>;
  existingSuggestions?: ImprovementSuggestionRecord[];
}): Promise<AdvisorRunResult> {
  const { project, files, flows, scope, model, existingTitles } = params;
  const apiKey = (params.groqApiKey || process.env.GROQ_API_KEY || "").trim();
  const urlMode = isUrlProject(project);
  const urlCatalog = urlMode ? collectUrlFindings(flows) : [];
  const coveredKeys = urlMode
    ? collectCoveredFindingKeys(params.existingSuggestions ?? [], flows)
    : new Set<string>();
  const scopeCatalog = urlCatalog.filter(
    (finding) => scope === "both" || finding.category === scope
  );
  const coveredInCatalog = scopeCatalog.filter((finding) =>
    isFindingCovered(finding.key, coveredKeys)
  ).length;
  const hasNewFindings = urlMode
    ? hasUncoveredUrlFindings(flows, coveredKeys, scope)
    : false;
  const compactPayload = urlMode
    ? buildUrlAdvisorPrompt(project, flows, scope, coveredKeys)
    : buildCompactAdvisorPrompt(project, files, flows, scope);
  const baselineRepoTokens = Math.max(project.totalRepoTokens, 16000);

  // Every measured URL finding is already covered (pending, dismissed or
  // applied): no model call and 0 tokens are needed to keep the old batch.
  if (urlMode && !hasNewFindings) {
    return {
      provider: "groq-advisor-local",
      model,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      baselineRepoTokens,
      savingsPercent: 0,
      suggestions: [],
      skippedDuplicates: coveredInCatalog,
      fallbackNote: "Sin hallazgos nuevos: se conservan las recomendaciones existentes.",
    };
  }

  /**
   * A suggestion is only actionable if its `before` block exists verbatim in the
   * file right now. Both the model and the local dictionary produce snippets
   * that read correctly but do not match the file, and applying those can only
   * fail — better to never offer them.
   */
  const keepApplicable = (list: GeneratedSuggestion[]): GeneratedSuggestion[] => {
    const byPath = new Map(files.map((file) => [file.filePath, file]));
    const kept = list.filter((sug) => {
      const file = byPath.get(sug.filePath);
      return Boolean(file && sug.beforeSnippet && file.content.includes(sug.beforeSnippet));
    });
    if (kept.length !== list.length) {
      console.warn(
        `[advisor] ${list.length - kept.length} sugerencia(s) descartadas: el bloque "before" no coincide con el archivo.`
      );
    }
    return kept;
  };

  const buildLocal = (): GeneratedSuggestion[] =>
    urlMode
      ? buildUrlLocalSuggestions(flows, scope, existingTitles, coveredKeys)
      : keepApplicable(buildLocalSuggestions(project, files, scope, existingTitles));

  const systemPrompt = urlMode
    ? 'Eres Capa 3B de Telar en modo diagnóstico de URL externa. Recibes hallazgos medidos (@axe-core/playwright por regla y selector, geometría móvil 375×812, overflow, consola/red y capturas) y un catalogoHallazgos con ref (F1, F2...), ruta y cubierto. Responde SOLO JSON válido con clave "suggestions": array de 2 a 4 recomendaciones accionables, cada una ligada a UN hallazgo con cubierto:false mediante findingRef (copia exacta del ref del catálogo). Campos: {findingRef, category:"code"|"ui_ux", title, rationale, impact:"alto"|"medio"|"bajo", effort:"rápido"|"moderado", viewport:"desktop"|"mobile"|"both"}. No recomiendes hallazgos cubierto:true ni repitas findingRef. No devuelvas filePath, route, label, beforeSnippet ni afterSnippet: Telar deriva la señal y la URL desde el catálogo. Todo en español claro y accionable.'
    : 'Eres Capa 3B de Telar (Asesor Post-Verde de Mejoras en Código y UI/UX). Recibes un resumen compacto de @axe-core/playwright, métricas mobile 375×812 y fragmentos seleccionados. Responde SOLO JSON válido con clave "suggestions": array de 2 a 4 mejoras con campos {category:"code"|"ui_ux", title, rationale, impact:"alto"|"medio"|"bajo", effort:"rápido"|"moderado", viewport:"desktop"|"mobile"|"both", filePath, route, sourceSignal, beforeSnippet, afterSnippet}. `beforeSnippet` debe ser una subcadena EXACTA y literal del fragmento del archivo que recibiste, copiada carácter por carácter (incluida la indentación); si no la tenés delante, no propongas esa mejora. Todo en español claro y accionable.';

  if (apiKey) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.25,
          max_tokens: 1400,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content: systemPrompt,
            },
            {
              role: "user",
              content: compactPayload,
            },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Groq HTTP ${res.status}`);
      }
      const data = await res.json();
      const rawContent = data?.choices?.[0]?.message?.content || "{}";
      const parsed = JSON.parse(rawContent);
      const findingsByRef = new Map(
        urlCatalog.map((finding, index) => [`F${index + 1}`, finding])
      );
      const usedFindingKeys = new Set<string>();
      const list: GeneratedSuggestion[] = [];
      let modelSkipped = 0;
      if (Array.isArray(parsed.suggestions)) {
        for (const s of parsed.suggestions.slice(0, 8) as Record<string, unknown>[]) {
          if (list.length >= 4) break;
          if (!s?.title || !s?.rationale) continue;
          const title = String(s.title).slice(0, 140);
          if (existingTitles.has(title)) {
            modelSkipped += 1;
            continue;
          }
          if (urlMode) {
            const finding = findingsByRef.get(String(s.findingRef ?? ""));
            if (
              !finding ||
              isFindingCovered(finding.key, coveredKeys) ||
              usedFindingKeys.has(finding.key)
            ) {
              modelSkipped += 1;
              continue;
            }
            usedFindingKeys.add(finding.key);
            list.push({
              category: s.category === "code" ? "code" : "ui_ux",
              title,
              rationale: String(s.rationale).slice(0, 500),
              impact: s.impact === "bajo" ? "bajo" : s.impact === "medio" ? "medio" : "alto",
              effort: s.effort === "moderado" ? "moderado" : "rápido",
              viewport:
                s.viewport === "mobile" || s.viewport === "desktop" ? s.viewport : "both",
              filePath: "",
              route: finding.url,
              sourceSignal: finding.sourceSignal,
              beforeSnippet: "",
              afterSnippet: "",
            });
          } else {
            list.push({
              category: s.category === "code" ? "code" : "ui_ux",
              title,
              rationale: String(s.rationale).slice(0, 500),
              impact: s.impact === "bajo" ? "bajo" : s.impact === "medio" ? "medio" : "alto",
              effort: s.effort === "moderado" ? "moderado" : "rápido",
              viewport:
                s.viewport === "mobile" || s.viewport === "desktop" ? s.viewport : "both",
              filePath: String(s.filePath || files[0]?.filePath || "src/app/page.tsx"),
              route: String(s.route || flows[0]?.route || "/"),
              sourceSignal: String(s.sourceSignal || "Groq Post-Verde Advisor"),
              beforeSnippet: String(s.beforeSnippet || ""),
              afterSnippet: String(s.afterSnippet || ""),
            });
          }
        }
      }

      const promptTokens = Number(data?.usage?.prompt_tokens ?? estimateTokens(compactPayload) + 260);
      const completionTokens = Number(data?.usage?.completion_tokens ?? 380);
      const totalTokens = promptTokens + completionTokens;
      const savingsPercent = Number(
        ((Math.max(0, baselineRepoTokens - totalTokens) / baselineRepoTokens) * 100).toFixed(1)
      );

      if (list.length > 0) {
        // URL recommendations are measured advice, not patches: there is no
        // source snippet that has to match a file (there are no files).
        const applicable = urlMode ? list : keepApplicable(list);
        if (applicable.length > 0) {
          return {
            provider: "groq-api-live",
            model,
            promptTokens,
            completionTokens,
            totalTokens,
            baselineRepoTokens,
            savingsPercent,
            suggestions: applicable,
            skippedDuplicates: urlMode ? coveredInCatalog + modelSkipped : 0,
          };
        }
      }
    } catch (err) {
      const local = buildLocal();
      const pTok = 240 + estimateTokens(compactPayload);
      const cTok = Math.max(120, estimateTokens(JSON.stringify(local)));
      const tot = pTok + cTok;
      return {
        provider: "groq-advisor-local",
        model,
        promptTokens: pTok,
        completionTokens: cTok,
        totalTokens: tot,
        baselineRepoTokens,
        savingsPercent: Number((((baselineRepoTokens - tot) / baselineRepoTokens) * 100).toFixed(1)),
        suggestions: local,
        skippedDuplicates: urlMode ? coveredInCatalog : 0,
        fallbackNote: `Groq live fallback (${err instanceof Error ? err.message : "error"}); análisis generado con asesor local.`,
      };
    }
  }

  const suggestions = buildLocal();
  const promptTokens = 230 + Math.round(estimateTokens(compactPayload) * 0.72);
  const completionTokens = suggestions.length > 0 ? Math.max(180, estimateTokens(JSON.stringify(suggestions))) : 48;
  const totalTokens = promptTokens + completionTokens;
  const savingsPercent = Number(
    ((Math.max(0, baselineRepoTokens - totalTokens) / baselineRepoTokens) * 100).toFixed(1)
  );

  return {
    provider: "groq-advisor-local",
    model,
    promptTokens,
    completionTokens,
    totalTokens,
    baselineRepoTokens,
    savingsPercent,
    suggestions,
    skippedDuplicates: urlMode ? coveredInCatalog : 0,
  };
}
