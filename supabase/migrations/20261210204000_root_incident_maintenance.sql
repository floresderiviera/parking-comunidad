-- ROOT-only incident correction and non-destructive merge.
-- This migration defines the operation only. Applying it to the shared PRE/PRO
-- Supabase instance requires a separate explicit release authorization.

alter table public.incidents
  add column if not exists merged_into_incident_id uuid
    references public.incidents(id) on delete restrict,
  add column if not exists merged_at timestamptz,
  add column if not exists merged_by uuid
    references public.profiles(user_id) on delete set null,
  add column if not exists merge_reason text,
  add column if not exists merged_followup_id uuid
    references public.incident_followups(id) on delete restrict;

alter table public.incidents
  drop constraint if exists incidents_merge_not_self;
alter table public.incidents
  add constraint incidents_merge_not_self
  check (merged_into_incident_id is null or merged_into_incident_id <> id);

create index if not exists incidents_merged_into_idx
  on public.incidents(merged_into_incident_id)
  where merged_into_incident_id is not null;

comment on column public.incidents.merged_into_incident_id is
  'ROOT audit link. Absorbed incidents remain stored and immutable as historical records; active views exclude them.';
comment on column public.incidents.merged_followup_id is
  'Synthetic follow-up in the surviving incident that represents the absorbed incident original occurrence.';

create or replace function private.parking_root_incident_maintenance_fingerprint(
  p_primary uuid,
  p_secondary uuid,
  p_patch jsonb,
  p_reason text
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(jsonb_build_object(
    'primary', (select to_jsonb(i) from public.incidents i where i.id=p_primary),
    'secondary', (select to_jsonb(i) from public.incidents i where i.id=p_secondary),
    'followups', (
      select coalesce(jsonb_agg(to_jsonb(f) order by f.occurred_at,f.id),'[]'::jsonb)
        from public.incident_followups f
       where f.incident_id=p_primary or (p_secondary is not null and f.incident_id=p_secondary)
    ),
    'files', (
      select coalesce(jsonb_agg(to_jsonb(fo) order by fo.created_at,fo.id),'[]'::jsonb)
        from public.file_objects fo
       where fo.incident_id=p_primary
          or (p_secondary is not null and fo.incident_id=p_secondary)
          or fo.followup_id in (
            select f.id from public.incident_followups f
             where f.incident_id=p_primary or (p_secondary is not null and f.incident_id=p_secondary)
          )
    ),
    'grouped', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',d.id,'event_type',d.event_type,'state',d.state,
        'release_state',d.release_state,'locked_until',d.locked_until,
        'sent_at',d.sent_at,'event_snapshot',d.event_snapshot
      ) order by d.id),'[]'::jsonb)
        from public.parking_notification_dispatch d
       where d.entity_id=p_primary or (p_secondary is not null and d.entity_id=p_secondary)
    ),
    'legacy', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',o.id,'event_type',o.event_type,'state',o.state,
        'locked_until',o.locked_until,'sent_at',o.sent_at
      ) order by o.id),'[]'::jsonb)
        from public.parking_notification_outbox o
       where o.entity_id=p_primary or (p_secondary is not null and o.entity_id=p_secondary)
    ),
    'patch',coalesce(p_patch,'{}'::jsonb),
    'reason',coalesce(p_reason,'')
  )::text);
$$;

