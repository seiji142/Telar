# Security QA local: primer slice (SAST + headers/cookies + XSS reflejado + proponer parche)

Objetivo: agregar a Telar una pestaña **Seguridad** para proyectos locales (`mode = "folder"`) que audite la app en loopback, muestre hallazgos con evidencia y recomendación, y permita **proponer y aplicar un parche** verificado en worktree. Es la evolución del modo URL pasivo hacia pruebas activas **solo sobre proyectos locales propios**; nunca sobre URLs externas.

Rama: `develop`. Estado: **implementado y mergeado en `main` por PR #30 (`dcf8bd4`)** (decisión del humano 2026-12-20). Entrega: **SDD** (toca datos/esquema, contratos de API, seguridad y `scripts`/pipeline de reparación; requiere spec + FICHA antes de codear). Runner: `npm run test`.

Mockup de referencia: `storage/qa-screens/security-mockup.png` (HTML en `storage/qa-screens/security-mockup.html`, ignorado por git). El mockup muestra la pestaña **Seguridad**, alcance por módulos, guardrails activos, hallazgos con severidad/confianza/evidencia y acción **Proponer parche**.

## Decisiones

- **D1 (confirmada por el humano, 2026-12-19):** solo proyectos con `mode = "folder"`. Un proyecto URL nunca muestra la pestaña Seguridad y los endpoints de seguridad responden 400 si se llaman sobre un proyecto URL. La auditoría activa no existe para URLs externas. Textual: "lo que si se puede hacer localmente (proyectos locales) es algo de esto".
- **D2 (propuesta):** el objetivo del escaneo debe ser **loopback** (`127.0.0.1`, `localhost`, `::1`). Cualquier otro host, redirect o subrecurso no-loopback se bloquea antes de navegar; no hay callbacks externos ni exfiltración. El humano confirma autorización explícitamente antes de escanear (`authorized: true` en el request + checkbox en UI).
- **D3 (confirmada para este slice):** módulos incluidos en el primer slice:
  1. **SAST**: secretos hardcodeados y patrones inseguros de alta señal, con archivo:línea y valores enmascarados.
  2. **Pasivo**: headers de seguridad, cookies (`HttpOnly`/`Secure`/`SameSite`), CORS básico y mixed content sobre la app local.
  3. **DAST acotado**: primer probe de **XSS reflejado** en parámetros GET y formularios `method="get"` de rutas mapeadas, con marcador benigno (sin `<script>` ni ejecución de JS).
  4. **Proponer parche** para hallazgos con archivo:línea resuelto, reutilizando el sandbox worktree + `tsc` y la verificación posterior.
  - **Fuera de este slice:** SQLi, command injection, fuerza bruta/diccionarios, escaneo de puertos, bypass de autenticación, XSS almacenado/DOM, formularios POST, auditoría de dependencias (`npm audit`/OSV) y TLS/HSTS. Quedan para fases siguientes.
- **D4 (propuesta):** el probe XSS reflejado:
  - construye un marcador único y benigno (elemento custom tipo `<qa-xss-probe-…>` o ruptura de atributo, **sin** `<script>`, eventos, `javascript:` ni URLs externas);
  - solo prueba formularios GET y parámetros de query de rutas mapeadas; nunca envía POST;
  - bloquea requests no-loopback en el contexto de Playwright;
  - confianza **alta** si el marcador se materializa como elemento/DOM inyectado; **media** si hay reflexión sin escape en HTML/atributo pero no rompe el DOM; evidencia guarda request, status, fragmento de respuesta/DOM, captura y archivo:línea best-effort;
  - nunca sigue redirects fuera de loopback; límite de requests y tiempo.
- **D5 (confirmada por el humano, 2026-12-19):** **Proponer parche** entra en el primer slice junto con el probe XSS reflejado.
  - **Proponer** corre en el worktree aislado, compila con el `tsc` del proyecto auditado y devuelve diff + gates; **no escribe en la carpeta real**.
  - La UI muestra el diff propuesto y recién **Aplicar parche** (confirmación humana) promueve a la carpeta real si el gate pasa; después re-escanea el hallazgo (y verifica que no aparezcan hallazgos críticos/altos nuevos). Si falla, revierte y lo reporta.
  - El parche queda en historial con rollback, tokens y estado (`proposed|applied|failed|reverted`).
  - Los valores de secretos nunca viajan al proveedor de IA ni se muestran completos: se enmascaran en evidencia, prompts y UI. Para secretos, el parche mueve a variable de entorno y recuerda rotar la clave; no intenta rotarla.
  - Si un hallazgo no tiene archivo:línea resoluble, **Proponer parche** queda deshabilitado con motivo.
