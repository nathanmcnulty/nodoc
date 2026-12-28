import assert from 'node:assert/strict'
import test from 'node:test'
import {
  benchmark, score, summarizeReleases, validateReleases,
} from '../../reports/feature-review/history.mjs'

const team = {
  id: 't01', source: 'teams', date: '2026-09-01', kind: 'product',
  topic: 'sample-view', summary: 'Added a sample view.',
}
const ps = {
  id: 'p01', source: 'powershell', date: '2026-09', version: '7.9.0',
  topic: 'sample-field', kind: 'automation', summary: 'Added an output field.',
}

test('validates the study window, calendar, source, version, topic and labels', () => {
  assert.throws(() => validateReleases({}), /array/)
  assert.throws(() => validateReleases([null]), /object/)
  for (const change of [
    { id: '' }, { date: '2026-09-31' }, { date: '2026-09' }, { date: '2026-12-01' },
    { topic: 'bad--topic' }, { summary: ' ' }, { source: 'other' },
    { kind: 'maintenance' }, { version: '7.9.0' },
  ]) assert.throws(() => validateReleases([{ ...team, ...change }]), /Release 1/)
  for (const change of [
    { date: '2026-05' }, { date: '2026-13' }, { date: '2026-06-01' },
    { kind: 'product' }, { kind: 'unknown' }, { version: undefined }, { version: '7.9-beta' },
  ]) assert.throws(() => validateReleases([{ ...ps, ...change }]), /Release 1/)
})

test('IDs and source/date/version/topic keys are independently unique', () => {
  assert.throws(() => validateReleases([team, { ...ps, id: team.id }]), /duplicate id/)
  for (const row of [team, ps]) {
    assert.throws(() => validateReleases([row, { ...row, id: 'new' }]), /duplicate release/)
  }
})

test('monthly coverage distinguishes missing releases, measured zero, preview and GA', () => {
  const months = summarizeReleases([
    team, ps, { ...ps, id: 'p02', version: '7.9.0-preview' },
    { ...ps, id: 'p03', date: '2026-11', kind: 'maintenance', summary: 'Updated logging.' },
  ])
  assert.equal(months.length, 6)
  assert.equal(months[0].month, '2026-06')
  assert.equal(months[2].split, 'development')
  const september = months[3]
  assert.equal(september.split, 'holdout')
  assert.equal(september.teams, 1)
  assert.equal(september.powershell.automation, 2)
  assert.equal(september.powershell.preview.automation, 1)
  assert.equal(september.powershell.ga.automation, 1)
  assert.equal(months[4].powershell, null)
  assert.equal(months[5].powershell.automation, 0)
  assert.equal(months[5].powershell.preview, null)
  assert.equal(months[5].powershell.ga.maintenance, 1)
})

test('exact misses differ from PowerShell action errors, including abstentions', () => {
  const result = score([
    team, ps,
    { ...ps, id: 'p02', topic: 'two', kind: 'maintenance' },
    { ...ps, id: 'p03', topic: 'three', kind: 'breaking' },
    { ...ps, id: 'p04', topic: 'four' },
  ], { t01: 'product', p01: 'breaking', p02: 'automation', p03: 'unknown' })
  assert.equal(result.accuracy, 1 / 5)
  assert.equal(result.abstentionRate, 2 / 5)
  assert.deepEqual(result.abstentions, ['p03', 'p04'])
  assert.deepEqual(result.missing, ['p04'])
  assert.deepEqual(result.wrongClass, ['p01', 'p02'])
  assert.deepEqual(result.misses[0], { id: 'p01', expected: 'automation', predicted: 'breaking' })
  assert.deepEqual(result.actionable, {
    precision: 1 / 2, recall: 1 / 3, truePositives: 1,
    falsePositives: ['p02'], falseNegatives: ['p03', 'p04'],
  })
  const teamsOnly = score([team], { t01: 'automation' })
  assert.equal(teamsOnly.actionable.precision, null)
  assert.equal(teamsOnly.actionable.recall, null)
  assert.equal(score([], {}).accuracy, null)
  assert.throws(() => score([ps], { p01: 'typo' }), /Invalid prediction/)
})

test('compares fixed rules and baseline on both splits and saved decisions only on holdout', () => {
  const rows = [
    { ...ps, id: 'dev', date: '2026-08', kind: 'breaking', summary: 'Removed a parameter.' },
    team, ps,
    { ...ps, id: 'p02', topic: 'logs', kind: 'maintenance', summary: 'Added diagnostic logging.' },
    { ...ps, id: 'p03', topic: 'name', kind: 'maintenance', summary: 'Renamed with old alias retained.' },
  ]
  const { development, holdout } = benchmark(rows, { model: { t01: 'product' } })
  assert.equal(development.baseline.accuracy, 0)
  assert.equal(development.rules.accuracy, 1)
  assert.equal(holdout.baseline.accuracy, 3 / 4)
  assert.equal(holdout.rules.accuracy, 1)
  assert.equal(holdout.models.model.accuracy, 1 / 4)
  assert.throws(() => benchmark(rows, { model: { dev: 'breaking' } }), /Unexpected prediction id/)
})

test('frozen six-month replay includes complete independent answer sets', async () => {
  const { readFileSync } = await import('node:fs')
  const read = file => JSON.parse(readFileSync(new URL('../../reports/feature-review/' + file, import.meta.url)))
  const rows = read('releases.json')
  const judgments = read('judgments.json')
  const { development, holdout } = benchmark(rows, judgments)
  assert.equal(rows.length, 83)
  assert.equal(new Set(rows.map(row => row.topic)).size, 70)
  assert.equal(development.rules.total, 43)
  assert.equal(holdout.rules.total, 40)
  assert.equal(holdout.baseline.correct, 16)
  assert.equal(holdout.majority.correct, 35)
  assert.equal(holdout.rules.correct, 23)
  assert.equal(holdout.rules.actionable.falseNegatives.length, 15)
  assert.deepEqual(Object.keys(holdout.models).sort(), ['Astra', 'DeepSeek', 'Grok'])
  for (const result of Object.values(holdout.models)) {
    assert.deepEqual(result.missing, [])
    assert.equal(result.total, 40)
    assert.equal(result.correct, 40)
  }
})
