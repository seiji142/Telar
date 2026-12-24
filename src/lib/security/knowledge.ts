import type { SecurityEvidence, SecurityFindingDraft } from "../../db/schema.ts";

/**
 * Human explanations for security findings. This is the versioned initial
 * seed for the `security_knowledge` table: the database is the source of truth
 * at scan time (rows can be edited/added there), while this catalog lets a
 * fresh database start with useful, reviewed copy and gives tests a baseline.
 */
export const SECURITY_KNOWLEDGE_VERSION = "2026-12-19.1";

export interface SecurityKnowledgeEntry {
  key: string;
  kind: string;
  label: string;
  plainDescription: string;
}

export const DEFAULT_SECURITY_KNOWLEDGE: SecurityKnowledgeEntry[] = [
  {
    key: "aws-access-key",
    kind: "sast-secret",
    label: "Clave de acceso de AWS en el código",
    plainDescription:
      "Una credencial de AWS quedó escrita en el código. Si alguien accede al repositorio o al bundle podría usarla para entrar a servicios y generar gastos o leer datos; hay que sacarla del código, pasarla a una variable de entorno y rotarla.",
  },
  {
    key: "private-key-pem",
    kind: "sast-secret",
    label: "Clave privada PEM en el código",
    plainDescription:
      "Una clave privada de cifrado está guardada en el código. Quien la encuentre podría hacerse pasar por este servicio o descifrar tráfico; hay que retirarla, cargarla desde un secreto seguro y generar una nueva.",
  },
  {
    key: "github-token",
    kind: "sast-secret",
    label: "Token de GitHub en el código",
    plainDescription:
      "Un token con acceso a GitHub quedó expuesto en el código. Otra persona podría usarlo para leer o modificar repositorios y paquetes; conviene revocarlo, guardarlo aparte y rotarlo.",
  },
  {
    key: "stripe-secret-key",
    kind: "sast-secret",
    label: "Clave secreta de Stripe en el código",
    plainDescription:
      "Una clave privada de pagos de Stripe está escrita en el código. Si se filtra, alguien podría crear cargos o consultar información de pagos; hay que leerla de una variable de entorno y rotar la clave expuesta.",
  },
  {
    key: "groq-api-key",
    kind: "sast-secret",
    label: "Clave de API de Groq en el código",
    plainDescription:
      "Una clave de acceso al servicio de IA quedó en el código. Cualquiera que la vea podría consumir la cuota de la cuenta; hay que moverla al entorno y rotarla.",
  },
  {
    key: "openai-anthropic-key",
    kind: "sast-secret",
    label: "Clave de API de un proveedor de IA en el código",
    plainDescription:
      "Una clave privada de un proveedor de modelos de IA quedó expuesta. Si se filtra, otra persona podría usar la cuenta y consumir crédito o datos; hay que pasarla al entorno y rotarla.",
  },
  {
    key: "google-api-key",
    kind: "sast-secret",
    label: "Clave de API de Google en el código",
    plainDescription:
      "Una clave de Google está escrita en el código. Alguien podría usarla para consumir servicios habilitados en la cuenta; conviene restringirla, moverla al entorno y rotarla.",
  },
  {
    key: "generic-secret-assignment",
    kind: "sast-secret",
    label: "Contraseña o secreto escrito en el código",
    plainDescription:
      "Hay una contraseña, token o clave escrita directamente en el código en lugar de leerse del entorno. Si el código se comparte o se filtra, esa credencial queda expuesta; hay que pasarla a una variable de entorno y rotar el valor.",
  },
  {
    key: "eval-usage",
    kind: "sast-pattern",
    label: "Uso de eval()",
    plainDescription:
      "La app ejecuta como código un texto que puede venir de afuera. Si alguien logra controlar ese texto, podría hacer que la app ejecute acciones no previstas; hay que reemplazarlo por lógica explícita.",
  },
  {
    key: "new-function",
    kind: "sast-pattern",
    label: "Uso de new Function()",
    plainDescription:
      "La app arma y ejecuta código dinámicamente. Eso permite que un dato manipulado se convierta en instrucciones para el servidor; conviene usar funciones tipadas o un mapa de acciones conocidas.",
  },
  {
    key: "inner-html-assignment",
    kind: "sast-pattern",
    label: "Asignación directa a innerHTML",
    plainDescription:
      "La página inserta contenido como HTML crudo. Si ese contenido viene de un usuario o de una fuente no confiable, podría inyectar código que se ejecuta en el navegador de quien visita la página; para texto alcanza con textContent.",
  },
  {
    key: "dangerously-set-inner-html",
    kind: "sast-pattern",
    label: "Uso de dangerouslySetInnerHTML",
    plainDescription:
      "Se está inyectando HTML directo en una pantalla de React, salteando su protección automática. Si el contenido no está sanitizado, alguien podría meter código que afecte al visitante; hay que renderizarlo como texto o sanitizarlo con una lista blanca.",
  },
  {
    key: "header:content-security-policy",
    kind: "passive",
    label: "Falta Content-Security-Policy",
    plainDescription:
      "La app no le indica al navegador desde qué lugares puede cargar y ejecutar scripts. Si algún día aparece una inyección, el navegador no tendría ese límite extra; una política de contenido restrictiva reduce el daño posible.",
  },
  {
    key: "header:x-content-type-options",
    kind: "passive",
    label: "Falta X-Content-Type-Options",
    plainDescription:
      "El navegador puede intentar adivinar el tipo de un archivo en vez de respetar el declarado. En casos raros eso permite que un archivo se interprete como código; el header nosniff le dice que no adivine.",
  },
  {
    key: "header:referrer-policy",
    kind: "passive",
    label: "Falta Referrer-Policy",
    plainDescription:
      "Al navegar a otros sitios, el navegador puede compartir la dirección exacta de la página actual. Eso puede filtrar rutas o parámetros internos; una política de referrer evita mandar más de lo necesario.",
  },
  {
    key: "header:x-frame-options",
    kind: "passive",
    label: "Falta protección contra clickjacking",
    plainDescription:
      "Otra página podría mostrar esta app dentro de un marco invisible y engañar al usuario para que haga clic en algo sin darse cuenta. Los headers X-Frame-Options o frame-ancestors bloquean ese uso.",
  },
  {
    key: "header:permissions-policy",
    kind: "passive",
    label: "Falta Permissions-Policy",
    plainDescription:
      "La app no declara qué funciones del navegador (cámara, micrófono, ubicación) pueden usar sus páginas. Restringirlas reduce lo que podría hacer un script ajeno si llegara a ejecutarse.",
  },
  {
    key: "cookie:httponly",
    kind: "passive",
    label: "Cookie sin HttpOnly",
    plainDescription:
      "La cookie de sesión puede ser leída por JavaScript de la página. Si alguien logra inyectar un script, podría quedarse con la sesión del usuario; HttpOnly hace que el navegador no se la entregue a JavaScript.",
  },
  {
    key: "cookie:samesite",
    kind: "passive",
    label: "Cookie sin SameSite",
    plainDescription:
      "El navegador puede enviar esta cookie cuando la página es llamada desde otro sitio. Eso facilita ataques de falsificación de pedidos; SameSite limita cuándo se manda.",
  },
  {
    key: "cookie:samesite-none",
    kind: "passive",
    label: "Cookie SameSite=None sin Secure",
    plainDescription:
      "La cookie está marcada para viajar entre sitios pero sin la protección de conexión segura. Los navegadores pueden rechazarla o enviarla de forma insegura; si hace falta, debe ir con Secure sobre HTTPS o cambiarse a SameSite=Lax.",
  },
  {
    key: "cookie:secure",
    kind: "passive",
    label: "Cookie sin Secure",
    plainDescription:
      "La cookie puede viajar por una conexión sin cifrar. En un entorno real eso permite que alguien en la red la lea; con Secure el navegador solo la manda por HTTPS.",
  },
  {
    key: "cors:wildcard",
    kind: "passive",
    label: "CORS abierto a cualquier origen",
    plainDescription:
      "Cualquier sitio web puede pedir datos a esta app desde el navegador del usuario. Si la respuesta tiene información sensible, conviene permitir solo orígenes conocidos en vez de usar un comodín.",
  },
  {
    key: "mixed-content",
    kind: "passive",
    label: "Contenido mixto en página HTTPS",
    plainDescription:
      "Una página segura (HTTPS) carga recursos por una conexión insegura (HTTP). Eso puede permitir que alguien en la red altere esos recursos o haga que el navegador los bloquee; todo debería servirse por HTTPS o desde el mismo origen.",
  },
  {
    key: "xss-reflected",
    kind: "xss-reflected",
    label: "XSS reflejado",
    plainDescription:
      "Lo que la persona escribe en la URL o en un formulario vuelve a la página sin escapar, y el navegador lo interpreta como código. Si alguien arma un enlace con código malicioso, podría ejecutarlo en el navegador de la víctima y actuar como ella; hay que escapar la salida según el contexto.",
  },
  {
    key: "deps-vulnerability",
    kind: "deps-vulnerability",
    label: "Dependencia con vulnerabilidad conocida",
    plainDescription:
      "Una librería de terceros que usa el proyecto tiene una vulnerabilidad conocida en la versión instalada del lockfile. Alguien podría aprovecharla para afectar la app o sus datos; conviene actualizar el paquete a una versión corregida, regenerar el lockfile y volver a escanear.",
  },
  {
    key: "engine-sast",
    kind: "engine-sast",
    label: "Hallazgo de motor SAST local (Semgrep)",
    plainDescription:
      "Un motor local de análisis de código encontró un patrón riesgoso en un archivo del proyecto. Conviene revisar la regla y el fragmento señalado, corregir la causa en el código y volver a escanear; el motor no modifica archivos por su cuenta.",
  },
  {
    key: "engine-secret",
    kind: "engine-secret",
    label: "Posible secreto detectado por gitleaks",
    plainDescription:
      "Un motor local detectó un posible secreto o credencial escrito en el proyecto. El valor quedó enmascarado y no se guarda completo; hay que rotar esa credencial, moverla a una variable de entorno o gestor de secretos y revisar si quedó en el historial de git.",
  },
  {
    key: "engine-zap",
    kind: "engine-zap",
    label: "Alerta pasiva de ZAP baseline",
    plainDescription:
      "Un motor local de análisis pasivo encontró una configuración o respuesta mejorable en la app que corre en loopback. No se hicieron ataques activos; conviene aplicar la recomendación en el servidor o la configuración y volver a escanear.",
  },
];

