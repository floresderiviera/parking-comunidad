# Manual de usuario — Parking Comunidad

**Edición compartida para PRE y PRO · Español · Actualización: 11/12/2026**

Este manual se mantiene en GitHub. Tanto la aplicación de preproducción como la de producción consultan **el mismo manual publicado**, que puede incluir funciones aún no disponibles en PRO. Cada función indica su estado cuando es distinto entre entornos.

**Intercambio de vehículos:** integrado en PRE mediante los PR #126 y #127; la comprobación funcional final y su publicación en PRO siguen pendientes. Cambiar plazas de vehículos reales afecta a la base de datos compartida.

## 1. Conceptos básicos

- **Vehículo registrado:** matrícula habitual asociada a una vivienda y a un identificador QR individual, salvo motos (sin QR).
- **Plaza o Slot 1/2:** autorización para estacionar; cada vivienda tiene dos plazas simultáneas. Pueden existir tres o más coches registrados, pero como máximo dos con plaza.
- **QR individual:** identifica el coche, **no es por sí solo un permiso de estacionamiento**. Un coche Desasignado conserva el QR, aunque no pueda estacionar.
- **Temporal:** matrícula de un coche ocasional **no registrado** en esta comunidad, con fecha de inicio/fin; no sirve para cambiar la plaza entre coches habituales.
- **Reactivación:** trámite de ADMIN para vehículos Suspendidos o dados de Baja; siempre requiere QR nuevo.

## 2. Estado del vehículo y consecuencias

| Estado | Plaza | QR | Estacionamiento |
|---|---|---|---|
| **Activo** (coche) | Slot 1 o 2 | Activo, individual | Autorizado mientras se cumplan las demás condiciones |
| **Desasignado** | Sin plaza | Conserva su QR individual | No autorizado |
| **Suspendido** | Liberada | Revocado; el anterior no se recupera | No autorizado |
| **Baja** | Liberada | Revocado; el anterior no se recupera | No autorizado |
| **Moto** | No ocupa plaza | Sin QR | Se controla por matrícula |

No confundir «puedo mostrar mi QR» con «tengo derecho a estacionar». CONTROL debe comprobar el estado y la plaza.

## 3. Propietario — registrar un tercer coche

1. Abrir **Mis viviendas → Vehículos** o **Mis vehículos → Añadir vehículo**.
2. Seleccionar la vivienda propia, tipo de vehículo y matrícula habitual.
3. Guardar. Si los dos Slots están ocupados, el coche queda **Desasignado**, sin quitar la plaza a otro coche.
4. En **Mis vehículos → Acciones → QR**, visualizar o imprimir su **QR individual**, aunque esté sin plaza. Ese QR no permite estacionar todavía.

Ejemplo ficticio: coche A en Slot 1, coche B en Slot 2, coche C Desasignado. Los tres pueden tener QR individuales, pero solo A y B tienen permiso de estacionamiento.

## 4. Propietario — intercambiar coche y plaza

1. Entrar en **Mis vehículos** y buscar el coche Desasignado que se quiere utilizar.
2. Elegir **Asignar slot** y seleccionar Slot 1 o Slot 2.
3. La aplicación mostrará qué matrícula ocupa actualmente la plaza. Si está ocupada, **confirmar expresamente** el intercambio.
4. Tras confirmar, el coche seleccionado pasa a **Activo** con esa plaza; el coche anterior queda **Desasignado**.
5. **Los dos conservan el mismo QR que tenían antes**. No imprimir ni transferir el QR de un coche a otro.
6. CONTROL reconocerá el QR del coche ahora Activo. El QR del coche en reserva seguirá identificándolo, pero no dará autorización.

Solo se permiten coches de la **misma vivienda** y estados **Activo/Desasignado**. Una sanción, Baja, QR revocado, falta de permisos o vivienda inactiva impide un intercambio normal.

## 5. Liberar una plaza sin cambiar de coche

Desde **Mis vehículos**, seleccionar **Liberar slot** y confirmar. El coche queda Desasignado, conserva su QR y deja de estar autorizado hasta que vuelva a asignarse una plaza. **Liberar plaza no es suspender ni dar de Baja**.

