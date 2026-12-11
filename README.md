# Parking Comunidad

La migración Sheet → Supabase está documentada en:

- `docs/SHEET_DATA_PROFILE.md`
- `docs/SUPABASE_DATA_MODEL.md`
- `docs/AUTH_JIT_MIGRATION.md`
- `docs/IMPORT_RUNBOOK.md`
- `docs/RECONCILIATION_REPORT.md`
- `docs/FINAL_MIGRATION_VALIDATION.md`
- `MIGRATION_STATUS.md`

El importador reproducible está en `tools/sheet-import`. Su modo predeterminado es dry-run; `APPLY` exige credenciales de servidor y confirmación explícita del checksum del XLSX.

La migración de datos y el backend JIT están validados en staging. La aplicación todavía no tiene paridad funcional; no realizar un corte productivo hasta cerrar los bloqueos descritos en `MIGRATION_STATUS.md`.

## Documentación vigente y manual

- **[Manual funcional ES (actualización en Markdown)](docs/user-manual/Manual_Usuario_Parking_Comunidad_ES.md)** y **[manual EN](docs/user-manual/Community_Parking_User_Manual_EN.md)**. Incluyen el cambio QR permanente, intercambio de plazas y revocación por suspensión/baja del PR #126 (pendiente de validación/despliegue).
- Los [manuales PDF y DOCX históricos](docs/user-manual/) siguen disponibles. **No asumir que están sincronizados con PR #126 hasta regenerarlos**; las páginas Markdown anteriores son la actualización editorial versionada.
- [Contexto técnico y continuidad](docs/PROJECT_CONTEXT.md) · [Decisiones](docs/DECISIONS.md) · [Arquitectura](docs/ARCHITECTURE.md) · [Modelo Supabase](docs/SUPABASE_DATA_MODEL.md).
- [Contrato QR y slots](docs/VEHICLE_QR_SLOT_EXCHANGE_2026-12-11.md) · [Protección de temporales](docs/TEMPORARY_PLATE_REGISTERED_GUARD_2026-12-11.md).

**Política documental:** los cambios de comportamiento, estados, permisos, flujos y migraciones deben incluir en el mismo PR las instrucciones ES/EN para usuario, la especificación técnica, la decisión ADR y el estado de despliegue. Un merge no implica aplicación de SQL ni corte Sheet → Supabase.
