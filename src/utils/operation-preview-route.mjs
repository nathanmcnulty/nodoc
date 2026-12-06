// The renderer and search UI must agree on stable routes without a browser manifest.
export function operationPreviewRoute({ specId, method, path }) {
  if (specId !== "defender-xdr" && specId !== "purview") return null;
  const identity = JSON.stringify([specId, method, path]);
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(identity)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  // A collision is rejected by the build; this is a URL key, not a security hash.
  return `/operation/${specId}/${hash.toString(16).padStart(16, "0")}`;
}
