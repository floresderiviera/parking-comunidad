// Read-only housing reference for an authenticated ADMIN/ROOT mail preview.
// Current vehicle registration does NOT prove who owned the car at the event.
// Never feed this label into operational template variables or recipients.
import {eventMainPlate} from './incident-email-fields.ts';

type Row=Record<string,any>;
export type CurrentDwellingReference={
  label:string|null;
  source:'incident-link'|'vehicle-link'|'unique-current-plate'|'none';
};
function read<T>(response:{data:T|null;error:any},label:string):T{
  if(response.error)throw new Error(label+': '+String(response.error.message||response.error));
  return response.data as T;
}
function safeLabel(home:Row|null):string|null{
  if(!home)return null;
  const block=String(home.block||'').trim().replace(/^Bloque\s*/i,'');
  const floor=String(home.floor||'').trim();
  const apartment=String(home.apartment||'').trim();
  const full=block&&floor&&apartment
    ?'Bloque '+block+' · Planta '+floor+' · Puerta '+apartment
    :String(home.display_name||'').trim();
  return full&&full.length<=160&&!/[<>\r\n]/.test(full)?full:null;
}
export async function resolveCurrentIncidentDwellingPreview(
  service:any, dispatch:Row, incident:Row
):Promise<CurrentDwellingReference>{
  const missing:CurrentDwellingReference={label:null,source:'none'};
  const community=String(dispatch.community_id||'');
  if(!community||incident.community_id!==community)return missing;
  const lookupHome=async(id:unknown):Promise<string|null>=>{
    if(!id)return null;
    const home=read<Row|null>(await service.from('dwellings')
      .select('id,community_id,display_name,block,floor,apartment')
      .eq('community_id',community).eq('id',id).maybeSingle(),'current dwelling');
    if(!home||home.community_id!==community)return null;
    return safeLabel(home);
  };
  // Explicit case link takes precedence, whether the case is open or closed.
  const caseLabel=await lookupHome(incident.dwelling_id);
  if(caseLabel)return {label:caseLabel,source:'incident-link'};

  let vehicle:Row|null=null;
  let source:CurrentDwellingReference['source']='none';
  if(incident.vehicle_id){
    vehicle=read<Row|null>(await service.from('vehicles')
      .select('id,community_id,dwelling_id')
      .eq('community_id',community).eq('id',incident.vehicle_id).maybeSingle(),
      'current linked vehicle');
    if(vehicle)source='vehicle-link';
  } else {
    // Match only the original event plate, never the editable case plate.
    const plate=eventMainPlate(dispatch.event_snapshot);
    if(plate){
      const matches=read<Row[]>(await service.from('vehicles')
        .select('id,community_id,dwelling_id,normalized_habitual_plate')
        .eq('community_id',community).eq('normalized_habitual_plate',plate)
        .limit(2),'current registered plate');
      if(matches.length===1){vehicle=matches[0];source='unique-current-plate';}
    }
  }
  if(!vehicle||vehicle.community_id!==community)return missing;
  const label=await lookupHome(vehicle.dwelling_id);
  return label?{label,source}:missing;
}
