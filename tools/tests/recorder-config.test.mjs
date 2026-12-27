import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import portalConfig from '../nodoc-recorder/portal-config.js';
import { hasRecorderSupport, readRecorderPortalIds, recorderIdAliasesBySpecId } from '../portal-discovery-metadata.mjs';

const read = name => readFileSync(new URL(`../nodoc-recorder/${name}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

test('portal records and their order match both original recorder tables', () => {
  // SHA-256 of JSON.stringify(portalConfig) from both background.js and panel.js at 92d6877.
  assert.equal(createHash('sha256').update(JSON.stringify(portalConfig)).digest('hex'),
    'b87bf1a01f813783332f41cc34be6c14634d42ecaccf4a104047166177086643');
  assert.deepEqual(portalConfig.flatMap(portal => portal.urlPatterns), manifest.host_permissions);
});

test('documentation reads only top-level portal IDs in order and resolves spec aliases', () => {
  const ids = readRecorderPortalIds(portalConfig);
  assert.deepEqual([...ids], portalConfig.map(portal => portal.id));
  assert.deepEqual([...readRecorderPortalIds([{ id: 'example', note: "id: 'unrelated'" }])], ['example']);
  assert.deepEqual(recorderIdAliasesBySpecId, {
    'defender-xdr': ['defender'],
    'defender-mto': ['defender'],
    'exchange-beta': ['exchange-beta'],
    'ibiza-iam': ['entra-iam'],
  });
  for (const specId of Object.keys(recorderIdAliasesBySpecId)) {
    assert.equal(hasRecorderSupport(specId, ids), true, specId);
  }
});

test('classic worker loads local config synchronously before registering URL patterns', () => {
  assert.equal(manifest.background.type ?? 'classic', 'classic');
  const calls = [];
  const context = vm.createContext({
    importScripts(name) {
      assert.equal(name, 'portal-config.js');
      vm.runInContext(read(name), context);
      calls.push(name);
    },
    setInterval() {},
    chrome: {
      webRequest: { onBeforeRequest: { addListener(_listener, filter) { calls.push([...filter.urls]); } } },
      runtime: { onMessage: { addListener() {} } },
    },
  });
  vm.runInContext(read(manifest.background.service_worker), context);
  assert.deepEqual(calls, ['portal-config.js', manifest.host_permissions]);
  assert.equal(vm.runInContext('JSON.stringify(portalConfig)', context), JSON.stringify(portalConfig));
});