## 6. ADMIN/ROOT — suspensión, Baja y reactivación

**Suspender:** acción disciplinaria para impedir el uso. Se libera la plaza y el QR anterior queda definitivamente invalidado; el propietario no puede reactivarlo cambiando Slot o estado.

**Baja:** retirada operativa del vehículo. También se libera la plaza y se revoca el QR, aunque el motivo sea distinto de una sanción.

**Reactivación:** el propietario presenta **Solicitud de activación** con motivo. ADMIN revisa y aprueba o rechaza. Si se aprueba, el coche recibe **QR nuevo** y queda **Desasignado** hasta que se asigne un Slot; el QR anterior jamás vuelve a ser válido. Las motos siguen su circuito sin QR.

La aprobación administrativa de reactivación no asigna automáticamente una plaza ya ocupada.

## 7. ADMIN/PROPIETARIO — matrículas temporales

Las matrículas temporales se registran desde **Temporales** del vehículo base con **Desde**, **Hasta**, matrícula y observaciones cuando proceda.

**Regla innegociable:** no se puede utilizar como temporal la matrícula de **ningún vehículo ya registrado de esta comunidad**, independientemente de que esté Activo, Desasignado, Suspendido o de Baja. Para volver a utilizar un coche propio ya registrado, acudir a **Asignar slot**, nunca crear un Temporal.

Se mantienen las comprobaciones de vivienda/comunidad, vehículo base activo, vigencia de fechas, matrícula distinta a la habitual y ausencia de solapamientos. Un vehículo ajeno no registrado puede solicitarse como temporal conforme a las normas existentes.

## 8. CONTROL — escaneo y búsqueda de matrícula

- QR de coche **Activo con Slot y QR válido**: puede dar «AUTORIZADO», sujeto a la vivienda y resto de reglas.
- QR de coche **Desasignado**: identifica el vehículo pero debe informar **«VEHÍCULO DESASIGNADO»**; no autoriza el estacionamiento.
- QR anterior a **Suspensión/Baja**: no debe autorizar; puede mostrarse como no encontrado si el token quedó eliminado.
- Consulta de matrícula no equivale a escaneo de QR. Registrar el origen correcto del control.

## 9. Preguntas frecuentes

**¿Debo imprimir otro QR cada verano al intercambiar mis coches?** No, mientras sean los coches ya registrados y no sancionados; cada uno conserva su propio QR.

**¿Puedo aparcar con el QR del coche que está en reserva?** No, hasta que el propietario le asigne un Slot.

**¿Puedo añadir mi tercer coche como «Temporal» para no modificar plazas?** No, si su matrícula ya está registrada. Utiliza el intercambio entre coches.

**¿Un coche Suspendido conserva el QR?** No. Debe tramitarse reactivación con ADMIN y obtener un QR nuevo.

**¿Se envían correos por estos cambios?** Este desarrollo no incorpora nuevos envíos ni modifica las puertas de correo.

## 10. Alcance, documentación y pruebas

Diseño detallado: [Contrato QR/slots](../VEHICLE_QR_SLOT_EXCHANGE_2026-12-11.md) · [Protección de temporales](../TEMPORARY_PLATE_REGISTERED_GUARD_2026-12-11.md) · [Decisiones ADR-22/23](../DECISIONS.md).

**Disponibilidad:** las reglas de QR y plazas descritas están integradas en PRE. Su presencia en este manual compartido no garantiza que la interfaz correspondiente ya esté publicada en PRO.

## 11. Acceso directo desde Inicio → Mis viviendas (disponible en PRE)

Se añade una acción **«Intercambiar vehículos» dentro de cada tarjeta de vivienda** cuando existe al menos un coche **Desasignado**, con QR vigente, en una vivienda activa. Si no existen coches en reserva no se muestra el botón. Los coches Suspendidos, de Baja, las motos y los coches con QR revocado no son elegibles.

