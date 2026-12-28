import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

// Frozen before replay. Both classifiers use only the source and summary.
// The source baseline assumes no actionable PowerShell change.
function baseline({ source }) {
  return source === 'teams' ? 'product' : 'maintenance'
}

// First match wins. Alias-preserving renames precede removals, and routine
// maintenance precedes generic addition language such as "added logging".
function rules({ source, summary }) {
  if (source === 'teams') return 'product'
  if (/\brenam\w*\b/i.test(summary) && /\balias(?:es)?\b/i.test(summary)) return 'maintenance'
  if (/\b(remov(?:e[ds]?|ing|al)|mandatory|required|no longer supports?|breaking change)\b/i.test(summary)) return 'breaking'
  if (/\b(diagnostic\w*|logs?|logging|telemetry|errors?|warnings?|authentication|auth|tokens?|sign[- ]?in)\b/i.test(summary)) return 'maintenance'
  if (/\b(add(?:s|ed|ing)?|new|introduc\w*|support(?:s|ed)?|expos\w*|returns?|output|fields?|propert(?:y|ies))\b/i.test(summary)) return 'automation'
  return 'maintenance'
}

const months = ['06', '07', '08', '09', '10', '11'].map(month => `2026-${month}`)
const psKinds = ['automation', 'breaking', 'maintenance']
const split = month => month < '2026-09' ? 'development' : 'holdout'
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

export function validateReleases(rows, { study = true } = {}) {
  if (!Array.isArray(rows)) throw new TypeError('Expected an array of releases')
  const ids = new Set()
  const keys = new Set()
  for (const [index, row] of rows.entries()) {
    const fail = reason => { throw new Error(`Release ${index + 1} (${row?.id ?? '?'}): ${reason}`) }
    if (!record(row)) fail('expected an object')
    if (Object.keys(row).some(key => !['id', 'source', 'date', 'topic', 'summary', 'kind', 'version'].includes(key))) fail('unexpected field')
    const { id, source, date, topic, summary, kind, version } = row
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) fail('invalid id')
    if (ids.has(id)) fail('duplicate id')
    ids.add(id)
    if (typeof topic !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(topic)) fail('invalid topic')
    if (typeof summary !== 'string' || !summary.trim() || summary !== summary.trim() || /[\u0000-\u001f]/u.test(summary)) fail('missing summary')
    if (typeof date !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?$/.test(date) || (study && !months.includes(date.slice(0, 7)))) fail('invalid date or outside June–November 2026')
    if (source === 'teams') {
      if (kind !== 'product') fail('invalid Teams kind')
      if (Object.hasOwn(row, 'version')) fail('unexpected Teams version')
      const day = new Date(date)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== date) fail('invalid Teams date')
    } else if (source === 'powershell') {
      if (!psKinds.includes(kind)) fail('invalid PowerShell kind')
      if (date.length !== 7) fail('invalid PowerShell date')
      if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(-preview)?$/.test(version)) fail('invalid PowerShell version')
    } else fail('invalid source')
    const key = JSON.stringify([source, date, version, topic])
    if (keys.has(key)) fail(`duplicate release ${key}`)
    keys.add(key)
  }
  return rows
}

// Null means no observations. Counts are release rows, so a topic can
// contribute once in preview and again at general availability.
function counts(rows) {
  if (!rows.length) return null
  const result = { automation: 0, breaking: 0, maintenance: 0 }
  for (const row of rows) result[row.kind]++
  return result
}

export function summarizeReleases(rows) {
  validateReleases(rows)
  return months.map(month => {
    const current = rows.filter(row => row.date.startsWith(month))
    const ps = current.filter(row => row.source === 'powershell')
    const teams = current.length - ps.length
    const powershell = ps.length ? {
      ...counts(ps),
      preview: counts(ps.filter(row => row.version.endsWith('-preview'))),
      ga: counts(ps.filter(row => !row.version.endsWith('-preview'))),
    } : null
    return { month, split: split(month), teams: teams || null, powershell }
  })
}

const rate = (n, total) => total ? n / total : null
const actionable = kind => kind === 'automation' || kind === 'breaking'

// Exact accuracy includes abstentions in the denominator. Actionable recall
// counts abstentions on positives as misses, even when the ID was omitted.
export function score(rows, predictions) {
  validateReleases(rows)
  if (!record(predictions)) throw new TypeError('Expected predictions keyed by release id')
  const ids = new Set(rows.map(row => row.id))
  for (const [id, kind] of Object.entries(predictions)) {
    if (!ids.has(id)) throw new Error(`Unexpected prediction id: ${id}`)
    if (!['product', ...psKinds, 'unknown'].includes(kind)) throw new Error(`Invalid prediction for ${id}`)
  }
  const abstentions = [], missing = [], wrongClass = [], misses = []
  const falsePositives = [], falseNegatives = []
  let truePositives = 0
  for (const { id, kind, source } of rows) {
    const present = Object.hasOwn(predictions, id)
    const predicted = present ? predictions[id] : 'unknown'
    if (!present) missing.push(id)
    if (predicted !== kind) {
      misses.push({ id, expected: kind, predicted })
      if (predicted === 'unknown') abstentions.push(id)
      else wrongClass.push(id)
    }
    if (source !== 'powershell') continue
    if (actionable(kind) && actionable(predicted)) truePositives++
    else if (actionable(kind)) falseNegatives.push(id)
    else if (actionable(predicted)) falsePositives.push(id)
  }
  const total = rows.length
  const correct = total - misses.length
  return {
    total, correct, accuracy: rate(correct, total),
    abstentionRate: rate(abstentions.length, total), abstentions, missing, wrongClass, misses,
    actionable: {
      precision: rate(truePositives, truePositives + falsePositives.length),
      recall: rate(truePositives, truePositives + falseNegatives.length),
      truePositives, falsePositives, falseNegatives,
    },
  }
}

export function benchmark(rows, judgments) {
  const monthly = summarizeReleases(rows)
  if (!record(judgments)) throw new TypeError('Expected judgments keyed by model name')
  const development = rows.filter(row => split(row.date) === 'development')
  const holdout = rows.filter(row => split(row.date) === 'holdout')
  function compare(sample) {
    const evaluate = predict => score(sample, Object.fromEntries(sample.map(row => [row.id, predict(row)])))
    return {
      baseline: evaluate(baseline), rules: evaluate(rules),
      // Post-hoc sanity check against the most frequent June–August label per source.
      majority: evaluate(row => row.source === 'teams' ? 'product' : 'automation'),
    }
  }
  const models = Object.fromEntries(Object.entries(judgments).map(([name, predictions]) =>
    [name, score(holdout, predictions)]))
  return { monthly, development: compare(development), holdout: { ...compare(holdout), models } }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
  console.log(JSON.stringify(benchmark(read('releases.json'), read('judgments.json')), null, 2))
}
