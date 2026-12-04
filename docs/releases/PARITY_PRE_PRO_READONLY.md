# Prueba autenticada de paridad PRE / PRO

Alcance: ROOT, ADMIN, CONTROL y PROPIETARIO. Ejecuta los mismos tests de login, navegación, carga de pantallas, permisos visibles, perfil y logout para PRE y PRO. No crea ni resuelve solicitudes, no escribe incidencias y no cambia configuración.

Workflow: `.github/workflows/parity-pre-pro-auth.yml`. Disparo manual exclusivo `workflow_dispatch` para evitar contactos inesperados con usuarios reales. Matriz serial PRE y PRO. Si faltan credenciales E2E, el workflow falla expresamente; no declara éxito por tests omitidos.

Requisitos:
- Las ocho variables secretas `E2E_{ROOT,ADMIN,CONTROL,OWNER}_{EMAIL,PASSWORD}` deben pertenecer a cuentas E2E aptas en ambas aplicaciones.
- El acceso E2E debe evitar bloquear cuentas por rate limits; las peticiones de login son reales.
- La prueba verifica navegación y roles, no valida todo el comportamiento de descarga ni backend de notificaciones, backups o Apps Script.
- El flujo actual es lectura/navegación; login/logout y sesiones siguen generando tráfico de autenticación.
- El código del test cambia únicamente el destino configurable de PRE/PRO, manteniendo PRE como valor por defecto.
- No se ejecuta en PRO hasta que el cambio de workflow haya sido revisado y aprobado.

Contexto verificado: main `4573de10`; PRE `cecb8606`; 200/228 archivos idénticos, fuentes de frontend idénticas. Los bundles publicados se reconstruyen en CI; la versión Git de PRE no tiene todavía el guard del motivo del PR #51.
