import { db } from "@/db";
import {
  auditTasks,
  improvementSuggestions,
  projectFiles,
  projects,
  qaFlows,
  repairRuns,
  securityKnowledge,
  type FlowStep,
  type ProjectFileRecord,
} from "@/db/schema";
import { DEFAULT_SECURITY_KNOWLEDGE } from "@/lib/security/knowledge";
import { buildVisualEvidence } from "@/lib/mapper-engine";
import { DEFAULT_AUDIT_TASKS } from "@/lib/architecture-audit";
import {
  estimateTokens,
  evaluateFlowDeterministically,
  extractStableSelectors,
} from "@/lib/mapper-engine";
import { count, eq } from "drizzle-orm";

interface SeedFileSpec {
  filePath: string;
  language: string;
  route: string;
  content: string;
}

interface SeedFlowSpec {
  code: string;
  name: string;
  category: string;
  route: string;
  involvedFiles: string[];
  businessRule?: string;
  steps: Omit<FlowStep, "status" | "errorMsg">[];
}

interface SeedProjectSpec {
  slug: string;
  name: string;
  rootPath: string;
  baseUrl: string;
  framework: string;
  totalFiles: number;
  totalRepoTokens: number;
  mapDurationMs: number;
  files: SeedFileSpec[];
  flows: SeedFlowSpec[];
}

