# Índice de Cumplimiento v2 — implementación aislada (NO ACTIVA)

Estado: propuesta implementada como motor puro y pruebas, **sin activación**. Base: `supabase-poc`.

## Alcance implementado

- Puntuación por vivienda o propietario al pasar al motor la colección filtrada por atribución: no combina propietarios ni viviendas automáticamente.
- Abierta = provisional, cerrada confirmada = definitiva; no se suman ambos descuentos.
- Cierre infundado, anulado o «Sin actuación» = 0 puntos.
- No sumar seguimientos/«intentos» administrativos a la penalización.
- Se aceptan evidencias validadas identificadas en `ValidatedFollowups` para trazabilidad en el resultado, pero todavía **no producen recargo**.
- Reincidencia: nueva infracción confirmada del mismo propietario y tipo, dentro de 90 días del último cierre/ocurrencia confirmada; recargo según la prioridad de la nueva.
- Recuperación: +5 por cada 30 días desde la última infracción confirmada dentro de la ventana anual, sin superar la suma de descuentos confirmados. Una incidencia provisional abierta mantiene su propio descuento, pero no bloquea la recuperación del componente confirmado.
- Históricos cerrados con `CompliancePoints` conservan exactamente su descuento congelado, incluso si es cero.
- Ventana de 365 días para el cálculo, sin eliminar historiales.
- Resultado de 0 a 100 y desglose de cada expediente.
- Las pruebas funcionan sin base de datos. Ejecutar `node tools/preprod-tests/compliance-v2-engine.cjs`.

## Valores propuestos (pendientes de aprobación normativa)

| Prioridad | Abierta (provisional) | Confirmada | Recargo por reincidencia |
|---|---:|---:|---:|
| Normal | 2 | 5 | 2 |
| Atención | 4 | 8 | 3 |
| Alta | 6 | 12 | 4 |
| Crítica | 10 | 20 | 6 |

Las solicitudes no descuentan. Los puntos no constituyen sanción automática.

## Limitaciones deliberadas / puertas de activación

1. **No se ha cambiado `assets/js/compliance.js` ni el bundle**: la aplicación sigue calculando con v1.
2. **No se ha aplicado migración ni modificado Supabase**: el trigger de cierre `private.capture_incident_compliance` continúa congelando valores v1. NO activar v2 en frontend antes de coordinar una nueva función SQL versionada.
3. Definir qué evidencia habilita una *nueva constatación* y qué campos la representan. Los seguimientos actuales pueden ser administrativos; no inferir prueba solo por `attempts`.
4. Definir la política de transición: los expedientes cerrados v1 preservan su snapshot; las incidencias abiertas al activar v2 necesitan una decisión explícita.
5. Definir el anclaje temporal para reincidencia (fecha del hecho frente a fecha de resolución) y validación de atribución al responsable. Este prototipo usa `FechaHora` del expediente.
6. Revisar simultaneidad de incidencias del mismo tipo, reordenación y duplicación por `event_id`; este motor elimina duplicados por ID de incidencia, no agrupa por evento.
7. Definir si la recuperación se permite ante incidencias abiertas. La propuesta permite recuperar solo descuentos confirmados.
8. Validar visualmente escenarios ADMIN y OWNER, compatibilidad del índice de vivienda con el agregado de propietario, y permisos/RLS antes de publicar.
9. Añadir prueba de contrato JavaScript↔SQL, migración reversible y pruebas de regresión de 365 días, cierre y recuperación.
10. No modificar reglas activas de la comunidad, cuentas reales, datos históricos ni emails; respetar MANUAL_ONLY.

## Ruta de despliegue segura

- Rama separada + PR **Draft** hacia `supabase-poc`; sin merge.
- Validar tests, aprobar fórmula y transición.
- Implementar persistencia versionada y compatibilidad backend/frontend protegida por feature flag.
- Probar sobre fixtures sintéticos sin escribir en la base compartida.
- Activar solo con revisión y autorización específicas; PRE y PRO comparten la misma base de datos.

Este documento es una especificación provisional y no una aprobación para activar estas reglas en la comunidad.
