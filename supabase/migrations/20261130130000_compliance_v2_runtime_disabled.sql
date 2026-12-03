-- v2 runtime gate, staged with enabled=false by default.
-- CRITICAL: PRE and PRO share one Supabase database. Do not apply remotely before release approval.
-- Depends on compliance_v2_draft_only and compliance_v2_staged_components.
-- Adds a disabled v2 snapshot trigger, retains original v1 trigger unchanged.

alter table public.incidents
  add column if not exists compliance_v2_rule_version_id uuid
  references public.compliance_v2_rule_versions(id) on delete restrict;

comment on column public.incidents.compliance_v2_rule_version_id is
 'Non-null only for v2 closure snapshots. Historical v1 closure snapshots remain unchanged.';

create or replace function public.parking_get_compliance_v2_mode(p_community_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  activation public.compliance_v2_activation%rowtype;
  policy public.compliance_v2_rule_versions%rowtype;
begin
  if not (private.is_root() or private.is_community_member(p_community_id)) then
    raise exception 'No tienes permisos para consultar este índice.';
  end if;
  select * into activation
    from public.compliance_v2_activation where community_id=p_community_id;
  if coalesce(activation.enabled,false) then
    select * into policy from public.compliance_v2_rule_versions
      where id=activation.rule_version_id and community_id=p_community_id;
    if not found then
      raise exception 'Índice v2 habilitado sin versión válida.';
    end if;
    return jsonb_build_object(
      'enabled',true,'version',policy.version,'rule_version_id',policy.id,
      'rules',policy.rules,'activated_at',activation.activated_at
    );
  end if;
  return jsonb_build_object(
    'enabled',false,'version',0,'rules',private.default_compliance_rules_v2()
  );
end;
$$;
revoke all on function public.parking_get_compliance_v2_mode(uuid) from public, anon;
grant execute on function public.parking_get_compliance_v2_mode(uuid) to authenticated, service_role;

create or replace function private.capture_incident_compliance_v2()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  activation public.compliance_v2_activation%rowtype;
  policy public.compliance_v2_rule_versions%rowtype;
  recurrence_exists boolean := false;
  excluded boolean;
  deduction integer;
begin
  -- Preserve all historical closure snapshots. Only newly closed cases can receive v2.
  if new.state is distinct from 'Cerrada' then
    return new;
  end if;
  if tg_op='UPDATE' and old.state='Cerrada' then
    return new;
  end if;

  select * into activation from public.compliance_v2_activation
   where community_id=new.community_id and enabled=true;
  if not found then
    return new; -- Normal v1 behavior remains in force.
  end if;
  select * into policy from public.compliance_v2_rule_versions
   where id=activation.rule_version_id and community_id=new.community_id;
  if not found then
    raise exception 'Versión v2 activa inválida para la comunidad.';
  end if;

  excluded := coalesce(new.close_action,'') in
    ('','Sin actuación','Datos corregidos','Anulada','Anulado','Infundada','Infundado');
  if not excluded
     and new.responsible_at_event_user_id is not null
     and nullif(btrim(coalesce(new.type,'')),'') is not null then
    select exists(
      select 1 from public.incidents prior
       where prior.community_id=new.community_id
         and prior.id<>new.id
         and prior.responsible_at_event_user_id=new.responsible_at_event_user_id
         and prior.type=new.type
         and prior.state='Cerrada'
         and coalesce(prior.close_action,'') not in
           ('','Sin actuación','Datos corregidos','Anulada','Anulado','Infundada','Infundado')
         and prior.occurred_at >= new.occurred_at -
           make_interval(days => (policy.rules->>'recurrence_days')::integer)
         and (prior.occurred_at < new.occurred_at or
           (prior.occurred_at=new.occurred_at and prior.id::text < new.id::text))
         and (new.event_id is null or prior.event_id is distinct from new.event_id)
    ) into recurrence_exists;
  end if;

  deduction := case when excluded then 0 else
    private.compliance_v2_confirmed_points(
      new.initial_priority,recurrence_exists,policy.rules
    ) end;
  new.compliance_deduction := deduction;
  new.compliance_outcome := case when excluded then 'EXCLUDED' else 'CONFIRMED' end;
  new.compliance_scored_at := coalesce(new.closed_at,now());
  new.compliance_v2_rule_version_id := policy.id;
  new.compliance_rule_version_id := null; -- Do not mislabel v2 as a v1 snapshot.
  return new;
end;
$$;
revoke all on function private.capture_incident_compliance_v2() from public, anon, authenticated;

drop trigger if exists zz_incidents_capture_compliance_v2 on public.incidents;
create trigger zz_incidents_capture_compliance_v2
before insert or update of state,close_action,priority,attempts on public.incidents
for each row execute function private.capture_incident_compliance_v2();

-- No activation records inserted. Existing records remain v1.
-- Enabling v2 requires a separately approved, audited service-role change
-- AND a compatible frontend deployment. Do not flip the flag from the ADMIN UI.
