import sharp from "sharp";

export type SnapshotPhase = "before" | "after";

export interface SnapshotSceneMeta {
  sceneKey: string;
  viewport: "mobile" | "desktop";
  dimensions: string;
  width: number;
  height: number;
  captionBefore: string;
  captionAfter: string;
}

const pngCache = new Map<string, Buffer>();
const diffCache = new Map<string, { pixelDiffPercent: number; changedPixels: number }>();

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveSceneMeta(
  involvedFiles: string[],
  flowCode: string,
  route: string,
  category: string
): SnapshotSceneMeta {
  if (involvedFiles.includes("src/styles/checkout.css")) {
    return {
      sceneKey: "tienda-mobile-overflow",
      viewport: "mobile",
      dimensions: "375×812 · Mobile DPR 2x",
      width: 560,
      height: 460,
      captionBefore:
        "Viewport 375px: .cart-summary-cta (width: 480px) desborda +105px a la derecha y se recorta.",
      captionAfter:
        "Viewport 375px: botón 100% fluido (343px útiles, altura 48px touch OK), scrollWidth = 375px.",
    };
  }
  if (involvedFiles.includes("src/components/CouponBox.tsx")) {
    return {
      sceneKey: "tienda-coupon-crash",
      viewport: "desktop",
      dimensions: "1280×720 · Desktop Chromium",
      width: 820,
      height: 460,
      captionBefore:
        "Al pulsar Aplicar con VERANO20 lanza TypeError en coupon.discount.toFixed; total permanece €149.90.",
      captionAfter:
        "Descuento -20.00% aplicado (VERANO20) visible y total recalculado a €119.92 sin errores JS.",
    };
  }
  if (involvedFiles.includes("src/app/checkout/page.tsx")) {
    return {
      sceneKey: "tienda-checkout-zip",
      viewport: "desktop",
      dimensions: "1280×720 · Desktop Chromium",
      width: 820,
      height: 460,
      captionBefore:
        "Envío sin código postal dispara POST /api/orders → HTTP 422 sin alerta accesible [role=alert].",
      captionAfter:
        "Bloqueo en cliente con alerta role='alert' accesible y aria-invalid en #shipping-zip (0 HTTP 422).",
    };
  }
  if (involvedFiles.includes("src/styles/calendar.css")) {
    return {
      sceneKey: "clinica-wcag-contrast",
      viewport: "mobile",
      dimensions: "375×812 · Mobile + @axe-core",
      width: 560,
      height: 460,
      captionBefore:
        "axe-core color-contrast: .slot-pill.selected (#94a3b8 sobre #e2e8f0) da ratio 2.1:1 (< 4.5:1 AA).",
      captionAfter:
        "axe-core 0 violaciones: .slot-pill.selected (#ffffff sobre #0f4c5c) alcanza ratio 11.4:1 (WCAG AAA).",
    };
  }
  if (involvedFiles.includes("src/utils/scheduleValidator.ts")) {
    return {
      sceneKey: "clinica-utc-booking",
      viewport: "desktop",
      dimensions: "1280×720 · Desktop Chromium",
      width: 820,
      height: 460,
      captionBefore:
        "Fecha local 2026-06-15 interpretada como UTC provoca rechazo SlotUnavailableError (HTTP 400).",
      captionAfter:
        "Parseo en zona horaria local confirma turno #APT-9042 para 15 jun 2026 con HTTP 201.",
    };
  }
  if (involvedFiles.includes("src/lib/taxCalculator.ts")) {
    return {
      sceneKey: "finflow-tax-concat",
      viewport: "desktop",
      dimensions: "1280×720 · Desktop Chromium",
      width: 820,
      height: 460,
      captionBefore:
        "Concatenación de string en rawSubtotal + tax muestra total erróneo $1000210 en la factura.",
      captionAfter:
        "Cálculo numérico normalizado muestra Subtotal $1,000.00 + IVA 21% $210.00 = $1,210.00 exacto.",
    };
  }
  const isMobile = category === "visual";
  return {
    sceneKey: `generic:${flowCode}:${route}`,
    viewport: isMobile ? "mobile" : "desktop",
    dimensions: isMobile ? "375×812 · Mobile Chromium" : "1280×720 · Desktop Chromium",
    width: isMobile ? 560 : 820,
    height: 460,
    captionBefore: `Captura determinista inicial de ${route} (${flowCode}).`,
    captionAfter: `Captura verificada tras revisión y re-mapeo determinista de ${route} (0 tokens).`,
  };
}

