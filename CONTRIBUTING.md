# Contributing Guide

The [monthly documentation runner](./MONTHLY_AUTOMATION.md) runs in GitHub
Actions without a personal VM. Its reports are review candidates, not fresh
portal observations or automatically applied specification changes. Guide

Thanks for checking out this guide - we really appreciate any contributions to the project. This page outlines high-level guidance for contributing to any of the nodoc project, whether that be in this repository specifically, or within the seperate API repositories.

We welcome a range of contributions including updates to:

- Specifications
- Website
- Documentation
- CI/CD

## Local development

Use Node.js 24 LTS. The tested patch version is pinned in `.node-version` (currently 24.22.1), and CI uses the Node 24 release line. Select that runtime before installing dependencies with `npm ci`.

Run `npm run build` and `npm run typecheck` before submitting website or dependency changes. Use `npm start` for quick page and style edits. A clean development server skips the production `postBuild` step, so search requests may return a 404 or HTML instead of JSON. Static operation previews and generated downloads are also unavailable.

Use `npm run preview` to build the site and serve it locally with Wrangler. From a home catalog card or a current gap count on `/coverage`, open the operation index, reload to check the filters, then follow a result to its preview and select **Open full reference** to check the Scalar link.

## OpenAPI

Unless otherwise specified, we use OpenAPI 3.0.1. Whilst we have plans to upgrade to 3.1.x, there are compatibility issues with some tools keeping us on this version for now.

## Root spec conventions

Root `openapi.yml` files drive both website presentation and downstream artifacts. Keep them consistent:

- Add `info.contact`, `info.license`, `servers[].description`, and `externalDocs` on every published root spec.
- Use `x-tagGroups` for user-facing sections in Scalar. Group related tags together; do **not** mirror tags 1:1 into separate sections.
- Use `x-displayName` when a tag name is technical, camel-cased, or backend-oriented and needs a cleaner label in the navigation tree.
- Keep group names user-facing. Avoid raw hostnames, internal service names, or API prefixes as section headers unless they are the actual product concept users navigate by.
- Preserve backend provenance in tag descriptions and operation descriptions rather than the navigation labels.
- Keep repo-only live-capture browsing evidence under `x-nodoc-live-capture` instead of public `description` fields so the site does not render environment-specific routes.
- Use `x-nodoc-headerProfiles` at the root spec level when a portal requires repeated non-standard header sets that are not fully captured by OpenAPI `securitySchemes` alone.
- Use `x-nodoc-authProfiles` at the root spec level when you need structured cookie shape, token-broker flow, downstream audience, claim-summary, or permission-baseline guidance without storing raw secret material.
- Use `x-nodoc-operation-context` on operations when downstream developers need structured guidance about canonical route aliases, workflow/surface placement, header/auth-profile binding, permissions, request-shape variants, pagination, troubleshooting, conditional availability, or provenance. `pagination` supports `none`, `offset`, `cursor`, `link`, `odata`, and `custom` styles plus request parameters, response fields, and notes.
- Use `authProfile` inside `x-nodoc-operation-context` when an operation depends on a documented auth profile or emits auth-context evidence that should be tied back to a root-level auth model.
- Keep `x-nodoc-operation-context` language-agnostic. Prefer concepts like canonical paths, request content types, body/query selectors, and availability notes over client-specific implementation advice.
- Never store raw cookie values, bearer tokens, refresh tokens, or JWT signature material in committed specs. Capture normalized claim summaries and cookie attributes instead.
- Auth-profile content is validated for secret-looking JWTs, bearer strings, and cookie/header assignments during generation and `npm run validate:spec-quality`; replace raw material with normalized summaries if validation fails.

## Quality metrics

### Recorder exports

The DevTools recorder produces sanitized draft observations and origin-bound OpenAPI documents. Exported values and credentials are redacted; review retained property, header, query and route names before sharing. Capture data remains private in memory. Observations do not establish supported-method completeness, required inputs, authorization, licensing causes or replay safety. See `tools/nodoc-recorder/README.md` for limits and the manual acceptance checklist.

### Behavioral evidence

Extend the existing `x-nodoc-operation-context` with `behavior` and `automationEvidence` when observations support it. These assertions are independent of the presentation quality score. Do not infer license or permission causes from HTTP status alone. Record compared conditions and counterexamples; multiple contextual explanations can coexist.

