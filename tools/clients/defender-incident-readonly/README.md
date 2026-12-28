# Offline Defender incident read client

This example uses the Defender XDR contract to fetch an incident by
`IncidentId`, then its associated alerts using the documented `incidentId`
query parameter. Request paths, parameters, status and media checks, and
response validation come from the contract. By default the demo bundles the
local sources with `buildSpecInventory()` and `loadBundledSpecification()`.

Run the end-to-end acceptance against the loopback mock server:

```powershell
node --test tools/tests/read-only-client-acceptance.test.mjs
```

Or run the sample to print the synthetic result and per-operation evidence
report:

```powershell
node tools/clients/defender-incident-readonly/demo.mjs
```

To run the same task with the site export, run `npm run build` first or use
an existing local export. Pass the path to the trusted catalog file.

```powershell
node tools/clients/defender-incident-readonly/demo.mjs --catalog build/openapi/index.json
```

The demo requires exactly one `defender-xdr` catalog row and reads only
`defender-xdr.json` beside the catalog. It checks the SHA-256 and byte length
before parsing the bundle. No catalog URL is fetched. The check detects
changes relative to the catalog. It cannot authenticate a replacement of both
files. The acceptance test compares both modes and rejects an altered bundle.

`synthetic-examples.json` is authored synthetic data, not a capture. The mock
server binds only to `127.0.0.1`; the client accepts only an HTTP loopback base
URL, omits credentials, rejects redirects, and refuses every operation whose
published method is not `GET`. No token, tenant, or live network access is used.
The report keeps declared contract details separate from typed observed
behavior evidence. Synthetic status codes and bodies do not count as observed
behavior; unrecorded auth, status/media, errors, pagination, concurrency, and
async behavior remain `unknown`.

This is offline client acceptance only. **Live acceptance against a signed-in
tenant remains pending and owner-gated.** Do not treat this example, its
synthetic fixtures, or a passing test as authorization or evidence of live
compatibility.
