// Manual Resend test UX: ADMIN/Sistema only. Loading and preview are read-only.
// Sending is separately gated in the Edge; disabled until explicit approval.
// Guard against older Edge responses before exposing a preview or test-send action.
function verifyAdminEmailPreviewContract(result){
  const closed=result?.eventType==='incident.closed';
  if(result?.eventType!=='incident.created'&&!closed)return false;
  const vars=result?.template?.variables;
  if(result?.readOnly!==true||!vars||typeof vars!=='object')return false;
  const keys=closed
    ?['REFERENCE','INCIDENT_TYPE','PLATE','DWELLING','CREATED_AT','CLOSED_AT','CASE_URL','PDF_URL']
    :['REFERENCE','INCIDENT_TYPE','PLATE','DWELLING','CREATED_AT','CASE_URL'];
  const text=value=>typeof value==='string'&&value.trim().length>0;
  const clock=value=>text(value)&&/^\d{2}\/\d{2}\/\d{4},\s\d{2}:\d{2}$/.test(value);
  return result.template.id===(closed?'incidencia-cerrada':'incident-notification')&&
    Object.keys(vars).length===keys.length&&keys.every(key=>text(vars[key]))&&
    text(result.plate)&&text(result.dwellingLabel)&&
    typeof result.dwellingVerified==='boolean'&&
    text(result.registrationAt)&&Number.isFinite(Date.parse(result.registrationAt))&&
    vars.PLATE===result.plate&&vars.DWELLING===result.dwellingLabel&&
    clock(vars.CREATED_AT)&&(!closed||clock(vars.CLOSED_AT));
}
async function adminMailTestView(panel){
  panel.innerHTML=
    '<section class="card">'+
    '<div class="eyebrow">ADMIN · PRUEBAS CONTROLADAS</div>'+
    '<h2>Previsualización de correos de incidencia</h2>'+
    '<p class="muted">Consulta una incidencia real sin crear registros nuevos ni alterar su cola. La fotografía es privada y solo se muestra a ADMIN.</p>'+
    '<div class="message">La creación muestra foto y botón «Ver incidencia». El cierre muestra «Ver incidencia» y «Ver PDF». Los enlaces actuales apuntan a la aplicación principal, NO a PRE.</div>'+
    '<div class="field"><label for="mail-test-select">Evento que quieres comprobar</label>'+
    '<select id="mail-test-select"><option value="">Cargando incidencias…</option></select></div>'+
    '<div class="actions"><button type="button" class="secondary" id="mail-test-refresh">Actualizar selección</button>'+
    '<button type="button" id="mail-test-preview" disabled>Previsualizar sin enviar</button></div>'+
    '<div id="mail-test-result" aria-live="polite" class="system-legacy-note">La prueba todavía no se ha iniciado. No se envían correos al previsualizar.</div>'+
    '</section>';
  const select=panel.querySelector('#mail-test-select');
  const box=panel.querySelector('#mail-test-result');
  const previewButton=panel.querySelector('#mail-test-preview');
  const refreshButton=panel.querySelector('#mail-test-refresh');
  let reviewed=null;
  const clear=()=>{reviewed=null;previewButton.disabled=!select.value;
    box.textContent='Selecciona una incidencia y pulsa «Previsualizar sin enviar».';};
  async function load(){
    previewButton.disabled=true;refreshButton.disabled=true;reviewed=null;
    select.innerHTML='<option value="">Cargando…</option>';
    box.textContent='Consultando únicamente eventos de incidencia…';
    try{
      const data=await call('adminMailTest',{command:'list'});
      if(!data?.readOnly)throw new Error('Respuesta no confirmada como solo lectura.');
      const rows=Array.isArray(data.candidates)?data.candidates:[];
      const optionsHtml=rows.map(item=>{
        const kind=item.eventType==='incident.created'?uiText('Creación'):uiText('Cierre');
        const label=kind+' · '+String(item.date||'').slice(0,16)+' · '+
          (item.plate?String(item.plate)+' · ':'')+
          String(item.reason||'')+' · '+String(item.incidentId||'').slice(0,8);
        return '<option value="'+esc(item.dispatchId)+'">'+esc(label)+'</option>';
      }).join('');
      select.innerHTML='<option value="">Selecciona un evento…</option>'+optionsHtml;
      box.textContent=rows.length
        ?'Encontrados '+rows.length+' eventos. Elegir uno NO libera notificaciones pendientes.'
        :'No hay eventos live disponibles para probar.';
    }catch(error){
      box.innerHTML='<div class="message bad">'+esc(error.message||String(error))+'</div>';
      select.innerHTML='<option value="">No se pudieron cargar las incidencias</option>';
    }finally{refreshButton.disabled=false}
  }
  select.onchange=clear;
  refreshButton.onclick=load;
  previewButton.onclick=async()=>{
    if(!select.value)return;
    previewButton.disabled=true;
    box.textContent='Preparando vista previa privada. No se enviará correo…';
    try{
      const result=await call('adminMailTest',{command:'preview',dispatchId:select.value});
      if(!result?.readOnly||result.dispatchId!==select.value||!result.fingerprint)
        throw new Error('La previsualización no pasó la validación.');
      if(!verifyAdminEmailPreviewContract(result))
        throw new Error(uiText('Backend de correo desactualizado o contrato incompleto. La previsualización y el envío permanecen bloqueados.'));
      reviewed=result;
      const vars=result.template.variables;
      const photoFileLabel=esc(result.photoFilename||uiText('Fotografía original'));
      const photo=typeof result.photoDataUrl==='string'&&
        /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(result.photoDataUrl)
        ?'<figure><img alt="Fotografía inicial de la incidencia" src="'+esc(result.photoDataUrl)+'" style="max-width:100%;max-height:360px;object-fit:contain"><figcaption>'+photoFileLabel+'</figcaption></figure>'
        :'<p class="muted">Sin imagen incrustada para este evento.</p>';
      const varsHtml=Object.entries(vars).map(([key,value])=>
        '<div class="diagnostic-row"><b>'+esc(key)+'</b><small>'+esc(String(value))+'</small></div>').join('');
      const eligible=!!result.eligible,enabled=!!result.sendEnabled;
      const sendNote=uiText(enabled&&eligible?
        'Solo después de tu confirmación, sin modificar la cola real.':
        'Envío deshabilitado: requiere lista de eventos, autorización independiente y validación de enlaces.');
      const eventLabel=result.eventType==='incident.created'?'Creación':'Cierre';
      const plateLabel=esc(uiText('Matrícula de la incidencia:'));
      const dwellingLabel=esc(uiText('Vivienda del destinatario:'));
      const registrationLabel=esc(uiText('Fecha y hora de registro:'));
      const closingLabel=esc(uiText('Fecha y hora de cierre:'));
      const historicalNote=esc(uiText(result.dwellingSource==='corroborated'
        ?'La vivienda está corroborada con el responsable original y la asociación actual; NO existe sello histórico inmutable. Puede haber cambios posteriores no registrados.'
        :'La matrícula procede del evento original; la vivienda solo se identifica con vinculación histórica verificada.'
      ));
      box.innerHTML='<div class="card" style="margin-top:1rem">'+
        '<h3>Vista previa: '+eventLabel+' (sin envío)</h3>'+
        '<p><b>Motivo:</b> '+esc(result.reason||'')+'</p>'+
        '<p><b>'+plateLabel+'</b> '+esc(result.plate||'No consta')+'</p>'+
        '<p><b>'+dwellingLabel+'</b> '+esc(result.dwellingLabel||'No identificada')+'</p>'+
        '<p><b>'+registrationLabel+'</b> '+esc(vars.CREATED_AT||'—')+'</p>'+
        (result.eventType==='incident.closed'?
          '<p><b>'+closingLabel+'</b> '+esc(vars.CLOSED_AT||'—')+'</p>':'')+
        '<p><b>Estado actual:</b> '+esc(result.currentState||'')+'</p>'+
        '<p><b>Destinatario original:</b> '+esc(result.originalTo||'—')+'</p>'+
        '<p><b>CC originales:</b> '+esc((result.originalCc||[]).join(', ')||'—')+'</p>'+
        '<p><b>Destino del posible correo de prueba:</b> '+esc(result.testTo||'—')+' (sin CC)</p>'+
        '<p><b>Plantilla:</b> '+esc(result.template?.id||'')+'</p>'+
        '<div class="incident-dossier-section">'+varsHtml+'</div>'+
        (result.eventType==='incident.created'?photo:
          '<p><b>PDF oficial de cierre:</b> '+(result.closedPdfReady?'Disponible':'No disponible o no verificado')+'</p>')+
        '<p class="muted">'+esc(result.prodLinkWarning||'')+'</p>'+
        '<p class="muted">'+historicalNote+'</p>'+
        '<p class="muted">La vista previa utiliza las mismas variables y evidencia del envío; no confirma que la aplicación principal esté actualizada.</p>'+
        '<button type="button" class="secondary" id="mail-test-send" '+
        (eligible&&enabled?'':'disabled')+'>Enviar UNA prueba a mi correo verificado</button>'+
        '<p class="muted">'+esc(sendNote)+'</p>'+
        '<div id="mail-test-send-result" aria-live="polite"></div></div>';
      const send=box.querySelector('#mail-test-send');
      send.onclick=async()=>{
        if(!reviewed||!reviewed.sendEnabled||!reviewed.eligible||reviewed.dispatchId!==select.value)return;
        const to=reviewed.testTo;
        if(!confirm('Revisa el correo de prueba: '+to+' (sin CC), incidencia '+reviewed.dispatchId+
          '. Se enviará exactamente UN intento. ¿Continuar?'))return;
        const confirmation=prompt('Para confirmar escribe exactamente ENVIAR PRUEBA');
        if(confirmation!=='ENVIAR PRUEBA')return;
        busy(send,true);
        const sendResult=box.querySelector('#mail-test-send-result');
        try{
          const answer=await call('adminMailTest',{command:'send',
            dispatchId:reviewed.dispatchId,reviewedFingerprint:reviewed.fingerprint,
            confirmedRecipient:to,confirmation});
          if(!answer?.ok||answer.mailSentToOwner!==false||answer.queueUntouched!==true)
            throw new Error('No se pudo confirmar el aislamiento del envío.');
          sendResult.textContent='Resend aceptó el mensaje de prueba para '+to+
            '. La entrega en el buzón debe verificarse por separado.';
          send.disabled=true;
        }catch(error){
          sendResult.innerHTML='<div class="message bad">'+esc(error.message||String(error))+
            '</div><p class="muted">No reintentar: una respuesta incierta exige conciliación manual.</p>';
          send.disabled=true;
        }finally{busy(send,false);send.disabled=true}
      };
    }catch(error){reviewed=null;box.innerHTML='<div class="message bad">'+
      esc(error.message||String(error))+'</div>'}
    finally{previewButton.disabled=false}
  };
  await load();
}