```yaml
x-nodoc-operation-context:
  behavior:
    methodKnowledge: observed # unknown | observed | validated-set; GET observed does not establish all supported methods
    # logicalOperation: {kind: graphql, name: ListItems} # or rpc; distinct from transport POST
    outcomes:
      - conditions: ["Feature absent in one compared context; resource existence not independently verified"]
        httpStatus: 404
        serviceCode: FeatureUnavailable
        messageSignature: "Sanitized structural signature, without account/resource values"
        interpretation: "Feature availability is a hypothesis supported by comparison."
        confidence: low # low | medium | high
        observationIds: [obs-synthetic-a, obs-synthetic-b]
        counterexampleIds: [obs-synthetic-c]
        observedAt: '2026-10-30T00:00:00Z'
    retry:
      notes: ["Retry-After observed; idempotency and replay safety remain unknown"]
      observationIds: [obs-synthetic-a]
    # async uses the same notes/observationIds structure for polling and consistency evidence
  automationEvidence:
    existence:
      state: verified # unknown | known | inferred | verified
      observationIds: [obs-synthetic-a]
      verifiedAt: '2026-10-30T00:00:00Z'
    populatedResponse:
      state: unknown # an empty array does not establish item structure
```

Use sanitized, stable references to observations and retain private capture mappings outside the repository. No credentials, account identifiers or raw operational receipts belong in these fields. `verified` requires an explicit UTC verification date and supporting observation IDs; every non-unknown state requires observation IDs. Dates describe evidence freshness, not perpetual validity. Confidence measures interpretation strength, not authorization to execute.

`methodKnowledge: validated-set` additionally requires `supportedMethods` (uppercase method names) and `methodObservationIds`; it is an explicit assertion backed by evidence, not a conclusion from seeing one method or an instruction to probe other methods. Observation references are bounded opaque identifiers rather than private file paths or URLs.

Run `npm run generate:automation-evidence -- --output <artifact-path>` for a deterministic per-operation readiness ledger, or use `--json`. Its dimensions are existence, method, input, populatedResponse, conditionalErrors, auth, pagination, retry, async and freshness. Each operation has an explicit `unknown` default for omitted dimensions. Existing specs receive no automatic readiness credit solely from metadata, examples, or an Advanced presentation score. This artifact is generated on demand; it does not rewrite presentation metrics or publish private evidence.

Run `npm run test:evidence` for the scoped offline contract, provenance, report-only planning and export regressions. CI sets `NODOC_POSTMAN_PIPELINE=1` so the suite also runs the pinned Postman converter against synthetic fixtures; in PowerShell, set `$env:NODOC_POSTMAN_PIPELINE = '1'` before running the command locally. These tests do not contact a portal or establish live acceptance.

For a contract-driven offline client example, see
[`tools/clients/defender-incident-readonly/`](./tools/clients/defender-incident-readonly/README.md).
It exercises a synthetic, GET-only incident workflow; live acceptance against
a signed-in tenant remains pending and owner-gated.

The website now surfaces generated spec-quality metadata from the checked-in OpenAPI files, and the repo also keeps a machine-readable portal coverage ledger under `src/generated/`.

