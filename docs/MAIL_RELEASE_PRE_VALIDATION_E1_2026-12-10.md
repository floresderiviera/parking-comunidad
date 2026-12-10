# Entrega 1 — Mail Release & PRE Validation

Base: `supabase-poc@b20f71b` (#113). Estado: candidato; no merge, no deploy Edge, no envío.

Incluye contrato `mail-release-e1-v1`, diff de variables de cinco aliases y preview read-only de los cuatro correos operativos. Las solicitudes reutilizan resolutor y `makeGroupedEmail` reales pero nunca habilitan SEND. Weekly permanece intacto.

Fuera de alcance: SQL/migraciones, Cron, secretos, publicación Resend, recovery, datos reales, editor/unificador ROOT y envíos.
