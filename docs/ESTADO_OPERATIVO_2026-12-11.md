# Estado operativo vigente — QR Parking Comunidad
**Corte documental:** 11/12/2026, después de la prueba de correo ROOT y del inventario de incidencias abiertas.
**Entorno:** Urbanización Flores de Riviera. **Alcance:** estado comprobado, decisiones del operador y trabajo pendiente; no concede permiso de envío ni de cambios productivos.

## Regla de precedencia documental
Este documento registra las decisiones y resultados más recientes. Los demás MD conservan registros históricos y pueden contener frases de estado superadas; cuando exista discrepancia de estado temporal, prevalece este documento junto con evidencias remotas posteriores. **Código fusionado ≠ Pages publicado ≠ Edge desplegada ≠ SQL aplicado ≠ secretos activos ≠ correo aceptado ≠ correo entregado**.

## Infraestructura y estado por componente
- Repositorio: `floresderiviera/parking-comunidad`; PRE: rama `supabase-poc`, SHA de referencia `8a8bc24f2f020b6c2cb8882637be0ff0d2f962ab`, PR #128 fusionado y Pages PRE run `48802954014` exitoso. PRO: rama `main`, SHA de referencia `20a1be955b921c59cc87b4e3b90bc28abe9e2cbe`. Estas referencias son **cortes conocidos**, no prueba de que sigan siendo HEAD.
- PR #125 de promoción PRE→PRO permanece abierto y con conflictos. No fusionar, ni hacer cutover de Sheets/Apps Script por este trabajo.
- Supabase PRE/PRO compartido: `tefnzjvylcvffnorgzls`. Cambiar SQL, secretos, Cron o Edge afectaría el mismo backend.
- Edge `parking-notifications`: versión desplegada posterior a #128 **sin verificación independiente en este corte**. No deducir versión Edge del merge de código ni de Pages.
- Cron: último dato del documento de continuidad: job id 1, cada 15 min, activo, timeout 20 s; los HTTP 200 observados no prueban entrega. No modificarlo sin autorización.
- Las cinco plantillas publicadas superaron preflight 5/5 según comprobaciones previas; no equivale a cinco circuitos enviados y recibidos.

## Prueba ROOT completada y revocada
- Evento seleccionado: `incident.created` de `1321LBC`, dispatch `8852c570-ee36-45aa-a1f3-7953edf29fdc`.
- El usuario aportó captura del mensaje de prueba recibido en `parkinggestioncomunidad@gmail.com`, sin CC, con motivo, matrícula, vivienda, fecha/hora, referencia y fotografía. **Recepción humana acreditada por captura**; estado `delivered` específico en panel Resend no documentado por separado.
- Posteriormente se ejecutó y confirmó `PARKING_TEST_MAIL_ENABLED=false`, y se eliminaron `PARKING_TEST_MAIL_ALLOWED_ROOT_ID`, `PARKING_TEST_MAIL_ALLOWED_EMAIL`, `PARKING_TEST_MAIL_ALLOWED_DISPATCH_IDS` y `PARKING_TEST_MAIL_LINKS_VERIFIED`. No repetir comandos de alta ni revelar credenciales.
- La prueba ROOT no consume ni sustituye el despacho operativo real al propietario, no cambia `parking_notification_dispatch`, ni autoriza reenvíos.

## Gates operativos y control de envíos
- Última configuración escrita y confirmada durante las pruebas: `OPERATIONAL_EMAILS_DISABLED=true`, `PARKING_EMAIL_DRY_RUN=true`, `PARKING_GROUPED_EMAIL_ENABLED=false`. **No hay restauración aprobada ni evidencia posterior de reapertura.**
- Preflight/preview son solo lectura. Envíos reales, cambios de secretos/Cron, Edge deploy y aprobaciones de eventos históricos exigen consentimiento operacional específico. Nunca reintentar un envío de resultado ambiguo sin conciliación de reserva e ID Resend.

