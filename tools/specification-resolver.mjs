import path from "node:path";

function cloneObject(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function decodePointerToken(token) {
  return token.replaceAll("~1", "/").replaceAll("~0", "~");
}

export function getByPointer(root, pointer) {
  if (!pointer || pointer === "#") {
    return root;
  }

  const normalized = pointer.startsWith("#") ? pointer.slice(1) : pointer;
  if (!normalized) {
    return root;
  }

  return normalized.split("/").slice(1).reduce((current, part) => {
    if (current === undefined || current === null) {
      return undefined;
    }

    return current[decodePointerToken(part)];
  }, root);
}

function splitReference(value) {
  const [filePart, fragmentPart] = value.split("#");
  return {
    filePart: filePart || "",
    fragment: fragmentPart ? `#${fragmentPart}` : "#",
  };
}

function resolveReferenceFile(currentFile, refFile, isHttpUrl) {
  if (!refFile) {
    return currentFile;
  }

  if (isHttpUrl(refFile)) {
    return refFile;
  }

  if (isHttpUrl(currentFile)) {
    return new URL(refFile, currentFile).toString();
  }

  const currentDir =
    currentFile && currentFile.includes("/")
      ? currentFile.slice(0, currentFile.lastIndexOf("/"))
      : ".";

  return path.posix.normalize(path.posix.join(currentDir, refFile));
}

function createSpecificationMap(fileSystem) {
  return new Map(
    fileSystem.filesystem
      .filter((entry) => entry.isEntrypoint || entry.filename)
      .map((entry) => [entry.filename || ".", entry.specification]),
  );
}

// Both loaders supply a complete Scalar filesystem. Resolve only from those
// entries, keeping the expansion cache local to this document. The loaders
// retain their distinct Unicode case-folding rules for HTTP schemes.
export function bundleSpecification(fileSystem, isHttpUrl) {
  const entry =
    fileSystem.filesystem.find((item) => item.isEntrypoint) || fileSystem;
  const specificationMap = createSpecificationMap(fileSystem);
  const cache = new Map();

  function expandNode(node, currentFile, stack = []) {
    if (Array.isArray(node)) {
      return node.map((item) => expandNode(item, currentFile, stack));
    }

    if (!node || typeof node !== "object") {
      return node;
    }

    if (typeof node.$ref === "string") {
      const { filePart, fragment } = splitReference(node.$ref);
      const targetFile = resolveReferenceFile(currentFile, filePart, isHttpUrl);
      const cacheKey = `${targetFile}|${fragment}`;

      if (stack.includes(cacheKey)) {
        return cloneObject(node);
      }

      let expanded = cache.get(cacheKey);
      if (!cache.has(cacheKey)) {
        const root = specificationMap.get(targetFile);
        if (!root) {
          throw new Error(
            `Unable to resolve external reference "${node.$ref}" from "${currentFile}"`,
          );
        }

        const target = getByPointer(root, fragment);
        if (typeof target === "undefined") {
          throw new Error(
            `Unable to resolve pointer "${fragment}" in "${targetFile}"`,
          );
        }

        expanded = expandNode(target, targetFile, [...stack, cacheKey]);
        cache.set(cacheKey, cloneObject(expanded));
      }

      // Siblings belong to the referring file and must never enter the cache.
      const siblings = Object.fromEntries(
        Object.entries(node).filter(([key]) => key !== "$ref"),
      );
      return Object.keys(siblings).length > 0
        ? { ...cloneObject(expanded), ...expandNode(siblings, currentFile, stack) }
        : cloneObject(expanded);
    }

    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        expandNode(value, currentFile, stack),
      ]),
    );
  }

  return expandNode(entry.specification, ".");
}