revoke all on function private.parking_root_incident_maintenance_fingerprint(uuid,uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function private.parking_root_incident_maintenance_fingerprint(uuid,uuid,jsonb,text)
  to service_role;

create or replace function public.parking_root_incident_maintenance(
  p_community_id uuid,
  p_primary_incident_id uuid,
  p_secondary_incident_id uuid default null,
  p_patch jsonb default '{}'::jsonb,
  p_reason text default '',
  p_apply boolean default false,
  p_expected_fingerprint text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_primary public.incidents%rowtype;
  v_secondary public.incidents%rowtype;
  v_patch jsonb := coalesce(p_patch,'{}'::jsonb);
  v_reason text := btrim(coalesce(p_reason,''));
  v_invalid_key text;
  v_fingerprint text;
  v_current_fingerprint text;
  v_actor_email text := '';
  v_synthetic public.incident_followups%rowtype;
  v_primary_followups integer := 0;
  v_secondary_followups integer := 0;
  v_secondary_files integer := 0;
  v_grouped_unsent integer := 0;
  v_grouped_sent integer := 0;
  v_legacy_unsent integer := 0;
  v_legacy_sent integer := 0;
  v_attempts_after integer := 1;
  v_plan jsonb;
  v_before jsonb;
  v_after jsonb;
  v_collision_date date;
begin
  if not private.is_root() then
    raise exception 'ROOT required';
  end if;
  if p_community_id is null or p_primary_incident_id is null then
    raise exception 'Comunidad e incidencia principal son obligatorias.';
  end if;
  if char_length(v_reason)<8 then
    raise exception 'El motivo ROOT debe tener al menos 8 caracteres.';
  end if;
  if jsonb_typeof(v_patch)<>'object' then
    raise exception 'El parche ROOT debe ser un objeto JSON.';
  end if;

  select k.key into v_invalid_key
    from jsonb_object_keys(v_patch) as k(key)
   where k.key not in (
     'observed_plate','infraction_plate','authorized_plate','related_plate',
     'type','situation','cause','description','priority'
   )
   limit 1;
  if v_invalid_key is not null then
    raise exception 'Campo no editable por ROOT: %',v_invalid_key;
  end if;

  if v_patch ? 'observed_plate' then
    v_patch:=jsonb_set(v_patch,'{observed_plate}',to_jsonb(coalesce(public.normalize_plate(v_patch->>'observed_plate'),'')),true);
  end if;
  if v_patch ? 'infraction_plate' then
    v_patch:=jsonb_set(v_patch,'{infraction_plate}',to_jsonb(coalesce(public.normalize_plate(v_patch->>'infraction_plate'),'')),true);
  end if;
  if v_patch ? 'authorized_plate' then
    v_patch:=jsonb_set(v_patch,'{authorized_plate}',to_jsonb(coalesce(public.normalize_plate(v_patch->>'authorized_plate'),'')),true);
  end if;
  if v_patch ? 'related_plate' then
    v_patch:=jsonb_set(v_patch,'{related_plate}',to_jsonb(coalesce(public.normalize_plate(v_patch->>'related_plate'),'')),true);
  end if;
  if v_patch ? 'type' and btrim(coalesce(v_patch->>'type',''))='' then
    raise exception 'El tipo no puede quedar vacío.';
  end if;
  if v_patch ? 'description' and btrim(coalesce(v_patch->>'description',''))='' then
    raise exception 'La descripción no puede quedar vacía.';
  end if;
  if v_patch ? 'priority' and coalesce(v_patch->>'priority','') not in ('Normal','Atención','Alta','Crítica') then
    raise exception 'Prioridad ROOT no válida.';
  end if;
  if p_secondary_incident_id is not null and v_patch ? 'priority' then
    raise exception 'La prioridad se deriva de intentos durante una unificación; corrígela en una operación separada.';
  end if;

  if p_apply then
    perform pg_advisory_xact_lock(hashtextextended(
      least(p_primary_incident_id::text,coalesce(p_secondary_incident_id::text,p_primary_incident_id::text)),0));
    if p_secondary_incident_id is not null then
      perform pg_advisory_xact_lock(hashtextextended(
        greatest(p_primary_incident_id::text,p_secondary_incident_id::text),0));
    end if;
    select * into v_primary from public.incidents
     where id=p_primary_incident_id and community_id=p_community_id for update;
  else
    select * into v_primary from public.incidents
     where id=p_primary_incident_id and community_id=p_community_id;
  end if;
  if not found then raise exception 'Incidencia principal no encontrada en la comunidad.'; end if;
  if v_primary.merged_into_incident_id is not null then
    raise exception 'La incidencia principal ya fue absorbida por otra.';
  end if;

  if p_secondary_incident_id is not null then
    if p_secondary_incident_id=p_primary_incident_id then
      raise exception 'Principal y secundaria deben ser diferentes.';
    end if;
    if p_apply then
      select * into v_secondary from public.incidents
       where id=p_secondary_incident_id and community_id=p_community_id for update;
    else
      select * into v_secondary from public.incidents
       where id=p_secondary_incident_id and community_id=p_community_id;
    end if;
    if not found then raise exception 'Incidencia secundaria no encontrada en la comunidad.'; end if;
    if v_secondary.merged_into_incident_id is not null then
      raise exception 'La incidencia secundaria ya fue absorbida.';
    end if;
    if v_secondary.occurred_at<v_primary.occurred_at then
      raise exception 'La incidencia principal debe ser la ocurrencia más antigua.';
    end if;
    if exists(select 1 from public.incidents i where i.merged_into_incident_id=v_secondary.id) then
      raise exception 'La secundaria ya contiene incidencias absorbidas; no se permiten cadenas de merge.';
    end if;
    if exists(select 1 from public.parking_notification_dispatch d
      where d.entity_id=v_secondary.id and d.event_type like 'incident.%' and d.state='sending')
      or exists(select 1 from public.parking_notification_outbox o
      where o.entity_id=v_secondary.id and o.event_type like 'incident.%' and o.state='sending') then
      raise exception 'La secundaria tiene una notificación en envío; conciliar antes de unificar.';
    end if;

    -- The current model permits at most one follow-up per incident/Madrid day.
    -- Fail before preview/apply if combining both histories would violate that
    -- invariant. The original primary occurrence is not a follow-up; the
    -- secondary original occurrence becomes one synthetic follow-up.
    select x.day into v_collision_date
      from (
        select f.occurred_date as day
          from public.incident_followups f
         where f.incident_id=v_primary.id
        union all
        select (v_secondary.occurred_at at time zone 'Europe/Madrid')::date
        union all
        select f.occurred_date
          from public.incident_followups f
         where f.incident_id=v_secondary.id
      ) x
     group by x.day
    having count(*)>1
     order by x.day
     limit 1;
    if v_collision_date is not null then
      raise exception 'La unificación produciría más de un seguimiento el mismo día (%). Revisión manual requerida.',
        to_char(v_collision_date,'DD/MM/YYYY');
    end if;
  end if;

  if p_apply then
    perform 1 from public.parking_notification_dispatch d
      where d.entity_id in (p_primary_incident_id,p_secondary_incident_id) for update;
    perform 1 from public.parking_notification_outbox o
      where o.entity_id in (p_primary_incident_id,p_secondary_incident_id) for update;
  end if;

  v_fingerprint:=private.parking_root_incident_maintenance_fingerprint(
    p_primary_incident_id,p_secondary_incident_id,v_patch,v_reason);

  select count(*) into v_primary_followups from public.incident_followups
   where incident_id=v_primary.id;
  if p_secondary_incident_id is not null then
    select count(*) into v_secondary_followups from public.incident_followups
     where incident_id=v_secondary.id;
    select count(*) into v_secondary_files
      from public.file_objects fo
     where fo.incident_id=v_secondary.id
        or fo.followup_id in (
          select f.id from public.incident_followups f
           where f.incident_id=v_secondary.id
        );
    select count(*) filter(where state in ('pending','failed')),
           count(*) filter(where state='sent')
      into v_grouped_unsent,v_grouped_sent
      from public.parking_notification_dispatch
     where entity_id=v_secondary.id and event_type like 'incident.%';
    select count(*) filter(where state in ('pending','failed')),
           count(*) filter(where state='sent')
      into v_legacy_unsent,v_legacy_sent
      from public.parking_notification_outbox
     where entity_id=v_secondary.id and event_type like 'incident.%';
  end if;
  v_attempts_after:=1+v_primary_followups+
    case when p_secondary_incident_id is null then 0 else 1+v_secondary_followups end;

  v_before:=jsonb_build_object(
    'observed_plate',v_primary.observed_plate,
    'infraction_plate',v_primary.infraction_plate,
    'authorized_plate',v_primary.authorized_plate,
    'related_plate',v_primary.related_plate,
    'type',v_primary.type,'situation',v_primary.situation,'cause',v_primary.cause,
    'description',v_primary.description,'priority',v_primary.priority
  );
  v_after:=v_before||v_patch;

  v_plan:=jsonb_build_object(
    'ok',true,'readOnly',not p_apply,'rootOnly',true,
    'apply',p_apply,'fingerprint',v_fingerprint,
    'communityId',p_community_id,
    'primaryId',v_primary.id,'secondaryId',p_secondary_incident_id,
    'reason',v_reason,'before',v_before,'after',v_after,'patch',v_patch,
    'primaryState',v_primary.state,
    'secondaryState',case when p_secondary_incident_id is null then null else v_secondary.state end,
    'primaryFollowups',v_primary_followups,
    'secondaryFollowups',v_secondary_followups,
    'secondaryDirectEvidence',v_secondary_files,
    'attemptsAfter',v_attempts_after,
    'groupedUnsentToObsolete',v_grouped_unsent,
    'groupedSentPreserved',v_grouped_sent,
    'legacyUnsentToObsolete',v_legacy_unsent,
    'legacySentPreserved',v_legacy_sent,
    'sealedArtifactsPreserved',true,
    'historicalPdfRegenerated',false,
    'warnings',jsonb_build_array(
      'Los PDF y snapshots sellados existentes no se reescriben.',
      'Las notificaciones ya enviadas se conservan; las pendientes/fallidas de la secundaria quedan obsoletas.',
      'La secundaria permanece almacenada y auditada, pero deja de aparecer como expediente activo.'
    )
  );

  if not p_apply then
    return v_plan;
  end if;

  if coalesce(p_expected_fingerprint,'')='' or p_expected_fingerprint<>v_fingerprint then
    raise exception 'La incidencia cambió después de la previsualización. Vuelve a revisar el plan.';
  end if;

  update public.incidents i set
    observed_plate=case when v_patch?'observed_plate' then nullif(v_patch->>'observed_plate','') else i.observed_plate end,
    infraction_plate=case when v_patch?'infraction_plate' then nullif(v_patch->>'infraction_plate','') else i.infraction_plate end,
    authorized_plate=case when v_patch?'authorized_plate' then nullif(v_patch->>'authorized_plate','') else i.authorized_plate end,
    related_plate=case when v_patch?'related_plate' then nullif(v_patch->>'related_plate','') else i.related_plate end,
    type=case when v_patch?'type' then btrim(v_patch->>'type') else i.type end,
    situation=case when v_patch?'situation' then nullif(btrim(v_patch->>'situation'),'') else i.situation end,
    cause=case when v_patch?'cause' then nullif(btrim(v_patch->>'cause'),'') else i.cause end,
    description=case when v_patch?'description' then btrim(v_patch->>'description') else i.description end,
    priority=case when v_patch?'priority' then v_patch->>'priority' else i.priority end,
    updated_at=now()
   where i.id=v_primary.id
   returning * into v_primary;

  if p_secondary_incident_id is not null then
    insert into public.incident_followups(
      community_id,incident_id,event_id,followup_event_id,occurred_at,created_by,attempt_number,
      observed_plate,authorized_plate,control_origin,origin_state,situation,
      related_dwelling_id,related_vehicle_id,related_plate,observation,photo_url,created_at,relation_key
    ) values (
      v_primary.community_id,v_primary.id,v_primary.event_id,
      coalesce(nullif(v_secondary.event_id,''),'ROOT_MERGE:'||v_secondary.id::text),
      v_secondary.occurred_at,v_secondary.created_by,999999,
      v_secondary.observed_plate,v_secondary.authorized_plate,v_secondary.control_origin,
      v_secondary.origin_state,v_secondary.situation,v_secondary.related_dwelling_id,
      v_secondary.related_vehicle_id,v_secondary.related_plate,
      'Incidencia absorbida por ROOT ('||v_secondary.id::text||'). '||
        coalesce(v_secondary.description,'')||' · Motivo: '||v_reason,
      v_secondary.photo_url,v_secondary.created_at,
      'ROOT_MERGE:'||v_secondary.id::text
    ) returning * into v_synthetic;

    update public.file_objects fo set
      incident_id=null,
      followup_id=v_synthetic.id,
      metadata=coalesce(fo.metadata,'{}'::jsonb)||jsonb_build_object(
        'root_merge_from_incident_id',v_secondary.id::text,
        'root_merge_into_incident_id',v_primary.id::text,
        'root_merge_evidence_kind','absorbed-original'
      )
     where fo.incident_id=v_secondary.id and fo.followup_id is null;

    -- Existing evidence attached to secondary follow-ups keeps the same
    -- storage object and followup_id. If it also carried the secondary
    -- incident_id, re-point that redundant incident reference to the survivor.
    update public.file_objects fo set
      incident_id=case when fo.incident_id=v_secondary.id then v_primary.id else fo.incident_id end,
      metadata=coalesce(fo.metadata,'{}'::jsonb)||jsonb_build_object(
        'root_merge_from_incident_id',v_secondary.id::text,
        'root_merge_into_incident_id',v_primary.id::text,
        'root_merge_evidence_kind','absorbed-followup'
      )
     where fo.followup_id in (
       select f.id from public.incident_followups f
        where f.incident_id=v_secondary.id
     );

    update public.incident_followups f set
      incident_id=v_primary.id,
      relation_key='ROOT_MERGE:'||v_secondary.id::text||':'||f.id::text
     where f.incident_id=v_secondary.id;

    with ordered as (
      select f.id,row_number() over(order by f.occurred_at,f.id)+1 as n
        from public.incident_followups f
       where f.incident_id=v_primary.id
    )
    update public.incident_followups f
       set attempt_number=o.n
      from ordered o
     where f.id=o.id;

    update public.incidents i set
      attempts=(select 1+count(*) from public.incident_followups f where f.incident_id=i.id),
      last_followup_at=(select max(f.occurred_at) from public.incident_followups f where f.incident_id=i.id),
      priority=case when i.state='Abierta' then
        case
          when (select 1+count(*) from public.incident_followups f where f.incident_id=i.id)>=7 then 'Crítica'
          when (select 1+count(*) from public.incident_followups f where f.incident_id=i.id)>=5 then 'Alta'
          when (select 1+count(*) from public.incident_followups f where f.incident_id=i.id)>=3 then 'Atención'
          else 'Normal'
        end
        else i.priority
      end,
      updated_at=now()
     where i.id=v_primary.id
     returning * into v_primary;

    update public.incidents set
      merged_into_incident_id=v_primary.id,
      merged_at=now(),
      merged_by=(select auth.uid()),
      merge_reason=v_reason,
      merged_followup_id=v_synthetic.id,
      updated_at=now()
     where id=v_secondary.id;

    update public.parking_notification_dispatch set
      state='obsolete',locked_until=null,
      last_error='ROOT merge into incident '||v_primary.id::text||': '||left(v_reason,240)
     where entity_id=v_secondary.id and event_type like 'incident.%'
       and state in ('pending','failed');

    update public.parking_notification_outbox set
      state='obsolete',locked_until=null,
      last_error='ROOT merge into incident '||v_primary.id::text||': '||left(v_reason,240)
     where entity_id=v_secondary.id and event_type like 'incident.%'
       and state in ('pending','failed');
  end if;

  select coalesce(p.email,'') into v_actor_email
    from public.profiles p where p.user_id=(select auth.uid());

  if v_patch<>'{}'::jsonb then
    insert into public.audit_log(
      community_id,occurred_at,user_id,actor_user_id,actor_email,
      action,entity,entity_id,observations,metadata,source
    ) values (
      p_community_id,now(),(select auth.uid()),(select auth.uid()),v_actor_email,
      'ROOT_INCIDENT_CORRECTION','INCIDENT',v_primary.id,
      'Corrección ROOT auditada. '||v_reason,
      jsonb_build_object('before',v_before,'after',v_after,'patch',v_patch,
        'fingerprint',v_fingerprint),
      'APPLICATION'
    );
  end if;

  if p_secondary_incident_id is not null then
    insert into public.audit_log(
      community_id,occurred_at,user_id,actor_user_id,actor_email,
      action,entity,entity_id,observations,metadata,source
    ) values
    (
      p_community_id,now(),(select auth.uid()),(select auth.uid()),v_actor_email,
      'ROOT_INCIDENT_MERGE','INCIDENT',v_primary.id,
      'Unificación ROOT no destructiva. '||v_reason,
      jsonb_build_object(
        'secondaryIncidentId',v_secondary.id,'syntheticFollowupId',v_synthetic.id,
        'secondarySnapshot',to_jsonb(v_secondary),'attemptsAfter',v_primary.attempts,
        'groupedSentPreserved',v_grouped_sent,'legacySentPreserved',v_legacy_sent,
        'sealedArtifactsPreserved',true,'historicalPdfRegenerated',false,
        'fingerprint',v_fingerprint
      ),'APPLICATION'
    ),
    (
      p_community_id,now(),(select auth.uid()),(select auth.uid()),v_actor_email,
      'ROOT_INCIDENT_ABSORBED','INCIDENT',v_secondary.id,
      'Incidencia absorbida sin borrado físico por ROOT. '||v_reason,
      jsonb_build_object('mergedIntoIncidentId',v_primary.id,
        'syntheticFollowupId',v_synthetic.id,'fingerprint',v_fingerprint),
      'APPLICATION'
    );
  end if;

  v_current_fingerprint:=private.parking_root_incident_maintenance_fingerprint(
    p_primary_incident_id,null,'{}'::jsonb,v_reason);

  return v_plan||jsonb_build_object(
    'readOnly',false,'apply',true,'applied',true,
    'syntheticFollowupId',case when p_secondary_incident_id is null then null else v_synthetic.id end,
    'attemptsAfter',v_primary.attempts,
    'postApplyFingerprint',v_current_fingerprint
  );
end;
$$;

revoke all on function public.parking_root_incident_maintenance(uuid,uuid,uuid,jsonb,text,boolean,text)
  from public,anon;
grant execute on function public.parking_root_incident_maintenance(uuid,uuid,uuid,jsonb,text,boolean,text)
  to authenticated,service_role;

comment on function public.parking_root_incident_maintenance(uuid,uuid,uuid,jsonb,text,boolean,text) is
  'ROOT-only preview/apply correction and non-destructive incident merge. No state transition, no new email event, immutable sent snapshots/PDFs preserved.';
