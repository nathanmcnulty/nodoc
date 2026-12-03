import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { matchesExpectedProduct } from "./browser-cdp-preflight.mjs";

// Microsoft Office public client: needs no tenant app assignment and allows the native-client redirect.
export const signInClientId = "d3590ed6-52b3-4102-aeff-aad2292ab01c";
const redirectUri = "https://login.microsoftonline.com/common/oauth2/nativeclient";
const loginHosts = new Set(["login.microsoftonline.com", "login.microsoft.com", "login.live.com"]);
const cookieDomainPattern = /^\.?login\.microsoft(?:online)?\.com$/u;
const tenantPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const signInScript = path.join(path.dirname(fileURLToPath(import.meta.url)), "private-capture-signin.ps1");
export const cdpPort = 9222;

export class AuthenticationRequiredError extends Error {
  constructor(stage, options) {
    super(`Browser authentication failed at ${stage}.`, options);
    this.code = "authentication-required";
    this.stage = stage;
  }
}

async function stage(name, action) {
  try { return await action(); }
  catch (error) {
    if (error instanceof AuthenticationRequiredError) throw error;
    throw new AuthenticationRequiredError(name, { cause: error });
  }
}

export function parsePasskeyCredential(text) {
  const credential = JSON.parse(text ?? "");
  const vault = credential?.keyVault;
  if (!credential || typeof credential !== "object" || Array.isArray(credential)
    || !/^[^@\s]+@[^@\s]+$/u.test(credential.userName ?? "")
    || typeof credential.credentialId !== "string" || !credential.credentialId
    || typeof credential.userHandle !== "string" || !credential.userHandle
    || typeof vault?.vaultName !== "string" || typeof vault?.keyName !== "string"
    || ["privateKey", "keyValue"].some(key => key in credential)) {
    throw new Error("Passkey credential must reference a non-exportable Key Vault key.");
  }
  return credential;
}

export function validateSessionCookies(cookies) {
  if (!Array.isArray(cookies) || cookies.length < 1 || cookies.length > 64) throw new Error("Unexpected session cookie set.");
  const normalized = cookies.map(cookie => {
    if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(cookie?.name ?? "") || typeof cookie.value !== "string" || cookie.value.length > 8192
      || !cookieDomainPattern.test(cookie.domain ?? "") || typeof cookie.path !== "string" || !cookie.path.startsWith("/")
      || cookie.secure !== true || typeof cookie.httpOnly !== "boolean"
      || !(cookie.expires === null || Number.isSafeInteger(cookie.expires))) {
      throw new Error("Unexpected session cookie.");
    }
    return {
      name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path,
      secure: true, httpOnly: cookie.httpOnly, ...(cookie.expires ? { expires: cookie.expires } : {}),
    };
  });
  if (!normalized.some(cookie => ["ESTSAUTH", "ESTSAUTHPERSISTENT"].includes(cookie.name) && cookie.value)) {
    throw new Error("Entra session cookie missing.");
  }
  return normalized;
}

export async function keyVaultToken(env = process.env) {
  const { ManagedIdentityCredential, AzureCliCredential } = await import("@azure/identity");
  let credential;
  if (env.CAPTURE_AUTH === "azure-cli") credential = new AzureCliCredential();
  else if ((!env.CAPTURE_AUTH || env.CAPTURE_AUTH === "managed-identity") && env.AZURE_CLIENT_ID) {
    credential = new ManagedIdentityCredential({ clientId: env.AZURE_CLIENT_ID });
  } else throw new Error("No Key Vault identity selected.");
  const token = await credential.getToken("https://vault.azure.net/.default");
  if (!token?.token) throw new Error("Key Vault token unavailable.");
  return token.token;
}