- The spec-based discovery queue and the separate in-scope surface inventory share `tools/portal-discovery-portfolio.json`. Run `npm run show:portal-surfaces` for a deterministic map with spec server URLs, registered recipe paths and the approval artifacts those recipes reference. Those references are not a claim that approval is current or executable.
- Every surface has a mapping or an explicit gap status. Workflow names are unassessed leads, not observed UI states; role, license and feature limits default to unknown and require a value and evidence reference to be marked observed. The integrated frontier reports gaps and unassessed workflows for manual review, never as capture authorization.
- Regenerate it with `npm run generate:site-data`.
- `npm run build`, `npm run start`, and `npm run typecheck` already regenerate this data automatically.
- The generator reports navigation consistency, metadata completeness, placeholder debt, and example coverage for every published spec.
- The same pass also refreshes `src/generated/portalCoverageLedger.json`, which captures per-portal seed URLs, observed hosts, promoted discoveries, telemetry exclusions, and open gaps for agent-driven discovery work.
- It also refreshes `src/generated/operationLiveCaptureLedger.json`, which indexes repo-only `x-nodoc-live-capture` operation metadata for agents and tooling.
- It also refreshes `src/generated/operationContextLedger.json`, which indexes validated `x-nodoc-headerProfiles`, `x-nodoc-authProfiles`, and `x-nodoc-operation-context` metadata for downstream tooling.
- It also writes `src/generated/publicCoverage.ts` for the `/coverage` page from the reviewed snapshots in `src/data/coverageSnapshots/`. Add snapshots with `npm run project:coverage`, never by hand-editing the generated file; see [Publishing public coverage](./REFRESH_WORKFLOW.md#publishing-public-coverage).
- Finally it writes `src/generated/operationIndex.json` (or run `npm run generate:operation-index` alone), the committed index checked against the production search data. Each operation carries authored schema/example gap flags and a Scalar section anchor resolved with Scalar's own navigation code, so deep links match the renderer. Gap flags describe the checked-in documents only, not observations.
- `npm run build` also writes search data under `build/operation-search/v1/`, previews under `build/operation/`, `build/openapi/<specId>.json`, `build/openapi/index.json`, `build/openapi/release.json`, `build/operations.json` and `build/llms.txt` through `plugins/nodoc-site-artifacts`. They exist only in production builds, not under `npm run start`. Run `npm run validate:site-artifacts` after a build to check digests, counts, links and that downloads are self-contained; CI runs it after every site build.
- Build and validate from the same checkout. A clean Git working tree (including a detached checkout on GitHub or Cloudflare) supplies the full commit ID for the manifest and both catalog pages. The build uses the checkout itself because CI variables can refer to another revision. Uncommitted changes, untracked files, missing Git and source archives yield `revision: null` and links to `main`. A local commit must be available on GitHub for pinned links to resolve.
- The manifest and site use the [Postman generator's collection mapping](src/data/collection-definitions.mjs). Each entry under `specifications` contains `source.url` (directory), `source.download` (entry file), and `bundle` and `collection` objects with `url`, `bytes` and `sha256`. Collection checksums cover the exact checked-in files used during the build. Run `npm run validate:postman` to check regeneration separately.
- Spec page routes come from `x-nodoc-route` or the kebab-cased title (`plugins/docusaurus-scalar/src/routing.js`). Don't change an existing route; published links and deep links depend on it.
- Treat placeholder markers such as `pending` as real debt to remove with evidence, not as acceptable final-state documentation.

## Styling

When contributing, please ensure that submissions conform to the linting configured within each corresponding repository. This is typically as follows:

| Language  | Linter     | Configuration File |
| --------- | ---------- | ------------------ |
| `yaml`    | `yamllint` | `.yamllint.yaml`   |
| `OpenAPI` | `redocly`  | `redocly.yaml`     |

## Postman collections

Checked-in Postman collections live under `postman/collections/` and are generated from the OpenAPI specs in this repository.

- Do not edit the checked-in collection JSON by hand.
- Regenerate them with `npm run generate:postman`.
- When specs change, commit the updated collections alongside the spec changes so the validation workflow stays green.
- The current 15-spec bundle-and-convert pass benchmarks at roughly **10 seconds per spec** and about **2.5 minutes total** when writing to temp outputs. A real run that also rewrites `postman/collections/` can take a bit longer, but anything that sits well past that without finishing is worth investigating as a likely hang or filesystem-write issue.
- For focused local iteration, limit generation to the affected specs with `NODOC_COLLECTIONS=purview,purview-portal npm run generate:postman` (or the PowerShell equivalent with `$env:NODOC_COLLECTIONS = 'purview,purview-portal'`).
- If long-running commands look stuck in the shell wrapper, redirect stdout/stderr to an artifact log and capture elapsed time separately before assuming the generator or site build is actually hung.

## Discovery workflow

For agent execution, start with the bounded [AGENT_DISCOVERY_RUNBOOK.md](./AGENT_DISCOVERY_RUNBOOK.md). Use the deeper [AGENT_DISCOVERY_PLAYBOOK.md](./AGENT_DISCOVERY_PLAYBOOK.md) for background, selector repair, and research decisions.

It captures the preferred browser/auth workflow, traffic-first discovery process, JavaScript bundle mining guidance, write-shape safety practices, and an experiment log for iterating on better techniques over time.

- Start broad planning runs with `npm run generate:crawl-baseline` to see the current spec inventory, recorder support gaps, and the recommended crawl priority for each published portal.
- Give a new agent the copy-paste [PORTAL_DISCOVERY_AGENT_PROMPT.md](./PORTAL_DISCOVERY_AGENT_PROMPT.md), which points it to the bounded [AGENT_DISCOVERY_RUNBOOK.md](./AGENT_DISCOVERY_RUNBOOK.md) and the required authenticated CDP setup.
- Use `npm run discover:portal -- --portal <spec-id> --profile bounded --phase plan --json` to generate the exact portal brief, then rerun it with `--profile bounded --phase all --artifacts <artifact-dir>` for deterministic capture, normalized family diffing, and candidate analysis.
- The `all` and `analyze` phases emit a tenant-safe `candidate-handoff.json` that separates review-ready in-scope confirmed GETs, confirmed non-GET or ambiguous safety triage, successful probes, bundle-only validation targets, suppressions, and adjacent scope-review evidence. Adjacent confirmed, probed, and bundle-only candidates retain sanitized host-family routing context but always require explicit specification assignment before review; they are never promotion-active. The evidence-driven recommendation supersedes the plan-time metadata hint; `normalized-family-diff` is not a separate post-run command.
- For Entra and Intune work, run `npm run sync:graph-contract -- --output-dir $graphContract` once per discovery series. `all` and `analyze` verify the pinned cache at `%LOCALAPPDATA%\nodoc-cdp\graph-contract` by default and emit `graph-telemetry.json` plus a bounded `graph-research-queue.json`, including direct operations, expanded `/$batch` members, contract deltas, errors, and documented shape enrichment. Documented Graph calls enrich portal workflow evidence without being copied into portal-owned specs; official-contract deltas stay in a separate Graph research/ownership lane. Raw Graph bodies remain local tenant-sensitive evidence.
- Discovery execution is complete when the run, queue, and handoff artifacts are generated. Specification changes belong in a separate human-reviewed PR and are never applied automatically by discovery.
- Run `npm run generate:recipe-audit` to see which portals still lack checked-in recipes, iframe coverage, seeded replay, or second-pass interaction checkpoints.
- Use `npm run capture:deep-crawl -- --portal <portal-name> --url <seed-url> --out <artifact-dir> ...` for checked-in raw CDP page-target capture. It supports repeated `--action type=value` steps including `click-label`, `click-contains`, `click-href`, `navigate`, `capture`, `wait-ms`, `crawl-links`, `probe-get`, `replay-seeded-links`, and `replay-seeded-routes`.
- Capture now waits for bounded network-idle signals instead of always consuming the full settle window, fingerprints page and API shapes, downloads loaded JavaScript through the authenticated CDP session, and emits parsed `bundle-candidates.json` evidence automatically. The static analyzer preserves legacy `candidatePath` values while adding bounded confidence, provenance, discovery-kind, absolute-host, GraphQL metadata, and parse-failure diagnostics; it never executes bundle code.
- Use `npm run mine:javascript -- --artifacts <artifact-dir> --prefix /api/ ...` to reprocess downloaded bundles without another browser pass.
- Prefer `--recipe tools/capture-recipes/<portal>.json` once a portal already has a checked-in flow. Recipes can still be combined with explicit `--action ...` overrides, and variable-backed recipes such as SharePoint can be filled with repeated `--var name=value` arguments.
- Pair `replay-seeded-links` or `replay-seeded-routes` with `--seed-artifacts <artifact-dir>` when you want to revisit safe same-origin detail links or replay detail routes derived from IDs already present in earlier request/page-state artifacts instead of re-clicking a live grid.
- After capturing a portal pass, run `npm run generate:crawl-candidates -- --spec <title-or-spec-id> --artifacts <artifact-dir>` to normalize the captured route families, scope active candidates to the target spec's hosts and path prefixes, diff them against the checked-in spec, and emit confirmed, probed, or bundle-discovered candidates plus a tenant-safe adjacent scope-review category. Prefer the `discover:portal` `all`/`analyze` workflow when you also need the sanitized promotion/triage handoff and next-action recommendation.
- Run `npm run generate:coverage-ledger` whenever you want a refreshed machine-readable inventory of portal seeds, pass depth, promoted routes, telemetry exclusions, and still-open discovery gaps.
- Cross-product shell, support, telemetry, and neighboring portal traffic outside the target spec's host and path scope is retained automatically in the queue and handoff scope-review categories. The legacy `--include-adjacent` flag is accepted for compatibility but does not merge that evidence into active candidates.
