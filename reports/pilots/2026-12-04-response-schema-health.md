# December response-schema and error-example health

Assessment date: December 4, 2026. Baseline: `1d4c248` (after #274).
This offline pass verified all 19 December monthly archives, prioritizing the
six largest specifications. No browser capture, endpoint replay, Azure change
or new freshness claim was made. Private capture bodies and values are not
published.

## Result

Four response schemas were enriched: one missing error schema and three
additive partial-schema completions. Three synthetic error examples were added.
All existing source lines and authored types were preserved.

| Specification | Schema edits | Synthetic error examples |
| --- | ---: | ---: |
| M365 Admin | 3 | 1 |
| Purview | 1 | 0 |
| Defender XDR | 0 | 1 |
| Entra B2C | 0 | 1 |

Across 2,038 operations, operation-level schema gaps decreased **1,774 -> 1,772**
and example gaps decreased **1,696 -> 1,695**. Individual schema-gap locations
decreased **2,687 -> 2,684**, and example-gap locations decreased
**4,992 -> 4,990**. An operation remains flagged when another request, response,
media type, empty array or unknown member still has a gap. These counts do not
claim that the remaining portfolio is healthy or fully modeled.

## Per-spec operation-level gaps

| Specification | Operations | Schema gaps before -> after | Example gaps before -> after |
| --- | ---: | ---: | ---: |
| Defender XDR | 585 | 451 -> 451 | 585 -> 585 |
| Defender XDR (MTO) | 19 | 19 -> 19 | 14 -> 14 |
| Entra B2C | 7 | 4 -> 4 | 5 -> 4 |
| Entra IAM | 286 | 286 -> 286 | 265 -> 265 |
| Entra IDGov | 17 | 15 -> 15 | 7 -> 7 |
| Entra IGA | 13 | 12 -> 12 | 5 -> 5 |
| Entra PIM | 16 | 14 -> 14 | 7 -> 7 |
| Exchange | 62 | 62 -> 62 | 54 -> 54 |
| Intune Autopatch | 53 | 53 -> 53 | 52 -> 52 |
| Intune Portal | 5 | 5 -> 5 | 2 -> 2 |
| M365 Admin | 330 | 278 -> 277 | 329 -> 329 |
| M365 Apps Config | 24 | 11 -> 11 | 16 -> 16 |
| M365 Apps Inventory | 27 | 19 -> 19 | 24 -> 24 |
| M365 Apps Services | 9 | 1 -> 1 | 5 -> 5 |
| Microsoft Graph Research | 3 | 3 -> 3 | 0 -> 0 |
| Power Platform | 248 | 244 -> 244 | 19 -> 19 |
| Purview | 136 | 107 -> 106 | 136 -> 136 |
| Purview Portal | 8 | 8 -> 8 | 5 -> 5 |
| Security Copilot | 42 | 34 -> 34 | 34 -> 34 |
| SharePoint | 43 | 43 -> 43 | 41 -> 41 |
| Teams | 100 | 100 -> 100 | 90 -> 90 |
| Viva Engage | 5 | 5 -> 5 | 1 -> 1 |

The monthly archives covered 19 specs. Defender MTO, SharePoint and Microsoft
Graph Research are included in the denominator but had no archive in that
monthly set; they were not treated as newly assessed or enriched.

## Code and independent agent review

The process had no human approval step. Deterministic proposals passed
`source-review-code-gates.mjs`, then an independent `claude-opus-5.5` reviewer
at `high` reasoning inspected exact manifests, original complete-body evidence,
attribution, observation dates, inferred types, static property names and
synthetic values. A distinct `copilot-auto` coordinator recorded acceptance.
The existing `source-review-workflow.mjs accept` and `apply` commands reran the
gates and bound exact before/proposal/review bytes before writing source.

The first code review rejected the implementation. Its findings were fixed
before application: new statuses cannot shadow authored range/default responses;
monthly gaps bind to exact status/media; typeless object/array structures cannot
be contradicted; and the completion gate recomputes the exact result from the
recorded inferred schema. Regression cases cover these failures. Insertion-only
YAML rendering preserves unrelated descriptions and formatting.

The accepted implementation review binds diff SHA256
`548b74b906ec6c3a3a1883551c7db0c8c899948ae8ccfad6111bcdb17319ae8a`.
Accepted source manifests:

| Specification | Manifest SHA256 |
| --- | --- |
| M365 Admin | `cd04daced78a40b1578a53f3337c83e833181586a82ef822e9d6d8b2bedec99d` |
| Purview | `4f8387da926aa9cf1f13aa82c932745ad981eecd9eb56ce39f029301c0cf4868` |
| Defender XDR | `54c0c81bd14ea8e3b7baf1ba57d8f4b4b4410df13c2bd7a1df4d008192ebe77d` |
| Entra B2C | `eb81398f6e799bacf36dedefc203a0e91fa42abaeb17f37460a1ece188cd2869` |

## Observed-only and limitations

There were 1,660 mapped observations and 183 grouped enrichment candidates.
Six groups supplied the seven applied schema/example edits. The remaining 177
groups stay observed-only: 156 partial/unverified contracts, 15 conflicts,
three missing-schema groups and three compatible-shape groups.
A private per-group ledger retains their existing public operation keys and
dispositions, without response values or inferred property names. Review,
binding and application receipts are retained privately as well.

Rejected proposal attempts included 12 non-GET safety cases, five conflicting
shape variants, two source-line preservation failures, two example-name
failures, two authored/observed schema completion mismatches and one schema
constraint/name failure. These attempt counts overlap candidate groups and
are not another partition of the 177.

The independent reviewer additionally rejected one M365 Apps Config shape:
its values were null-only and its names appeared dictionary-like rather than
fixed contract fields. Neither its schema nor its proposed example was applied.
Empty arrays, null-only members, constrained or shared contracts, ambiguous
owners and unobserved states were not filled by guesswork. Error examples
remain attached to error statuses and never imply successful execution,
minimum permissions or removal.

The fingerprint scanner has 63 pre-existing matches against the canonical
empty-object digest used by public request-shape/variable-binding metadata.
The before/after scan introduced no new matches; this is not reported as a
globally passing fingerprint scan. Independent review and synthetic-value/code
gates separately checked the added content.
