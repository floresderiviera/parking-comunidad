import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync('supabase/functions/parking-notifications/index.ts','utf8');
const auth=readFileSync('assets/js/supabase/auth.js','utf8');
assert.match(src,/const OPERATIONAL_EMAILS_DISABLED = true;/);
assert.match(src,/async function processOutbox[^]*?if\(OPERATIONAL_EMAILS_DISABLED\) return \{sent:0,failed:0,blocked:0,mode:'MANUAL_ONLY'\};/);
assert.match(src,/async function sendViaAppsScriptBridge[\s\S]*?if\s*\(OPERATIONAL_EMAILS_DISABLED\)\s*throw\s+new\s+Error\s*\(\s*'Operational email disabled \(MANUAL_ONLY\)'\);/);
assert.match(auth,/resetPasswordForEmail\(/,'Supabase Auth password recovery remains available');
console.log('OK: operational email sending disabled; password recovery remains separate');
