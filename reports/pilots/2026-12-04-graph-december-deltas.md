# Graph December contract-delta review

Review date: December 4, 2026. This was an offline review of the December 2026
monthly private capture archives. Each Microsoft Graph operation in the archives
was compared with the synced Graph v1.0/beta OpenAPI contract. No new capture,
live endpoint test, browser session, or Azure change was performed. All findings
are shape-level only. No response bodies, identifiers, tenant or user values, or
tokens are published.

## Scope

The archived graph telemetry contained seven beta operations that are absent
from the Graph contract. Two of them were already specified in
`specifications/nodoc-graph-research`:

- `GET /deviceManagement/retrieveProjectFlightingStatuses(projectNames=null)`
- `POST /roleManagement/directory/estimateAccess`

The other five were reviewed against the admission gate in
`tools/validate-graph-research.mjs`. That gate requires all of the following:

- At least two complete artifacts.
- A direct 2xx observation.
- A response-shape digest.
- For POST operations, request-shape digests.

The research specification stays pinned to Graph contract
`4c15d2c64f66348a6a2ff7227655c64a14ad39b7`. The December telemetry was
classified against the newer contract `060cc9c14be4c609042c96681794009353d936a6`.
The admitted operation is absent from both contracts.

## Admitted: access-drift summary

`GET /beta/identityGovernance/insights/accessDriftSummary` was added as
`GraphResearch.GetAccessDriftSummary`. Its evidence is in
`evidence/access-drift-summary.json`.

- **Corroboration:** two captures, `monthly-2026-12-entra-idgov` and
  `monthly-2026-12-entra-iga`. Each was a direct HTTP 200 with a distinct
  telemetry digest. Both have one shared response-shape digest and zero
  mutation attempts.
- **Response shape:** `@odata.context`, an integer `@odata.count`, and an empty
  `value` array. The item schema was never observed, so it remains a bare
  object (schema gap).
- **Query options:** the portal sent `$filter` on `resource/type`
  (application or group) and `driftSource eq 'entra'`, together with
  `$count=true` and `$top=1`.
- **Limits:**
  - Both captures used one private lab tenant.
  - The `entra-iga` capture was navigate-only and recorded no contract snapshot.
  - Required roles and delegated permissions remain unproved.

## Observed only (not admitted)

- **`GET /beta/admin/entra/uxsettings`**
  - Seen only as a `$batch` member in `entra-iga` and `ibiza-iam`.
  - No member status or response shape was captured.
- **Intune managed device resource query flow:** the three operations below
  were seen only in `monthly-2026-12-intune-portal`, from the Apps view.
  - `POST /beta/deviceManagement/managedDeviceResourceQuery/initiateQuery`
    - Direct 200 with a `Location` header.
    - Response keys: `@odata.context`, `columns`, `downloadUrl` (null),
      `message`, `queryRequestId`, `queryRequestStatus`.
    - The request body was not captured.
  - `GET /beta/deviceManagement/managedDeviceResourceQuery/retrieveQueryStatus(queryRequestId={Id})`
    - Direct 202 while pending and 200 when complete.
    - It returned the same response shape as `initiateQuery`.
  - `POST /beta/deviceManagement/managedDeviceResourceQuery/retrieveQueryResult`
    - Direct 200.
    - Response: `@odata.context`, `columns` (each with `attributeDisplayName`,
      `attributeId`, `attributeType`, `possibleValues`, `resourceId`), `count`,
      `message`, `queryRequestStatus`, and string `rows`.
    - The request body was not captured.

These four operations fail admission for different reasons:

- `uxsettings` has no observed direct response.
- The Intune flow has only one capture.
- The Intune POST operations have no request shape.

All four need a corroborating capture before they can be specified. Because the
Intune POST operations have no request shape, that capture must also preserve
the POST request body shape.

## Accounting

The private archives were restored to a temporary directory for this review and
deleted afterwards. Only shape digests, telemetry hashes, artifact IDs, and
observation IDs that the evidence format already publishes are checked in.
