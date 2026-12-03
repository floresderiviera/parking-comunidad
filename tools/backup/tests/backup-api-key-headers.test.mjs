#!/usr/bin/env node
import assert from 'node:assert/strict';
import { apiKeyHeaders } from '../backup.mjs';
const secret=apiKeyHeaders('sb_secret_fixture_value');
assert.deepEqual(secret,{apikey:'sb_secret_fixture_value'});
assert.equal('Authorization' in secret,false);
const jwt='eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl';
assert.deepEqual(apiKeyHeaders(jwt),{apikey:jwt,Authorization:'Bearer '+jwt});
for(const key of ['', 'password', 'sb_publishable_anon', 'postgres-password']) assert.throws(()=>apiKeyHeaders(key));
console.log('Supabase API auth header formats: secret apikey only, legacy service_role JWT, reject invalid/public keys OK');
