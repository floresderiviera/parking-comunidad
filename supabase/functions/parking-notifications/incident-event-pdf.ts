// Strictly server-side immutable event snapshot PDF. No browser APIs, third-party
// CDN, photos or live state lookups. Each original event is rendered exactly once.
export type IncidentPdfEvent={
  id:string;community_id:string;entity_id:string;
  event_type:'incident.created'|'incident.closed';event_at:string;
  type_label:string|null;state_label:string|null;
  event_snapshot?:Record<string,unknown>|null;
};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function ascii(value:unknown,limit=900):string{
  return String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[^\x20-\x7e]/g,' ').replace(/\s+/g,' ').trim().slice(0,limit);
}
function literal(text:string){return text.replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');}
function wrapLine(text:string,max=85){
  const words=ascii(text).split(' '),lines:string[]=[];let line='';
  for(const word of words){
    if(!word)continue;
    if(word.length>max){if(line){lines.push(line);line='';}for(let i=0;i<word.length;i+=max)lines.push(word.slice(i,i+max));continue;}
    if(line.length+word.length+1>max){lines.push(line);line=word;}else line+=(line?' ':'')+word;
  }
  if(line)lines.push(line);
  return lines;
}
export function generateIncidentEventPdf(row:IncidentPdfEvent):Uint8Array{
  if(!UUID.test(row.id)||!UUID.test(row.community_id)||!UUID.test(row.entity_id)||
      !['incident.created','incident.closed'].includes(row.event_type))
    throw new Error('Invalid event PDF identifier');
  const snapshot=row.event_snapshot;
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))
    throw new Error('Missing immutable incident event snapshot');
  const when=new Date(row.event_at);
  if(!Number.isFinite(when.getTime()))throw new Error('Invalid event PDF timestamp');
  const at=new Intl.DateTimeFormat('es-ES',{
    timeZone:'Europe/Madrid',dateStyle:'short',timeStyle:'short'
  }).format(when);
  const title=row.event_type==='incident.created'?'REGISTRO DE INCIDENCIA':'CIERRE DE INCIDENCIA';
  const lines=[
    'Referencia: '+row.entity_id,
    'Evento: '+title,
    'Fecha del evento (Madrid): '+at,
    'Tipo: '+ascii(row.type_label),
    'Estado al evento: '+ascii(row.state_label),
    'Matricula observada: '+ascii(snapshot.observed_plate),
    'Matricula de infraccion: '+ascii(snapshot.infraction_plate),
    'Descripcion registrada: '+ascii(snapshot.description),
    ...(row.event_type==='incident.closed'?[
      'Actuacion al cierre: '+ascii(snapshot.close_action),
      'Observaciones de cierre: '+ascii(snapshot.close_comment)
    ]:[])
  ].filter(x=>!x.endsWith(': '));
  const rendered=lines.flatMap(x=>wrapLine(x,90)).slice(0,47);
  const commands=[
    '0.68 0.94 0.86 rg','0 741 595 101 re f',
    '0.09 0.31 0.25 rg','BT /F1 20 Tf 40 788 Td (URBANIZACION FLORES DE RIVIERA) Tj ET',
    'BT /F1 13 Tf 40 764 Td ('+literal(title)+') Tj ET',
    '0.13 0.22 0.19 rg'
  ];
  let y=711;
  for(const line of rendered){
    commands.push('BT /F1 10 Tf 40 '+String(y)+' Td ('+literal(line)+') Tj ET');
    y-=14;
  }
  commands.push('0.4 0.45 0.43 rg',
    'BT /F1 8 Tf 40 45 Td (Copia del evento; acceso protegido a traves de Parking Comunidad.) Tj ET');
  const stream=commands.join('\n')+'\n';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream'
  ];
  // ASCII-only PDF makes byte offsets identical to string offsets.
  let output='%PDF-1.4\n%Parking Comunidad\n';
  const offsets=[0];
  for(let i=0;i<objects.length;i++){
    offsets.push(output.length);
    output+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';
  }
  const xref=output.length;
  output+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
  for(let i=1;i<offsets.length;i++)output+=String(offsets[i]).padStart(10,'0')+' 00000 n \n';
  output+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\n';
  output+='startxref\n'+xref+'\n%%EOF\n';
  return new TextEncoder().encode(output);
}
