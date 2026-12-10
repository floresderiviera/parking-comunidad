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
export function historicalDwellingLabel(row:Row,members:Member[],originalTo:string
):{label:string;verified:boolean}{
  const missing={label:'No identificada',verified:false};
  const snapshot=row.event_snapshot;
  const frozen=snapshot&&typeof snapshot==='object'&&!Array.isArray(snapshot)
    ?snapshot.official_document:null;
  // Old grouped snapshots freeze only plates and description.
  // Never infer historical dwelling from incidents/dwellings current fields.
  if(!row.owner_user_id||!frozen||typeof frozen!=='object'||
     frozen.schema!=='parking-official-document-v1'||
     frozen.community_id!==row.community_id||
     frozen.entity_id!==row.entity_id||
     frozen.event_type!==row.event_type||
     !Number.isFinite(Date.parse(String(frozen.event_at||'')))||
     Date.parse(String(frozen.event_at))!==Date.parse(String(row.event_at))||
     !frozen.case||typeof frozen.case!=='object'||
     !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
       String(frozen.case.ID_Vivienda||'')))return missing;
  const originalOwner=members.some(m=>
    m.community_id===row.community_id&&m.user_id===row.owner_user_id&&
    m.profile_state==='Activo'&&m.membership_state==='Activo'&&
    Array.isArray(m.roles)&&m.roles.includes('PROPIETARIO')&&
    String(m.email||'').trim().toLowerCase()===originalTo.toLowerCase());
  if(!originalOwner)return missing;
  const block=String(frozen.case.Bloque||'').trim().replace(/^Bloque\s*/i,'');
  const floor=String(frozen.case.Planta||'').trim();
  const apartment=String(frozen.case.Apartamento||'').trim();
  const label=block&&floor&&apartment
    ?'Bloque '+block+' · Planta '+floor+' · Puerta '+apartment
    :String(frozen.housing_label||'').trim();
  if(!label||label.length>160||/[<>\r\n]/.test(label)||
     /^(sin vivienda atribuida|no identificada)$/i.test(label))return missing;
  return {label,verified:true};
}
export async function resolveIncidentEmailFields(service:any,row:Row,members:Member[],
  originalTo:string):Promise<IncidentEmailFields>{
  if(!['incident.created','incident.closed'].includes(row.event_type))
    throw new Error('Not an incident email event');
  const incident=value<Row|null>(await service.from('incidents')
    .select('id,community_id,created_at')
    .eq('community_id',row.community_id).eq('id',row.entity_id).maybeSingle(),
    'incident identity');
  if(!incident)throw new Error('Incident not found for email identity');
  const createdAt=String(row.event_type==='incident.created'?row.event_at:incident.created_at||'');
  if(!createdAt||!Number.isFinite(Date.parse(createdAt)))throw new Error('Missing original registration time');
  if(row.event_type==='incident.closed'&&Date.parse(createdAt)>Date.parse(row.event_at))
    throw new Error('Closing time precedes original registration');
  const residence=historicalDwellingLabel(row,members,originalTo);
  return {
    plate:eventMainPlate(row.event_snapshot)||'No consta',
    observedPlate:eventSnapshotPlate(row.event_snapshot,'observed_plate'),
    dwelling:residence.label,createdAt,dwellingVerified:residence.verified
  };
}