## Objetivo actualizado: TODAS las incidencias actualmente ABIERTAS, sin fecha mínima
El operador decidió notificar todas las incidencias cuyo **estado actual sea `Abierta`**, incluidas las anteriores al 08/12/2026; no se trata de enviar indistintamente todos los eventos desde una fecha. El inventario SQL de solo lectura aportado en este corte contiene **54 incidencias abiertas distintas**:
| Grupo de apertura | Incidencias | Estado y necesidad |
|---|---:|---|
| Sin `incident.created` en la nueva cola | 34 | No tienen `dispatch_id`; requieren diseño/implementación de recuperación histórica sin inventar snapshot original. |
| `origin=live`, `release_state=approved`, `state=pending` | 14 | Revisar individualmente coherencia, destinatarios, foto, aviso previo y reserva; **no** todas están listas. |
| `origin=recovery`, `release_state=held`, `state=pending` | 6 | Retención deliberada: revisión y aprobación explícita por ID; nunca liberar por cambiar un cutoff. |
| **Total** | **54** | Todas tienen referencia de foto en la consulta; ninguna figura `sent` en el outbox legacy consultado. Esto NO valida los bytes, otros canales ni la ausencia de reservas. |

**Excepciones ya conocidas:** `9153LZW` tiene tipo original distinto al actual; `HM269WD` corresponde a una corrección de matrícula y unificación; `OUG942` presenta dos hechos con motivos/fotos diferentes próximos en el tiempo: revisar ambos, no fusionar por matrícula ni enviar a ciegas. Casos cerrados, fusionados, obsoletos, ya enviados o incoherentes no se notifican como aperturas vigentes.

**Política de selección:** 1 notificación de apertura **por incidencia**, no por matrícula; confirmar que sigue abierta inmediatamente antes del envío; propietario original verificado como Para y ADMIN activos como CC; si no hay propietario históricamente fiable, ADMIN como Para. Respetar `No identificada` para vivienda no acreditada. Preservar fecha y fotografía originales. No sobrescribir ni fabricar eventos inmutables de 1–6 de diciembre para llenar los 34 huecos. El mecanismo revisado de PR #128 procesa solo aperturas con `dispatch_id` exacto; **no** resuelve por sí solo las 34 ausencias.

## Cinco correos operativos, distintos de la recuperación inicial
| Evento | Contenido | Estado de cierre |
|---|---|---|
| `incident.created` | Foto original CID y enlace a expediente PRO | Prueba ROOT recibida, envío operativo general **no activado** |
| `incident.closed` | Enlace autenticado de descarga al PDF oficial; no PDF adjunto | El usuario confirmó redirección/descarga en la aplicación; no equivale a demostrar que cada evento automático dispone de PDF canónico |
| `request.created` | Matrícula, vivienda, tipo, fecha/hora y enlace | Plantilla verificada; entrega real automática aún pendiente |
| `request.resolved` | Resultado, matrícula, vivienda, fecha/hora y enlace | Plantilla verificada; entrega real automática aún pendiente |
| `weekly.report` | Informe XLSX semanal para administradores | Plantilla verificada; automatismo opt-in independiente pendiente |

El modo automático futuro conserva el corte independiente `PARKING_GROUPED_NEW_EVENTS_NOT_BEFORE=2026-12-11T11:53:35.246Z` como último corte conocido; **no moverlo hacia atrás** para recuperar históricos. La recuperación de las 54 abiertas es una operación revisada separada de los avisos futuros.

## PDF oficial: no reconstruir lo que ya funciona
El operador confirmó que la aplicación redirige y descarga correctamente el PDF oficial en el recorrido probado. Los PR #119/#120 corrigieron la descarga y el nombre; no rediseñar ni duplicar el generador oficial.
La consulta SQL actual confirmó que la migración `20261209183000_official_document_event_seal.sql` **NO está aplicada**. El preparador documental del servidor se observó en modo `DISABLED`. Esto plantea una dependencia para **documentos automáticos inmutables de eventos futuros**, distinta de la descarga manual funcional. No ejecutar `db push` ni activar el preparador por el mero hecho de estar pendiente; cualquier solución exigirá comprobar su necesidad real y aprobación separada. No fabricar sellos retroactivos.

## Vehículos y permisos ya resueltos
- PR #123: bloqueo de matrícula temporal que coincida con habitual en cualquier estado, migración `20261211121500` aplicada.
- PR #126: QR permanente de coche Desasignado y cambio de slots, migración `20261211143000` aplicada.
- PR #127: acceso **Inicio → Mis viviendas → Intercambiar vehículos**, fusionado en PRE. No inferir disponibilidad en PRO.
- QR identifica vehículo pero NO autoriza estacionar si está Desasignado; Suspendido y Baja revocan QR. Coches habitualmente registrados no son temporales.
- Regularización de `2004MRX` y `4773HLR` ya ejecutada; no repetirla ni liberar sus cierres administrativos `held`.

