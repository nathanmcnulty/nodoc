// The renderer and search UI must agree on stable routes without a browser manifest.
export function operationPreviewRoute({ specId, method, path }) {
  if (typeof specId !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(specId)) return null;
  const identity = JSON.stringify([specId, method, path]);
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(identity)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  // A collision is rejected by the build; this is a URL key, not a security hash.
  return `/operation/${specId}/${hash.toString(16).padStart(16, "0")}`;
}

// Select the same IDs that the site inventory assigns to specification folders.
export function specIdFromPath(specPath) {
  return /^specifications\/nodoc-([a-z0-9]+(?:-[a-z0-9]+)*)\/specification\/openapi\.(?:ya?ml|json)$/u.exec(specPath)?.[1] ?? null;
}

export function operationSearchRoute(specPath) {
  const id = specIdFromPath(specPath);
  return id ? `/operations?spec=${id}` : null;
}