- **D6 (propuesta):** la UI sigue el mockup: pestaña **Seguridad** solo para carpeta, banner de autorización/guardrails, scope con módulos incluidos y los excluidos visibles/deshabilitados, filtros por severidad, tarjetas con severidad/confianza/tipo/archivo:línea/evidencia/solución, `Descartar` y `Proponer parche`; estado vacío honesto si no hay hallazgos o si el escaneo no corrió.
- **D7 (propuesta):** persistencia en tablas nuevas (detalle final en el spec SDD): `security_scans`, `security_findings` y `security_patch_runs`. Los hallazgos tienen clave de deduplicación por hallazgo medido (reutiliza el criterio de `improvement-dedupe`/D5 previo) para que re-escanear no duplique filas; descartados no resucitan.

## Por qué (contexto)

- El modo URL ya resolvió diagnóstico pasivo, multi-origen, probes sin click y dedupe de recomendaciones, pero no puede hacer pruebas activas contra sitios de terceros por riesgo legal/SSRF/abuso.
- En un proyecto local el humano es dueño del código y del entorno: se pueden correr probes activos acotados, correlacionar con `archivo:línea` y probar parches con el worktree + `tsc` existentes.
- Hay demanda real en QA/Secure QA/AppSec para detectar fallos básicos (secretos, headers/cookies, XSS reflejado) y proponer remediación verificada; la diferenciación de Telar es evidencia + parche probado, no un scanner ofensivo genérico.

## Guardrails (no negociables)

1. **Solo `mode = "folder"`**; endpoints de seguridad devuelven 400 para `mode = "url"`.
2. **Solo loopback**; validar host resuelto y tras redirects; bloquear `169.254.169.254`, rangos privados, `file:`, `data:` y cualquier host externo. El contexto de Playwright debe abortar requests fuera de loopback.
3. **Autorización explícita** por escaneo (checkbox + `authorized: true`); sin eso 400.
4. **Payloads versionados y benignos** en código (`src/lib/security/payloads.ts` o equivalente); el LLM nunca genera ni ejecuta payloads. Nada de `<script>`, `onerror`, callbacks, shells, `DROP`/`DELETE`, exfiltración ni fuerza bruta.
5. **Límites**: máximo de requests y tiempo por escaneo (referencia mockup: 120 requests / 15 s, ajustar en spec), timeout por request, stop si sube la tasa de 5xx, lock por proyecto para no pisar map/repair.
6. **Secretos**: enmascarar en UI/evidencia/prompt; no guardar el valor completo; `Proponer parche` no envía secretos al proveedor.
7. **Nunca escribir en la carpeta real sin Aplicar explícito**; todo parche pasa por worktree + `tsc` + verificación posterior; rollback disponible.
8. **Evidencia** por hallazgo: request/response relevante, fragmento DOM, captura si aporta, archivo:línea best-effort y fecha/duración del escaneo.

## Arquitectura propuesta

- **Motor de seguridad** (`src/lib/security/`):
  - `scope.ts`: validación loopback/URLs/redirects y autorización.
  - `scan-sast.ts`: secretos + patrones inseguros sobre archivos indexados (sin `.env`/`node_modules`), valores enmascarados.
  - `scan-passive.ts`: headers/cookies/CORS/mixed content sobre la respuesta local.
  - `scan-xss.ts`: probe XSS reflejado con Playwright, corpus benigno, evidencia y confianza.
  - `scan.ts`: orquesta módulos, límites, lock, dedupe de claves, persistencia y resumen.
