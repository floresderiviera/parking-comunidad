# Manual de usuario — Parking Comunidad (actualización funcional)

**Idioma:** Español · **Fecha editorial:** 11 de diciembre de 2026  
**Versión:** funcionalidad candidata en PR [#126](https://github.com/floresderiviera/parking-comunidad/pull/126). **Aún no disponible en la aplicación desplegada** hasta validación, merge y migración autorizada.

> Este capítulo es una actualización complementaria del manual de usuario oficial. Los documentos PDF/DOCX conservados en este directorio son ediciones históricas; no asumir que ya reflejan esta funcionalidad hasta regenerarlos. Para operación vigente, comprobar versión de despliegue.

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

**No usar estas instrucciones para efectuar operaciones reales hasta que el PR #126 esté validado y la migración precisa esté aplicada en el backend autorizado.**
