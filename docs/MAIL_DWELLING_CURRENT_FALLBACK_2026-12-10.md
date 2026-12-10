# Resend — vivienda visible en DWELLING sin falsificar el histórico
**Fecha:** 2026-12-10. **Entorno:** PR de revisión basado en `supabase-poc`.

## Motivo y evidencia
Tras el PR #111, en PRE se observan dos cierres con matrícula y vivienda actual identificada en la misma pantalla, pero en el contrato de email la variable `DWELLING` permanece `No identificada`:
- 0GCHRIS → vivienda actual Bloque 7 · Planta Ático · Puerta A.
- 8638GVT → vivienda actual Bloque 7 · Planta 1 · Puerta A.

Es el comportamiento intencional de PR #111, que separó la consulta actual de la atribución histórica sin cambiar `resolveIncidentEmailFields`. El usuario solicita que el correo **muestre** la vivienda cuando exista relación segura. No está acreditado desde las capturas si esos vínculos existían al momento de cada hecho: no convertirlos en datos históricos sin comprobación.

## Contrato de resolución en Edge
1. Preferir siempre `DWELLING` de `official_document` sellado y válido (`dwellingSource='sealed'`).
2. Sin sello, mantener el criterio ya existente `corroborated`: propietario original confirmado, vivienda vinculada en la incidencia, ninguna atribución posterior, propietario actual igual al del evento, vivienda anterior al hecho, y para cierres apertura coincidente.
3. Si no existen pruebas históricas, permitir **referencia actual explícita en el correo** solamente si:
   - la vivienda se obtiene de `incident.dwelling_id`, `incident.vehicle_id` o **única** matrícula normalizada del `event_snapshot` dentro de la comunidad (sin ambigüedades ni cruce de comunidad);
   - no hay sello histórico presente que sea inválido o contradictorio;
   - si existe propietario original `parking_notification_dispatch.owner_user_id`, la vivienda tiene **el mismo propietario actual** y su email coincide con el destinatario original PROPIETARIO activo; si no existe propietario original, el correo se dirige solo a un ADMIN activo verificado de la comunidad;
   - si existe `incident.responsible_at_event_user_id` distinto del destinatario propietario original, no aplicar el fallback;
   - en cierres, si hay una apertura live original con propietario contradictorio, no aplicar el fallback.
4. Si pasa estas comprobaciones: `DWELLING = Bloque … (vivienda vinculada actualmente; sin constancia histórica)`, `dwellingVerified=false`, `dwellingSource='current'`. Esta redacción preserva la verdad histórica. No hay nuevo campo Resend ni se modifica el HTML de las cinco plantillas.
5. Si no, conservar `DWELLING='No identificada'` y explicar en la UI por qué; la referencia actual ADMIN sigue separada.

## Seguridad y alcance
- No se calculan nuevos destinatarios ni CC a partir de viviendas actuales. No publicar referencias actuales de viviendas a propietarios originales ajenos.
- No se actualizan fotos, expedientes, puntuaciones, matrícula, sellos, eventos, hash, colas, flags o datos SQL. El cambio está en el **texto de la variable** usada para mails de incidencias y en su preview.
- Mantener `OPERATIONAL_EMAILS_DISABLED=true`, `PARKING_EMAIL_DRY_RUN=true`, `PARKING_GROUPED_EMAIL_ENABLED=false`, `PARKING_TEST_MAIL_ENABLED=false`, y Cron inactivo.
- Pruebas sintéticas: creación y cierre, vínculo directo, matrícula única, ausencia de propietario original → ADMIN, propietario ajeno, matrícula ambigua, otra comunidad, sello inválido, ausencia de foto/PDF para evitar envío accidental.
- Los cierres históricos previos **NO deben enviarse retroactivamente**; se revisa el contenido en PRE sin enviar.
- Para afirmar que el vehículo estaba registrado **ya en fecha del hecho**, hace falta confirmar los registros/versiones históricos, no basta el estado actual. Si falla el fallback por seguridad, obtener diagnóstico SQL de solo lectura y solucionar la causa, nunca relajar controles a ciegas.

## Release
PR Draft, CI aislado antes de merge, desplegar `parking-notifications` con switches bloqueados y comprobar PRE. La fusión de Pages sola no actualiza la Edge. No activar correos sin revisión y autorización específica.

**Backlog aparte:** editor y unificador de incidencias exclusivo ROOT para HM269WD/NH269WD, sin manipular registros mientras el editor no exista.
