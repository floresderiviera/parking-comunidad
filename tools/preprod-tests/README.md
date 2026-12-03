# Pre-production static tests

Run with Node.js only:

```bash
node tools/preprod-tests/request-actor-attribution.test.mjs
```

These tests verify that the latest request lifecycle functions attribute
`requests.resolved_by` through `private.parking_request_actor()` and preserve
the ROOT/ADMIN criterion used by `private.parking_incident_actor()`.

The pgTAP suite in `supabase/tests/009_request_actor_attribution.sql` is fully
prepared with 15 assertions but is pending PostgreSQL execution: local Docker,
OrbStack, Supabase local and remote databases are intentionally unavailable
for this change.
