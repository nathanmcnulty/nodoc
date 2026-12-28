import { specIdFromPath } from "../utils/operation-preview-route.mjs";

export const collectionDefinitions = [
  {
    name: "Defender XDR",
    spec: "specifications/nodoc-defender-xdr/specification/openapi.yml",
    output: "postman/collections/defender.collection.json",
  },
  {
    name: "Defender XDR (MTO)",
    spec: "specifications/nodoc-defender-mto/specification/openapi.yml",
    output: "postman/collections/defender-mto.collection.json",
  },
  {
    name: "Microsoft Graph Research",
    spec: "specifications/nodoc-graph-research/specification/openapi.yml",
    output: "postman/collections/graph-research.collection.json",
  },
  {
    name: "M365 Admin",
    spec: "specifications/nodoc-m365-admin/specification/openapi.yml",
    output: "postman/collections/m365-admin.collection.json",
  },
  {
    name: "Exchange",
    spec: "specifications/nodoc-exchange-beta/specification/openapi.yml",
    output: "postman/collections/exchange-beta.collection.json",
  },
  {
    name: "SharePoint",
    spec: "specifications/nodoc-sharepoint-admin/specification/openapi.yml",
    output: "postman/collections/sharepoint-admin.collection.json",
  },
  {
    name: "Teams",
    spec: "specifications/nodoc-teams/specification/openapi.yml",
    output: "postman/collections/teams.collection.json",
  },
  {
    name: "Viva Engage",
    spec: "specifications/nodoc-viva-engage/specification/openapi.yml",
    output: "postman/collections/viva-engage.collection.json",
  },
  {
    name: "M365 Apps Config",
    spec: "specifications/nodoc-m365-apps-config/specification/openapi.yml",
    output: "postman/collections/m365-apps-config.collection.json",
  },
  {
    name: "M365 Apps Services",
    spec: "specifications/nodoc-m365-apps-services/specification/openapi.yml",
    output: "postman/collections/m365-apps-services.collection.json",
  },
  {
    name: "M365 Apps Inventory",
    spec: "specifications/nodoc-m365-apps-inventory/specification/openapi.yml",
    output: "postman/collections/m365-apps-inventory.collection.json",
  },
  {
    name: "Intune Autopatch",
    spec: "specifications/nodoc-intune-autopatch/specification/openapi.yml",
    output: "postman/collections/intune-autopatch.collection.json",
  },
  {
    name: "Intune Portal",
    spec: "specifications/nodoc-intune-portal/specification/openapi.yml",
    output: "postman/collections/intune-portal.collection.json",
  },
  {
    name: "Power Platform",
    spec: "specifications/nodoc-power-platform/specification/openapi.yml",
    output: "postman/collections/power-platform.collection.json",
  },
  {
    name: "Purview",
    spec: "specifications/nodoc-purview/specification/openapi.yml",
    output: "postman/collections/purview.collection.json",
  },
  {
    name: "Purview Portal",
    spec: "specifications/nodoc-purview-portal/specification/openapi.yml",
    output: "postman/collections/purview-portal.collection.json",
  },
  {
    name: "Security Copilot",
    spec: "specifications/nodoc-security-copilot/specification/openapi.yml",
    output: "postman/collections/security-copilot.collection.json",
    hostRouting: true,
  },
  {
    name: "Entra IAM",
    spec: "specifications/nodoc-ibiza-iam/specification/openapi.yml",
    output: "postman/collections/entra-iam.collection.json",
  },
  {
    name: "Entra PIM",
    spec: "specifications/nodoc-entra-pim/specification/openapi.yml",
    output: "postman/collections/entra-pim.collection.json",
  },
  {
    name: "Entra IGA",
    spec: "specifications/nodoc-entra-iga/specification/openapi.yml",
    output: "postman/collections/entra-iga.collection.json",
  },
  {
    name: "Entra IDGov",
    spec: "specifications/nodoc-entra-idgov/specification/openapi.yml",
    output: "postman/collections/entra-idgov.collection.json",
  },
  {
    name: "Entra B2C",
    spec: "specifications/nodoc-entra-b2c/specification/openapi.yml",
    output: "postman/collections/entra-b2c.collection.json",
  },
];

export function indexCollections(definitions = collectionDefinitions) {
  const byId = new Map();
  const outputs = new Set();
  for (const definition of definitions) {
    const { spec, output } = definition;
    const id = specIdFromPath(spec);
    if (!id || !/^postman\/collections\/[a-z0-9-]+\.collection\.json$/u.test(output)) {
      throw new Error(`Invalid collection mapping: ${spec} -> ${output}`);
    }
    if (byId.has(id) || outputs.has(output)) throw new Error(`Duplicate collection mapping: ${id} -> ${output}`);
    byId.set(id, definition);
    outputs.add(output);
  }
  return byId;
}

export const gitHubRepositoryUrl = "https://github.com/nathanmcnulty/nodoc";

export function collectionsTreeUrl(revision) {
  return `${gitHubRepositoryUrl}/tree/${revision ?? "main"}/postman/collections`;
}

export function releaseLinks({ spec, output }, revision) {
  const ref = revision ?? "main";
  const raw = `https://raw.githubusercontent.com/nathanmcnulty/nodoc/${ref}`;
  return {
    specSourceUrl: `${gitHubRepositoryUrl}/tree/${ref}/${spec.slice(0, spec.lastIndexOf("/"))}`,
    specDownloadUrl: `${raw}/${spec}`,
    collectionDownloadUrl: `${raw}/${output}`,
  };
}