const ENTRY_BY_KEY = new Map(DEFAULT_SECURITY_KNOWLEDGE.map((entry) => [entry.key, entry]));

/** Resolves the catalog key from the evidence the scanners already persist. */
export function knowledgeKeyForFinding(
  finding: Pick<SecurityFindingDraft, "kind" | "evidence">
): string {
  const evidence = (finding.evidence ?? {}) as SecurityEvidence;
  const explicit = typeof evidence.knowledgeKey === "string" ? evidence.knowledgeKey.trim() : "";
  if (explicit) return explicit;
  const rule = typeof evidence.rule === "string" ? evidence.rule.trim() : "";
  if (rule) return rule;
  const patternId = typeof evidence.patternId === "string" ? evidence.patternId.trim() : "";
  if (patternId) return patternId;
  return finding.kind;
}

export type KnowledgeMap = ReadonlyMap<string, string> | Record<string, string>;

function lookupDescription(map: KnowledgeMap, key: string): string | null {
  if (map instanceof Map) {
    const value = map.get(key);
    return typeof value === "string" && value.trim() ? value : null;
  }
  const value = (map as Record<string, string>)[key];
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * Returns copies of the findings with the active DB description attached to
 * their evidence. Findings without a catalog row are left untouched (the UI
 * does not invent copy), and findingKey/evidence are never mutated in place.
 */
export function withKnowledge<T extends SecurityFindingDraft>(
  findings: T[],
  knowledge: KnowledgeMap
): T[] {
  return findings.map((finding) => {
    const key = knowledgeKeyForFinding(finding);
    const plainDescription = lookupDescription(knowledge, key);
    if (!plainDescription) return finding;
    return {
      ...finding,
      evidence: {
        ...finding.evidence,
        knowledgeKey: key,
        plainDescription,
      },
    };
  });
}

export function defaultKnowledgeMap(): Map<string, string> {
  return new Map(DEFAULT_SECURITY_KNOWLEDGE.map((entry) => [entry.key, entry.plainDescription]));
}

export function hasDefaultKnowledge(key: string): boolean {
  return ENTRY_BY_KEY.has(key);
}
