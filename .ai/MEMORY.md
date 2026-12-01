# Memoria del Proyecto

La memoria persistente entre sesiones vive en **Engram**, no en este archivo.
Aqui solo se anotan hechos estables que cualquier lector debe ver sin consultar
una tool.

## Fuente de verdad
- Decisiones, incidentes y aprendizajes: `mem_search` / `mem_context`.
- Este archivo: convenciones fijas y estado del proyecto que no cambia por
  sesion.

## Estado actual
- Adopcion del Nucelo (`2026.11.27.1`) y del kit gitflow (`2026.11.27`):
  `2026-11-28`.
- Nombre del producto: **Telar** (paquete `telar`). Carpeta local `telar`;
  repo remoto `seiji142/Telar`.
- Proyecto de prueba conectado: `qa-demo-shop` en `http://localhost:3200`.
- Servicios: app `http://localhost:3000`, base `127.0.0.1:5432/app_db`.
- Repo publicado: `https://github.com/seiji142/Telar` (publico, default `main`).
- `main` protegida: requiere PR + checks `artefactos` y `build`, sin
  "Require approvals", sin force-push ni borrado, y `enforce_admins` activo.

## No guardar aqui
- Credenciales, tokens, API keys ni valores de `.env`.
- Hallazgos fechados de sesiones: eso va a Engram.
