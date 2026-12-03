import assert from "node:assert/strict";
import test from "node:test";

import { bundleFilename, isDomCapableTarget } from "../cdp-deep-capture.mjs";
import { collectCdpDomSnapshots } from "../cdp-snapshot-collector.mjs";

test("bundle filenames are always valid private archive keys", () => {
  const hash = "a".repeat(64);
  for (const url of ["https://x.test/_app.js", "https://x.test/~vendor~main.js", "https://x.test/.hidden.js", "https://x.test/@scope/%7Ex.mjs", "https://x.test/"]) {
    assert.match(bundleFilename(url, hash), /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/u, url);
  }
  assert.equal(bundleFilename("https://x.test/_app.js", hash), "app-aaaaaaaaaaaa.js");
});

test("detached DOM targets are skipped instead of timing out every checkpoint", async () => {
  const evaluated = [];
  const snapshots = await collectCdpDomSnapshots({
    sessionEntries: new Map([
      [null, { targetType: "page", attached: true }],
      ["live", { targetType: "iframe", attached: true }],
      ["detached", { targetType: "iframe", attached: false }],
      ["legacy", { targetType: "iframe" }],
    ]).entries(),
    isDomCapableTarget,
    evaluateSnapshot: async (sessionId) => {
      evaluated.push(sessionId);
      return { title: String(sessionId) };
    },
    schemaVersion: 2,
  });
  assert.deepEqual(evaluated, [null, "live", "legacy"]);
  assert.deepEqual(snapshots.map(({ sessionId }) => sessionId), ["root", "live", "legacy"]);
});

test("DOM target snapshots run concurrently while preserving session order and errors", async () => {
  let active = 0;
  let maxActive = 0;
  const snapshots = await collectCdpDomSnapshots({
    sessionEntries: new Map([
      [null, { targetId: "root-target", targetType: "page" }],
      ["iframe-a", { parentFrameId: "root-frame", targetId: "a-target", targetType: "iframe" }],
      ["worker", { targetId: "worker-target", targetType: "service_worker" }],
      ["iframe-b", { targetId: "b-target", targetType: "iframe" }],
    ]).entries(),
    isDomCapableTarget: (_sessionId, targetInfo) => ["page", "iframe"].includes(targetInfo.targetType),
    evaluateSnapshot: async (sessionId) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, sessionId === null ? 20 : 5));
      active -= 1;
      if (sessionId === "iframe-a") throw new Error("bounded timeout");
      if (sessionId === "iframe-b") return null;
      return { title: "Root" };
    },
    schemaVersion: 2,
  });

  assert.equal(maxActive, 3);
  assert.deepEqual(snapshots.map(({ sessionId }) => sessionId), ["root", "iframe-a"]);
  assert.equal(snapshots[0].title, "Root");
  assert.equal(snapshots[1].error, "bounded timeout");
  assert.equal(snapshots[1].parentFrameId, "root-frame");
});
