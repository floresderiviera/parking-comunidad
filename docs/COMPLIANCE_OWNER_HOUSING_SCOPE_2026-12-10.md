# Diagnóstico y corrección: puntuación de vivienda frente a propietario
**Corte:** 10/12/2026. **Estado:** propuesta Draft. No activación ni alteración de datos.

## Observación
En QR Parking Comunidad, las vistas agrupadas «Por vivienda» y «Por propietario» podían arrojar índices distintos para un mismo contexto; sin embargo, el panel «Antecedentes y puntuación de cumplimiento» forzaba igualdad (ejemplo observado 70/100 en ambos), junto a una leyenda de que una única vivienda equivale al propietario. No es un problema de reglas de penalización ni de fechas.

## Causa en código
`assets/js/compliance.js`: `parkingOwnerScoreScope` calculaba `owned = all.filter(ID_PropietarioAlHecho===ownerId)`, pero devolvía `owned: aligned ? home : owned`. Cuando el propietario actual solo tenía una vivienda, `aligned=true` aunque existieran incidencias de la vivienda sin responsable históricamente acreditado. Así se copiaban casos no atribuibles al índice personal, mientras «Por propietario» mantenía el filtro de responsabilidad original. Tanto `assets/js/admin/incidents.js` como `assets/js/admin/advanced.js` consumen este resultado.

## Contrato corregido
- **Vivienda:** casos cuyo `ID_Vivienda` coincide con el inmueble, incluidos los no atribuidos históricamente a una persona.
- **Propietario:** solamente casos cuyo `ID_PropietarioAlHecho` coincide con el usuario considerado. Los hechos sin responsable NO pasan a la puntuación del propietario.
- **Mismo historial:** solo cuando la vivienda es única para ese propietario actual, no hay responsables históricos desconocidos ni conflictivos, no hay otros inmuebles históricos para ese propietario y ambos conjuntos de IDs de incidencias son idénticos. Esta bandera únicamente controla la explicación textual, nunca cambia los casos calculados.
- **Historial personal vacío:** el detalle indica «Sin atribución verificada», no un 100/100 calculado sobre ninguna incidencia. Las agrupaciones ya omiten propietarios sin incidentes atribuibles.
- **Fórmula:** sin cambios a `parkingScore`, reglas activas, deduplicación de eventos, ventana de 365 días, cierre congelado o simulaciones.

## Regresiones
`tools/preprod-tests/incident-single-home-owner-index.test.mjs`: propietario con un inmueble y hechos sin responsable (índices distintos), mismo historial acreditado (coincidencia genuina), propietario con varias viviendas, responsable anterior distinto, historial antiguo en otra vivienda, vivienda sin propietario original y leyendas de ambas fichas. Se comprueba que la puntuación del detalle y la agrupación utilizan exactamente los mismos conjuntos.

## Seguridad y alcance
No hay SQL, migración, cambio de responsable histórico, modificación de puntuaciones almacenadas, correo, Cron, Resend, secrets ni Edge en esta corrección. La Edge v68 y las plantillas operativas permanecen como estaban. El cambio frontend requiere revisión de CI y merge autorizado por separado; después verificar en PRE los índices de «Por vivienda», «Por propietario», ficha de vivienda y ficha de incidencia para el mismo conjunto de antecedentes.