- **Persistencia** (Drizzle + `drizzle-kit push --force`; spec SDD define columnas exactas):
  - `security_scans`: `project_id`, `status`, `modules`, `requests_used`, `duration_ms`, `summary` JSON, timestamps.
  - `security_findings`: `project_id`, `code` (`SEC-01`), `kind`, `severity` (`critico|alto|medio|bajo`), `confidence` (`alta|media|baja`), `title`, `rationale`, `remediation`, `file_path`, `line`, `route`, `finding_key`, `evidence` JSON, `status` (`pending|dismissed|resolved|patched`), timestamps.
  - `security_patch_runs`: `finding_id`, `project_id`, `status` (`proposed|applied|failed|reverted`), `provider`, `model`, `gate`, `patches`/`diff` JSON, `tokens`, `summary`, timestamps.
- **APIs** (nombres tentativos; cerrar contrato en spec):
  - `GET /api/projects/[id]/security` → último scan + hallazgos + patch runs.
  - `POST /api/projects/[id]/security/scan` `{ modules, authorized: true }` → corre módulos permitidos, persiste y devuelve hallazgos/scan.
  - `PATCH /api/security/findings/[id]` `{ action: "dismiss" | "restore" }`.
  - `POST /api/security/findings/[id]/propose-patch` → worktree + prompt con evidencia enmascarada + gates; devuelve patch run `proposed`.
  - `POST /api/security/patch-runs/[id]/apply` → promueve a carpeta real solo si sigue pasando gate; re-escanea y verifica; registra run.
  - `POST /api/security/patch-runs/[id]/rollback` → restaura archivos y estado.
- **UI** (`src/components/SecurityView.tsx` o similar; `WorkbenchClient` suma pestaña):
  - pestaña `Seguridad` visible solo `mode === "folder"`; badge de hallazgos pendientes;
  - banner de autorización/guardrails, botón `Escanear ahora (0 tok)`;
  - scope con módulos incluidos y excluidos;
  - filtros y tarjetas de hallazgos; evidencia desplegable; acciones `Descartar` / `Proponer parche`;
  - panel de diff + `Aplicar parche` / `Revertir` para patch runs;
  - en URL mode no aparece.
- **Reparación de seguridad**: reutiliza `repair-sandbox`/`repair-promote`/`project-typecheck` (`ensureSandbox`, `writeInSandbox`, `typecheckProject`, `promotePatch`) y el agente de reparación con un prompt/alcance de seguridad; el patch propuesto vive en el worktree hasta Aplicar; después se promueve y se verifica con el escáner de seguridad (XSS/pasivo/SAST según el tipo). Fallback local determinista para tests sin Groq.

## Specs (borrador)

- **S1 (alcance local):** la pestaña Seguridad y todos los endpoints de escaneo activo existen solo para `mode = "folder"`; `mode = "url"` no la muestra y recibe 400. Proyectos de carpeta conservan map/repair/mejoras sin cambios.
- **S2 (guardrails):** un escaneo sin `authorized: true`, con `baseUrl` no-loopback o con un request que intente salir de loopback es rechazado/bloqueado y registrado; no se navega a hosts externos; límites de requests/tiempo se respetan.
- **S3 (SAST + pasivo):** el escaneo detecta al menos un secreto hardcodeado y un header/cookie faltante en el fixture vulnerable, y no reporta hallazgos en el fixture sano; cada hallazgo tiene severidad, confianza, archivo:línea (si aplica), evidencia y remediación; secretos enmascarados.
- **S4 (XSS reflejado):** el probe inyecta solo marcador benigno en parámetros GET/formularios GET de rutas locales; detecta XSS reflejado en el fixture vulnerable con confianza alta y evidencia de request/DOM; no reporta en el fixture sano; no hace POST ni peticiones externas; respeta límites.
- **S5 (persistencia/dedupe):** los hallazgos persisten entre recargas; re-escanear agrega solo hallazgos nuevos (misma clave de hallazgo no duplica), conserva descartados/resueltos y no borra historial de scans/patch runs.
- **S6 (proponer parche):** `Proponer parche` corre en worktree, compila con `tsc` del proyecto y no modifica la carpeta real; muestra diff; `Aplicar parche` promueve solo con confirmación humana y gate verde; re-escanea y verifica que el hallazgo desapareció sin hallazgos críticos/altos nuevos; un parche que no compila o no resuelve se rechaza y no queda aplicado; rollback disponible; secretos nunca se envían al proveedor.
- **S7 (regresión):** suite existente (343+ tests) sigue verde; URL mode no cambia; no se rompen flujos de carpeta/map/repair; CI local/remoto sin servicios externos en los tests nuevos (fixtures locales).

