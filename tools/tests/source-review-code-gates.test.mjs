import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sha256 } from '../source-review-receipt.mjs';
import { prepare, accept, apply } from '../source-review-workflow.mjs';
import { completeRefreshSchema, sourceReviewCodeGates, sourceLinesPreserved } from '../source-review-code-gates.mjs';
import { sourceReviewRole, validateCoordinatorAcceptance } from '../portal-discovery-model-policy.mjs';

const destination = 'specifications/nodoc-demo/specification/openapi.yml';
const before = `openapi: 3.0.3
info: { title: Demo, version: "1" }
paths:
  /items:
    get:
      responses:
        "200":
          description: OK
          content:
            application/json:
              schema:
                type: object
                properties:
                  enabled: { type: boolean }
                  name: { type: string }
`;
const example = (value, description = 'Based on passive portal observation 2026-12-04T00:00:00Z, evidence synthetic-request.') =>
  before + `              examples:
                syntheticRefresh:
                  summary: Synthetic values illustrating an observed response shape; not a captured response.
                  description: ${JSON.stringify(description)}
                  value: ${JSON.stringify(value)}
`;
const evidence = { destination, kind: 'synthetic-example', specId: 'demo', method: 'GET', path: '/items', status: '200', mimeType: 'application/json',
  captureId: 'synthetic-capture', evidenceId: 'synthetic-request', actionIndex: 0, observedAt: '2026-12-04T00:00:00Z' };