export async function runPasskeySignIn({ credential, tenantId, token, runtime, env = process.env, spawnImpl = spawn, timeoutMs = 180000 }) {
  const scratch = path.join(runtime, "auth");
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  const credentialPath = path.join(scratch, "credential.json");
  try {
    await writeFile(credentialPath, JSON.stringify(credential), { flag: "wx", mode: 0o600 });
    const child = spawnImpl(env.CAPTURE_PWSH ?? "pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", signInScript], {
      stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
      env: {
        ...Object.fromEntries(["PATH", "SystemRoot"].filter(key => env[key]).map(key => [key, env[key]])),
        HOME: scratch, USERPROFILE: scratch, TEMP: scratch, TMP: scratch, TMPDIR: scratch,
        POWERSHELL_TELEMETRY_OPTOUT: "1", POWERSHELL_UPDATECHECK: "Off", DOTNET_CLI_TELEMETRY_OPTOUT: "1",
        CAPTURE_PASSKEY_MODULE: env.CAPTURE_PASSKEY_MODULE ?? "",
        CAPTURE_PASSKEY_CREDENTIAL_PATH: credentialPath,
        CAPTURE_KEY_VAULT_TOKEN: token,
        CAPTURE_TENANT_ID: tenantId,
        CAPTURE_SIGNIN_CLIENT_ID: signInClientId,
      },
    });
    const chunks = [];
    let size = 0;
    child.stdout.on("data", chunk => {
      size += chunk.length;
      if (size <= 256 * 1024) chunks.push(chunk);
      else child.kill("SIGKILL");
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); })
      .finally(() => clearTimeout(timer));
    if (code !== 0 || size > 256 * 1024) throw new Error("Passkey sign-in did not complete.");
    return validateSessionCookies(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function getJson(url, fetchImpl, timeoutMs = 5000) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
  if (!response.ok) throw new Error("CDP endpoint unavailable.");
  return response.json();
}

function stopProcessGroup(child, exited) {
  return (async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const signal = name => {
      try { process.platform === "win32" ? child.kill() : process.kill(-child.pid, name); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    };
    signal("SIGTERM");
    if (await Promise.race([exited.then(() => true), delay(5000).then(() => false)])) return;
    signal("SIGKILL");
    await Promise.race([exited, delay(5000)]);
  })();
}

// Xvfb reports its display number on fd 3 only once it accepts clients, avoiding xvfb-run's readiness race.
export async function startVirtualDisplay({ executable, spawnImpl = spawn, timeoutMs = 15000 }) {
  const child = spawnImpl(executable, ["-displayfd", "3", "-screen", "0", "1600x1000x24", "-nolisten", "tcp"], {
    stdio: ["ignore", "ignore", "ignore", "pipe"], env: { PATH: process.env.PATH ?? "/usr/bin:/bin" }, detached: true,
  });
  const exited = new Promise(resolve => { child.once("exit", resolve); child.once("error", resolve); });
  let closing;
  const close = () => closing ??= stopProcessGroup(child, exited);
  const display = await new Promise(resolve => {
    let output = "";
    const finish = value => { clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    child.stdio[3]?.on("data", chunk => {
      output += chunk;
      const match = /^(\d+)\n/u.exec(output);
      if (match) finish(`:${match[1]}`);
    });
    exited.then(() => finish(null));
  });
  child.stdio[3]?.destroy();
  if (!display) {
    await close();
    throw new Error("Virtual display did not start.");
  }
  return { display, close };
}

export async function launchBrowser({ executable, profileDir, port = cdpPort, noSandbox = false, env = process.env, spawnImpl = spawn, fetchImpl = fetch, timeoutMs = 30000 }) {
  // Headed Chromium (headless reports a HeadlessChrome product) needs a display; the image supplies Xvfb.
  const virtualDisplay = !env.DISPLAY && env.CAPTURE_XVFB
    ? await startVirtualDisplay({ executable: env.CAPTURE_XVFB, spawnImpl }) : null;
  if (virtualDisplay) env = { ...env, DISPLAY: virtualDisplay.display };
  let launched;
  try { launched = await launchChromium({ executable, profileDir, port, noSandbox, env, spawnImpl, fetchImpl, timeoutMs }); }
  catch (error) {
    await virtualDisplay?.close();
    throw error;
  }
  if (!virtualDisplay) return launched;
  let closing;
  return { ...launched, close: () => closing ??= launched.close().finally(() => virtualDisplay.close()) };
}

async function launchChromium({ executable, profileDir, port, noSandbox, env, spawnImpl, fetchImpl, timeoutMs }) {
  const args = [`--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profileDir}`,
    "--no-first-run", "--no-default-browser-check", "--disable-dev-shm-usage", "--password-store=basic",
    "--disable-background-networking", "--disable-sync", "--window-size=1600,1000",
    ...(noSandbox ? ["--no-sandbox"] : []), "about:blank"];
  // The browser never inherits managed-identity, credential or token variables from the job.
  const browserEnv = {
    ...Object.fromEntries(["PATH", "SystemRoot", "LOCALAPPDATA", "DISPLAY", "XAUTHORITY", "LANG"].filter(key => env[key]).map(key => [key, env[key]])),
    HOME: path.dirname(profileDir), TMPDIR: path.dirname(profileDir),
  };
  const child = spawnImpl(executable, args, { stdio: "ignore", env: browserEnv, detached: process.platform !== "win32", windowsHide: true });
  const exited = new Promise(resolve => { child.once("exit", resolve); child.once("error", resolve); });
  const endpoint = `http://127.0.0.1:${port}`;
  let closing;
  const close = () => closing ??= stopProcessGroup(child, exited);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const version = await getJson(`${endpoint}/json/version`, fetchImpl, 2000);
      return { endpoint, version, close };
    } catch { await delay(250); }
  }
  await close();
  throw new Error("Browser did not expose a loopback CDP endpoint.");
}

