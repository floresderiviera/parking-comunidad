# Cierre del PR #10: release v2 (PRE/PRO comparten Supabase)

## Evidencias verificadas

- Commit base de validación: `de26fbb3ead6489c562f03539d037adb86e86f65`.
- GitHub Actions `Parking housing and notifications - isolated validation` run 46400105710: **success**, jobs frontend y database.
- `Compliance v2 isolated regression` run 46400105719: **success**, jobs compliance-v2 e i18n-diagnostic.
- Los cambios posteriores a ese commit requieren comprobar **otra vez** los checks del HEAD antes de fusionar.
- pgTAP `009_compliance_v2_isolated.sql`: 16 comprobaciones de migraciones, permisos, v1/v2, cierre y snapshot, con `ROLLBACK`.
- No se ha ejecutado despliegue remoto ni aplicado ninguna migración a la base compartida.

## Orden estricto

1. **Aprobación de las reglas funcionales v2 y de la transición**. Parámetros de borrador, sin sanción automática. Habilitar solo tras aceptar las 4 prioridades, ventana de reincidencia, recuperación, conducta de abiertas y atribución.
2. **Confirmar backup y export de la configuración v1 y snapshots históricos**: guardar reglas activas, versiones y registros `incidents` antes de cambios.
3. **Revisar HEAD y checks**: exigir frontend, database, compliance-v2 e i18n verdes; no aceptar un resultado de commit anterior.
4. **Despliegue de base como operación explícitamente autorizada**: aplicar migraciones en orden `20261130110000` (borradores), `20261130120000` (componentes), `20261130130000` (runtime deshabilitado). Comprobar `public.compliance_v2_activation` sin filas enabled=true y que los cierres nuevos continúan con v1.
5. **Fusionar PR #10 a `supabase-poc`**, previa aprobación expresa, tras asegurar paridad de esquema. Probar interfaz PRE ADMIN y PROPIETARIO con usuarios de prueba y expediente abierto/confirmado/infundado. No crear registros de prueba en la BD compartida sin autorización y limpieza planificada.
6. **Activación**: revisión y aprobación independientes; operar con credenciales privilegiadas solo de servidor/SQL Editor, nunca exponer service-role en navegador ni crear una RPC de activación pública. Introducir la versión exacta aprobada y dejar constancia de quién autoriza, por qué y cuándo.
7. **Promoción a main** después de PRE validado, revisando emails: mantener `MANUAL_ONLY` y sin automatizar notificaciones.

## Consultas de comprobación de SOLO LECTURA tras instalación

```sql
select community_id,enabled,rule_version_id,activated_at
from public.compliance_v2_activation;

select id,community_id,version,reason,created_at
from public.compliance_v2_rule_versions
order by community_id,version desc;

select count(*) filter (where compliance_v2_rule_version_id is not null) as snapshots_v2,
       count(*) filter (where compliance_rule_version_id is not null) as snapshots_v1,
       count(*) filter (where state='Cerrada' and compliance_deduction is null) as cierres_sin_snapshot
from public.incidents;
```

Antes de aprobar activar, cero comunidades habilitadas; ningún snapshot v2 nuevo. Registrar los conteos base.

## Activación (solo tras autorización explícita y codebase compatible desplegada)

No ejecutar a ciegas: completar los UUID reales de comunidad, versión ya aprobada y actor autorizado. Verificar que la versión pertenece a la comunidad y que el commit publicado ya interpreta el modo v2. La escritura a `public.compliance_v2_activation` necesita rol privilegiado; no usar credenciales elevadas del cliente.

```sql
begin;
-- INSPECCIONAR y registrar la versión seleccionada antes de esta transacción.
-- Sustituir marcadores únicamente tras la revisión y aprobación.
insert into public.compliance_v2_activation (
  community_id,enabled,rule_version_id,activated_at,activated_by
)
select rv.community_id,true,rv.id,now(),<ACTOR_UUID>::uuid
from public.compliance_v2_rule_versions rv
where rv.community_id=<COMMUNITY_UUID>::uuid
  and rv.id=<RULE_VERSION_UUID>::uuid
on conflict (community_id) do update set
  enabled=excluded.enabled,
  rule_version_id=excluded.rule_version_id,
  activated_at=excluded.activated_at,
  activated_by=excluded.activated_by;
-- Comprobar el resultado, y COMMIT solamente con aprobación.
-- COMMIT;
rollback;
```

**El bloque anterior está deliberadamente configurado para revertir**. No activarlo copiándolo tal cual. Para activación real crear una revisión operacional independiente, documentar la autorización y sustituir el rollback por el commit solo después de comprobar el efecto.

## Rollback funcional inmediato (sin borrar migraciones ni snapshots)

Si el índice activo v2 falla, desactivar primero la puerta de activación, con autorización de operación:

```sql
begin;
update public.compliance_v2_activation
set enabled=false
where community_id=<COMMUNITY_UUID>::uuid and enabled=true;
-- Verificar filas afectadas = 1 antes de commit.
-- COMMIT;
rollback;
```

El rollback de modo vuelve al cálculo v1 para **nuevas operaciones**, pero **no revierte** descuentos v2 ya congelados; los snapshots v2 deben preservarse para trazabilidad. No revertir migraciones destructivamente con expedientes v2 existentes.

## Condiciones de parada

- Si las pruebas del HEAD no son verdes.
- Si no existe copia verificada de datos, o la BD no coincide con migraciones.
- Si el frontend PRE no está desplegado sobre el nuevo esquema.
- Si el usuario ADMIN no puede ver correctamente la configuración y las puntuaciones, o si aparecen errores de permisos/RLS.
- Si hay incoherencias entre puntos confirmados del backend y el índice calculado en el cliente.
- Si existen dudas sobre atribución de viviendas/propietarios o sobre los seguimientos validados.

**PRO permanece en v1 hasta revisión, autorización expresa y finalización de la promoción.**
