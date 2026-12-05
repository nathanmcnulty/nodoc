import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from './source-review-receipt.mjs';

// Deterministic gates shared by refresh eligibility and the agent-reviewed
// source-review path. They inspect exact proposal bytes; no model judgment.
export const odataControlNames = Object.freeze(['@odata.context', '@odata.type', '@odata.id', '@odata.etag', '@odata.nextLink', '@odata.count', '@odata.deltaLink']);
export const privatePropertyName = key => !odataControlNames.includes(key) && /[@\\/]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:$|:)/iu.test(key)
  || ['__proto__', 'constructor', 'prototype'].includes(key);
const structuralType = schema => schema.type ?? (schema.properties !== undefined ? 'object' : schema.items !== undefined ? 'array' : undefined);
const coherentStructure = schema => (schema.properties === undefined || structuralType(schema) === 'object')
  && (schema.items === undefined || structuralType(schema) === 'array');
export const responseStatusOverridesFallback = (responses, status) => !Object.hasOwn(responses ?? {}, String(status))
  && (Object.hasOwn(responses ?? {}, `${String(status)[0]}XX`) || Object.hasOwn(responses ?? {}, 'default'));

export function narrowSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
  if (Object.keys(schema).some(key => !['type', 'properties', 'items', 'nullable'].includes(key))) return false;
  if (schema.type !== undefined && !['object', 'array', 'string', 'integer', 'number', 'boolean'].includes(schema.type)) return false;
  if (!coherentStructure(schema)) return false;
  if (schema.nullable !== undefined && schema.nullable !== true) return false;
  if (schema.properties !== undefined && (!schema.properties || typeof schema.properties !== 'object'
    || Array.isArray(schema.properties) || !Object.values(schema.properties).every(narrowSchema))) return false;
  if (schema.items !== undefined && !narrowSchema(schema.items)) return false;
  return true;
}

// Preserve authored annotations and open-object declarations, but never extend
// constrained contracts or infer requiredness, dictionary types or composition.
export function completeRefreshSchema(authored, observed) {
  const allowed = ['type', 'properties', 'items', 'nullable', 'description', 'title', 'additionalProperties'];
  const safeAuthored = schema => Boolean(schema && typeof schema === 'object' && !Array.isArray(schema))
    && coherentStructure(schema) && Object.keys(schema).every(key => allowed.includes(key))
    && (schema.additionalProperties === undefined || schema.additionalProperties === true)
    && (schema.properties === undefined || Boolean(schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties))
      && Object.values(schema.properties).every(safeAuthored))
    && (schema.items === undefined || safeAuthored(schema.items));
  if (!safeAuthored(authored) || !narrowSchema(observed)) return undefined;
  const merge = (before, inferred) => {
    const beforeType = structuralType(before), inferredType = structuralType(inferred);
    if (beforeType !== undefined && inferredType !== undefined && beforeType !== inferredType
        && !(beforeType === 'number' && inferredType === 'integer')
      || inferred.nullable && before.type && !before.nullable) return undefined;
    const result = structuredClone(before);
    if (result.type === undefined && inferred.type) result.type = inferred.type;
    if (inferred.nullable) result.nullable = true;
    if (inferred.properties) {
      result.properties ??= {};
      for (const [key, value] of Object.entries(inferred.properties)) {
        const merged = merge(result.properties[key] ?? {}, value);
        if (!merged) return undefined;
        result.properties[key] = merged;
      }
    }
    if (inferred.items) {
      result.items = merge(result.items ?? {}, inferred.items);
      if (!result.items) return undefined;
    }
    return result;
  };
  const result = merge(authored, observed);
  return result && additionsOnly(authored, result).length ? result : undefined;
}

export function syntheticValuesOnly(value) {
  if (value === null || value === false || value === 0 || value === 0.5 || value === 'example') return true;
  if (Array.isArray(value)) return value.every(syntheticValuesOnly);
  return Boolean(value) && typeof value === 'object' && Object.values(value).every(syntheticValuesOnly);
}

