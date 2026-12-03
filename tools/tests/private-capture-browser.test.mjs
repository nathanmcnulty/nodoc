import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import {
  AuthenticationRequiredError, openSignedInEntry, parsePasskeyCredential, prepareSignedInBrowser,
  runPasskeySignIn, signInClientId, startVirtualDisplay, validateSessionCookies, verifyBrowserIdentity,
} from "../private-capture-browser.mjs";
import { executeCapture } from "../private-capture-job.mjs";

const tenantId = "11111111-2222-3333-4444-555555555555";
const userName = "capture@example.test";
const credential = { credentialId: "Y3JlZA", userHandle: "dXNlcg", userName, relyingParty: "login.microsoft.com",
  keyVault: { vaultName: "kv-synthetic", keyName: "pk-synthetic" } };
const cookie = { name: "ESTSAUTHPERSISTENT", value: "synthetic", domain: ".login.microsoftonline.com", path: "/", secure: true, httpOnly: true, expires: 4102444800 };

async function temporary(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "nodoc-browser-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function idToken(claims) {
  return `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
}

// Simulates a browser page: navigating to the authorize URL lands on the native-client redirect.
function fakeAuthorizePage({ stateOverride, error } = {}) {
  let href = "about:blank", authorize;
  return {
    get authorize() { return authorize; },
    async send(method, params) {
      if (method !== "Page.navigate") throw new Error(`unexpected ${method}`);
      if (params.url.includes("/oauth2/v2.0/authorize")) {
        authorize = new URL(params.url);
        const landed = new URL("https://login.microsoftonline.com/common/oauth2/nativeclient");
        landed.searchParams.set(error ? "error" : "code", error ?? "synthetic-code");
        landed.searchParams.set("state", stateOverride ?? authorize.searchParams.get("state"));
        href = landed.href;
      } else href = params.url;
      return {};
    },
    async evaluate() { return href; },
  };
}

function tokenFetch(claimsFor) {
  return async (url, init) => {
    assert.equal(url, `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`);
    assert.equal(init.body.get("grant_type"), "authorization_code");
    assert.match(init.body.get("code_verifier"), /^[A-Za-z0-9_-]{43}$/u);
    return { ok: true, json: async () => ({ id_token: idToken(claimsFor(init)) }) };
  };
}

test("virtual display readiness comes from Xvfb's displayfd and a silent server is stopped", async () => {
  const fakeXvfb = report => (command, args, options) => {
    assert.deepEqual(options.stdio, ["ignore", "ignore", "ignore", "pipe"]);
    assert.ok(args.includes("-displayfd") && args.includes("tcp"));
    const child = new EventEmitter();
    Object.assign(child, { pid: 4242, exitCode: null, signalCode: null, stdio: [null, null, null, new PassThrough()] });
    if (report) setImmediate(() => child.stdio[3].write("7\n"));
    else setImmediate(() => { child.exitCode = 1; child.emit("exit", 1); });
    return child;
  };
  const started = await startVirtualDisplay({ executable: "/usr/bin/Xvfb", spawnImpl: fakeXvfb(true) });
  assert.equal(started.display, ":7");
  await assert.rejects(startVirtualDisplay({ executable: "/usr/bin/Xvfb", spawnImpl: fakeXvfb(false) }), /did not start/u);
});

test("passkey credentials must reference a non-exportable Key Vault key", () => {
  assert.equal(parsePasskeyCredential(JSON.stringify(credential)).userName, userName);
  for (const patch of [{ privateKey: "pem" }, { keyValue: "pem" }, { keyVault: undefined }, { userName: "not-an-upn" }]) {
    assert.throws(() => parsePasskeyCredential(JSON.stringify({ ...credential, ...patch })));
  }
  assert.throws(() => parsePasskeyCredential(undefined));
});

test("session cookies are limited to secure Entra login cookies and require an ESTS session", () => {
  const session = { ...cookie, name: "fpc", expires: null };
  assert.deepEqual(validateSessionCookies([cookie, session]).map(item => item.name), ["ESTSAUTHPERSISTENT", "fpc"]);
  assert.equal("expires" in validateSessionCookies([cookie, session])[1], false);
  for (const bad of [[session], [{ ...cookie, domain: ".admin.cloud.microsoft" }], [{ ...cookie, domain: "evil.login.microsoftonline.com.example" }],
    [{ ...cookie, secure: false }], [{ ...cookie, name: "bad name" }], []]) {
    assert.throws(() => validateSessionCookies(bad));
  }
});

test("browser identity is proven by a PKCE code bound to the expected tenant, account, state and nonce", async () => {
  const page = fakeAuthorizePage();
  const claims = () => ({ aud: signInClientId, tid: tenantId, preferred_username: userName.toUpperCase(), nonce: page.authorize.searchParams.get("nonce") });
  assert.deepEqual(await verifyBrowserIdentity(page, { tenantId, userName, fetchImpl: tokenFetch(claims), pollMs: 1 }),
    { tenantId, userName: userName.toUpperCase() });
  assert.equal(page.authorize.searchParams.get("prompt"), "none");
  assert.equal(page.authorize.searchParams.get("code_challenge_method"), "S256");

  for (const [name, options, bad] of [
    ["wrong tenant", {}, () => ({ tid: "99999999-2222-3333-4444-555555555555" })],
    ["wrong account", {}, () => ({ preferred_username: "other@example.test" })],
    ["wrong audience", {}, () => ({ aud: "00000000-0000-0000-0000-000000000000" })],
    ["replayed nonce", {}, () => ({ nonce: "stale" })],
    ["forged state", { stateOverride: "forged" }, () => ({})],
    ["interaction required", { error: "interaction_required" }, () => ({})],
  ]) {
    const failing = fakeAuthorizePage(options);
    const fetchImpl = tokenFetch(() => ({ aud: signInClientId, tid: tenantId, preferred_username: userName,
      nonce: failing.authorize.searchParams.get("nonce"), ...bad() }));
    await assert.rejects(verifyBrowserIdentity(failing, { tenantId, userName, fetchImpl, pollMs: 1 }), name);
  }
});

test("portal entry answers only the expected account tile and fails closed on other prompts", async () => {
  const scripts = [];
  let host = "login.microsoftonline.com";
  const page = {
    send: async () => ({}),
    evaluate: async expression => {
      if (expression === "location.host") return host;
      scripts.push(expression);
      host = "admin.cloud.microsoft";
      return "account-tile";
    },
  };
  await openSignedInEntry(page, { entryUrl: "https://admin.cloud.microsoft/", userName, pollMs: 1, stableMs: 5, timeoutMs: 2000 });
  assert.equal(scripts.length, 1);
  assert.ok(scripts[0].includes(JSON.stringify(userName)));
  const stuck = { send: async () => ({}), evaluate: async expression => expression === "location.host" ? "login.microsoftonline.com" : null };
  await assert.rejects(openSignedInEntry(stuck, { entryUrl: "https://admin.cloud.microsoft/", userName, pollMs: 1, timeoutMs: 30 }));
});

test("sign-in helper receives the token only through its environment and leaves no scratch files", async t => {
  const runtime = await temporary(t);
  let observed;
  const spawnImpl = (command, args, options) => {
    observed = { command, args, env: options.env, stdio: options.stdio };
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = () => {};
    setImmediate(async () => {
      observed.credentialOnDisk = JSON.parse(await readFile(options.env.CAPTURE_PASSKEY_CREDENTIAL_PATH, "utf8"));
      child.stdout.end(JSON.stringify([cookie]));
      child.emit("close", 0);
    });
    return child;
  };
  const cookies = await runPasskeySignIn({ credential, tenantId, token: "synthetic-kv-token", runtime,
    env: { PATH: "/usr/bin", AZURE_CLIENT_ID: "should-not-pass", CAPTURE_PASSKEY_MODULE: "/opt/Passkey.psd1" }, spawnImpl });
  assert.equal(cookies[0].name, "ESTSAUTHPERSISTENT");
  assert.equal(observed.env.CAPTURE_KEY_VAULT_TOKEN, "synthetic-kv-token");
  assert.equal(observed.env.AZURE_CLIENT_ID, undefined);
  assert.equal(observed.env.CAPTURE_SIGNIN_CLIENT_ID, signInClientId);
  assert.deepEqual(observed.stdio, ["ignore", "pipe", "ignore"]);
  assert.ok(!observed.args.some(arg => arg.includes("synthetic-kv-token")));
  assert.deepEqual(observed.credentialOnDisk.keyVault, credential.keyVault);
  assert.deepEqual(await readdir(runtime), []);
});

test("browser preparation maps every failure to a coarse authentication stage and closes the browser", async t => {
  const runtime = await temporary(t);
  const plan = { tenantId };
  const env = { CAPTURE_PASSKEY_CREDENTIAL: JSON.stringify(credential) };
  let closed = 0;
  const deps = {
    getToken: async () => "token",
    signIn: async () => [cookie],
    launch: async () => ({ endpoint: "http://127.0.0.1:9222", version: { Browser: "Chrome/140.0.0.0" }, close: async () => { closed++; } }),
    connect: async () => ({ targetId: "TARGET1", send: async () => ({ success: true }), close: () => {} }),
    verify: async () => ({}),
    open: async () => {},
  };
  const ready = await prepareSignedInBrowser({ plan, runtime, entryUrl: "https://admin.cloud.microsoft/", env, deps });
  assert.equal(ready.targetId, "TARGET1");
  for (const [stage, patch] of [
    ["credential", { env: {} }],
    ["key-vault-token", { deps: { getToken: async () => { throw new Error("secret detail"); } } }],
    ["passkey-sign-in", { deps: { signIn: async () => { throw new Error("secret detail"); } } }],
    ["browser-launch", { deps: { launch: async () => ({ version: { Browser: "HeadlessChrome/140" }, close: async () => { closed++; } }) } }],
    ["cookie-handoff", { deps: { connect: async () => ({ targetId: "T", send: async () => ({ success: false }), close: () => {} }) } }],
    ["identity-verification", { deps: { verify: async () => { throw new Error("mismatch"); } } }],
    ["portal-entry", { deps: { open: async () => { throw new Error("prompt"); } } }],
  ]) {
    const before = closed;
    const error = await prepareSignedInBrowser({ plan, runtime, entryUrl: "https://admin.cloud.microsoft/",
      env: patch.env ?? env, deps: { ...deps, ...patch.deps } }).catch(caught => caught);
    assert.ok(error instanceof AuthenticationRequiredError, stage);
    assert.equal(error.stage, stage);
    assert.doesNotMatch(error.message, /secret detail/u);
    if (["browser-launch", "cookie-handoff", "identity-verification", "portal-entry"].includes(stage)) assert.equal(closed, before + 1, stage);
  }
});

test("job-local plans block as authentication-required with only a stage name retained", async t => {
  const root = await temporary(t), directory = path.join(root, "evidence");
  await mkdir(directory);
  const plan = { schemaVersion: 1, runId: "synthetic-job-local", sourceRevision: "a".repeat(40), specId: "m365-admin",
    recipe: "tools/capture-recipes/m365-admin-deep.json", recipeSha256: "b".repeat(64), tenantId, targetId: "job-local", timeoutSeconds: 15 };
  const outcome = await executeCapture(plan, directory, new AbortController().signal, {
    prepareBrowser: async () => { throw new AuthenticationRequiredError("identity-verification", { cause: new Error("token=secret") }); },
  });
  assert.deepEqual(outcome, { status: "blocked", reason: "authentication-required" });
  assert.deepEqual(await readdir(directory), ["driver-error.private.json"]);
  assert.deepEqual(JSON.parse(await readFile(path.join(directory, "driver-error.private.json"), "utf8")), { stage: "identity-verification" });
  assert.equal((await readdir(root)).some(name => name.startsWith(".capture-runtime-")), false);
});

test("job-local plans hand the launched target to the driver and always close the browser", async t => {
  const root = await temporary(t), directory = path.join(root, "evidence"), driver = path.join(root, "driver.mjs");
  await mkdir(directory);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(driver, `console.log(JSON.stringify(process.argv.slice(2))); process.exitCode = 1;`);
  let closed = false;
  const plan = { schemaVersion: 1, runId: "synthetic-job-local", sourceRevision: "a".repeat(40), specId: "m365-admin",
    recipe: "tools/capture-recipes/m365-admin-deep.json", recipeSha256: "b".repeat(64), tenantId, targetId: "job-local", timeoutSeconds: 15 };
  const outcome = await executeCapture(plan, directory, new AbortController().signal, {
    driver, prepareBrowser: async () => ({ targetId: "LAUNCHED-TARGET", close: async () => { closed = true; } }),
  });
  assert.equal(outcome.reason, "capture-process-failed");
  const args = JSON.parse((await readFile(path.join(directory, "driver-private.log"), "utf8")).trim());
  assert.equal(args[args.indexOf("--target-id") + 1], "LAUNCHED-TARGET");
  assert.equal(closed, true);
});
