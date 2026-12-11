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