const SEED_PROJECTS: SeedProjectSpec[] = [
  {
    slug: "tienda-norte-web",
    name: "Tienda Norte Web",
    rootPath: "~/proyectos/tienda-norte-web",
    baseUrl: "http://localhost:3100",
    framework: "Next.js 15 · TypeScript",
    totalFiles: 34,
    totalRepoTokens: 34200,
    mapDurationMs: 2840,
    files: [
      {
        filePath: "src/app/login/page.tsx",
        language: "tsx",
        route: "/login",
        content: `"use client";
import { useState } from "react";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("idle");

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    setStatus(res.ok ? "authenticated" : "error");
  }

  return (
    <form id="login-form" onSubmit={handleLogin} aria-label="Inicio de sesión">
      <input data-testid="login-email" id="login-email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Correo electrónico" />
      <input data-testid="login-password" id="login-password" name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Contraseña" />
      <button id="btn-login-submit" type="submit" aria-label="Iniciar sesión">Entrar</button>
      <span data-testid="auth-status">{status}</span>
    </form>
  );
}`,
      },
      {
        filePath: "src/components/CouponBox.tsx",
        language: "tsx",
        route: "/checkout",
        content: `"use client";
import { useState } from "react";

interface CouponBoxProps {
  onApply: (percent: number) => void;
}

export function CouponBox({ onApply }: CouponBoxProps) {
  const [code, setCode] = useState("");
  const [discountLabel, setDiscountLabel] = useState("");
  const [error, setError] = useState("");

  async function applyCoupon() {
    setError("");
    const res = await fetch("/api/coupons/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code.trim().toUpperCase() }),
    });
    const coupon = await res.json();
    const label = \`-\${coupon.discount.toFixed(2)}% aplicado (\${coupon.code})\`;
    setDiscountLabel(label);
    onApply(coupon.discount);
  }

  return (
    <section id="coupon-section" aria-label="Cupón de descuento">
      <input data-testid="coupon-input" id="coupon-code" name="coupon" type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código promocional" />
      <button data-testid="coupon-apply-btn" type="button" onClick={applyCoupon}>Aplicar cupón</button>
      {discountLabel && <span data-testid="coupon-discount-label">{discountLabel}</span>}
      {error && <span role="alert">{error}</span>}
    </section>
  );
}`,
      },
      {
        filePath: "src/app/checkout/page.tsx",
        language: "tsx",
        route: "/checkout",
        content: `"use client";
import { useState } from "react";
import { CouponBox } from "@/components/CouponBox";

interface CheckoutValues {
  fullName: string;
  address: string;
  shippingZip: string;
}

export default function CheckoutPage() {
  const [form, setForm] = useState<CheckoutValues>({ fullName: "", address: "", shippingZip: "" });
  const [discountPct, setDiscountPct] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);

  function validateCheckout(data: CheckoutValues): string[] {
    const errors: string[] = [];
    if (!data.address.trim()) errors.push("La dirección de envío es obligatoria");
    return errors;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const found = validateCheckout(form);
    if (found.length > 0) {
      setErrors(found);
      return;
    }
    setErrors([]);
    await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, discountPct }),
    });
  }

  const total = (149.9 * (1 - discountPct / 100)).toFixed(2);

  return (
    <form id="checkout-form" onSubmit={handleSubmit}>
      <input id="customer-name" name="fullName" type="text" placeholder="Nombre completo" onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
      <input id="shipping-address" name="address" type="text" placeholder="Dirección de envío" onChange={(e) => setForm({ ...form, address: e.target.value })} />
      <input id="shipping-zip" name="shippingZip" type="text" placeholder="Código postal" onChange={(e) => setForm({ ...form, shippingZip: e.target.value })} />
      <CouponBox onApply={setDiscountPct} />
      <span data-testid="checkout-total">€{total}</span>
      {errors.length > 0 && <div data-testid="checkout-error-alert" role="alert">{errors.join(". ")}</div>}
      <button data-testid="checkout-submit" className="cart-summary-cta" type="submit">Finalizar compra</button>
    </form>
  );
}`,
      },
      {
        filePath: "src/styles/checkout.css",
        language: "css",
        route: "/checkout",
        content: `.checkout-shell {
  display: grid;
  gap: 20px;
  padding: 24px 16px;
  max-width: 960px;
  margin: 0 auto;
}

.cart-summary-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 20px;
}

.cart-summary-cta {
  width: 480px;
  padding: 14px 24px;
  white-space: nowrap;
}`,
      },
      {
        filePath: "src/components/ProductFilter.tsx",
        language: "tsx",
        route: "/catalogo",
        content: `"use client";
import { useState } from "react";

export function ProductFilter() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("todos");

  return (
    <section id="catalog-filters" aria-label="Filtros de catálogo">
      <input data-testid="catalog-search" name="search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar producto" />
      <select data-testid="catalog-category" name="category" value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="todos">Todos</option>
        <option value="audio">Audio</option>
        <option value="accesorios">Accesorios</option>
      </select>
      <span data-testid="catalog-count">12 productos</span>
    </section>
  );
}`,
      },
    ],
    flows: [
      {
        code: "FLW-01",
        name: "Login de cliente (Happy Path)",
        category: "happy_path",
        route: "/login",
        involvedFiles: ["src/app/login/page.tsx"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/login", selectorStrategy: "url", label: "Abrir pantalla de login", value: "http://localhost:3100/login", durationMs: 118 },
          { id: "s2", order: 2, action: "fill", selector: '[data-testid="login-email"]', selectorStrategy: "data-testid", label: "Completar email", value: "qa.cliente@tiendanorte.dev", fieldType: "email", heuristicRule: "heuristica:email-rfc5322", durationMs: 64 },
          { id: "s3", order: 3, action: "fill", selector: '[data-testid="login-password"]', selectorStrategy: "data-testid", label: "Completar contraseña", value: "QaSegura#2026", fieldType: "password", heuristicRule: "heuristica:password-fuerte", durationMs: 58 },
          { id: "s4", order: 4, action: "click", selector: "#btn-login-submit", selectorStrategy: "id", label: "Enviar formulario", value: "", expected: "POST /api/auth/login → 200", durationMs: 142 },
          { id: "s5", order: 5, action: "assert_text", selector: '[data-testid="auth-status"]', selectorStrategy: "data-testid", label: "Verificar estado autenticado", value: "authenticated", expected: "authenticated", durationMs: 41 },
        ],
      },
      {
        code: "FLW-02",
        name: "Checkout con cupón promocional",
        category: "happy_path",
        route: "/checkout",
        involvedFiles: ["src/components/CouponBox.tsx"],
        businessRule: "Los cupones válidos devuelven `percentOff` (0–50) desde /api/coupons/validate y deben mostrar 2 decimales.",
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/checkout", selectorStrategy: "url", label: "Navegar a checkout", value: "http://localhost:3100/checkout", durationMs: 132 },
          { id: "s2", order: 2, action: "fill", selector: '[data-testid="coupon-input"]', selectorStrategy: "data-testid", label: "Ingresar cupón activo", value: "VERANO20", fieldType: "text", heuristicRule: "heuristica:cupon-activo", durationMs: 74 },
          { id: "s3", order: 3, action: "click", selector: '[data-testid="coupon-apply-btn"]', selectorStrategy: "data-testid", label: "Aplicar cupón", value: "", expected: "Sin excepciones JS en consola", durationMs: 288 },
          { id: "s4", order: 4, action: "assert_text", selector: '[data-testid="coupon-discount-label"]', selectorStrategy: "data-testid", label: "Confirmar descuento visible", value: "-20.00%", expected: "-20.00% aplicado (VERANO20)", durationMs: 190 },
        ],
      },
      {
        code: "FLW-03",
        name: "Validación de código postal vacío",
        category: "validation",
        route: "/checkout",
        involvedFiles: ["src/app/checkout/page.tsx"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/checkout", selectorStrategy: "url", label: "Abrir formulario checkout", value: "http://localhost:3100/checkout", durationMs: 120 },
          { id: "s2", order: 2, action: "fill", selector: "#customer-name", selectorStrategy: "id", label: "Completar nombre", value: "Lucía Fernández", fieldType: "text", heuristicRule: "heuristica:nombre-persona", durationMs: 55 },
          { id: "s3", order: 3, action: "fill", selector: "#shipping-address", selectorStrategy: "id", label: "Completar dirección", value: "Calle Gran Vía 42, Madrid", fieldType: "text", heuristicRule: "heuristica:direccion-postal", durationMs: 68 },
          { id: "s4", order: 4, action: "fill", selector: "#shipping-zip", selectorStrategy: "id", label: "Dejar código postal vacío", value: "", fieldType: "text", heuristicRule: "heuristica:negativa-vacio", durationMs: 32 },
          { id: "s5", order: 5, action: "click", selector: '[data-testid="checkout-submit"]', selectorStrategy: "data-testid", label: "Intentar enviar pedido", value: "", expected: "Alerta [role='alert'] sin POST 422", durationMs: 535 },
        ],
      },
      {
        code: "FLW-04",
        name: "Auditoría visual checkout móvil (375px)",
        category: "visual",
        route: "/checkout",
        involvedFiles: ["src/styles/checkout.css"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/checkout", selectorStrategy: "url", label: "Cargar en viewport 375×812", value: "http://localhost:3100/checkout", durationMs: 195 },
          { id: "s2", order: 2, action: "assert_visual", selector: ".cart-summary-cta", selectorStrategy: "css", label: "Medir overflow horizontal DOM", value: "scrollWidth <= 375", expected: "0px de desbordamiento", durationMs: 725 },
        ],
      },
      {
        code: "FLW-05",
        name: "Filtrado y búsqueda de catálogo",
        category: "navigation",
        route: "/catalogo",
        involvedFiles: ["src/components/ProductFilter.tsx"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/catalogo", selectorStrategy: "url", label: "Abrir catálogo", value: "http://localhost:3100/catalogo", durationMs: 105 },
          { id: "s2", order: 2, action: "fill", selector: '[data-testid="catalog-search"]', selectorStrategy: "data-testid", label: "Buscar término", value: "Auriculares", fieldType: "search", heuristicRule: "heuristica:busqueda-catalogo", durationMs: 62 },
          { id: "s3", order: 3, action: "select", selector: '[data-testid="catalog-category"]', selectorStrategy: "data-testid", label: "Filtrar categoría Audio", value: "audio", durationMs: 49 },
          { id: "s4", order: 4, action: "assert_text", selector: '[data-testid="catalog-count"]', selectorStrategy: "data-testid", label: "Verificar contador actualizado", value: "productos", expected: "DOM actualizado sin errores", durationMs: 38 },
        ],
      },
    ],
  },
  {
    slug: "clinica-pulse-portal",
    name: "Clínica Pulse Portal",
    rootPath: "~/proyectos/clinica-pulse-portal",
    baseUrl: "http://localhost:5173",
    framework: "React 19 · Vite",
    totalFiles: 22,
    totalRepoTokens: 24800,
    mapDurationMs: 1960,
    files: [
      {
        filePath: "src/utils/scheduleValidator.ts",
        language: "ts",
        route: "/turnos",
        content: `export function isBookableDate(dateStr: string, now: Date = new Date()): boolean {
  const selected = new Date(dateStr);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return selected.getTime() >= startOfToday.getTime();
}

export function formatSlotCode(dateStr: string, hour: string): string {
  return \`\${dateStr}@\${hour}\`;
}`,
      },
      {
        filePath: "src/pages/BookingForm.tsx",
        language: "tsx",
        route: "/turnos",
        content: `import { useState } from "react";
import { isBookableDate } from "../utils/scheduleValidator";

export function BookingForm() {
  const [date, setDate] = useState("2026-06-15");
  const [patient, setPatient] = useState("");
  const [message, setMessage] = useState("");

  async function submitBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!isBookableDate(date)) {
      setMessage("No hay turnos disponibles para esa fecha");
      return;
    }
    const res = await fetch("/api/appointments", { method: "POST", body: JSON.stringify({ date, patient }) });
    setMessage(res.ok ? "Turno confirmado" : "Error al reservar");
  }

  return (
    <form id="booking-form" onSubmit={submitBooking}>
      <input data-testid="patient-name" name="patient" type="text" value={patient} onChange={(e) => setPatient(e.target.value)} placeholder="Nombre del paciente" />
      <input data-testid="booking-date" name="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      <button id="btn-confirm-slot" type="submit">Confirmar turno</button>
      <span data-testid="booking-status">{message}</span>
    </form>
  );
}`,
      },
      {
        filePath: "src/styles/calendar.css",
        language: "css",
        route: "/turnos",
        content: `.slot-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.slot-pill {
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 14px;
}

.slot-pill.selected {
  color: #94a3b8;
  background-color: #e2e8f0;
  border-color: #cbd5e1;
}`,
      },
      {
        filePath: "src/pages/PatientSearch.tsx",
        language: "tsx",
        route: "/pacientes",
        content: `export function PatientSearch() {
  return (
    <section id="patient-search-panel">
      <input data-testid="patient-dni" name="dni" type="text" placeholder="Buscar por DNI" />
      <button data-testid="patient-search-btn" type="button">Buscar</button>
      <div data-testid="patient-results" role="region" aria-label="Resultados de pacientes" />
    </section>
  );
}`,
      },
    ],
    flows: [
      {
        code: "FLW-01",
        name: "Reserva de turno médico del día",
        category: "happy_path",
        route: "/turnos",
        involvedFiles: ["src/utils/scheduleValidator.ts", "src/pages/BookingForm.tsx"],
        businessRule: "Siempre interpretar fechas YYYY-MM-DD en zona horaria local de la clínica, nunca UTC puro.",
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/turnos", selectorStrategy: "url", label: "Abrir agenda de turnos", value: "http://localhost:5173/turnos", durationMs: 112 },
          { id: "s2", order: 2, action: "fill", selector: '[data-testid="patient-name"]', selectorStrategy: "data-testid", label: "Ingresar paciente", value: "Lucía Fernández", fieldType: "text", heuristicRule: "heuristica:nombre-persona", durationMs: 65 },
          { id: "s3", order: 3, action: "fill", selector: '[data-testid="booking-date"]', selectorStrategy: "data-testid", label: "Seleccionar fecha local", value: "2026-06-15", fieldType: "date", heuristicRule: "heuristica:fecha-habil-futura", durationMs: 70 },
          { id: "s4", order: 4, action: "click", selector: "#btn-confirm-slot", selectorStrategy: "id", label: "Confirmar turno", value: "", expected: "HTTP 201 · Turno confirmado", durationMs: 343 },
        ],
      },
      {
        code: "FLW-02",
        name: "Búsqueda de paciente por DNI",
        category: "happy_path",
        route: "/pacientes",
        involvedFiles: ["src/pages/PatientSearch.tsx"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/pacientes", selectorStrategy: "url", label: "Abrir directorio", value: "http://localhost:5173/pacientes", durationMs: 95 },
          { id: "s2", order: 2, action: "fill", selector: '[data-testid="patient-dni"]', selectorStrategy: "data-testid", label: "Introducir DNI", value: "48291034K", fieldType: "text", heuristicRule: "heuristica:documento-id", durationMs: 52 },
          { id: "s3", order: 3, action: "click", selector: '[data-testid="patient-search-btn"]', selectorStrategy: "data-testid", label: "Ejecutar búsqueda", value: "", expected: "Lista de resultados visible", durationMs: 128 },
        ],
      },
      {
        code: "FLW-03",
        name: "Contraste WCAG en selector de horario",
        category: "visual",
        route: "/turnos",
        involvedFiles: ["src/styles/calendar.css"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/turnos", selectorStrategy: "url", label: "Cargar vista de horarios", value: "http://localhost:5173/turnos", durationMs: 110 },
          { id: "s2", order: 2, action: "assert_visual", selector: ".slot-pill.selected", selectorStrategy: "css", label: "Validar contraste WCAG AA", value: "ratio >= 4.5", expected: "Ratio ≥ 4.5:1", durationMs: 420 },
        ],
      },
    ],
  },
  {
    slug: "finflow-billing",
    name: "FinFlow Facturación",
    rootPath: "~/proyectos/finflow-billing",
    baseUrl: "http://localhost:4321",
    framework: "Next.js · TypeScript",
    totalFiles: 41,
    totalRepoTokens: 46500,
    mapDurationMs: 2210,
    files: [
      {
        filePath: "src/lib/taxCalculator.ts",
        language: "ts",
        route: "/facturas/nueva",
        content: `export function calculateTotalWithTax(rawSubtotal: string | number, taxRate = 0.21): string {
  const tax = Number(rawSubtotal) * taxRate;
  return rawSubtotal + tax;
}

export function formatCurrency(amount: string | number): string {
  return \`$\${amount}\`;
}`,
      },
      {
        filePath: "src/components/InvoiceForm.tsx",
        language: "tsx",
        route: "/facturas/nueva",
        content: `import { useState } from "react";
import { calculateTotalWithTax, formatCurrency } from "../lib/taxCalculator";

export function InvoiceForm() {
  const [client, setClient] = useState("");
  const [subtotal, setSubtotal] = useState("1000");
  const total = calculateTotalWithTax(subtotal, 0.21);

  return (
    <form id="invoice-form" aria-label="Nueva factura">
      <input data-testid="invoice-client" name="client" type="text" value={client} onChange={(e) => setClient(e.target.value)} placeholder="Razón social" />
      <input data-testid="invoice-subtotal" name="subtotal" type="number" value={subtotal} onChange={(e) => setSubtotal(e.target.value)} placeholder="Subtotal" />
      <span data-testid="invoice-total">{formatCurrency(total)}</span>
      <button id="btn-issue-invoice" type="submit">Emitir factura</button>
    </form>
  );
}`,
      },
      {
        filePath: "src/components/ExportCsvButton.tsx",
        language: "tsx",
        route: "/facturas",
        content: `export function ExportCsvButton() {
  return (
    <button data-testid="export-csv-btn" type="button" aria-label="Exportar facturas a CSV">
      Exportar CSV
    </button>
  );
}`,
      },
    ],
    flows: [
      {
        code: "FLW-01",
        name: "Cálculo automático de IVA (21%)",
        category: "happy_path",
        route: "/facturas/nueva",
        involvedFiles: ["src/lib/taxCalculator.ts"],
        businessRule: "Sumar siempre como float y redondear exactamente a 2 decimales con `.toFixed(2)`.",
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/facturas/nueva", selectorStrategy: "url", label: "Abrir emisor de facturas", value: "http://localhost:4321/facturas/nueva", durationMs: 92 },
          { id: "s2", order: 2, action: "fill", selector: '[data-testid="invoice-subtotal"]', selectorStrategy: "data-testid", label: "Ingresar subtotal", value: "1000", fieldType: "number", heuristicRule: "heuristica:monto-monetario", durationMs: 58 },
          { id: "s3", order: 3, action: "assert_text", selector: '[data-testid="invoice-total"]', selectorStrategy: "data-testid", label: "Verificar total con IVA 21%", value: "$1210.00", expected: "$1210.00", durationMs: 320 },
        ],
      },
      {
        code: "FLW-02",
        name: "Emisión de factura estándar",
        category: "happy_path",
        route: "/facturas/nueva",
        involvedFiles: ["src/components/InvoiceForm.tsx"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/facturas/nueva", selectorStrategy: "url", label: "Navegar a nueva factura", value: "http://localhost:4321/facturas/nueva", durationMs: 88 },
          { id: "s2", order: 2, action: "fill", selector: '[data-testid="invoice-client"]', selectorStrategy: "data-testid", label: "Completar razón social", value: "Estudio Atlántico S.L.", fieldType: "text", heuristicRule: "heuristica:nombre-persona", durationMs: 52 },
          { id: "s3", order: 3, action: "click", selector: "#btn-issue-invoice", selectorStrategy: "id", label: "Emitir factura", value: "", expected: "HTTP 201 · Factura guardada", durationMs: 145 },
        ],
      },
      {
        code: "FLW-03",
        name: "Exportación CSV de reportes",
        category: "navigation",
        route: "/facturas",
        involvedFiles: ["src/components/ExportCsvButton.tsx"],
        steps: [
          { id: "s1", order: 1, action: "goto", selector: "/facturas", selectorStrategy: "url", label: "Abrir listado de facturas", value: "http://localhost:4321/facturas", durationMs: 84 },
          { id: "s2", order: 2, action: "click", selector: '[data-testid="export-csv-btn"]', selectorStrategy: "data-testid", label: "Descargar reporte CSV", value: "", expected: "Descarga MIME text/csv válida", durationMs: 112 },
        ],
      },
    ],
  },
];

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed().catch((err) => {
    seedPromise = null;
    throw err;
  });
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const [{ value: existingProjects }] = await db.select({ value: count() }).from(projects);

  if (existingProjects === 0) {
    for (const spec of SEED_PROJECTS) {
      const [insertedProject] = await db
        .insert(projects)
        .values({
          slug: spec.slug,
          name: spec.name,
          rootPath: spec.rootPath,
          baseUrl: spec.baseUrl,
          framework: spec.framework,
          browserEngine: "chrome-headless-shell 134 · Playwright + @axe-core",
          totalFiles: spec.totalFiles,
          totalRepoTokens: spec.totalRepoTokens,
          mapDurationMs: spec.mapDurationMs,
          mapperTokensUsed: 0,
          status: "needs_repair",
        })
        .returning();

      const insertedFiles: ProjectFileRecord[] = [];
      for (const f of spec.files) {
        const selectors = extractStableSelectors(f.content, f.route);
        const [rec] = await db
          .insert(projectFiles)
          .values({
            projectId: insertedProject.id,
            filePath: f.filePath,
            language: f.language,
            route: f.route,
            content: f.content,
            originalContent: f.content,
            lineCount: f.content.split("\n").length,
            estimatedTokens: estimateTokens(f.content),
            extractedSelectors: selectors,
            isPatched: false,
          })
          .returning();
        insertedFiles.push(rec);
      }

      let hasFailures = false;
      for (const fl of spec.flows) {
        const stubFlow = {
          id: 0,
          projectId: insertedProject.id,
          code: fl.code,
          name: fl.name,
          category: fl.category,
          route: fl.route,
          status: "OK",
          humanEdited: Boolean(fl.businessRule),
          businessRule: fl.businessRule ?? "",
          durationMs: 400,
          steps: fl.steps.map((s) => ({ ...s, status: "OK" as const })),
          diagnostics: {
            summary: "",
            errorType: "none" as const,
            consoleErrors: [],
            networkEvents: [],
            domMutations: [],
            visualIssue: null,
          },
          involvedFiles: fl.involvedFiles,
          estimatedRepairTokens: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        };

        const evalRes = evaluateFlowDeterministically(stubFlow, insertedFiles);
        if (evalRes.status !== "OK") hasFailures = true;

        const [insertedFlow] = await db
          .insert(qaFlows)
          .values({
            projectId: insertedProject.id,
            code: fl.code,
            name: fl.name,
            category: fl.category,
            route: fl.route,
            status: evalRes.status,
            humanEdited: Boolean(fl.businessRule),
            businessRule: fl.businessRule ?? "",
            durationMs: evalRes.durationMs,
            steps: evalRes.steps,
            diagnostics: evalRes.diagnostics,
            involvedFiles: fl.involvedFiles,
            estimatedRepairTokens: evalRes.estimatedRepairTokens,
          })
          .returning();

        // Patch real flow.id into visualEvidence PNG path
        const patchedEvidence = buildVisualEvidence({
          flowId: insertedFlow.id,
          flowCode: fl.code,
          route: fl.route,
          category: fl.category,
          involvedFiles: fl.involvedFiles,
          resolved: evalRes.status === "OK",
          wasPreviouslyBroken: spec.slug === "finflow-billing" && fl.code === "FLW-03",
        });
        await db
          .update(qaFlows)
          .set({
            diagnostics: {
              ...evalRes.diagnostics,
              visualEvidence: patchedEvidence,
            },
          })
          .where(eq(qaFlows.id, insertedFlow.id));

        // Add one representative verified historical run on FinFlow FLW-03 for immediate comparison metric
        if (spec.slug === "finflow-billing" && fl.code === "FLW-03") {
          const promptTokens = 640;
          const completionTokens = 178;
          const totalTokens = promptTokens + completionTokens;
          const saved = spec.totalRepoTokens - totalTokens;
          await db.insert(repairRuns).values({
            projectId: insertedProject.id,
            flowId: insertedFlow.id,
            flowCode: fl.code,
            flowName: fl.name,
            provider: "groq-simulador-local",
            model: "llama-3.1-8b-instant",
            status: "verified",
            promptTokens,
            completionTokens,
            totalTokens,
            baselineRepoTokens: spec.totalRepoTokens,
            tokensSaved: saved,
            savingsPercent: Number(((saved / spec.totalRepoTokens) * 100).toFixed(1)),
            durationMs: 620,
            summary: "Añadido atributo accesible aria-label y type='button' para evitar submit accidental en ExportCsvButton.tsx.",
            toolCalls: [
              {
                step: 1,
                tool: "read_file",
                args: { file_path: "src/components/ExportCsvButton.tsx", start_line: 1, end_line: 7 },
                resultSummary: "Leídas 7 líneas (58 tokens) sin cargar los otros 40 archivos del repo",
                durationMs: 14,
                tokens: 58,
              },
              {
                step: 2,
                tool: "apply_surgical_patch",
                args: { file_path: "src/components/ExportCsvButton.tsx", lines_added: 1, lines_removed: 1 },
                resultSummary: "Agregado type='button' y aria-label estable",
                durationMs: 19,
                tokens: 178,
              },
              {
                step: 3,
                tool: "run_deterministic_mapper",
                args: { flow_code: "FLW-03", headless: "chrome-headless-shell" },
                resultSummary: "Verificación determinista (0 tokens IA): ADVERTENCIA → OK en 196ms",
                durationMs: 196,
                tokens: 0,
              },
            ],
            patches: [
              {
                filePath: "src/components/ExportCsvButton.tsx",
                searchBlock: `<button data-testid="export-csv-btn">`,
                replaceBlock: `<button data-testid="export-csv-btn" type="button" aria-label="Exportar facturas a CSV">`,
                beforeContent: `export function ExportCsvButton() {\n  return (\n    <button data-testid="export-csv-btn">\n      Exportar CSV\n    </button>\n  );\n}`,
                afterContent: `export function ExportCsvButton() {\n  return (\n    <button data-testid="export-csv-btn" type="button" aria-label="Exportar facturas a CSV">\n      Exportar CSV\n    </button>\n  );\n}`,
                linesAdded: 1,
                linesRemoved: 1,
                explanation: "Previene envío accidental del formulario y aporta etiqueta semántica estable.",
              },
            ],
            verifiedBefore: "ADVERTENCIA",
            verifiedAfter: "OK",
            beforeSnapshotUrl: `/api/snapshots/${insertedFlow.id}/before.png`,
            afterSnapshotUrl: `/api/snapshots/${insertedFlow.id}/after.png`,
            pixelDiffPercent: 6.4,
          });
        }
      }

      if (spec.slug === "tienda-norte-web") {
        await db.insert(improvementSuggestions).values([
          {
            projectId: insertedProject.id,
            code: "IMP-01",
            category: "ui_ux",
            title: "Asociar <label> explícito y aria-live='polite' en el campo de cupón",
            rationale:
              "@axe-core/playwright (`label`, `aria-live-region`) detectó que el input solo usa placeholder. Añadir `<label htmlFor>` y `autoComplete='off'` mejora lectores de pantalla y toque móvil.",
            impact: "alto",
            effort: "rápido",
            viewport: "both",
            filePath: "src/components/CouponBox.tsx",
            route: "/checkout",
            sourceSignal: "@axe-core/playwright · label",
            beforeSnippet: `<input data-testid="coupon-input" id="coupon-code" name="coupon" type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código promocional" />`,
            afterSnippet: `<label htmlFor="coupon-code" className="sr-only">Código promocional</label>\n      <input data-testid="coupon-input" id="coupon-code" name="coupon" type="text" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código promocional" />`,
            status: "pending",
            provider: "groq-advisor-local",
            model: "llama-3.3-70b-versatile",
            tokensUsed: 412,
          },
          {
            projectId: insertedProject.id,
            code: "IMP-02",
            category: "code",
            title: "Evitar doble envío y añadir estado isLoading en applyCoupon()",
            rationale:
              "En conexiones móviles lentas (3G/4G), tocar dos veces 'Aplicar cupón' lanza peticiones duplicadas. Controlar `isLoading` previene race conditions y permite exponer `aria-busy`.",
            impact: "alto",
            effort: "rápido",
            viewport: "mobile",
            filePath: "src/components/CouponBox.tsx",
            route: "/checkout",
            sourceSignal: "Groq Advisor · Resiliencia JS",
            beforeSnippet: `  const [error, setError] = useState("");`,
            afterSnippet: `  const [error, setError] = useState("");\n  const [isLoading, setIsLoading] = useState(false);`,
            status: "pending",
            provider: "groq-advisor-local",
            model: "llama-3.3-70b-versatile",
            tokensUsed: 386,
          },
        ]);
      }

      await db
        .update(projects)
        .set({ status: hasFailures ? "needs_repair" : "healthy" })
        .where(eq(projects.id, insertedProject.id));
    }
  }

  const [{ value: existingTasks }] = await db.select({ value: count() }).from(auditTasks);
  if (existingTasks === 0) {
    await db.insert(auditTasks).values(
      DEFAULT_AUDIT_TASKS.map((t) => ({
        phase: t.phase,
        phaseTitle: t.phaseTitle,
        layer: t.layer,
        title: t.title,
        description: t.description,
        modulePath: t.modulePath,
        priority: t.priority,
        effort: t.effort,
        completed: t.completed,
        notes: t.notes,
      }))
    );
  }

  await ensureSecurityKnowledgeSeeded();
}

/**
 * Seeds only the missing catalog entries. Existing rows are never overwritten:
 * the table is the source of truth so descriptions can be edited or added
 * without redeploying the scanner.
 */
export async function ensureSecurityKnowledgeSeeded(): Promise<void> {
  const existing = await db
    .select({ key: securityKnowledge.key })
    .from(securityKnowledge);
  const existingKeys = new Set(existing.map((row) => row.key));
  const missing = DEFAULT_SECURITY_KNOWLEDGE.filter((entry) => !existingKeys.has(entry.key));
  if (missing.length === 0) return;
  await db
    .insert(securityKnowledge)
    .values(
      missing.map((entry) => ({
        key: entry.key,
        kind: entry.kind,
        label: entry.label,
        plainDescription: entry.plainDescription,
      }))
    )
    .onConflictDoNothing({ target: securityKnowledge.key });
}
