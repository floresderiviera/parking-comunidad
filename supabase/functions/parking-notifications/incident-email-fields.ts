// Event-grounded incident identity for both operational mail and read-only previews.
// Never infer historic ownership from current plate->vehicle mappings.
export type IncidentEmailFields={
  plate:string; observedPlate:string|null; dwelling:string;
  createdAt:string; dwellingVerified:boolean
};
type Row=Record<string,any>;
type Member={user_id:string;community_id:string;email:string;
  profile_state:string;membership_state:string;roles:string[]};
function value<T>(res:{data:T|null;error:any},label:string):T{
  if(res.error)throw new Error(label+': '+String(res.error.message||res.error));
  return res.data as T;
}
export function eventSnapshotPlate(snapshot:unknown,kind:'infraction_plate'|'observed_plate'):string|null{
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))return null;
  const raw=(snapshot as Record<string,unknown>)[kind];
  if(typeof raw!=='string')return null;
  const plate=raw.toUpperCase().replace(/[^A-Z0-9]/g,'');
  return /^[A-Z0-9]{2,12}$/.test(plate)?plate:null;
}
export function eventMainPlate(snapshot:unknown):string|null{
  return eventSnapshotPlate(snapshot,'infraction_plate')||
    eventSnapshotPlate(snapshot,'observed_plate');
}
export function historicalDwellingLabel(row:Row,incident:Row,home:Row|null,
  members:Member[],originalTo:string):{label:string;verified:boolean}{
  const missing={label:'No identificada',verified:false};
  if(!row.owner_user_id||!incident.dwelling_id||
     incident.dwelling_attributed_late===true||
     row.owner_user_id!==incident.responsible_at_event_user_id||
     !home||home.id!==incident.dwelling_id||home.community_id!==row.community_id||
     home.responsible_user_id!==row.owner_user_id)return missing;
  const toOwner=members.some(m=>
    m.community_id===row.community_id&&m.user_id===row.owner_user_id&&
    m.profile_state==='Activo'&&m.membership_state==='Activo'&&
    Array.isArray(m.roles)&&m.roles.includes('PROPIETARIO')&&
    String(m.email||'').trim().toLowerCase()===originalTo.toLowerCase());
  if(!toOwner)return missing;
  const block=String(home.block||'').trim().replace(/^Bloque\s*/i,'');
  const floor=String(home.floor||'').trim();
  const apartment=String(home.apartment||'').trim();
  const label=block&&floor&&apartment?
    'Bloque '+block+' · Planta '+floor+' · Puerta '+apartment:
    String(home.display_name||'').trim();
  if(!label||label.length>160||/[<>\r\n]/.test(label))return missing;
  return {label,verified:true};
}
export async function resolveIncidentEmailFields(service:any,row:Row,members:Member[],
  originalTo:string):Promise<IncidentEmailFields>{
  if(!['incident.created','incident.closed'].includes(row.event_type))
    throw new Error('Not an incident email event');
  const incident=value<Row|null>(await service.from('incidents')
    .select('id,community_id,dwelling_id,dwelling_attributed_late,responsible_at_event_user_id,created_at')
    .eq('community_id',row.community_id).eq('id',row.entity_id).maybeSingle(),
    'incident identity');
  if(!incident)throw new Error('Incident not found for email identity');
  // Created_at is the original case registration; closure event_at is closure.
  const createdAt=String(row.event_type==='incident.created'?row.event_at:incident.created_at||'');
  if(!createdAt||!Number.isFinite(Date.parse(createdAt)))throw new Error('Missing original registration time');
  if(row.event_type==='incident.closed'&&Date.parse(createdAt)>Date.parse(row.event_at))
    throw new Error('Closing time precedes original registration');
  let home:Row|null=null;
  if(row.owner_user_id&&incident.dwelling_id&&!incident.dwelling_attributed_late&&
     row.owner_user_id===incident.responsible_at_event_user_id){
    home=value<Row|null>(await service.from('dwellings')
      .select('id,community_id,display_name,block,floor,apartment,responsible_user_id')
      .eq('community_id',row.community_id).eq('id',incident.dwelling_id).maybeSingle(),
      'historical dwelling');
  }
  const residence=historicalDwellingLabel(row,incident,home,members,originalTo);
  return {
    plate:eventMainPlate(row.event_snapshot)||'No consta',
    observedPlate:eventSnapshotPlate(row.event_snapshot,'observed_plate'),
    dwelling:residence.label,createdAt,dwellingVerified:residence.verified
  };
}
