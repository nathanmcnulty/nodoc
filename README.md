# nodoc

![GitHub License](https://img.shields.io/github/license/nathanmcnulty/nodoc)

_documenting undocumented interfaces_

nodoc is a project created by Dolphin Labs to enable deeper understanding and utilisation of undocumented APIs in cloud services. The project consists of OpenAPI specifications for APIs that were previously undocumented (at least publicly). By documenting these APIs, we hope to empower security teams to better understand the attack surface of these services and build safer tooling around real portal behavior.

## Coverage

Maintainers can inventory operation freshness and reuse retained evidence with
the [portfolio refresh workflow](REFRESH_WORKFLOW.md). See the
[current refresh results](REFRESH_STATUS.md) for observed coverage and remaining gaps,
or the [coverage page](https://nodoc.nathanmcnulty.com/coverage) for the same
counts per specification.

The project currently publishes the following API definitions:

| API | Ops | Access model | Site page | Checked-in Postman collection |
| --- | ---: | --- | --- | --- |
| Defender XDR | 585 | Portal session cookie (`sccauth`) | [Browse](https://nodoc.nathanmcnulty.com/defender) | `postman/collections/defender.collection.json` |
| Defender XDR (MTO) | 19 | Defender session + MTO tenant/XSRF routing context | [Browse](https://nodoc.nathanmcnulty.com/defender-mto) | `postman/collections/defender-mto.collection.json` |
| Microsoft Graph Research | 3 | Delegated Microsoft Graph bearer token | [Browse](https://nodoc.nathanmcnulty.com/microsoft-graph-research) | `postman/collections/graph-research.collection.json` |
| M365 Admin | 330 | Portal session + custom admin headers | [Browse](https://nodoc.nathanmcnulty.com/m365-admin) | `postman/collections/m365-admin.collection.json` |
| Exchange | 62 | Legacy portal cookie or current admin-shell bearer token | [Browse](https://nodoc.nathanmcnulty.com/exchange) | `postman/collections/exchange-beta.collection.json` |
| SharePoint | 43 | Portal session cookie (`FedAuth`) + SharePoint form digest | [Browse](https://nodoc.nathanmcnulty.com/sharepoint-admin) | `postman/collections/sharepoint-admin.collection.json` |
| Teams | 100 | Portal bearer token + same-origin portal context | [Browse](https://nodoc.nathanmcnulty.com/teams) | `postman/collections/teams.collection.json` |
| Viva Engage | 5 | MSAL PKCE bearer token + same-origin GraphQL | [Browse](https://nodoc.nathanmcnulty.com/viva-engage) | `postman/collections/viva-engage.collection.json` |
| M365 Apps Config | 24 | Portal bearer token + diagnostic headers | [Browse](https://nodoc.nathanmcnulty.com/m-365-apps-config) | `postman/collections/m365-apps-config.collection.json` |
| M365 Apps Services | 9 | Portal bearer token + diagnostic headers | [Browse](https://nodoc.nathanmcnulty.com/m-365-apps-services) | `postman/collections/m365-apps-services.collection.json` |
| M365 Apps Inventory | 27 | Portal bearer token + diagnostic headers | [Browse](https://nodoc.nathanmcnulty.com/m-365-apps-inventory) | `postman/collections/m365-apps-inventory.collection.json` |
| Intune Autopatch | 53 | Portal bearer token + x-ms portal headers | [Browse](https://nodoc.nathanmcnulty.com/intune-autopatch) | `postman/collections/intune-autopatch.collection.json` |
| Intune Portal | 5 | Portal bearer token + same-origin portal context | [Browse](https://nodoc.nathanmcnulty.com/intune-portal) | `postman/collections/intune-portal.collection.json` |
| Power Platform | 248 | Portal bearer tokens + service-specific audiences | [Browse](https://nodoc.nathanmcnulty.com/power-platform) | `postman/collections/power-platform.collection.json` |
| Purview | 136 | Portal session cookie (`sccauth`) | [Browse](https://nodoc.nathanmcnulty.com/purview) | `postman/collections/purview.collection.json` |
| Purview Portal | 8 | Portal session cookie (`sccauth`) + same-origin portal context | [Browse](https://nodoc.nathanmcnulty.com/purview-portal) | `postman/collections/purview-portal.collection.json` |
| Security Copilot | 42 | Portal bearer tokens + workspace context | [Browse](https://nodoc.nathanmcnulty.com/security-copilot) | `postman/collections/security-copilot.collection.json` |
| Entra IAM | 286 | Delegated OAuth2 + `X-Ms-Client-Request-Id` | [Browse](https://nodoc.nathanmcnulty.com/entra-iam) | `postman/collections/entra-iam.collection.json` |
| Entra PIM | 16 | Azure AD bearer token | [Browse](https://nodoc.nathanmcnulty.com/entra-pim) | `postman/collections/entra-pim.collection.json` |
| Entra IGA | 13 | Azure AD bearer token | [Browse](https://nodoc.nathanmcnulty.com/entra-iga) | `postman/collections/entra-iga.collection.json` |
| Entra IDGov | 17 | Azure AD bearer token | [Browse](https://nodoc.nathanmcnulty.com/entra-id-gov) | `postman/collections/entra-idgov.collection.json` |
| Entra B2C | 7 | Azure AD bearer token + `tenantId` context | [Browse](https://nodoc.nathanmcnulty.com/entra-b-2-c) | `postman/collections/entra-b2c.collection.json` |

## Getting started

Start with the launch guide: [Getting Started](https://nodoc.nathanmcnulty.com/getting-started)

The short version:

1. Match the portal family to the right auth model before doing anything else.
2. Validate access with GET requests first.
3. Use the checked-in Postman collections or the Postman workspace to inspect requests before building automation.
4. Treat POST, PUT, PATCH, and DELETE as real writes unless you have confirmed otherwise in a safe tenant.

## Safety notes

- These are undocumented Microsoft portal APIs and may change without notice.
- Microsoft does not provide public support or compatibility guarantees for these interfaces.
- Prefer browser traffic inspection and request-shape capture before replaying state-changing operations.
- Use a non-production tenant for any request that could change configuration, policy, identity, billing, or review state.

## Usage

nodoc was designed to be fairly agnostic in how you consume the specification. This allows you to use whatever documentation, client SDK, or test suite, generation tools that you like. For example, the following tools could be used against the specifications:

- [AutoRest](https://github.com/Azure/autorest)
- [OpenAPI Generator](https://openapi-generator.tech/)
- [Insomnia](https://docs.insomnia.rest/insomnia/import-export-data)
- [Bruno](https://www.usebruno.com/)
- [Redocly](https://redocly.com/)

Currently, nodoc utilises OpenAPI 3.0.1 for specifications (see note in [roadmap](#roadmap)). These are typically done following a multi-file approach using [`$ref`](https://swagger.io/docs/specification/using-ref/) links. Bundled single-file definitions are produced during validation and collection-generation workflows for convenience and compatibility purposes.

Some specifications also include machine-readable `x-nodoc-*` metadata for developer tooling. These extensions capture things that normal OpenAPI alone does not express well for portal APIs, such as header profiles, canonical route aliases, request-shape variants, and live-capture provenance. Generated ledgers for these extensions are written under `src/generated/` for downstream tools and agents.

To make things easier, we've published the OpenAPI definitions in a couple of different ways as detailed below.

### Website

The latest site published from this repository is accessible at [https://nodoc.nathanmcnulty.com](https://nodoc.nathanmcnulty.com). It is built using [Docusaurus](https://docusaurus.io/) and [Scalar](https://github.com/scalar/scalar). The files for the website are stored within this repository.

- [Operation index](https://nodoc.nathanmcnulty.com/operations): search every documented operation by path, summary, operation ID, tag or portal, filter by method and authored gaps, and jump to the API reference. Results open a JavaScript-free operation page first, with a link to the full reference.
- [OpenAPI catalog](https://nodoc.nathanmcnulty.com/openapi/index.json): one bundled OpenAPI JSON download per spec (`/openapi/<specId>.json`, no external `$ref`s) with page URL, operation count, byte size and SHA-256 digest.
- [Release manifest](https://nodoc.nathanmcnulty.com/openapi/release.json) lists the source and Postman links plus the byte length and SHA-256 of each bundle and collection. Look up a stable spec ID such as `specifications["defender-xdr"]`.
- [operations.json](https://nodoc.nathanmcnulty.com/operations.json): every operation with its authored gap flags and an absolute deep link.
- [llms.txt](https://nodoc.nathanmcnulty.com/llms.txt): a short guide to these artifacts and every spec page for language models and agents.

The site serves these downloads with `Access-Control-Allow-Origin: *`. When the manifest has a `revision`, source and collection links point to that commit. With a null revision they follow `main` and may differ from the build inputs. Bundle URLs always serve the latest deployment. Save the catalog and bundle together and check the bytes before use, as in the [offline Defender demo](tools/clients/defender-incident-readonly/README.md).

### Postman

Run `npm run generate:postman` to rebuild the [checked-in collections](postman/collections) from the [OpenAPI specifications](specifications). Edit examples in the specifications and review the generated diff in the pull request. Hand edits to collection values are lost because generation reuses only matching collection, item and response IDs.

For the matching request or response media type, an authored `example` takes priority, followed by the first named example with a `value`, then the schema example. Removing an example exposes the next available example or a generated placeholder. A response with no declared content has no body. A response gets the **Synthetic example** label when the selected named example is called `syntheticRefresh` or its summary starts with “Synthetic”.

The [converter wrapper](tools/convert-postman.cjs) runs the pinned [openapi-to-postman](https://github.com/postmanlabs/openapi-to-postman) CLI with a repeatable sequence and fixed dates for generated placeholders. These values illustrate the schema. The one-time migration replaces previously retained random values, refreshes stale examples and removes obsolete bodies while preserving matching IDs.

When upgrading the converter, leave `NODOC_COLLECTIONS` unset. Run `npm run generate:postman`, review the diff, then run `npm run validate:postman` to verify that a fresh conversion matches every collection byte for byte.

## Roadmap

The plan for monthly, evidence-based portal documentation, including stage status\r
and the remaining owner decisions, is in [ROADMAP.md](ROADMAP.md). Other project items:

- [ ] Support [OpenAPI Links](https://swagger.io/docs/specification/links/)
- [ ] Migrate to OpenAPI 3.1 ([blocker](https://community.postman.com/t/unable-to-validate-this-definition-when-choosing-3-1-0/56871/2))
- [x] Improve Postman collection generation
- [ ] Build SDK packages
- [ ] Support additional API clients (e.g. Insomnia)

## Contribution

We welcome any contributions to this project. Please checkout the contributing guide [here](./CONTRIBUTING.md).

## Anything else?

If you're unsure of anything, please reach out through a GitHub issue and we'll be happy to help.
