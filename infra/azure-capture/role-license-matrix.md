# Role and license evidence matrix design

Status: design and private record schema; no accounts provisioned, privileges
changed, licenses purchased, captures run, or minimum-role claims established.
Use `role-license-observation.schema.json` for private trial records. Do not put
populated records in Git or publish account mappings.

## What the current capture can prove

One broadly privileged capture account provides positive evidence only for
**that combined role/license/feature context** at the observation time. It
cannot isolate which role or license enabled an endpoint or page. A 403 may
reflect role, license, Conditional Access, resource scope or feature rollout.
An absent navigation item is not proof of an authorization boundary; successful
page load is not proof that its underlying endpoints are permitted.

Track page navigation and endpoint access as separate subjects joined by
private evidence references. A subject can have multiple successful role sets
and license alternatives. Never populate OpenAPI `security` or a "minimum role"
annotation merely from an administrator's successful capture.

## Additional lab profiles

Keep the existing capture account as an unmodified positive control. Provision
dedicated, separately authenticated **lab-only** profiles; no identities or
addresses are needed in this public design.

| Profile | Isolates | Provisioning requirement |
| --- | --- | --- |
| No-admin, unlicensed baseline | Ordinary authenticated visibility | One new account; no directory or workload admin roles |
| No-admin, licensed baseline | License without admin role | One additional account per license bundle under study |
| Single-role, unlicensed | Role without product entitlement | One account per candidate role; no inherited/group/PIM activations |
| Same single role, licensed | Role plus entitlement | A paired account per role/license combination |
| Broader-role positive control | Resource availability and capture health | Existing capture account; record its actual effective context privately |

For R candidate roles and L license configurations, a fully isolated factorial
study uses `(R + 1) * (L + 1)` experimental profiles plus the existing control.
Do not provision this entire matrix up front: begin with one portal, one
candidate read-only admin role and one license bundle (four experimental
accounts plus the control). Workload-specific RBAC, Entra roles, Graph delegated
scopes, administrative units, group inheritance and PIM eligibility/activation
must be recorded distinctly. Select actual role IDs and SKU/service-plan IDs
from current authoritative Microsoft documentation and the approved lab
inventory; this design does not assert a product's required license.

Paired stable accounts avoid role/license propagation and stale token effects.
If cost requires reusing accounts across configurations, serialize the trials,
wait for documented propagation, revoke/recreate sessions as approved, and
record before/after effective assignments. Never infer isolation from the
intended assignments alone. Do not weaken MFA/Conditional Access: each account
needs its own approved sign-in/passkey provisioning and browser storage.

## Trial protocol and conclusions

1. Owner approves a narrow passive/read-only recipe, least-privilege roles,
   license costs, isolated account contexts and evidence retention.
2. Record effective directory/workload roles, scopes, SKUs and service plans
   with retrieval timestamps; keep intended and verified contexts separate.
   Warm-up/sign-in failures are inconclusive, not authorization denials.
3. Use identical recipe/source versions, target resource and feature context
   across paired trials. Fresh independent browser profiles prevent session
   bleed. Run a positive control before/after each batch.
4. Record page visibility and API HTTP/semantic outcomes independently, complete
   response evidence, timing, authentication status and the private capture
   receipt. Do not replay mutations merely to test permissions.
5. Repeat after propagation and on another day. Classify observed allowed,
   denied, license-gated, not-visible or inconclusive with explicit evidence;
   licensing text alone is a hint, not a causal license requirement.
6. A reviewer derives **tested sufficient contexts** and **tested insufficient
   contexts**, not a universal minimum. A candidate minimum needs controlled
   narrower-role/entitlement negative trials plus matching positive controls.
   Conflicting trials and untested alternatives remain unknown.

## Data model and publication boundary

Each private record binds an immutable trial ID, observation time, subject,
recipe digest, pseudonymous account profile, verified context, outcome,
evidence digest and confounders. The schema deliberately contains no
`requiredRole` or `requiredLicense` field: requirements are a separately reviewed
conclusion across multiple trials, not a property of one request.

Endpoint subjects use a known public spec/method/template or an opaque private
subject reference; page subjects use a recipe ID and step index, not page URLs.
The private profile directory maps pseudonyms to actual accounts and holds
assignment exports under restricted storage. Store populated observations and
raw references alongside private captures, with the same access/retention
policy. Do not archive tokens or passkey material as matrix evidence.

A future aggregate publisher may expose per-portal tested/unknown subject
counts and independently reviewed public role/SKU names. It must not publish
profile aliases, assignment IDs, tenant/user identifiers, raw URLs, trial
timelines, denial bodies or private evidence digests. Until controlled trials
exist, every required-role/license matrix cell is **unknown**. This work does
not add unverified requirements to specifications or change capture identities.
