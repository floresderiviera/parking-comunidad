// Deliberately minimal owner-facing PDF. No incident narrative, photos, plates,
// related vehicles, audit actors, compliance internals or administrative comments.
// Pure module: offline tests run without Supabase, network or Gmail.
export function ownerSafePdfFields(incident) {
  if (incident?.state !== 'Cerrada') throw new Error('Only closed incidents can have an owner report');
  const simple = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '?').trim().slice(0, 130);
  const uuid = String(incident.id || '');
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(uuid)) throw new Error('Invalid incident identifier');
  return [
    'INFORME DE CIERRE - PARKING COMUNIDAD',
    'Expediente: ' + simple(uuid),
    'Estado: Cerrada',
    'Tipo: ' + simple(incident.type || 'No informado'),
    'Accion: ' + simple(incident.close_action || 'Sin actuacion'),
    'Fecha de cierre: ' + simple(incident.closed_at || 'No informada'),
    'Resumen limitado a la resolucion del expediente.',
    'Para mas informacion, acceda a la aplicacion con su cuenta.'
  ];
}
export function generateOwnerSafePdf(incident) {
  const lines=ownerSafePdfFields(incident);
  // Fixed, one-page PDF 1.4 with ASCII Helvetica and calculated byte offsets.
  const esc = text => text.replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
  const stream=['BT','/F1 11 Tf','48 783 Td','16 TL',
    ...lines.flatMap((line,i)=>i===0?['('+esc(line)+') Tj']:['T*','('+esc(line)+') Tj']),'ET'].join('\n')+'\n';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+new TextEncoder().encode(stream).length+' >>\nstream\n'+stream+'endstream'
  ];
  let pdf='%PDF-1.4\n', offsets=[0];
  for(let i=0;i<objects.length;i++){
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';
  }
  const xref=new TextEncoder().encode(pdf).length;
  pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
  for(let i=1;i<offsets.length;i++)pdf+=String(offsets[i]).padStart(10,'0')+' 00000 n \n';
  pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return new TextEncoder().encode(pdf);
}