export async function connectPage(endpoint, { fetchImpl = fetch, WebSocketImpl = globalThis.WebSocket } = {}) {
  const page = (await getJson(`${endpoint}/json/list`, fetchImpl)).find(target => target.type === "page");
  if (!page?.id || !page.webSocketDebuggerUrl?.startsWith("ws://127.0.0.1:")) throw new Error("No local page target.");
  const socket = new WebSocketImpl(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let next = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error("CDP command failed."));
    else waiter.resolve(message.result);
  });
  const send = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("CDP command timed out.")); }, timeoutMs);
    pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.value;
  return { targetId: page.id, send, evaluate, close: () => socket.close() };
}

export async function handOffCookies(page, cookies) {
  for (const cookie of cookies) {
    if ((await page.send("Network.setCookie", cookie))?.success !== true) throw new Error("Cookie handoff rejected.");
  }
}

async function waitForUrl(page, predicate, { timeoutMs, pollMs }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const href = await page.evaluate("location.href").catch(() => null);
    if (typeof href === "string" && predicate(href)) return href;
    await delay(pollMs);
  }
  throw new Error("Browser navigation timed out.");
}

// Proves the browser itself holds an Entra session for the expected tenant and account by redeeming
// a PKCE authorization code at the token endpoint. Tokens are inspected in memory and discarded.
export async function verifyBrowserIdentity(page, { tenantId, userName, fetchImpl = fetch, timeoutMs = 45000, pollMs = 500 }) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const nonce = randomBytes(16).toString("base64url");
  const authorize = new URL(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize`);
  authorize.search = new URLSearchParams({
    client_id: signInClientId, response_type: "code", redirect_uri: redirectUri, scope: "openid profile",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    prompt: "none", login_hint: userName, state, nonce,
  }).toString();
  await page.send("Page.navigate", { url: authorize.href });
  const landed = new URL(await waitForUrl(page, href => href.startsWith(`${redirectUri}?`), { timeoutMs, pollMs }));
  await page.send("Page.navigate", { url: "about:blank" });
  const code = landed.searchParams.get("code");
  if (landed.searchParams.get("state") !== state || !code || landed.searchParams.has("error")) throw new Error("Silent authorization failed.");
  const response = await fetchImpl(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ client_id: signInClientId, grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier, scope: "openid profile" }),
  });
  const body = await response.json();
  const claims = JSON.parse(Buffer.from(String(body?.id_token ?? "").split(".")[1] ?? "", "base64url").toString("utf8") || "null");
  if (!response.ok || claims?.aud !== signInClientId || claims.nonce !== nonce
    || String(claims.tid).toLowerCase() !== tenantId || String(claims.preferred_username).toLowerCase() !== userName.toLowerCase()) {
    throw new Error("Browser identity does not match the approved tenant and account.");
  }
  return { tenantId: claims.tid, userName: claims.preferred_username };
}

export function signInPromptScript(userName) {
  return `(() => {
    const tile = [...document.querySelectorAll('[data-test-id]')].find(element => element.getAttribute('data-test-id') === ${JSON.stringify(userName)});
    if (tile) { tile.click(); return 'account-tile'; }
    const decline = document.querySelector('#idBtn_Back');
    if (decline && window.$Config?.pgid === 'KmsiInterrupt') { decline.click(); return 'kmsi-declined'; }
    return null;
  })()`;
}

// Opens the recipe entry with the established session. Only the expected account tile or the
// stay-signed-in prompt are answered; any other interactive prompt times out as authentication-required.
export async function openSignedInEntry(page, { entryUrl, userName, timeoutMs = 90000, pollMs = 1000, stableMs = 3000 }) {
  const entryHost = new URL(entryUrl).host;
  await page.send("Page.navigate", { url: entryUrl });
  const deadline = Date.now() + timeoutMs;
  let stableSince = null;
  while (Date.now() < deadline) {
    await delay(pollMs);
    const host = await page.evaluate("location.host").catch(() => null);
    if (loginHosts.has(host)) {
      stableSince = null;
      await page.evaluate(signInPromptScript(userName)).catch(() => null);
    } else if (host === entryHost) {
      stableSince ??= Date.now();
      if (Date.now() - stableSince >= stableMs) return;
    } else stableSince = null;
  }
  throw new Error("Portal entry did not complete without interaction.");
}

export async function prepareSignedInBrowser({ plan, runtime, entryUrl, env = process.env, deps = {} }) {
  const {
    getToken = keyVaultToken, signIn = runPasskeySignIn, launch = launchBrowser, connect = connectPage,
    verify = verifyBrowserIdentity, open = openSignedInEntry,
  } = deps;
  const tenantId = String(plan?.tenantId ?? "").toLowerCase();
  if (!tenantPattern.test(tenantId)) throw new AuthenticationRequiredError("plan");
  const credential = await stage("credential", () => parsePasskeyCredential(env.CAPTURE_PASSKEY_CREDENTIAL));
  const token = await stage("key-vault-token", () => getToken(env));
  const cookies = await stage("passkey-sign-in", () => signIn({ credential, tenantId, token, runtime, env }));
  const browser = await stage("browser-launch", async () => {
    const launched = await launch({
      executable: env.CAPTURE_BROWSER ?? "/usr/bin/chromium", profileDir: path.join(runtime, "browser-profile"),
      noSandbox: env.CAPTURE_BROWSER_NO_SANDBOX === "1", env,
    });
    if (!matchesExpectedProduct(launched.version?.Browser, "Chrome")) {
      await launched.close();
      throw new Error("Unexpected browser product.");
    }
    return launched;
  });
  try {
    const page = await stage("cdp-connect", () => connect(browser.endpoint));
    try {
      await stage("cookie-handoff", () => handOffCookies(page, cookies));
      await stage("identity-verification", () => verify(page, { tenantId, userName: credential.userName }));
      await stage("portal-entry", () => open(page, { entryUrl, userName: credential.userName }));
    } finally { page.close(); }
    return { targetId: page.targetId, close: browser.close };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

// Offline image self-test: the bundled browser starts, reports a Chrome product and answers CDP.
async function selfTest() {
  const profileDir = await mkdtemp(path.join(os.tmpdir(), "nodoc-browser-self-test-"));
  const browser = await launchBrowser({
    executable: process.env.CAPTURE_BROWSER ?? "/usr/bin/chromium", profileDir,
    noSandbox: process.env.CAPTURE_BROWSER_NO_SANDBOX === "1",
  });
  try {
    if (!matchesExpectedProduct(browser.version.Browser, "Chrome")) throw new Error("Unexpected browser product.");
    const page = await connectPage(browser.endpoint);
    try { if (await page.evaluate("1 + 1") !== 2) throw new Error("CDP evaluation failed."); }
    finally { page.close(); }
    console.log(`Browser self-test passed: ${browser.version.Browser}`);
  } finally {
    await browser.close();
    await rm(profileDir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === "--self-test") {
  selfTest().catch(error => { console.error(error.message); process.exitCode = 1; });
}
