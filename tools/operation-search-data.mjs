const prefix = "operation-search/v1";

// This is internal UI data. The public operations.json wire format is unchanged.
export function buildSearchDataFiles(index) {
  const methods = [...new Set(index.operations.map(operation => operation.method))].sort();
  const groups = new Map(index.specs.map(spec => [spec.specId, []]));
  for (const operation of index.operations) {
    const group = groups.get(operation.specId);
    if (!group) throw new Error(`Missing search specification for ${operation.specId}`);
    group.push(operation);
  }
  const toJson = (scope, operations) => JSON.stringify({ scope, specs: index.specs, methods, totalOperations: index.operations.length, operations });
  const files = new Map([[prefix + "/all.json", toJson("", index.operations)]]);
  for (const [specId, operations] of groups) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(specId)) throw new Error(`Invalid search specification ID: ${specId}`);
    files.set(`${prefix}/spec-${specId}.json`, toJson(specId, operations));
  }
  return files;
}
