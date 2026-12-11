> **Vigencia (11/12/2026):** conservar el registro historico; [estado operativo actual](ESTADO_OPERATIVO_2026-12-11.md) prevalece para decisiones de release.

# Checklist de activación por fases — notificaciones Parking Comunidad

**Estado actual (8/12/2026):** el correo sintético enviado con Resend llegó al buzón autorizado. El PR #76 incorporó un botón de acceso. El código de Supabase conserva `OPERATIONAL_EMAILS_DISABLED=true`, por lo que las notificaciones automáticas continúan desactivadas.

## Fase 1: Validación sin mensajes reales (este PR)

Pruebas offline sobre el **código real de `processOutbox`** con base de datos, almacenamiento y transportador ficticios en memoria:

- Nueva incidencia: ADMIN; apertura, sin detalles privados del vehículo.
- Cierre de incidencia: ADMIN + OWNER; **idénticos bytes** del PDF oficial privado.
- Solicitud creada: ADMIN; solicitud resuelta: ADMIN + OWNER.
- Informe semanal: ADMIN; **bytes XLSX preservados**, nombre de adjunto y evento correctos.
- Miembro revocado, correo cambiado o roles no válidos: no hay salida a proveedor.
- PDF/XLSX ausente o corrupto: no se envía.
- Filas de semanas anteriores al corte UTC: no se abren sus archivos ni se envían.
- Resultado incierto de proveedor: retención para conciliación manual, nunca reintento automático.
- `DRY_RUN` y kill switch: salida sin envío real.

No se ejecutan consultas a Supabase real ni se envían emails desde CI.

## Fase 2: Comprobar la dirección de la aplicación

El renderer Resend usa hoy `https://floresderiviera.github.io/parking-comunidad/` y, para expedientes, un enlace con `?openIncident=` o `?openRequest=`. La publicación de Pages toma PROD de `main` y PRE de `supabase-poc` bajo `/preproduccion/`.

**Antes de enviar correos automáticos, verificar la URL real utilizada por los vecinos** (posibles dominios personalizados) y que el botón abra una pantalla de login y, tras autenticarse, el expediente esperado. Un CI verde no confirma navegación real. Si la URL es diferente, corregirla en el renderer y en la configuración `PARKING_APP_URL` con un PR separado.

## Fase 3: Pruebas reales aisladas

Con revisión exacta y autorización: realizar como máximo un envío nuevo por tipo de evento desde una vía de prueba acotada (sin activar ni consumir el outbox histórico); confirmar en el buzón autorizando contenido y destinatarios, y comprobar en Resend aceptación/entrega. Adjuntos: verificar archivo original oficial PDF y Excel con datos sintéticos, sin direcciones reales adicionales.

## Fase 4: Activación de automatismos

**No está incluida en este PR.** Requiere aprobación expresa, revisión de destinatarios, control de cuotas, confirmación de MailApp como respaldo y configuración de corte UTC `PARKING_OUTBOX_SEND_NOT_BEFORE`. Crear un nuevo cambio revisado para retirar `OPERATIONAL_EMAILS_DISABLED=true` solo cuando lo anterior esté verificado. PRE y PRO comparten la misma instancia Supabase.

No reabrir filas históricas; no realizar envíos duplicados por Resend y Apps Script; no publicar secretos ni capturas con claves.

## Estado actualizado 11/12/2026
- [x] Prueba ROOT `1321LBC` recibida en buzón autorizado sin CC.
- [x] `PARKING_TEST_MAIL_ENABLED=false` y cuatro autorizaciones temporales eliminadas.
- [x] Inventario de **54 incidencias actualmente Abiertas**: 14 live approved pending, 6 recovery held pending y 34 sin dispatch.
- [ ] Revisar evidencia, coherencia, destinatario histórico y mensajes previos de cada caso.
- [ ] Preparar ruta idempotente para los 34 sin dispatch sin crear snapshots ficticios.
- [ ] Revisar autorización por ID para los 6 held y excepciones inconsistentes.
- [ ] Verificar Edge desplegada, gates y plan rollback antes de liberar lote.
- [ ] Aprobar envío operativo de la lista exacta y conciliar aceptación/recepción.
- [ ] Activar por separado 4 eventos futuros y Weekly con XLSX.
[Estado vigente](ESTADO_OPERATIVO_2026-12-11.md).


**Control de cierres:** usar el [plan único de pendientes](PLAN_CIERRE_PENDIENTES_2026-12-11.md) para aprobar e identificar la secuencia N-01 a N-07, sin repetir la prueba ROOT.
