# December spec enrichment from monthly archives

Review date: December 4, 2026. This was an offline pass over the 19 complete
December 2026 monthly private capture archives. The archives stayed in private
storage and outside the repository. No new capture, live endpoint test, browser
session or Azure change was performed. This report publishes counts only: no
response bodies, identifiers, tenant or user values, hosts, or tokens.

## Process

The process had no human review step.

1. `tools/portal-refresh.mjs` analyzed each archive against the current specs.
   Where an authored schema is partial, it projects a synthetic example onto
   the property names that schema already declares. Undeclared observed
   properties are omitted.
2. Each candidate was drafted individually by
   `tools/portal-refresh-proposals.mjs` (drafter:
   `deterministic:portal-refresh-proposals`). A candidate was kept only if
   `tools/source-review-code-gates.mjs` passed for it alone and as part of its
   spec's combined manifest.
3. An independent `claude-opus-5.5` agent review at `high` reasoning checked
   each spec's exact manifest digest. It verified hashes, additions-only line
   preservation, traceability, synthetic values and schema fit.
4. A separate agent coordinator recorded acceptance. Application used
   `node tools/source-review-workflow.mjs accept|apply`, which reruns the code
   gates. Review, acceptance, binding and gate receipts are retained privately.

The first Purview manifest was rejected by the agent review: rendering had
rewrapped one multi-line description. The new gate
`original-source-text-not-preserved` now catches this. The two affected
candidates were excluded, and the regenerated manifest was accepted.

## Applied

There are 51 synthetic JSON 200 response examples across 12 specs. All were
added under `examples.syntheticRefresh`, with no schema or description rewrites.

| Specification | Examples added | Success-response examples before → after |
| --- | ---: | ---: |
| Defender XDR | 3 | 11 → 14 |
| Entra IGA | 1 | 3 → 4 |
| Exchange | 3 | 5 → 8 |
| Intune Portal | 1 | 3 → 4 |
| M365 Admin | 15 | 11 → 26 |
| M365 Apps Config | 2 | 6 → 8 |
| M365 Apps Inventory | 1 | 1 → 2 |
| M365 Apps Services | 1 | 3 → 4 |
| Purview | 15 | 7 → 22 |
| Purview Portal | 1 | 3 → 4 |
| Security Copilot | 5 | 2 → 7 |
| Teams | 2 | 5 → 7 |

Separately, the Teams `GET /api/v1/userpreference` operation gained a `204`
response. The December capture returned a complete empty body with status 204.
This contract addition was made outside the automated example lane. It passed
the same separate agent review before it was kept.

## Observed-only

Of 189 enrichment observations, 51 were applied and 46 duplicated an
already-selected target. The remainder stay observed-only:

| Reason | Count |
| --- | ---: |
| Partial authored contract with no safely projectable declared members | 67 |
| Observed shape conflicts with the authored contract | 15 |
| Non-GET read-like operation (requires safety review) | 9 |
| Rendering would not preserve original source text | 2 |
| Example property name not declared by authored schemas | 1 |
| Schema constraints or property names need review | 1 |

Entra B2C, Power Platform and Viva Engage produced no enrichment observations.
Entra IDGov, Entra PIM, Entra IAM and Intune Autopatch produced only
observations that stay observed-only.

No additional undocumented Graph operation met the admission gate. See
[the Graph December review](2026-12-04-graph-december-deltas.md).

Gap flags in the operation index count every media type without an example,
including error responses. Because of that, operation-level example gaps move
less than the per-response counts above.