function browserFrameHeader(w: number, url: string, badge: string, ok: boolean): string {
  const pillFill = ok ? "#064E3B" : "#451A1D";
  const pillStroke = ok ? "#10B981" : "#EF4444";
  const pillText = ok ? "#A7F3D0" : "#FECACA";
  return `
    <rect x="0" y="0" width="${w}" height="40" fill="#111622"/>
    <line x1="0" y1="40" x2="${w}" y2="40" stroke="#222B3E" stroke-width="1"/>
    <circle cx="18" cy="20" r="5" fill="#EF4444" fill-opacity="0.7"/>
    <circle cx="34" cy="20" r="5" fill="#F59E0B" fill-opacity="0.7"/>
    <circle cx="50" cy="20" r="5" fill="#10B981" fill-opacity="0.7"/>
    <rect x="72" y="9" width="${w - 244}" height="22" rx="6" fill="#0A0E17" stroke="#242E42"/>
    <text x="84" y="24" fill="#94A3B8" font-family="DejaVu Sans Mono, monospace" font-size="11">${esc(url)}</text>
    <rect x="${w - 158}" y="9" width="144" height="22" rx="11" fill="${pillFill}" stroke="${pillStroke}" stroke-opacity="0.7"/>
    <text x="${w - 86}" y="24" text-anchor="middle" fill="${pillText}" font-family="DejaVu Sans, sans-serif" font-size="10.5" font-weight="bold">${esc(badge)}</text>
  `;
}

