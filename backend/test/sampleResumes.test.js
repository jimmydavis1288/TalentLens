import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'
import { deterministicResumeProfile, extractResumeText } from '../src/services/resumePipelineService.js'
import { scoreCandidate } from '../src/services/recruitmentAgentService.js'

const directory = new URL('../../sample-resumes/', import.meta.url)
const files = (await readdir(directory)).filter((name) => /^candidate-\d{2}-.*\.pdf$/.test(name)).sort()

test('ten synthetic resumes are machine-readable by the existing PDF parser and produce evidence-driven scores', async () => {
  assert.equal(files.length, 10)
  const requirements = ['node.js', 'express', 'rest api', 'mongodb or sql', 'authentication', 'data validation', 'git', 'testing', 'aws', 'payment processing', 'transaction processing']
  const definitions = requirements.map((name) => ({ name, category: 'skill', importance: ['aws'].includes(name) ? 'preferred' : 'essential' }))
  const weights = { skills: Object.fromEntries(requirements.map((name) => [name, name === 'aws' ? 1 : 3])) }
  const scored = []
  for (const name of files) {
    const buffer = await readFile(new URL(name, directory))
    const text = await extractResumeText({ originalname: name, mimetype: 'application/pdf', buffer })
    assert.ok(text.length > 500, `${name} should contain extractable resume text`)
    assert.match(text, /PROFESSIONAL SUMMARY/)
    const profile = deterministicResumeProfile(text)
    const score = scoreCandidate(profile, text, requirements, weights, definitions)
    scored.push({ name, score: score.score })
  }
  const scoreFor = (index) => scored.find((entry) => entry.name.startsWith(`candidate-${String(index).padStart(2, '0')}-`)).score
  assert.equal(scoreFor(1), Math.max(...scored.map((entry) => entry.score)), 'the deliberately strongest backend/cloud resume should rank first for the sample role')
  assert.ok(scoreFor(1) > scoreFor(7), `backend/cloud evidence should outrank frontend evidence: ${JSON.stringify(scored)}`)
  assert.ok(scoreFor(1) > scoreFor(10), `strong backend evidence should outrank beginner evidence: ${JSON.stringify(scored)}`)
  assert.ok(new Set(scored.map((entry) => entry.score)).size >= 5, 'the synthetic pool should produce varied evidence-based scores')
})
