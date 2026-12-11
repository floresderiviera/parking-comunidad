# QR permanente por vehículo e intercambio de plazas

**Propuesta PRE no desplegada.** Regla de negocio acordada el 11/12/2026:

- Activo: conserva QR propio y ocupa Slot 1/2, por lo que puede estacionar.
- Desasignado: conserva QR propio, sin plaza ni autorización de estacionamiento. Puede volver a un slot de la misma vivienda mediante RPC atómica sin regenerar QR.
- Suspendido y Baja: pierden plaza y se revoca permanentemente el QR previo. La vuelta requiere solicitud y aprobación administrativa; el vehículo reactivado recibe un QR nuevo aunque quede sin plaza.
- Moto: sin slot ni QR.
- Temporales: NO se permite una matrícula registrada de la misma comunidad en ningún estado (PR #123, test #037), sin excepciones.
- Reemplazar físicamente un coche nunca transfiere el QR del anterior al nuevo.
- Desasignados existentes que no tienen QR reciben uno nuevo al aplicar la migración; QR revocados nunca se regeneran por backfill.

## Comprobaciones antes de aplicar
Ejecutar SQL/pgTAP en base aislada, test Node, build frontend, revisiones de ADMIN/OWNER/CONTROL, intercambio real con QR físico en PRE y rollback planificado. Evitar `db push` porque la migración documental 20261209183000 sigue sin autorizar. No cambiar cron, correos, secrets, Sheet/Apps Script, QR impresos o `main`.

Pruebas: `supabase/tests/038_qr_retention_slot_exchange.sql` y `tools/preprod-tests/vehicle-qr-retention.test.mjs`.
