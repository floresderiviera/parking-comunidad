#!/bin/bash
# Script to create PR Draft for backup functionality
# Run from the project root

set -e

# Ensure we're on the right branch
git checkout supabase-poc

# Create feature branch
git checkout -b feat/backup-script

# Add files
git add tools/backup/backup.mjs tools/backup/README.md tools/backup/setup-env.sh tools/backup/CREATE_PR.sh tools/backup/.backup.env.example tools/backup/templates/com.parking.backup.plist tools/backup/tests/backup.tests.mjs

# Commit
git commit -m "feat: backup script for PostgreSQL + Storage + Auth

- Mac M1-compatible backup without Docker/OrbStack
- Uses pg_dump nativo instead of supabase db dump --local
- Storage export via HTTP API (curl), no --local flag
- Exports parking-private and parking-private-reports buckets
- Exports Auth users via paginated Admin API
- AES-256-GCM encryption with scrypt key derivation
- SHA256 hashes in manifest for integrity verification
- Retention policy (keeps last 5, preserves last valid)
- iCloud sync via rsync
- launchd integration template for daily backups
- Validation command for restore testing
- Detailed restoration limitations documented
- Tests for encryption, pagination, integrity

Security: Never commit .backup.env or passwords to GitHub"

# Push to remote
git push -u origin feat/backup-script

# Create PR Draft using gh CLI
gh pr create --draft --title "Work C: Backup script for PostgreSQL + Storage + Auth" --body "$(cat << 'PRBODY'
## Descripción
Script de backup gratuito para QR Parking Comunidad sin Docker ni OrbStack.

## Características
- **PostgreSQL**: Exporta via \`pg_dump\` nativo (no requiere Supabase local)
- **Storage**: Exporta via API HTTP con paginación (eliminado --local)
- **Auth**: Exporta usuarios vía Admin API con paginación completa
- **Cifrado**: AES-256-GCM con derivación de clave scrypt
- **Integridad**: MANIFEST con hashes SHA256 verificables y verificación de cantidades
- **Retención**: Mantiene últimas 5 versiones, preserva el último backup válido
- **launchd**: Plantilla para backup automático diario
- **Tests**: 10 tests automatizados cubriendo cifrado, paginación, integridad

## Archivos
- \`tools/backup/backup.mjs\` - Script principal (~560 líneas)
- \`tools/backup/README.md\` - Documentación completa
- \`tools/backup/setup-env.sh\` - Script de configuración rápida
- \`tools/backup/CREATE_PR.sh\` - Helper para crear PR
- \`tools/backup/.backup.env.example\` - Template de configuración
- \`tools/backup/templates/com.parking.backup.plist\` - Config launchd
- \`tools/backup/tests/backup.tests.mjs\` - Tests automatizados (10 tests)

## Configuración requerida
Crear archivo \`.backup.env\` en el root del proyecto:
\`\`\`
SUPABASE_URL="https://xxxx.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="xxxx"
PGHOST="db.supabase.co"
PGUSER="postgres"
PGDATABASE="postgres"
\`\`\`

## Uso
\`\`\`bash
# Backup básico
./tools/backup/backup.mjs

# Backup cifrado
SUPABASE_PASSWORD="mi-contraseña" ./tools/backup/backup.mjs

# Validar restauración
SUPABASE_PASSWORD="mi-contraseña" ./tools/backup/backup.mjs validate

# Copiar a iCloud
./tools/backup/backup.mjs icloud

# Limpiar backups antiguos
./tools/backup/backup.mjs cleanup
\`\`\`

## Limitaciones de Restauración Documentadas

### Crítico: NO puede restaurarse automáticamente
- **JWT Secret**: Debe regenerarse en el dashboard de Supabase
- **OAuth Providers**: Deben reconfigurarse manualmente
- **CORS de Storage**: Deben reconfigurarse en Storage settings
- **API Keys**: Deben regenerarse en project settings

### Base de datos
- Extensiones deben reinstalarse manualmente
- CSP policies están preservados

### Auth
- Usuarios y sus metadatos se restauran
- Enlaces OAuth se pierden (usuarios deben reconectar)
- Estado de verificación de email se preserva

## Tests Incluidos
- Cifrado/descifrado AES-256-GCM
- Descifrado con contraseña incorrecta rechaza
- Paginación de Auth users
- Conteo de archivos y verificación de integridad
- Manejo de errores de descarga storage

## Riesgos conocidos
- Requiere \`pg_dump\` instalado (brew install postgresql)
- Auth export requiere service role key con permisos admin
- No probado con datos sensibles reales (sin datos históricos)
- Los backups no contienen datos de vecinos en texto plano
PRBODY
)"
