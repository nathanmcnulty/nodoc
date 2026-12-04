FROM node:24.22.1-bookworm-slim

# Headed Chromium runs under Xvfb so CDP reports a regular Chrome product. PowerShell and the
# Passkey module are pinned by digest; signing happens in Key Vault and no private key enters the image.
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium ca-certificates git tini xvfb libicu72 \
    && rm -rf /var/lib/apt/lists
ADD --checksum=sha256:e261cabc91c78a9afe8d1e5f24731ab0d38204735ab2ec94b0af55102652e10d \
    https://github.com/PowerShell/PowerShell/releases/download/v7.6.10/powershell-7.6.10-linux-x64.tar.gz /tmp/powershell.tar.gz
RUN mkdir -p /opt/microsoft/powershell/7 \
    && tar -xzf /tmp/powershell.tar.gz -C /opt/microsoft/powershell/7 \
    && chmod +x /opt/microsoft/powershell/7/pwsh \
    && ln -s /opt/microsoft/powershell/7/pwsh /usr/bin/pwsh \
    && rm /tmp/powershell.tar.gz
ADD --checksum=sha256:86c0f4142431e4b615d67842207a20492985704b81565654e796343273c03fca \
    https://raw.githubusercontent.com/nathanmcnulty/research-passkeys/2b4ec03197a73488e9c5a3213c6eebf3a5315cda/powershell/modules/Passkey/Passkey.psd1 /opt/nodoc/Passkey/Passkey.psd1
ADD --checksum=sha256:2a952e630f89300f30d3ee4527ca7b04b062d474ad9275f59b18cae423000803 \
    https://raw.githubusercontent.com/nathanmcnulty/research-passkeys/2b4ec03197a73488e9c5a3213c6eebf3a5315cda/powershell/modules/Passkey/Passkey.psm1 /opt/nodoc/Passkey/Passkey.psm1
RUN chmod -R a+rX,a-w /opt/nodoc
ENV CAPTURE_PASSKEY_MODULE=/opt/nodoc/Passkey/Passkey.psd1 \
    CAPTURE_BROWSER=/usr/bin/chromium \
    CAPTURE_XVFB=/usr/bin/Xvfb \
    POWERSHELL_TELEMETRY_OPTOUT=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tools ./tools
COPY infra/azure-capture/monthly-portfolio.json ./infra/azure-capture/monthly-portfolio.json
COPY specifications ./specifications
COPY src/data ./src/data
COPY src/generated ./src/generated
COPY AGENT_DISCOVERY_RUNBOOK.md AGENT_DISCOVERY_PLAYBOOK.md PORTAL_DISCOVERY_AGENT_PROMPT.md REFRESH_STATUS.md ./
# Every capture classifies Graph operations against the current Graph OpenAPI contract. Only the
# digest-verified operation indexes are kept; the large source YAML files are not needed at runtime.
# An optional read-only GitHub token secret (never stored in a layer) avoids API rate limiting.
RUN --mount=type=secret,id=github_api_token,required=false \
    NODOC_GITHUB_API_TOKEN="$(cat /run/secrets/github_api_token 2>/dev/null || true)" \
    NODE_OPTIONS=--max-old-space-size=6144 node tools/sync-graph-contract.mjs --output-dir /opt/nodoc/graph-contract > /dev/null \
    && rm /opt/nodoc/graph-contract/*-openapi.yaml \
    && chmod -R a+rX,a-w /opt/nodoc/graph-contract
ENV NODOC_GRAPH_CONTRACT_DIR=/opt/nodoc/graph-contract
ARG SOURCE_REVISION
RUN printf '%s' "$SOURCE_REVISION" | grep -Eq '^[0-9a-f]{40}$' \
    && printf '%s\n' "$SOURCE_REVISION" > .capture-revision \
    && mkdir /work \
    && chown node:node /work \
    && chmod -R a-w /app
USER node
WORKDIR /work
ENTRYPOINT ["/usr/bin/tini", "-g", "--", "node", "/app/tools/private-capture-job.mjs"]