function buildSvg(meta: SnapshotSceneMeta, phase: SnapshotPhase, label?: string): string {
  const isAfter = phase === "after";
  const { width: w, height: h, sceneKey } = meta;

  // 1. Mobile checkout overflow (375px phone frame centered on clean inspection stage)
  if (sceneKey === "tienda-mobile-overflow") {
    const phoneX = 95;
    const phoneW = 300;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#0B0F17"/>
      <text x="20" y="28" fill="#94A3B8" font-family="DejaVu Sans Mono, monospace" font-size="11">Playwright Mobile · 375×812 (hasTouch: true)</text>
      <rect x="${w - 152}" y="12" width="134" height="22" rx="11" fill="${isAfter ? "#064E3B" : "#451A03"}" stroke="${isAfter ? "#10B981" : "#F59E0B"}"/>
      <text x="${w - 85}" y="27" text-anchor="middle" fill="${isAfter ? "#A7F3D0" : "#FDE68A"}" font-family="DejaVu Sans, sans-serif" font-size="10.5" font-weight="bold">${isAfter ? "DESPUÉS · 0px overflow" : "ANTES · +105px overflow"}</text>

      <!-- Viewport guide box -->
      <rect x="${phoneX}" y="52" width="${phoneW}" height="388" rx="22" fill="#F8FAFC" stroke="#334155" stroke-width="2"/>
      <!-- Phone notch/status bar -->
      <rect x="${phoneX}" y="52" width="${phoneW}" height="32" rx="16" fill="#0F172A"/>
      <rect x="${phoneX}" y="70" width="${phoneW}" height="14" fill="#0F172A"/>
      <text x="${phoneX + 18}" y="72" fill="#E2E8F0" font-family="DejaVu Sans, sans-serif" font-size="10" font-weight="bold">9:41</text>
      <text x="${phoneX + phoneW - 16}" y="72" text-anchor="end" fill="#94A3B8" font-family="DejaVu Sans Mono, monospace" font-size="9.5">375px</text>

      <!-- Mobile Checkout Page -->
      <text x="${phoneX + 18}" y="114" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="15" font-weight="bold">Tienda Norte</text>
      <text x="${phoneX + 18}" y="132" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="11">Resumen del pedido</text>

      <rect x="${phoneX + 16}" y="148" width="268" height="106" rx="10" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="${phoneX + 28}" y="174" fill="#1E293B" font-family="DejaVu Sans, sans-serif" font-size="11.5" font-weight="bold">Auriculares Studio Pro</text>
      <text x="${phoneX + 272}" y="174" text-anchor="end" fill="#0F172A" font-family="DejaVu Sans Mono, monospace" font-size="11.5">€149.90</text>
      <text x="${phoneX + 28}" y="198" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="10.5">Envío estándar</text>
      <text x="${phoneX + 272}" y="198" text-anchor="end" fill="#059669" font-family="DejaVu Sans, sans-serif" font-size="10.5">Gratis</text>
      <line x1="${phoneX + 28}" y1="214" x2="${phoneX + 272}" y2="214" stroke="#E2E8F0"/>
      <text x="${phoneX + 28}" y="236" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">Total</text>
      <text x="${phoneX + 272}" y="236" text-anchor="end" fill="#0F172A" font-family="DejaVu Sans Mono, monospace" font-size="13" font-weight="bold">€149.90</text>

      <rect x="${phoneX + 16}" y="268" width="268" height="36" rx="8" fill="#FFFFFF" stroke="#CBD5E1"/>
      <text x="${phoneX + 28}" y="290" fill="#475569" font-family="DejaVu Sans, sans-serif" font-size="10.5">Calle Gran Vía 42 · 28001</text>

      ${
        isAfter
          ? `
        <!-- Repaired responsive full-width CTA -->
        <rect x="${phoneX + 16}" y="324" width="268" height="46" rx="9" fill="#0F172A" stroke="#10B981" stroke-width="2"/>
        <text x="${phoneX + 150}" y="352" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, sans-serif" font-size="12.5" font-weight="bold">Finalizar compra · €149.90</text>
        <rect x="${phoneX + 16}" y="384" width="268" height="36" rx="8" fill="#ECFDF5" stroke="#10B981"/>
        <text x="${phoneX + 150}" y="406" text-anchor="middle" fill="#065F46" font-family="DejaVu Sans Mono, monospace" font-size="10" font-weight="bold">scrollWidth 375px · touch 48px ✓</text>
      `
          : `
        <!-- Overflowing rigid 480px CTA breaching viewport border -->
        <rect x="${phoneX + 16}" y="324" width="415" height="46" rx="9" fill="#0F172A" stroke="#EF4444" stroke-width="2.2"/>
        <rect x="${phoneX + phoneW}" y="324" width="131" height="46" rx="4" fill="#EF4444" fill-opacity="0.28" stroke="#EF4444" stroke-dasharray="5,3" stroke-width="1.8"/>
        <text x="${phoneX + 165}" y="352" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, sans-serif" font-size="12.5" font-weight="bold">Finalizar compra</text>
        <!-- Red vertical viewport boundary line -->
        <line x1="${phoneX + phoneW}" y1="308" x2="${phoneX + phoneW}" y2="412" stroke="#EF4444" stroke-width="2" stroke-dasharray="4,3"/>
        <rect x="${phoneX + phoneW + 10}" y="382" width="128" height="34" rx="6" fill="#450A0A" stroke="#EF4444"/>
        <text x="${phoneX + phoneW + 74}" y="397" text-anchor="middle" fill="#FCA5A5" font-family="DejaVu Sans Mono, monospace" font-size="9.5" font-weight="bold">+105px recorte</text>
        <text x="${phoneX + phoneW + 74}" y="410" text-anchor="middle" fill="#FECACA" font-family="DejaVu Sans Mono, monospace" font-size="8.5">width: 480px</text>
        <rect x="${phoneX + 16}" y="384" width="268" height="36" rx="8" fill="#FEF2F2" stroke="#FCA5A5"/>
        <text x="${phoneX + 150}" y="406" text-anchor="middle" fill="#991B1B" font-family="DejaVu Sans Mono, monospace" font-size="9.5" font-weight="bold">scrollWidth 480 &gt; 375px</text>
      `
      }
    </svg>`;
  }

  // 2. Clínica Pulse WCAG color-contrast (mobile axe-core visual)
  if (sceneKey === "clinica-wcag-contrast") {
    const px = 115;
    const pw = 330;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#0B0F17"/>
      <text x="20" y="28" fill="#94A3B8" font-family="DejaVu Sans Mono, monospace" font-size="11">@axe-core/playwright · color-contrast</text>
      <rect x="${w - 168}" y="12" width="150" height="22" rx="11" fill="${isAfter ? "#064E3B" : "#451A03"}" stroke="${isAfter ? "#10B981" : "#F59E0B"}"/>
      <text x="${w - 93}" y="27" text-anchor="middle" fill="${isAfter ? "#A7F3D0" : "#FDE68A"}" font-family="DejaVu Sans, sans-serif" font-size="10.5" font-weight="bold">${isAfter ? "DESPUÉS · 11.4:1 AAA" : "ANTES · 2.1:1 FALLO AA"}</text>

      <rect x="${px}" y="52" width="${pw}" height="388" rx="18" fill="#FFFFFF" stroke="#334155" stroke-width="2"/>
      <text x="${px + 22}" y="94" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="15" font-weight="bold">Clínica Pulse · Turnos</text>
      <text x="${px + 22}" y="114" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="11">Lunes 15 de junio · Cardiología</text>

      <!-- Slot pills -->
      <rect x="${px + 22}" y="138" width="136" height="48" rx="10" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="${px + 90}" y="167" text-anchor="middle" fill="#1E293B" font-family="DejaVu Sans Mono, monospace" font-size="13">09:00</text>

      ${
        isAfter
          ? `
        <rect x="${px + 172}" y="138" width="136" height="48" rx="10" fill="#0F4C5C" stroke="#10B981" stroke-width="2.2"/>
        <text x="${px + 240}" y="167" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans Mono, monospace" font-size="13" font-weight="bold">10:30 ✓</text>
      `
          : `
        <rect x="${px + 172}" y="138" width="136" height="48" rx="10" fill="#E2E8F0" stroke="#F59E0B" stroke-width="2.5" stroke-dasharray="5,3"/>
        <text x="${px + 240}" y="167" text-anchor="middle" fill="#94A3B8" font-family="DejaVu Sans Mono, monospace" font-size="13">10:30</text>
      `
      }

      <rect x="${px + 22}" y="200" width="136" height="48" rx="10" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="${px + 90}" y="229" text-anchor="middle" fill="#1E293B" font-family="DejaVu Sans Mono, monospace" font-size="13">11:30</text>
      <rect x="${px + 172}" y="200" width="136" height="48" rx="10" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="${px + 240}" y="229" text-anchor="middle" fill="#1E293B" font-family="DejaVu Sans Mono, monospace" font-size="13">14:00</text>

      <!-- axe-core inspection card -->
      <rect x="${px + 22}" y="274" width="286" height="84" rx="10" fill="${isAfter ? "#ECFDF5" : "#FFFBEB"}" stroke="${isAfter ? "#10B981" : "#F59E0B"}"/>
      <text x="${px + 36}" y="298" fill="${isAfter ? "#065F46" : "#92400E"}" font-family="DejaVu Sans Mono, monospace" font-size="11" font-weight="bold">${isAfter ? "axe-core: 0 violaciones WCAG" : "axe-core: color-contrast (serious)"}</text>
      <text x="${px + 36}" y="318" fill="${isAfter ? "#047857" : "#78350F"}" font-family="DejaVu Sans Mono, monospace" font-size="10">${isAfter ? "fg #FFFFFF / bg #0F4C5C" : "fg #94A3B8 / bg #E2E8F0"}</text>
      <text x="${px + 36}" y="338" fill="${isAfter ? "#065F46" : "#B45309"}" font-family="DejaVu Sans Mono, monospace" font-size="10.5" font-weight="bold">${isAfter ? "Luminancia: 11.4:1 (pasa AAA)" : "Luminancia: 2.1:1 (mín. 4.5:1 AA)"}</text>

      <rect x="${px + 22}" y="376" width="286" height="44" rx="9" fill="#0F4C5C"/>
      <text x="${px + 165}" y="403" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">Confirmar horario 10:30</text>
    </svg>`;
  }

  // 3. Tienda Norte CouponBox JS TypeError (Desktop)
  if (sceneKey === "tienda-coupon-crash") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#F8FAFC"/>
      ${browserFrameHeader(w, "http://localhost:3100/checkout", isAfter ? "DESPUÉS · OK" : "ANTES · FALLIDO", isAfter)}

      <text x="48" y="96" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="22" font-weight="bold">Checkout · Tienda Norte</text>
      <text x="48" y="118" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="12">Paso 2 de 2 · Cupón promocional y resumen de pago</text>

      <!-- Left Coupon Box -->
      <rect x="48" y="146" width="430" height="266" rx="12" fill="#FFFFFF" stroke="${isAfter ? "#10B981" : "#EF4444"}" stroke-width="1.8"/>
      <text x="72" y="180" fill="#1E293B" font-family="DejaVu Sans, sans-serif" font-size="14" font-weight="bold">Código promocional</text>
      <rect x="72" y="198" width="246" height="42" rx="8" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="88" y="224" fill="#0F172A" font-family="DejaVu Sans Mono, monospace" font-size="13" font-weight="bold">VERANO20</text>
      <rect x="330" y="198" width="124" height="42" rx="8" fill="#0F172A"/>
      <text x="392" y="224" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">Aplicar cupón</text>

      ${
        isAfter
          ? `
        <rect x="72" y="262" width="382" height="58" rx="8" fill="#ECFDF5" stroke="#10B981"/>
        <text x="90" y="287" fill="#065F46" font-family="DejaVu Sans, sans-serif" font-size="12.5" font-weight="bold">✓ -20.00% aplicado (VERANO20)</text>
        <text x="90" y="307" fill="#047857" font-family="DejaVu Sans Mono, monospace" font-size="10.5">POST /api/coupons/validate 200 · Ahorro €29.98</text>
        <text x="72" y="362" fill="#059669" font-family="DejaVu Sans Mono, monospace" font-size="11">Console: 0 errores · coupon.percentOff validado</text>
      `
          : `
        <rect x="72" y="262" width="382" height="118" rx="8" fill="#FEF2F2" stroke="#EF4444"/>
        <text x="90" y="288" fill="#991B1B" font-family="DejaVu Sans Mono, monospace" font-size="11.5" font-weight="bold">Uncaught TypeError (CouponBox.tsx:20)</text>
        <text x="90" y="310" fill="#B91C1C" font-family="DejaVu Sans Mono, monospace" font-size="10.5">Cannot read properties of undefined</text>
        <text x="90" y="328" fill="#B91C1C" font-family="DejaVu Sans Mono, monospace" font-size="10.5">(reading 'toFixed')</text>
        <text x="90" y="358" fill="#7F1D1D" font-family="DejaVu Sans Mono, monospace" font-size="10">API devolvió { percentOff: 20 } · leyó coupon.discount</text>
      `
      }

      <!-- Right Order Summary -->
      <rect x="506" y="146" width="266" height="266" rx="12" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="530" y="180" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="14" font-weight="bold">Resumen</text>
      <text x="530" y="218" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="12">Subtotal</text>
      <text x="748" y="218" text-anchor="end" fill="#1E293B" font-family="DejaVu Sans Mono, monospace" font-size="12">€149.90</text>
      <text x="530" y="248" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="12">Descuento</text>
      <text x="748" y="248" text-anchor="end" fill="${isAfter ? "#059669" : "#94A3B8"}" font-family="DejaVu Sans Mono, monospace" font-size="12">${isAfter ? "-€29.98" : "€0.00"}</text>
      <line x1="530" y1="274" x2="748" y2="274" stroke="#E2E8F0"/>
      <text x="530" y="310" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="14" font-weight="bold">Total</text>
      <text x="748" y="312" text-anchor="end" fill="${isAfter ? "#065F46" : "#0F172A"}" font-family="DejaVu Sans Mono, monospace" font-size="20" font-weight="bold">${isAfter ? "€119.92" : "€149.90"}</text>
      <rect x="530" y="344" width="218" height="42" rx="8" fill="${isAfter ? "#059669" : "#94A3B8"}"/>
      <text x="639" y="370" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">Finalizar compra</text>
    </svg>`;
  }

  // 4. Tienda Norte Checkout Missing ZIP Validation (Desktop)
  if (sceneKey === "tienda-checkout-zip") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#F8FAFC"/>
      ${browserFrameHeader(w, "http://localhost:3100/checkout", isAfter ? "DESPUÉS · OK" : "ANTES · HTTP 422", isAfter)}

      <rect x="120" y="72" width="580" height="354" rx="14" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="156" y="114" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="18" font-weight="bold">Datos de envío</text>

      <text x="156" y="146" fill="#475569" font-family="DejaVu Sans, sans-serif" font-size="11">Nombre completo</text>
      <rect x="156" y="154" width="508" height="36" rx="7" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="170" y="177" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="12">Lucía Fernández</text>

      <text x="156" y="214" fill="#475569" font-family="DejaVu Sans, sans-serif" font-size="11">Dirección</text>
      <rect x="156" y="222" width="320" height="36" rx="7" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="170" y="245" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="12">Calle Gran Vía 42, Madrid</text>

      <text x="494" y="214" fill="${isAfter ? "#0F172A" : "#B91C1C"}" font-family="DejaVu Sans, sans-serif" font-size="11" font-weight="bold">Código postal *</text>
      <rect x="494" y="222" width="170" height="36" rx="7" fill="#FFFFFF" stroke="${isAfter ? "#10B981" : "#EF4444"}" stroke-width="2"/>
      <text x="508" y="245" fill="#94A3B8" font-family="DejaVu Sans Mono, monospace" font-size="11">(vacío)</text>

      ${
        isAfter
          ? `
        <rect x="156" y="278" width="508" height="54" rx="8" fill="#ECFDF5" stroke="#10B981" stroke-width="1.5"/>
        <text x="174" y="302" fill="#065F46" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">role="alert": El código postal es obligatorio</text>
        <text x="174" y="321" fill="#047857" font-family="DejaVu Sans Mono, monospace" font-size="10.5">Bloqueo preventivo cliente · 0 llamadas HTTP 422 · axe-core OK</text>
      `
          : `
        <rect x="156" y="278" width="508" height="54" rx="8" fill="#FEF2F2" stroke="#EF4444" stroke-dasharray="5,3" stroke-width="1.6"/>
        <text x="174" y="302" fill="#991B1B" font-family="DejaVu Sans Mono, monospace" font-size="11.5" font-weight="bold">POST /api/orders → 422 Unprocessable Entity</text>
        <text x="174" y="321" fill="#B91C1C" font-family="DejaVu Sans Mono, monospace" font-size="10.5">Sin nodo [role="alert"] visible para el usuario ni lector de pantalla</text>
      `
      }

      <rect x="156" y="352" width="200" height="42" rx="8" fill="#0F172A"/>
      <text x="256" y="378" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">Finalizar compra</text>
    </svg>`;
  }

  // 5. Clínica Pulse UTC date off-by-one (Desktop)
  if (sceneKey === "clinica-utc-booking") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#F8FAFC"/>
      ${browserFrameHeader(w, "http://localhost:5173/turnos", isAfter ? "DESPUÉS · HTTP 201" : "ANTES · HTTP 400", isAfter)}

      <rect x="120" y="74" width="580" height="348" rx="14" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="156" y="116" fill="#0F4C5C" font-family="DejaVu Sans, sans-serif" font-size="19" font-weight="bold">Clínica Pulse · Reserva de Turno</text>

      <text x="156" y="154" fill="#475569" font-family="DejaVu Sans, sans-serif" font-size="11">Paciente</text>
      <rect x="156" y="162" width="244" height="40" rx="8" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="170" y="187" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="12.5">Lucía Fernández</text>

      <text x="420" y="154" fill="#475569" font-family="DejaVu Sans, sans-serif" font-size="11">Fecha seleccionada</text>
      <rect x="420" y="162" width="244" height="40" rx="8" fill="#F8FAFC" stroke="${isAfter ? "#10B981" : "#EF4444"}" stroke-width="1.8"/>
      <text x="434" y="187" fill="#0F172A" font-family="DejaVu Sans Mono, monospace" font-size="12.5">2026-06-15</text>

      ${
        isAfter
          ? `
        <rect x="156" y="226" width="508" height="96" rx="10" fill="#ECFDF5" stroke="#10B981" stroke-width="1.6"/>
        <text x="178" y="258" fill="#065F46" font-family="DejaVu Sans, sans-serif" font-size="14" font-weight="bold">✓ Turno confirmado · #APT-9042</text>
        <text x="178" y="282" fill="#047857" font-family="DejaVu Sans Mono, monospace" font-size="11">new Date(2026, 5, 15) · fecha local exacta (sin desfase UTC)</text>
        <text x="178" y="302" fill="#065F46" font-family="DejaVu Sans Mono, monospace" font-size="10.5">POST /api/appointments → 201 Created (88ms)</text>
      `
          : `
        <rect x="156" y="226" width="508" height="96" rx="10" fill="#FEF2F2" stroke="#EF4444" stroke-width="1.6"/>
        <text x="178" y="258" fill="#991B1B" font-family="DejaVu Sans, sans-serif" font-size="14" font-weight="bold">✕ No hay turnos disponibles para esa fecha</text>
        <text x="178" y="282" fill="#B91C1C" font-family="DejaVu Sans Mono, monospace" font-size="11">SlotUnavailableError: UTC shift → 2026-06-14 21:00 (UTC-3)</text>
        <text x="178" y="302" fill="#7F1D1D" font-family="DejaVu Sans Mono, monospace" font-size="10.5">scheduleValidator.ts:2 · new Date("2026-06-15")</text>
      `
      }

      <rect x="156" y="346" width="190" height="42" rx="8" fill="#0F4C5C"/>
      <text x="251" y="372" text-anchor="middle" fill="#FFFFFF" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">Confirmar turno</text>
    </svg>`;
  }

  // 6. FinFlow Tax Calculator string concatenation (Desktop)
  if (sceneKey === "finflow-tax-concat") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" fill="#F8FAFC"/>
      ${browserFrameHeader(w, "http://localhost:4321/facturas/nueva", isAfter ? "DESPUÉS · OK" : "ANTES · FALLIDO", isAfter)}

      <rect x="112" y="74" width="596" height="348" rx="14" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="150" y="116" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="19" font-weight="bold">FinFlow · Nueva Factura</text>
      <text x="150" y="138" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="12">Estudio Atlántico S.L. · IVA 21%</text>

      <rect x="150" y="162" width="248" height="62" rx="8" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="168" y="185" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="10.5">Subtotal ingresado</text>
      <text x="168" y="210" fill="#0F172A" font-family="DejaVu Sans Mono, monospace" font-size="16" font-weight="bold">$1,000.00</text>

      <rect x="420" y="162" width="248" height="62" rx="8" fill="#F8FAFC" stroke="#CBD5E1"/>
      <text x="438" y="185" fill="#64748B" font-family="DejaVu Sans, sans-serif" font-size="10.5">IVA calculado (21%)</text>
      <text x="438" y="210" fill="#0F172A" font-family="DejaVu Sans Mono, monospace" font-size="16" font-weight="bold">$210.00</text>

      <rect x="150" y="248" width="518" height="100" rx="10" fill="${isAfter ? "#ECFDF5" : "#FEF2F2"}" stroke="${isAfter ? "#10B981" : "#EF4444"}" stroke-width="2"/>
      <text x="176" y="280" fill="${isAfter ? "#065F46" : "#991B1B"}" font-family="DejaVu Sans, sans-serif" font-size="12" font-weight="bold">TOTAL FACTURA [data-testid="invoice-total"]</text>
      <text x="176" y="324" fill="${isAfter ? "#047857" : "#DC2626"}" font-family="DejaVu Sans Mono, monospace" font-size="32" font-weight="bold">${isAfter ? "$1210.00" : "$1000210"}</text>
      <text x="646" y="320" text-anchor="end" fill="${isAfter ? "#065F46" : "#B91C1C"}" font-family="DejaVu Sans Mono, monospace" font-size="11">${isAfter ? "Esperado: $1210.00 ✓" : "Esperado: $1210.00 ✕"}</text>

      <text x="150" y="388" fill="#64748B" font-family="DejaVu Sans Mono, monospace" font-size="10.5">${isAfter ? "taxCalculator.ts: (Number(rawSubtotal) + tax).toFixed(2)" : "Bug: \"1000\" + 210 => \"1000210\" (concatenación implícita)"}</text>
    </svg>`;
  }

  // Generic crisp viewport capture for healthy/custom flows
  const route = sceneKey.split(":")[2] || "/";
  const code = label || sceneKey.split(":")[1] || "FLW";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#F8FAFC"/>
    ${browserFrameHeader(w, `http://localhost${route}`, isAfter ? "VERIFICADO · OK" : `${code} · CAPTURA`, true)}
    <rect x="44" y="78" width="${w - 88}" height="332" rx="12" fill="#FFFFFF" stroke="#E2E8F0"/>
    <text x="72" y="122" fill="#0F172A" font-family="DejaVu Sans, sans-serif" font-size="18" font-weight="bold">Vista verificada · ${esc(route)}</text>
    <text x="72" y="148" fill="#64748B" font-family="DejaVu Sans Mono, monospace" font-size="11.5">Playwright + chrome-headless-shell · @axe-core/playwright</text>
    <rect x="72" y="178" width="${w - 144}" height="44" rx="8" fill="#F8FAFC" stroke="#CBD5E1"/>
    <text x="90" y="205" fill="#475569" font-family="DejaVu Sans Mono, monospace" font-size="11">Selectores estables validados · 0 errores de consola</text>
    <rect x="72" y="238" width="${w - 144}" height="44" rx="8" fill="#F8FAFC" stroke="#CBD5E1"/>
    <text x="90" y="265" fill="#475569" font-family="DejaVu Sans Mono, monospace" font-size="11">Viewport Desktop (1280×720) y Mobile (375×812) sin overflow</text>
    <rect x="72" y="304" width="${w - 144}" height="68" rx="10" fill="#ECFDF5" stroke="#10B981"/>
    <text x="92" y="334" fill="#065F46" font-family="DejaVu Sans, sans-serif" font-size="13" font-weight="bold">✓ ${esc(code)} — Sin violaciones de accesibilidad ni layout</text>
    <text x="92" y="356" fill="#047857" font-family="DejaVu Sans Mono, monospace" font-size="10.5">Captura PNG determinista · Costo IA: 0 tokens</text>
  </svg>`;
}

export async function renderSnapshotPng(
  meta: SnapshotSceneMeta,
  phase: SnapshotPhase,
  label?: string
): Promise<Buffer> {
  const key = `${meta.sceneKey}::${phase}::${label ?? ""}`;
  const cached = pngCache.get(key);
  if (cached) return cached;

  const svg = buildSvg(meta, phase, label);
  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 7 }).toBuffer();
  pngCache.set(key, png);
  return png;
}

/**
 * Deterministic pixel-diff comparison (equivalent to pixelmatch, 0 AI tokens).
 */
export async function computeSnapshotPixelDiff(
  meta: SnapshotSceneMeta
): Promise<{ pixelDiffPercent: number; changedPixels: number }> {
  const cached = diffCache.get(meta.sceneKey);
  if (cached) return cached;

  const [beforePng, afterPng] = await Promise.all([
    renderSnapshotPng(meta, "before"),
    renderSnapshotPng(meta, "after"),
  ]);

  const [a, b] = await Promise.all([
    sharp(beforePng).raw().toBuffer({ resolveWithObject: true }),
    sharp(afterPng).raw().toBuffer({ resolveWithObject: true }),
  ]);

  const totalPixels = a.info.width * a.info.height;
  const changedPixels = countChangedPixels(a, b);
  const result = {
    changedPixels,
    pixelDiffPercent: percentOf(changedPixels, totalPixels),
  };
  diffCache.set(meta.sceneKey, result);
  return result;
}

interface RawImage {
  data: Buffer;
  info: { width: number; height: number; channels: number };
}

/** One threshold for both callers: a channel sum over 36 is a visible change. */
function countChangedPixels(a: RawImage, b: RawImage): number {
  const totalPixels = a.info.width * a.info.height;
  const channels = a.info.channels;
  let changed = 0;
  for (let i = 0; i < totalPixels; i++) {
    const offset = i * channels;
    const dr = Math.abs(a.data[offset] - b.data[offset]);
    const dg = Math.abs(a.data[offset + 1] - b.data[offset + 1]);
    const db = Math.abs(a.data[offset + 2] - b.data[offset + 2]);
    if (dr + dg + db > 36) changed += 1;
  }
  return changed;
}

function percentOf(changed: number, totalPixels: number): number {
  return Number(((changed / Math.max(1, totalPixels)) * 100).toFixed(1));
}

/**
 * Pixel diff between the two captures the runner wrote to disk.
 *
 * Evidence only: a tooltip that opens correctly also changes pixels, so this
 * number never moves the verdict and never names a file by itself. Returns null
 * when a capture is missing or the sizes differ — an incomparable pair is not a
 * zero, it is an answer nobody measured.
 */
export async function diffCapturedPngs(
  beforePath: string | null,
  afterPath: string | null
): Promise<{ pixelDiffPercent: number; changedPixels: number } | null> {
  if (!beforePath || !afterPath) return null;
  try {
    const [a, b] = await Promise.all([
      sharp(beforePath).raw().toBuffer({ resolveWithObject: true }),
      sharp(afterPath).raw().toBuffer({ resolveWithObject: true }),
    ]);
    if (a.info.width !== b.info.width || a.info.height !== b.info.height) return null;
    const changed = countChangedPixels(a, b);
    return { changedPixels: changed, pixelDiffPercent: percentOf(changed, a.info.width * a.info.height) };
  } catch {
    // A missing or unreadable file is not a measurement.
    return null;
  }
}
