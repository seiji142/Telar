---
titulo: Catálogo en base de vulnerabilidades explicadas en lenguaje humano
estado: implementado
entradas:
  - Hallazgos de seguridad del slice local (`src/lib/security/*`)
  - Base PostgreSQL existente (`security_scans`, `security_findings`, `security_patch_runs`)
  - Pedido humano 2026-12-19: descripción humana de qué hace cada vulnerabilidad y tabla editable para sumar técnicas nuevas
salidas:
  - Tabla `security_knowledge` con claves estables, etiqueta y explicación en lenguaje simple
  - Catálogo inicial versionado y seed idempotente en la base existente
  - Cada hallazgo nuevo/actualizado guarda `knowledgeKey` y `plainDescription` en su evidencia
  - Bloque "En simple" visible en la tarjeta de cada hallazgo de la pestaña Seguridad
  - Tests de cobertura del catálogo y verificación real en entorno de test (`:3300`)
dependencias:
  - src/db/schema.ts (tabla y tipos nuevos)
  - src/db/seed.ts (seed idempotente)
  - src/lib/security/knowledge.ts (nuevo: catálogo, mapeo clave, aplicación de descripciones)
  - src/lib/security/service.ts (carga catálogo desde DB y lo inyecta en drafts)
  - src/components/SecurityView.tsx (bloque "En simple")
  - tests/security-knowledge.test.ts (nuevo)
tablas_impactadas: [security_knowledge]
criterio_aceptacion: En el entorno de test (`http://127.0.0.1:3300`), tras escanear el fixture vulnerable cada hallazgo muestra una explicación humana en "En simple" traída de `security_knowledge`; si se edita esa fila en la base y se re-escanea, el texto mostrado cambia; los hallazgos nuevos pueden agregarse en la tabla con una clave y aparecen en el próximo escaneo sin tocar el código del scanner.
---

# Catálogo en base de vulnerabilidades explicadas en lenguaje humano

## FICHA SDD

| Campo | Valor |
|---|---|
| Modo | SDD (tabla nueva, contrato de lectura de hallazgos, UI) |
| Tabla | `security_knowledge` en la PostgreSQL existente |
| Clave | `key` estable alineada al `rule`/`patternId`/`kind` del hallazgo |
| Fuente | Base de datos como fuente de verdad; semilla versionada para el catálogo inicial |
| Modelo IA | No participa en el escaneo; 0 tokens, determinista, sin enviar código |
| UI | Bloque "En simple" en cada tarjeta de hallazgo, si hay descripción activa |
| Edición | Filas activas desde SQL/seed; CRUD administrativo fuera de este cambio |

## 1. Problema

Los hallazgos actuales explican el problema con jerga técnica (`CSP`, `HttpOnly`,
`innerHTML`, `reflejo sin escape`). Un humano que no es especialista en seguridad
puede ejecutar el escaneo pero no entender qué ataque concreto evita cada
remediación ni por qué importa. Además, el catálogo de amenazas cambia con el
tiempo: si las explicaciones viven dentro de cada regla del código, sumar un
nuevo conocimiento exige recompilar y redeployar.

Se necesita una tabla en la base PostgreSQL ya existente que guarde descripciones
humanas por clave de vulnerabilidad, con una semilla inicial versionada y la
posibilidad de insertar/editar descripciones nuevas sin tocar el scanner.

### Fallas conocidas

Ninguna falla previa del escáner se atribuye a este cambio. Los 12 hallazgos del
fixture vulnerable y el comportamiento de modo URL/carpeta deben quedar intactos;
solo se agrega contenido explicativo y persistencia de ese contenido.

## 2. Alcance

- **Incluye:**
  - Tabla `security_knowledge`: `key` único, `kind`, `label`, `plain_description`,
    `is_active`, timestamps.
  - Semilla inicial en código (`DEFAULT_SECURITY_KNOWLEDGE`) con explicaciones
    humano-simples para todas las reglas/controles del slice (SAST, pasivo, XSS).
  - Seed idempotente (`onConflictDoNothing` por `key`) desde `ensureSeeded()` y
    antes de cargar el catálogo en un escaneo.
  - Al crear/actualizar un hallazgo, resolver la clave desde
    `evidence.rule`/`evidence.patternId`/`kind`, leer la descripción activa de la
    tabla y guardar `knowledgeKey` + `plainDescription` dentro de `evidence`.
  - UI: bloque **"En simple"** en la tarjeta, antes de la solución sugerida.
  - Tests unitarios del catálogo/mapeo y verificación real en `:3300`.
- **Excluye (explícito):**
  - Pedir explicaciones al LLM durante el escaneo (rompe 0 tokens, determinismo y
    privacidad; el catálogo es la fuente de verdad).
  - CRUD/UI de administración del catálogo: se agregan/editan filas por seed o SQL.
  - Traducciones múltiples por idioma; el catálogo inicial queda en español.
  - Re-explicar hallazgos históricos ya persistidos: los nuevos y los `pending`
    re-escaneados toman la tabla; los cerrados conservan su snapshot.

## 3. Módulos / piezas

- `src/db/schema.ts`: define `securityKnowledge` y su tipo; amplía `SecurityEvidence`
  con `knowledgeKey?` y `plainDescription?`.
- `src/lib/security/knowledge.ts` (nuevo): `DEFAULT_SECURITY_KNOWLEDGE`,
  `SECURITY_KNOWLEDGE_VERSION`, `knowledgeKeyForFinding`, `withKnowledge`.
- `src/db/seed.ts`: `ensureSecurityKnowledgeSeeded()` idempotente; llamado desde
  `runSeed()` y desde el servicio antes de escanear.
- `src/lib/security/service.ts`: consulta filas activas y aplica descripciones a
  los drafts antes de persistir el scan (`executeAndPersistScan`, apply/rescan).