1. Abrir **Inicio → Mis viviendas** y seleccionar **Intercambiar vehículos** de la vivienda correspondiente.
2. Elegir la **matrícula del coche en reserva**. Si hay varias, aparecerá una opción por matrícula.
3. En el formulario **Asignar slot**, escoger Slot 1 o 2, viendo la matrícula que lo ocupa actualmente o si está libre.
4. Si el slot está ocupado, confirmar explícitamente la matrícula saliente y entrante. El sistema comprueba otra vez los estados y ocupación; si alguien modificó la asignación, **detiene la operación** y exige revisión.
5. Se usa la operación existente `assignVehicleSlot`; la transacción deja al entrante Activo en el slot elegido, y al saliente Desasignado sin plaza, **conservando los dos QR individuales originales**. No usar Temporales para este intercambio.
6. Verificar en «Mis vehículos» los nuevos estados y, en CONTROL, que el coche que quedó Desasignado no está autorizado.

**No es un reemplazo de vehículo ni una baja.** No genera QR, no envía correos y no añade una RPC nueva. La mejora fue fusionada en PRE mediante PR #127; no se presupone disponibilidad PRO. Esta prueba, si se ejecuta con coches reales, **cambia los slots de verdad**.

**Temporales y estados:** desde «Mis vehículos» la acción «Temporales» se ofrece exclusivamente para vehículos **Activos**. En Baja, Suspendido y Desasignado no se pueden crear períodos nuevos; sus períodos anteriores, si existen, deben conservarse para auditoría y revisión administrativa. Una matrícula ya registrada como habitual en cualquier estado **nunca** se admite como matrícula temporal de otro coche. Las filas históricas creadas antes de la validación requieren revisión; no se borran vehículos como solución.


## 12. Avisos automáticos por correo

Los cinco circuitos están **habilitados en el backend compartido** desde el 11/12/2026. El sistema revisa eventos pendientes cada 15 minutos, respetando la cuota de Resend, el estado real de cada expediente y los controles contra duplicados.

| Evento | Contenido del correo |
|---|---|
| Incidencia creada | Datos, fotografía original y acceso al expediente. |
| Incidencia cerrada | Datos de cierre y enlace autenticado `PDF_URL` para descargar el PDF oficial en la aplicación, **sin adjuntarlo**. |
| Solicitud creada | Matrícula, vivienda, fecha/hora y acceso a la solicitud. |
| Solicitud resuelta | Resultado de aprobación o rechazo y acceso a la solicitud. |
| Informe semanal | Excel XLSX de la semana anterior, solo a Administración. |

**Destinatarios:** cuando existe propietario histórico identificado y activo, se envía al propietario (Para) y al correo `info@serviciosintegralescymagest.com` (CC). Si no hay propietario válido, se envía solo al buzón administrativo (Para), sin CC. El informe semanal se envía exclusivamente al buzón administrativo, sin CC. Los demás ADMIN mantienen su acceso a la aplicación pero no reciben copias automáticas.

Los correos incluyen matrícula, fecha/hora de Madrid y vivienda cuando está acreditada; si no se identifica vivienda, muestran **No identificada**. Las solicitudes siempre están vinculadas a una vivienda y una matrícula.

**PDF oficial:** el aviso de cierre incluye el enlace que ya existe. El worker de correo no crea ni comprueba el archivo PDF. El destinatario accede a la aplicación, se identifica y descarga el PDF si está disponible.

## 13. Estado de envíos y recuperación de incidencias históricas

Los eventos nuevos se seleccionan desde el corte del **11/12/2026 a las 22:08:19 (Madrid)**; no se reenvían cierres anteriores a esa fecha por el circuito nuevo. La recuperación de incidencias antiguas abiertas funciona por una cola separada con control de cuota. En la última revisión había **26 avisos históricos pendientes**; esa cifra cambia cuando se envían.

El informe semanal se prepara los lunes desde las 08:00 (hora de Madrid) para la semana anterior. Un correo aceptado por Resend no implica que haya llegado al buzón; puede demorarse por cuota.

El dominio del parking está configurado para **enviar** correos mediante Resend, sin recepción de correos entrantes. La puesta en producción de funciones de vehículos presentes solo en PRE se realizará por separado.