export function additionsOnly(before, after, pointer = []) {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object' || Array.isArray(before) || Array.isArray(after)) return [{ pointer, kind: 'replacement' }];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key => !Object.hasOwn(after, key) ? [{ pointer: [...pointer, key], kind: 'removal' }]
    : !Object.hasOwn(before, key) ? [{ pointer: [...pointer, key], kind: 'addition', value: after[key] }] : additionsOnly(before[key], after[key], [...pointer, key]));
}

const privateNames = value => Array.isArray(value) ? value.some(privateNames)
  : value !== null && typeof value === 'object' && Object.entries(value).some(([key, item]) => privatePropertyName(key) || privateNames(item));
const schemaNames = schema => Boolean(schema && typeof schema === 'object')
  && (Object.entries(schema.properties ?? {}).some(([key, item]) => privatePropertyName(key) || schemaNames(item)) || schemaNames(schema.items));
// Free text added beside synthetic values may cite dates and evidence IDs but never tenant, principal or host identifiers.
const identifierText = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[^\s@]+@[^\s@]+\.[a-z]{2,}|https?:\/\/|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|us|cn|de|uk)\b/iu;
const strings = value => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings)
  : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
const specDestination = /^specifications\/nodoc-[\w-]+\/specification\/[\w.-]+\.ya?ml$/u;

// Property names declared by any authored schema in the destination spec. Example
// keys outside this set may be dictionary keys carrying observed identifiers.
function declaredPropertyNames(root, destination) {
  const names = new Set(odataControlNames), directory = path.join(root, ...destination.split('/').slice(0, 3));
  const collect = value => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!value || typeof value !== 'object') return;
    if (value.properties && typeof value.properties === 'object' && !Array.isArray(value.properties)) for (const key of Object.keys(value.properties)) names.add(key);
    Object.values(value).forEach(collect);
  };
  const walk = folder => { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.ya?ml$/u.test(entry.name)) collect(YAML.parse(fs.readFileSync(file, 'utf8')));
  } };
  walk(directory);
  return names;
}
const exampleKeys = value => Array.isArray(value) ? value.flatMap(exampleKeys)
  : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [key, ...exampleKeys(item)]) : [];

// Returns stable reason codes; an empty list means every gate passed.
// Accepted proposals may only insert lines; every original line must survive byte-for-byte and in order.
export function sourceLinesPreserved(before, after) {
  const original = before.split(/\r?\n/);
  const proposed = after.split(/\r?\n/);
  let index = 0;
  for (const line of proposed) if (index < original.length && line === original[index]) index += 1;
  return index === original.length;
}

