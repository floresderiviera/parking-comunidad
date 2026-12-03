-- Single-message recipient routing. Apply AFTER 20261203000000_parking_recovery_queue.sql.
-- PRE and PRO share one database. Does NOT rewrite historical outbox or obsolete records.
-- Routing:
-- incident.created/incident.closed -> one responsible owner, admin mailbox in CC at delivery
-- request.created/weekly.report -> one primary ADMIN, admin mailbox in CC at delivery
-- request.resolved -> one responsible owner, admin mailbox in CC at delivery
-- Owner-less events fail closed: do not disclose the incident to unrelated users.

create or replace function private.parking_queue_notification(
  target_community uuid, target_event text, target_entity uuid,
  target_owner uuid default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  primary_admin uuid;
  owner_id uuid;
begin
  if target_event in ('incident.created','incident.closed','request.resolved') then
    owner_id := target_owner;
    if owner_id is null then
      -- Do not send sensitive owner case details to another household.
      return;
    end if;
    insert into public.parking_notification_outbox
      (community_id,event_type,entity_id,recipient_user_id,recipient_email,recipient_kind)
    select target_community,target_event,target_entity,p.user_id,lower(trim(p.email)),'OWNER'
      from public.profiles p
     where p.user_id=owner_id and p.state='Activo'
       and p.email~* '^[^ @]+@[^ @]+[.][^ @]+$'
       and exists (
         select 1 from public.community_members cm
          where cm.community_id=target_community
            and cm.user_id=p.user_id and cm.state='Activo'
       )
    on conflict (community_id,event_type,entity_id,recipient_email) do nothing;
  elsif target_event = 'request.created' then
    -- Choose a single administrative destination; prefer a different mailbox
    -- from the mandated CC sender. Deterministic ordering avoids duplicates.
    select cm.user_id into primary_admin
      from public.community_members cm
      join public.profiles p on p.user_id=cm.user_id
     where cm.community_id=target_community and cm.state='Activo'
       and 'ADMIN'=any(cm.roles) and p.state='Activo'
       and p.email~* '^[^ @]+@[^ @]+[.][^ @]+$'
     order by case when lower(trim(p.email)) = 'parkinggestioncomunidad@gmail.com' then 1 else 0 end,
              lower(trim(p.email)), cm.user_id
     limit 1;

    if primary_admin is null then return; end if;
    insert into public.parking_notification_outbox
      (community_id,event_type,entity_id,recipient_user_id,recipient_email,recipient_kind)
    select target_community,target_event,target_entity,p.user_id,lower(trim(p.email)),'ADMIN'
      from public.profiles p where p.user_id=primary_admin
    on conflict (community_id,event_type,entity_id,recipient_email) do nothing;
  else
    raise exception 'Unsupported parking notification event %', target_event;
  end if;
end;
$$;

revoke all on function private.parking_queue_notification(uuid,text,uuid,uuid)
 from public,anon,authenticated;
grant execute on function private.parking_queue_notification(uuid,text,uuid,uuid)
 to service_role;

-- Incident owner is snapshotted on the original event, not inferred retroactively.
create or replace function private.parking_emit_incident_event()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op='INSERT' then
    perform private.parking_queue_notification(
      new.community_id,'incident.created',new.id,new.responsible_at_event_user_id
    );
  elsif old.state is distinct from new.state and new.state='Cerrada' then
    perform private.parking_queue_notification(
      new.community_id,'incident.closed',new.id,new.responsible_at_event_user_id
    );
  end if;
  return null;
end;
$$;
revoke all on function private.parking_emit_incident_event() from public;

create or replace function private.parking_queue_weekly_report(report_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  r public.parking_weekly_reports%rowtype;
begin
  select * into r from public.parking_weekly_reports
   where id=report_id and state='ready' and attachment_path is not null;
  if not found then raise exception 'Weekly report not ready'; end if;

  insert into public.parking_notification_outbox
   (community_id,event_type,entity_id,recipient_user_id,recipient_email,recipient_kind,attachment_path)
  select r.community_id,'weekly.report',r.id,p.user_id,lower(trim(p.email)),'ADMIN',r.attachment_path
    from public.community_members cm
    join public.profiles p on p.user_id=cm.user_id
   where cm.community_id=r.community_id and cm.state='Activo'
     and p.state='Activo' and 'ADMIN'=any(cm.roles)
     and p.email~* '^[^ @]+@[^ @]+[.][^ @]+$'
   order by case when lower(trim(p.email)) = 'parkinggestioncomunidad@gmail.com' then 1 else 0 end,
            lower(trim(p.email)), cm.user_id
   limit 1
  on conflict (community_id,event_type,entity_id,recipient_email) do nothing;
end;
$$;
revoke all on function private.parking_queue_weekly_report(uuid) from public,anon,authenticated;
grant execute on function private.parking_queue_weekly_report(uuid) to service_role;
