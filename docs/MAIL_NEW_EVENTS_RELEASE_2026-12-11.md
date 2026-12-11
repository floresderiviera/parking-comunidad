# Circuito automático de nuevos correos agrupados — 11/12/2026

**Solo código candidato. No hay merge, deploy Edge, modificación de secretos/SQL/Cron, ni correos enviados por este cambio.**

## Dos modos excluyentes
- **Manual existente** (por defecto): `PARKING_GROUPED_ALLOWED_DISPATCH_IDS` sigue controlando los UUID seleccionados para release manual; no se amplía esa selección.
- **Automático nuevos eventos** (nuevo, desactivado): requiere `PARKING_GROUPED_NEW_EVENTS_ENABLED=true` y `PARKING_GROUPED_NEW_EVENTS_NOT_BEFORE` como fecha UTC ISO estricta `YYYY-MM-DDTHH:mm:ss.sssZ`, **posterior** a `PARKING_OUTBOX_SEND_NOT_BEFORE`. Si falta o es inválida, el worker devuelve `NEW_EVENTS_CUTOFF_NOT_CONFIGURED` sin consultar la cola.

## Seguridad de selección automática
Solo dispatches con `origin=live`, `release_state=approved`, `state=pending`, `created_at>=nuevo_corte` **y** `event_at>=nuevo_corte`. Se mantiene el corte histórico general, la comprobación de caso y snapshot actual de PR #121, destinatarios/CC autorizados, evidencia privada y respuesta incierta retenida para conciliación. La selección no incluye `recovery`, `held`, `failed`, `sending` ni eventos previos aunque hayan sido insertados tardíamente.

Tipos nuevos automáticos incluidos: `incident.created`, `incident.closed`, `request.created` y `request.resolved`. El Weekly queda fuera inicialmente: para incluir `weekly.report` se necesita **otra** opción `PARKING_GROUPED_WEEKLY_AUTO_ENABLED=true`, además del corte y los gates generales. No significa que los informes históricos se liberen.

Los otros controles siguen obligatorios: `OPERATIONAL_EMAILS_DISABLED=false`, `PARKING_GROUPED_EMAIL_ENABLED=true`, `PARKING_EMAIL_DRY_RUN=false` y ejecución de Cron con secreto; **todos permanecen cerrados** hasta autorizaciones independientes. `PARKING_TEST_MAIL_ENABLED=false` se mantiene aparte de los envíos operativos y no desbloquea el worker.

## Plan de activación futuro (NO ejecutar ahora)
1. Verificar CI completo, despliegue Edge con envíos OFF, cron inactivo, preflight ROOT, plantillas/links/identidades.
2. Acordar un **nuevo** corte UTC posterior a los dispatches existentes, comprobar por SQL en solo lectura el conjunto alcanzable y documentar el número de nuevos eventos. No inventar el corte.
3. Configurar modo automático y corte, con dry-run ON, kill switch ON, Cron OFF. Comprobar `operational-preflight`, que muestra `newEventsEnabled`, `newEventsCutoff` y `weeklyAutoEnabled`.
4. Solicitar aprobación separada para gates de entrega, horario de Cron y eventual habilitación. No liberar lote antiguo o recovery ni habilitar weekly por defecto.
5. Validar las primeras notificaciones efectivamente recibidas y tener procedimiento de rollback inmediato (kill switch true y Cron inactivo).

## Tests
`node --test tools/preprod-tests/grouped-new-events-release.test.mjs`: selección dry-run, corte, doble fecha, estados, recovery, modo manual, weekly y cero writes. Los tests previos del worker y #121 también deben pasar. Las pruebas offline no sustituyen un E2E real con usuarios/destinatarios.

**No aplicar migraciones SQL, ni cambiar el proyecto de migración Sheet→Supabase.**


## Diagnóstico posterior de eventos LIVE — 11/12/2026, consulta del operador

**Resultado SQL de solo lectura aportado por el operador** sobre `public.parking_notification_dispatch`, `origin='live'`, agrupado por `event_type`:

| Tipo | Pending aprobados | Sent con `provider_message_id` | Failed | Último `created_at` en Madrid |
|---|---:|---:|---:|---|
| `incident.closed` | **17** | 0 | 0 | 11/12/2026 14:58:49.888658 |
| `incident.created` | **1** | 12 | 0 | 11/12/2026 01:32:49.315865 |
| `request.created` | Sin fila en la agrupación | — | — | — |
| `request.resolved` | Sin fila en la agrupación | — | — | — |

**Decisión de seguridad:** **NO liberar 17 cierres ni la apertura pendiente por activar nuevos eventos**. El worker de nuevos eventos exige `origin=live`, `release_state=approved`, `state=pending`, `event_type` permitido y **tanto `created_at` como `event_at` posteriores a `PARKING_GROUPED_NEW_EVENTS_NOT_BEFORE`**. La frontera futura debe ser UTC ISO estricta posterior al corte legado; no usar la antigua frontera `2026-12-11T11:53:35.246Z` si hay eventos intermedios que deban excluirse. Elegir y documentar un corte nuevo, bajo control, antes de activar la opción. No modificar filas previas para satisfacer el filtro.

**Pendiente de comprobación:** que `request.created` y `request.resolved` no salgan en la agrupación NO demuestra ausencia de solicitudes en `public.requests` ni ausencia de la vieja cola `parking_notification_outbox`. Consultar recuento en `requests` y desglose de tiempos `event_at`/ `created_at` de los 18 LIVE pendientes; revisar productores de eventos agrupados si hay solicitudes reales sin dispatch. La recuperación de las 26 `reviewed_open` está habilitada por circuito separado y su último tick comprobado (20:45 Madrid) tuvo `quotaDeferred=1`, sin envío ni error. El envío automático de nuevos y el informe semanal siguen **OFF**.