export function sourceReviewCodeGates({ root, manifest }) {
  const reasons = [];
  if (manifest?.visibility !== 'private-evidence-only' || manifest.rawResponseValuesIncluded !== false || manifest.syntheticScalarExamplesOnly !== true) reasons.push('proposal-privacy-contract-invalid');
  if (!Array.isArray(manifest?.changes) || !manifest.changes.length) return [...reasons, 'no-proposed-source-changes'];
  const evidence = Array.isArray(manifest.evidence) ? manifest.evidence : [];
  for (const change of manifest.changes) {
    if (!specDestination.test(change?.destination ?? '')) { reasons.push('destination-outside-specification-scope'); continue; }
    let before;
    try {
      const current = fs.readFileSync(path.join(root, ...change.destination.split('/')), 'utf8');
      before = sha256(current) === change.beforeSha256 ? current : change.beforeSource;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (typeof before !== 'string' || sha256(before) !== change.beforeSha256) { reasons.push('original-source-unavailable-or-drifted'); continue; }
    const proposed = fs.readFileSync(change.proposal, 'utf8');
    if (sha256(proposed) !== change.proposalSha256) { reasons.push('proposal-drift'); continue; }
    const document = YAML.parseDocument(proposed);
    if (document.errors.length || document.warnings.length) { reasons.push('proposal-yaml-invalid'); continue; }
    if (!sourceLinesPreserved(before, proposed)) reasons.push('original-source-text-not-preserved');
    const items = evidence.filter(item => item?.destination === change.destination);
    if (!items.length) reasons.push('exact-observation-traceability-incomplete');
    for (const item of items) {
      if (typeof item.evidenceId !== 'string' || !item.evidenceId || typeof item.captureId !== 'string' || !item.captureId
        || !Number.isInteger(item.actionIndex) || item.actionIndex < 0 || !Number.isFinite(Date.parse(item.observedAt))) reasons.push('exact-observation-traceability-incomplete');
      if (item.method !== 'GET') reasons.push('method-requires-safety-review');
      if (!['response-schema', 'response-schema-completion', 'synthetic-example'].includes(item.kind)) reasons.push('change-kind-requires-contract-reconciliation');
    }
    const targets = items.map(item => ['paths', item.path, String(item.method).toLowerCase(), 'responses', String(item.status), 'content', item.mimeType,
      ...(['response-schema', 'response-schema-completion'].includes(item.kind) ? ['schema'] : ['examples', 'syntheticRefresh'])]);
    const proposedValue = document.toJSON();
    const beforeValue = YAML.parse(before);
    const additions = additionsOnly(beforeValue, proposedValue);
    for (const item of items) {
      const responses = beforeValue.paths?.[item.path]?.[String(item.method).toLowerCase()]?.responses;
      if (responseStatusOverridesFallback(responses, item.status)) reasons.push('response-range-or-default-requires-reconciliation');
    }
    if (!additions.length) reasons.push('no-semantic-change');
    const prefix = (left, right) => left.length <= right.length && left.every((part, index) => part === right[index]);
    const touched = new Set();
    let declared = null;
    // Every added node must be inside an evidenced target, or be a container
    // created solely to hold one (plus the generated response description).
    const visit = (pointer, value) => {
      const target = targets.find(candidate => prefix(candidate, pointer));
      if (target) { touched.add(JSON.stringify(target)); return; }
      if (pointer.at(-1) === 'description' && pointer.at(-3) === 'responses' && typeof value === 'string' && !identifierText.test(value)) return;
      if (value && typeof value === 'object' && !Array.isArray(value) && targets.some(candidate => prefix(pointer, candidate) && candidate.length > pointer.length)) {
        for (const [key, item] of Object.entries(value)) visit([...pointer, key], item);
        return;
      }
      reasons.push('semantic-edit-outside-evidenced-target');
    };
    for (const addition of additions) {
      if (addition.kind !== 'addition') reasons.push('semantic-edit-outside-evidenced-target');
      else visit(addition.pointer, addition.value);
    }
    for (const target of [...touched].map(value => JSON.parse(value))) {
      const node = target.reduce((value, key) => value?.[key], proposedValue);
      if (target.at(-1) === 'schema') {
        const completion = items.find(item => item.kind === 'response-schema-completion'
          && JSON.stringify(['paths', item.path, String(item.method).toLowerCase(), 'responses', String(item.status), 'content', item.mimeType, 'schema']) === JSON.stringify(target));
        const original = target.reduce((value, key) => value?.[key], beforeValue);
        const expected = completion && completeRefreshSchema(original, completion.observedSchema);
        if (!(completion ? expected && isDeepStrictEqual(expected, node) : narrowSchema(node)) || schemaNames(node)) reasons.push('schema-constraints-or-property-names-need-review');
      } else if (!node || typeof node !== 'object' || Object.keys(node).some(key => !['summary', 'description', 'value'].includes(key))
        || !syntheticValuesOnly(node.value) || privateNames(node.value)) reasons.push('example-values-or-names-are-not-synthetic');
      else if (strings([node.summary, node.description]).some(value => identifierText.test(value))) reasons.push('free-text-contains-identifier-like-value');
      else {
        if (!declared) {
          declared = declaredPropertyNames(root, change.destination);
          // Names a gated schema target in this proposal already publishes add no new disclosure.
          for (const schemaTarget of [...touched].map(value => JSON.parse(value)).filter(candidate => candidate.at(-1) === 'schema')) {
            const collect = schema => { if (!schema || typeof schema !== 'object') return; for (const [key, item] of Object.entries(schema.properties ?? {})) { declared.add(key); collect(item); } collect(schema.items); };
            collect(schemaTarget.reduce((value, key) => value?.[key], proposedValue));
          }
        }
        if (exampleKeys(node.value).some(key => !declared.has(key))) reasons.push('example-property-names-not-declared-by-authored-schemas');
      }
    }
  }
  return [...new Set(reasons)].sort();
}
