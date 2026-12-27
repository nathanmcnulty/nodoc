#!/usr/bin/env bash
# Run identically for the local CI build and the publisher's immutable reference.
set -euo pipefail
readonly image="${1:?Supply the image to verify}"
readonly revision="${2:?Supply the expected source revision}"

isolated() {
  docker run --rm --network none --entrypoint "$1" "$image" "${@:2}"
}

actual_revision="$(isolated cat /app/.capture-revision)"
[[ "$actual_revision" == "$revision" ]] || { echo "Unexpected capture image revision." >&2; exit 1; }
isolated node --test /app/tools/tests/private-capture.test.mjs /app/tools/tests/private-capture-browser.test.mjs /app/tools/tests/start-private-capture.test.mjs
isolated chromium --version
isolated pwsh -NoLogo -NoProfile -NonInteractive -Command \
  'Import-Module $env:CAPTURE_PASSKEY_MODULE -ErrorAction Stop; if (-not (Get-Command Invoke-EntraPasskeyLogin -ErrorAction SilentlyContinue)) { exit 1 }; $PSVersionTable.PSVersion.ToString()'
if isolated timeout 120 node /app/tools/private-capture-browser.mjs --self-test; then
  echo "Chromium sandbox available under the default container runtime."
else
  echo "::notice::Chromium sandbox unavailable under the default container runtime; verifying the documented no-sandbox fallback."
  docker run --rm --network none -e CAPTURE_BROWSER_NO_SANDBOX=1 --entrypoint timeout "$image" 120 node /app/tools/private-capture-browser.mjs --self-test
fi

# Only the SDK transport test needs access to the loopback Blob emulator.
key="$(printf %s 'nodoc-synthetic-storage-test-key-only' | base64 -w0)"
container="$(docker run --detach --rm -p 127.0.0.1:10000:10000 \
  -e "AZURITE_ACCOUNTS=nodocsynthetic:$key" mcr.microsoft.com/azure-storage/azurite:3.35.0 \
  azurite-blob --blobHost 0.0.0.0 --skipApiVersionCheck)"
trap 'docker stop "$container"' EXIT
for attempt in {1..30}; do
  if curl --silent --output /dev/null http://127.0.0.1:10000/; then
    docker run --rm --network host -e NODOC_AZURITE=1 --entrypoint node "$image" --test /app/tools/tests/private-capture-azure.test.mjs
    exit 0
  fi
  sleep 1
done
echo "Synthetic Blob storage did not become ready." >&2
exit 1