## Tasks

| ID | Specs | Ruta | Estado |
|----|-------|------|--------|
| T1 | S1, S2 | inline | hecho — spec SDD + FICHA; `scope.ts` (loopback, DNS resuelto, auth, límites, lock); tablas nuevas en `schema.ts`; endpoints base y guards por modo |
| T2 | S3, S5 | inline | hecho — SAST con reglas versionadas y enmascarado; pasivo headers/cookies/CORS/mixed content; persistencia + dedupe por clave estable en `dedupe.ts`/`service.ts`; tests unitarios |
| T3 | S4, S5 | inline | hecho — probe XSS reflejado en GET/forms GET con corpus benigno, Playwright bloqueando no-loopback, evidencia y archivo:línea best-effort; fixtures vulnerable/sano; tests |
| T4 | S1, S6 | inline | hecho — pipeline Proponer parche (worktree + tsc + prompt enmascarado + fallback local); Aplicar con promoción/verificación/rollback; persistencia patch runs; tests |
| T5 | S1, S6 | inline | hecho — UI pestaña Seguridad (banner, scope, filtros, hallazgos, evidencia, acciones) + diff de parche; verificación Playwright desktop/mobile |
| T6 | S5, S6, S7 | inline | hecho — suite completa, build, prueba real en fixtures vulnerable/sano con Chromium, flujos carpeta y URL intactos; pendiente changelog/replan al mergear |

## Fuera de alcance / próximas fases

- SQLi, command injection, path traversal, IDOR, CSRF, auth bypass.
- XSS almacenado, DOM XSS y formularios POST (efectos secundarios).
- Fuerza bruta/diccionarios y escaneo de puertos.
- Dependencias (`npm audit`/OSV) y TLS/HSTS (requieren red/HTTPS; fase 2).
- Cualquier uso sobre URLs externas o `baseUrl` no-loopback.

## Preguntas abiertas para el spec SDD

1. Nombres/columnas finales de tablas y endpoints (el plan propone los anteriores; confirmar en spec).
2. Patrones SAST exactos del primer slice (lista versionada y testeada; empezar por secretos + `eval`/`new Function`/`innerHTML` de alta señal).
3. Si `Aplicar parche` debe re-ejecutar también los flujos mapeados de la app (además del re-escaneo de seguridad) para detectar regresiones funcionales; propuesta: sí para archivos que pertenecen a flujos involucrados, si el costo de Chromium lo permite dentro del límite.

## Log

- **L1** (humano, 2026-12-19): "lo que si se puede hacer localmente (proyectos locales) es algo de esto" (refiriéndose a pruebas activas que no se harían contra sitios públicos).
- **L2** (humano, 2026-12-19): mockup pedido y revisado (`storage/qa-screens/security-mockup.png`); luego confirmó: "Proponer parche entra en el primer slice / también con el primer probe DAST de XSS reflejado / aun no implementes. lo vamos a dejar escrito el plan y en una sesion limpia lo implementamos."
- **L3** (decisión de flujo): este archivo es sólo el plan; la próxima sesión limpia escribe `docs/specs/seguridad-local.md` + FICHA (SDD) y recién después implementa T1–T6.
- **L4** (implementación 2026-12-19): spec `docs/specs/seguridad-local.md` + FICHA cerradas; T1–T6 implementadas en `develop`; verificación real con fixtures vulnerable/sano, API y UI desktop/mobile; auditoría rol 3 APRUEBA sin bloqueantes.
- **L5** (publicación 2026-12-20): PR #30 mergeado en `main` (`dcf8bd4`); verificación repetida en el entorno de test `:3300` (`app_db_test` en `:5433`, revisión `verify/seguridad-local@ef99ed4`) con 395 tests (394 pass / 1 skip); `docs/CHANGELOG.md` y replan registrados, lecciones generales promovidas a `.ai/context.md`. Próximos slices: resolver headers/cookies a `archivo:línea`; actualización OSV/Semgrep/ZAP.