function fixture(t, proposed, item = evidence, original = before) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nodoc-gates-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'root'), file = path.join(root, ...destination.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  const proposal = path.join(base, 'proposal.yml');
  fs.writeFileSync(proposal, proposed);
  const manifest = { schemaVersion: 1, visibility: 'private-evidence-only', rawResponseValuesIncluded: false, syntheticScalarExamplesOnly: true,
    changes: [{ destination, beforeSha256: sha256(original), beforeSource: original, proposalSha256: sha256(proposed), proposal }], evidence: [item] };
  const manifestPath = path.join(base, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  return { base, root, file, manifest, manifestPath };
}

test('code gates pass only evidenced synthetic additions with declared names and identifier-free text', t => {
  const passing = fixture(t, example({ enabled: false, name: 'example' }));
  assert.deepEqual(sourceReviewCodeGates({ root: passing.root, manifest: passing.manifest }), []);
  const cases = [
    [example({ enabled: true }), 'example-values-or-names-are-not-synthetic'],
    [example({ enabled: false, tenantSetting: 'example' }), 'example-property-names-not-declared-by-authored-schemas'],
    [example({ enabled: false }, 'Observed for admin@contoso.com'), 'free-text-contains-identifier-like-value'],
    [example({ enabled: false }).replace('info: { title: Demo, version: "1" }', 'info: { title: Changed, version: "1" }'), 'semantic-edit-outside-evidenced-target'],
  ];
  for (const [proposed, reason] of cases) {
    const { root, manifest } = fixture(t, proposed);
    assert.ok(sourceReviewCodeGates({ root, manifest }).includes(reason), reason);
  }
  const { root, manifest } = fixture(t, example({ enabled: false }), { ...evidence, method: 'POST' });
  assert.ok(sourceReviewCodeGates({ root, manifest }).includes('method-requires-safety-review'));
});

test('agent review roles require a distinct drafter and a coordinator other than the reviewer', () => {
  const review = { model: 'claude-opus-5.5', reasoning: 'high', drafter: 'deterministic:portal-refresh-proposals', sanitized: true, completeEvidence: true };
  assert.equal(sourceReviewRole(review), 'agent');
  assert.equal(sourceReviewRole({ model: 'gpt-6-luna', reasoning: 'xhigh' }), 'offline');
  for (const change of [{ drafter: 'claude-opus-5.5' }, { drafter: '' }, { sanitized: false }, { completeEvidence: undefined }, { reasoning: 'low' }, { model: 'gpt-6-luna' }]) {
    assert.throws(() => sourceReviewRole({ ...review, ...change }));
  }
  assert.equal(validateCoordinatorAcceptance({ role: 'agent-coordinator', model: 'copilot-auto', reasoning: 'auto' }, review, 'agent'), 'agent-coordinator');
  assert.throws(() => validateCoordinatorAcceptance({ role: 'agent-coordinator', model: review.model, reasoning: 'high' }, review, 'agent'), /Sol/);
  assert.throws(() => validateCoordinatorAcceptance({ role: 'agent-coordinator', model: 'copilot-auto', reasoning: 'auto' }, review, 'offline'), /Sol/);
});

test('schema completion preserves authored types and annotations without widening constraints', () => {
  const authored = { type: 'object', additionalProperties: true, description: 'Authored text.',
    properties: { count: { type: 'number' }, values: { type: 'array', items: {} } } };
  const observed = { type: 'object', properties: { count: { type: 'integer' },
    values: { type: 'array', items: {} }, enabled: { type: 'boolean' } } };
  assert.deepEqual(completeRefreshSchema(authored, observed), {
    ...authored, properties: { ...authored.properties, enabled: { type: 'boolean' } } });
  assert.equal(completeRefreshSchema(authored, { type: 'string' }), undefined);
  assert.equal(completeRefreshSchema({ type: 'string' }, { nullable: true }), undefined);
  for (const constraint of [{ required: ['name'] }, { additionalProperties: false }, { enum: ['a'] }, { anyOf: [{}] }]) {
    assert.equal(completeRefreshSchema({ type: 'object', ...constraint }, observed), undefined);
  }
  assert.equal(completeRefreshSchema(authored, { type: 'object', properties: { count: { type: 'string' } } }), undefined);
  assert.equal(completeRefreshSchema(authored, { type: 'object' }), undefined);
  assert.equal(completeRefreshSchema({ properties: { name: { type: 'string' } } }, { type: 'array', items: { type: 'string' } }), undefined);
  assert.equal(completeRefreshSchema({ items: { type: 'string' } }, { type: 'object', properties: { name: { type: 'string' } } }), undefined);
});

test('completion gate permits only additive type nodes, not new annotations or constraints', t => {
  const completed = before + '                  count: { type: integer }\n';
  const item = { ...evidence, kind: 'response-schema-completion',
    observedSchema: { type: 'object', properties: { count: { type: 'integer' } } } };
  const passing = fixture(t, completed, item);
  assert.deepEqual(sourceReviewCodeGates({ root: passing.root, manifest: passing.manifest }), []);
  for (const tail of ['description: guessed', 'enum: [1]', 'additionalProperties: true']) {
    const failing = fixture(t, before + `                  count: { type: integer, ${tail} }\n`, item);
    assert.ok(sourceReviewCodeGates({ root: failing.root, manifest: failing.manifest }).includes('schema-constraints-or-property-names-need-review'));
  }
  const nullable = fixture(t, before.replace('type: object\n', 'type: object\n                nullable: true\n'),
    { ...item, observedSchema: { nullable: true } });
  assert.ok(sourceReviewCodeGates({ root: nullable.root, manifest: nullable.manifest }).includes('schema-constraints-or-property-names-need-review'));
  const inconsistent = fixture(t, before + '                items: { type: string }\n',
    { ...item, observedSchema: { type: 'array', items: { type: 'string' } } });
  assert.ok(sourceReviewCodeGates({ root: inconsistent.root, manifest: inconsistent.manifest }).includes('schema-constraints-or-property-names-need-review'));
});

test('new status-specific responses cannot shadow a range or default contract', t => {
  for (const status of ['4XX', 'default']) {
    const original = before.replace('"200":', `"${status}":`);
    const proposed = original + `        "404":
          description: Observed error.
          content:
            application/json:
              schema:
                type: string
`;
    const item = { ...evidence, status: '404', kind: 'response-schema' };
    const check = fixture(t, proposed, item, original);
    assert.ok(sourceReviewCodeGates({ root: check.root, manifest: check.manifest }).includes('response-range-or-default-requires-reconciliation'));
  }
});

test('agent-reviewed proposals apply only after code gates pass', t => {
  for (const [proposed, ok] of [[example({ enabled: false }), true], [example({ enabled: false, tenantSetting: 'example' }), false]]) {
    const { base, root, file, manifestPath } = fixture(t, proposed);
    const reviewPath = path.join(base, 'review'), solPath = path.join(base, 'sol');
    fs.writeFileSync(reviewPath, JSON.stringify({ decision: 'accepted', model: 'claude-opus-5.5', reasoning: 'high', drafter: 'deterministic:portal-refresh-proposals',
      sanitized: true, completeEvidence: true, reviewedManifestSha256: sha256(fs.readFileSync(manifestPath)) }));
    fs.writeFileSync(solPath, JSON.stringify({ decision: 'accept', role: 'agent-coordinator', model: 'copilot-auto', reasoning: 'auto', ...prepare(manifestPath, reviewPath) }));
    const args = { root, manifestPath, reviewPath, solPath, bindingPath: path.join(base, 'binding'), gatePath: path.join(base, 'gate'), resultPath: path.join(base, 'result') };
    if (!ok) { assert.throws(() => accept(args), /code gates failed/); assert.equal(fs.readFileSync(file, 'utf8'), before); continue; }
    accept(args);
    const gate = JSON.parse(fs.readFileSync(args.gatePath));
    assert.equal(gate.role, 'agent-coordinator');
    assert.equal(gate.reviewModel, 'claude-opus-5.5');
    assert.equal(apply(args).status, 'applied');
    assert.equal(fs.readFileSync(file, 'utf8'), proposed);
  }
});

test('source text must survive byte-for-byte apart from inserted lines', () => {
  const original = 'a:\n  description: one\n    two\nb: 1\n';
  assert.equal(sourceLinesPreserved(original, 'a:\n  description: one\n    two\n  x: 1\nb: 1\n'), true);
  assert.equal(sourceLinesPreserved(original.replaceAll('\n', '\r\n'), 'a:\r\n  description: one\r\n    two\r\n  x: 1\r\nb: 1\r\n'), true);
  assert.equal(sourceLinesPreserved(original, 'a:\n  description: one two\n  x: 1\nb: 1\n'), false);
});