- `src/components/SecurityView.tsx`: muestra `evidence.plainDescription` bajo el
  título si existe.
- `tests/security-knowledge.test.ts`: cobertura del catálogo, mapeo y fallback.

## 4. Stack y dependencias

PostgreSQL 18 + Drizzle ORM (misma base, sin dependencias nuevas). La tabla se
crea con `npx drizzle-kit push --force`. El escaneo sigue siendo 0 tokens y sin
red externa salvo los probes locales ya existentes.

## 5. Diseño

- **D1 · Tabla en la base existente, no un JSON en el bundle.** `security_knowledge`
  permite sumar filas nuevas por SQL/seed y editar una explicación sin redeploy;
  el scanner queda desacoplado del texto. *Descartado:* pedirle al LLM una
  explicación por hallazgo (costo, variabilidad, fuga de código) o mantener las
  descripciones solo en constantes de cada regla.
- **D2 · Seed idempotente que no pisa ediciones.** `insert ... onConflictDoNothing`
  por `key`: crea las faltantes y conserva los textos editados en la base. Las
  filas con `is_active = false` no se inyectan. *Descartado:* upsert que
  sobrescriba ediciones humanas en cada arranque.
- **D3 · Clave de conocimiento separada de la clave de dedupe.** El hallazgo ya
  tiene `findingKey` (identidad medida por archivo/línea/parámetro); la clave de
  conocimiento es la regla/control (`stripe-secret-key`, `header:content-security-policy`,
  `cookie:httponly`, `xss-reflected`, etc.). Varias instancias de la misma regla
  comparten explicación. *Descartado:* usar `findingKey` como clave de catálogo
  (multiplicaría filas idénticas por archivo).
- **D4 · Snapshot en la evidencia del hallazgo.** Al persistir el scan se copia
  `plainDescription` y `knowledgeKey` dentro de `evidence`. La UI no necesita un
  endpoint extra y un hallazgo viejo no queda sin texto si luego se desactiva una
  fila; un re-escaneo de un `pending` refresca la evidencia con la descripción
  vigente. *Descartado:* join en cada `GET` (cambiaría el contrato y perdería el
  texto histórico).
- **D5 · UI honesta.** Si no hay `plainDescription`, no se inventa texto y el
  bloque no aparece. Tono humano, 1–3 frases: qué podría pasar y qué se evita.
- **D6 · Sin IA.** El catálogo inicial se escribe y revisa en código; el modelo
  no redacta ni ejecuta nada en este flujo.

## 6. Plan de verificación

- `fx-test`: `tests/security-knowledge.test.ts` verifica que todas las reglas SAST
  y controles pasivos conocidos tienen entrada; que `withKnowledge` asigna
  `knowledgeKey`/`plainDescription` sin mutar claves de dedupe ni evidencia; que
  una clave sin fila queda sin texto; y suite completa + `lint` + `typecheck` +
  `build` + `ci_checks`.
- Verificación funcional en **entorno de test** (`scripts/qa-test.ps1`, `:3300`,
  `app_db_test` en `:5433`): push de esquema, seed en `security_knowledge`, scan
  del proyecto 11 con `plainDescription` en cada hallazgo, edición de una fila en
  DB + re-escaneo para ver el texto nuevo, UI desktop/mobile con bloque "En
  simple", y fixture sano sin hallazgos.
- `my-review` / `my-review-security`: tabla y tipos, seed idempotente, que no se
  filtren secretos en las descripciones, que la UI escape texto (React), que no
  se llame al modelo, y que los endpoints existentes no cambien de contrato.

## 7. Criterio de aceptación

En el entorno de test (`http://127.0.0.1:3300`), tras escanear el fixture
vulnerable, cada hallazgo muestra su explicación humana en **"En simple"** leída
de `security_knowledge`; al editar esa descripción en la base y re-escanear, la
UI muestra el texto nuevo; una fila nueva agregada al catálogo aparece en el
siguiente escaneo sin cambiar el código del scanner.

## 8. Lecciones del fix (DESPUÉS de implementar, obligatorio)

- Fix aplicado **[LOCAL]**: sin fixes posteriores al diseño; el seed sólo inserta
  claves faltantes y nunca pisa ediciones de la tabla, y las descripciones se
  copian a la evidencia del hallazgo para que la UI no dependa de un join extra.
- Qué sección de este spec cambia por el fix: ninguna.
- Test anti-regresión que lo cubre: `tests/security-knowledge.test.ts` (catálogo
  completo, mapeo de claves, inyección de descripción y clave desconocida sin
  texto inventado).

## 9. Log del cambio

- **L1 (humano, 2026-12-19):** pidió descripciones humanas de qué hace cada
  vulnerabilidad para entender qué se quiere evitar, y propuso usar la base
  existente con una tabla para poder agregar vulnerabilidades nuevas con el
  tiempo.
- **L2 (implementación y medición, 2026-12-19):** tabla `security_knowledge`
  creada en `app_db_test` por `qa-test.ps1` con 24 filas activas; `security-knowledge.test.ts`
  4/4 y suite completa en verde; prueba real en `:3300`: 12/12 hallazgos con
  `plainDescription`, edición de `cookie:httponly` en la tabla visible tras
  re-escanear (`created=0, updated=12`), restauración verificada, UI desktop y
  mobile con "En simple" en las 12 tarjetas y sin overflow; estado de seguridad
  de proyectos 11/12/13 limpiado después para que el humano corra el escaneo.
- **L3 (publicación 2026-12-20):** PR #30 mergeado en `main` (`dcf8bd4`) junto
  con la feature de seguridad local; tabla y 24 filas activas en `app_db_test`
  aplicadas por `qa-test.ps1`.
