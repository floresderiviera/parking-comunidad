# Entrega 1 — Mail Release & PRE Validation

Base: `supabase-poc@b20f71b` (#113). Estado: candidato; no merge, no deploy Edge, no envío.

Incluye contrato `mail-release-e1-v1`, diff de variables de cinco aliases y preview read-only de los cuatro correos operativos. Las solicitudes reutilizan resolutor y `makeGroupedEmail` reales pero nunca habilitan SEND. Weekly permanece intacto.

Fuera de alcance: SQL/migraciones, Cron, secretos, publicación Resend, recovery, datos reales, editor/unificador ROOT y envíos.


## Criterios de RC
- Frontend rechaza una Edge anterior al contrato `mail-release-e1-v1`.
- Preflight muestra variables faltantes y sobrantes por alias.
- `request.created` y `request.resolved` se previsualizan con contrato real, sin habilitar SEND.
- La resolución de solicitud expone CREATED_AT, RESOLVED_AT y RESULT.
- Los textos de solicitud no presentan la advertencia histórica específica de incidencias.

- Cada preview exige también `mail-release-e1-v1`; una Edge v70/#112 queda bloqueada aunque devuelva variables con forma válida.


## Estado CI del PR #114

- Primera ejecución: database y preview-only correctos; frontend falló en `npm test`.
- Causa aislada: una aserción de regresión seguía buscando `incident.state==='Abierta'` después del refactor compartido a `caseRow.state==='Abierta'`.
- Corregido sin cambios de runtime en el commit posterior a `1bbfa23`.
- Continúan prohibidos merge, deploy Edge, SQL, Cron, secrets, publicación Resend y envíos hasta validación completa.
