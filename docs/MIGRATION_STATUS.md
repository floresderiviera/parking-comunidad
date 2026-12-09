# Estado de migración y entrega — QR Parking Comunidad

> **Última observación consolidada: 2026-12-09.** No es un monitor en vivo: validar GitHub, Supabase y Apps Script antes de ejecutar cambios. Documento de control operativo complementario a [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md), [arquitectura](ARCHITECTURE.md) y [decisiones](DECISIONS.md).

## GitHub y PRE

| Entrega | Estado GitHub comprobado | Alcance / límite |
|---|---|---|
| #92 | Fusionado | `PROJECT_CONTEXT.md` |
| #93 | Fusionado | Extracción del renderer PDF oficial, sin adaptación automática Deno |
| #94 | Fusionado | Contrato de snapshot documental, **sin captura completa implementada** |
| #95 | Fusionado | Igualdad de manifest frontend/Vite |
| #96 | Fusionado | Worker grouped: sin fallback PDF reducido; reutiliza cierre oficial; apertura bloqueada si falta PDF |

El workflow `Deploy Parking Comunidad` de `supabase-poc` tras #96 terminó **success** (verificar run/commit antes de afirmar vigencia actual). Esto valida **GitHub Pages PRE**, **no** acredita despliegue Edge Functions ni correo operativo. `main` y `supabase-poc` representan PRO/PRE frontend según workflow; Apps Script y Supabase tienen versiones independientes.

## Supabase remoto: último estado comunicado

- Proyecto de referencia: `tefnzjvylcvffnorgzls`. Migraciones `20261208215000`, `20261208230500`, `20261209003000`, `20261209020500` figuraban instaladas remotamente. **No reaplicar.**
- Triggers grouped activos observados: `parking_grouped_incident_events`, `parking_grouped_request_events`, `parking_grouped_weekly_events`. `parking_request_owner_snapshot` sigue activo; no eliminarlo como si fuera productor de email.
- Cola observada el 09/12: **9 live/approved/pending** (7 aperturas, 2 cierres), **11 recovery/held/pending**. Conteos históricos, no actuales; `attachment_path=null` no demuestra ausencia en Storage.
- `cron.job`: `parking-notifications-every-15min` figuraba `active=false`, con expresión `* * * * *` (cada minuto si se activa). **No habilitarlo.**
- Cuatro Edge Functions desplegadas observadas: `legacy-auth-migrate`, `parking-admin`, `parking-backup`, `parking-notifications`. Se había observado divergencia entre exportación desplegada y PR #91. **Revalidar el código desplegado frente a #96 antes de cualquier envío.**
- Buckets: `parking-private` (fotos), `parking-private-reports` (PDF/XLSX), `parking-public` (QR públicos). RLS/Storage precisan pruebas por rol en cada versión.

## Apps Script y Sheets: último estado comunicado

- Proyecto Apps Script real incluye mucho más código que `legacy-apps-script/`; conserva backup y trabajos heredados de Docs/Drive.
- Se observaron tres activadores instalados: `runSupabaseDailyBackup`, `processIncidentDocumentQueue`, `processParkingBridgeDocumentCommandsWorker`; `Completed` no demuestra documentos generados.
- La pestaña `Incidencias` de `DDBB QR Comunidad` estaba vacía. No prueba ausencia de otros datos o consumidores.
- Propiedades visibles indicaban `PARKING_BRIDGE_DOC_COMMANDS=[]`, `PARKING_BRIDGE_MAIL_COMMANDS=[]` y flags MailApp desactivados; **no** son verificación actual exhaustiva. No eliminar los triggers sin inspección de consumidores y backup.

## Criterios de cierre funcional — correos con PDF completo

| Criterio | Situación al corte |
|---|---|
| Composición única oficial PDF | **Código integrado** (#93) |
| Contrato para snapshot íntegro y privado | **Código integrado, sin productor** (#94) |
| Worker no adjunta PDF reducido y aprovecha cierre oficial | **Código integrado, no se presume Edge desplegado** (#96) |
| PDF oficial de cierre sin intervención de UI | **Pendiente** (actualmente preparado desde la UI al cerrar) |
| PDF oficial de apertura después de fotos, congelado, sin seguimientos futuros | **Pendiente** |
| Renderizado Deno con imágenes privadas y paridad visual de apertura/cierre | **Pendiente** |
| Pruebas de extremo a extremo sin envío con Storage, permisos y formatos reales | **Pendiente** |
| Preflight destinatarios/plantillas/toggles y autorización de activación | **Pendiente** |
| Correo real controlado con adjuntos verificados | **No autorizado/pendiente** |
| Recovery histórica (11 held observadas) | **Retenida; no liberar** |

**Por tanto: NO declarar cerrada la automatización de email con documentos adjuntos.** La documentación no concede permiso para activar correos.

## Protocolo de ejecución para el cierre

1. Completar preparación autónoma de apertura y cierre sobre **snapshot inmutable validado**; prueba comparativa con el renderer oficial. No reconstruir aperturas usando el expediente vivo.
2. Probar roles, almacenamiento privado, bytes/fotos, fallos, idempotencia, cambio de estado y prevención de doble envío con fixtures sintéticos.
3. Confirmar desde Supabase **qué Edge Function y versión están desplegadas**, además de secretos/flags efectivos sin revelar sus valores.
4. Ejecutar preflight de Resend de solo lectura y revisión de destinatarios y documentos. Mantener `OPERATIONAL_EMAILS_DISABLED` y `PARKING_EMAIL_DRY_RUN` en modo seguro durante pruebas.
5. Solicitar aprobación expresa **para la activación y el alcance exacto de envíos nuevos**. Las 11 recovery se tratan mediante aprobación separada; no mezclar con live.
6. Verificar receipt de proveedor, reconciliar casos ambiguos y registrar resultado/rollback.

Runbooks: [activación](NOTIFICATIONS_ACTIVATION_CHECKLIST.md), [operación Resend](RESEND_OPERATIONS_RELEASE_PLAYBOOK_2026-12-08.md), [deploy PRE](PREPRODUCTION_DEPLOY.md), [validación migración](FINAL_MIGRATION_VALIDATION.md).

## Actualización incremental: preparación de apertura tras evidencias (PR en revisión)

Se propone la acción `upload-opening-pdf` (backend autorizado y sin envíos), invocada automáticamente por el frontend tras `saveIncident` y registro de `file_objects`. El backend verifica evento `live/approved/pending`, ausencia de seguimientos, edad máxima de 20 min, rutas privadas exactas y almacenamiento inmutable. El renderer compartido rechaza fotos no disponibles en este flujo. **No se considera cerrado**: depende de que la sesión del navegador finalice; falta generación autónoma por servidor, verificación visual con fotos reales, despliegue Edge controlado, preflight y pruebas de envío autorizado. Ningún cambio sobre 11 `recovery/held`.

## Actualización: servidor documental opt-in (PR en revisión)

El adaptador del PDF oficial y preparador del worker son componentes reutilizables, pero **todavía NO completan** la generación autónoma en producción. El preparador `PARKING_DOCUMENT_PREPARATION_ENABLED` permanece apagado y solo procesa snapshots `official_document` completos. Los snapshots SQL actuales son resúmenes; se bloquean sin generar falsos documentos. No autorizar un despliegue ni correo hasta que haya contrato sellado, paridad visual y tests operativos con datos sintéticos.