## Secuencia de trabajo pendiente (sin autorización de acciones externas)
1. Preparar y revisar un **lote por IDs exactos** de las 54 incidencias todavía abiertas, diferenciando los 14 live, 6 held y 34 sin dispatch; comprobar destinatarios efectivos, correo previo por cualquier proveedor, fotos privadas, coherencia, estado actual y reserva idempotente.
2. Diseñar la ruta mínima de recuperación segura para las 34 sin dispatch; nunca aplicar un backfill histórico indiscriminado ni ampliar el cutoff automático.
3. Separar aprobación de `held` por caso, y resolver inconsistencias antes de liberar. Confirmar versión Edge desplegada y gates sin enviar.
4. Obtener consentimiento para el conjunto exacto de avisos y validar entregas con Resend + recepción real; mantener auditoría y conciliación ante ambigüedad.
5. Habilitar por separado los cuatro correos futuros y el semanal, con rollback y seguimiento, sin tocar cutover legacy.
6. Regenerar y revisar visualmente los manuales PDF/DOCX desde las fuentes ES/EN actuales cuando se publiquen; los binarios existentes siguen siendo ediciones históricas.

## Navegación documental
- [Recuperación histórica revisada](REVIEWED_OPEN_INCIDENT_MAIL_BACKLOG_2026-12-11.md)
- [Prueba de correo ROOT](MAIL_ROOT_ONE_SHOT_TEST_2026-12-11.md)
- [Release nuevos eventos](MAIL_NEW_EVENTS_RELEASE_2026-12-11.md)
- [Guard de eventos modificados](MAIL_STALE_DISPATCH_GUARD_2026-12-11.md)
- [Playbook Resend](RESEND_OPERATIONS_RELEASE_PLAYBOOK_2026-12-08.md)
- [Checklist](NOTIFICATIONS_ACTIVATION_CHECKLIST.md)
- [Manual ES](user-manual/Manual_Usuario_Parking_Comunidad_ES.md) · [Manual EN](user-manual/Community_Parking_User_Manual_EN.md)
- [Decisiones](DECISIONS.md) · [Contexto](PROJECT_CONTEXT.md) · [Migraciones](MIGRATION_STATUS.md)

## Seguimiento de pendientes

[Registro único de prioridades, estados y criterios de cierre](PLAN_CIERRE_PENDIENTES_2026-12-11.md). Mantener este registro sincronizado antes de marcar un tema como finalizado.

## Estado de implementación posterior, solo en PR #129 (sin despliegue)
- Herramienta offline `tools/notification-review/analyze-open-incidents.mjs`: clasifica y bloquea envío a nivel de inventario. Ejecutada localmente sobre 54 filas del operador: 34 sin dispatch, 6 recovery/held, 14 live approved/pending. Los resultados detallados con matrículas **no se subieron a GitHub**.
- Nueva migración **candidata** `20261211200000_reviewed_open_legacy_backlog.sql`: prepara por lista exacta de UUID las antiguas sin dispatch, exclusivamente anteriores al 07/12 Madrid, con origen específico `reviewed_open` y estado `held` (no reconstruye evento original; marca procedencia actual). Permite aprobación por IDs exactos; un segundo método habilita por ID los seis `recovery/held` anteriores. Ninguna función envía correo.
- Worker propuesto: `reviewed_open` es un tercer origen de la vía **manual reviewed** que filtra evento anterior al 07/12 y marcador de procedencia, exige allowlist exacta, revisión de estado/foto/coherencia y gates cerrados por defecto. No entra en `NEW_EVENTS`. Las 14 live siguen en su vía existente.
- Pruebas JavaScript y pgTAP sintéticas añadidas. **CI definitivo del último SHA por acreditar**; no afirmar código desplegado ni SQL aplicado. La ruta aún puede requerir ajustes tras CI y revisión antes de autorizar un lote. No activar secretos, Cron ni Edge por este commit.
