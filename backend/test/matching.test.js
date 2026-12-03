import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { handleResumeAnalysisError } from '../src/controllers/analysisController.js'
import { deterministicMatches, deterministicResumeProfile, normalizeResume, parseResume, resetGeminiClientFactory as resetResumeGeminiClientFactory, setGeminiClientFactory as setResumeGeminiClientFactory } from '../src/services/resumePipelineService.js'
import { contextualOverlapScore, cosineSimilarity, findRecommendedJobs, getJobMatchWeights, resetGeminiClientFactory as resetSearchGeminiClientFactory, scoreJob, scoreJobWithContext, setGeminiClientFactory as setSearchGeminiClientFactory } from '../src/services/jobSearchService.js'

const evaluationCases = JSON.parse(await readFile(new URL('./fixtures/matching-evaluation.json', import.meta.url), 'utf8'))

test('deterministicMatches ranks structured title, work, and skill evidence', () => {
  const matches = deterministicMatches({ skills: ['JavaScript', 'React', 'Node.js', 'Express', 'MongoDB', 'Git'] })

  assert.ok(matches.length <= 6)
  assert.equal(matches[0].role.title, 'Full Stack Developer')
  assert.ok(matches[0].components.titleEvidence >= 0)
  assert.ok(matches[0].matched.includes('javascript'))
  assert.ok(matches.every((match, index) => index === 0 || matches[index - 1].score >= match.score))
})

test('deterministicMatches returns zero scores when no required skills overlap', () => {
  const matches = deterministicMatches({ skills: ['ceramics'] })

  assert.equal(matches.length, 0)
})

const devopsResume = {
  headline: 'DevOps Engineer',
  professionalSummary: 'DevOps Engineer with 5+ years building AWS cloud environments, CI/CD and deployment automation.',
  skills: ['AWS', 'Docker', 'Kubernetes', 'ECS', 'EKS', 'Jenkins', 'Terraform', 'Ansible', 'Chef', 'Linux', 'Python', 'Bash', 'JavaScript', 'HTML', 'CSS'],
  experience: [
    { title: 'DevOps Engineer', dates: '2016 to Present', description: 'Provisioned AWS infrastructure with CloudFormation and Terraform. Built Jenkins CI/CD pipelines, automated deployments, containerization with Docker and Kubernetes, and configuration management with Ansible. Maintained high availability production cloud platforms.' },
    { title: 'Java Developer', dates: '2012 to 2014', description: 'Built JSP and HTML pages, JavaScript websites, and SOAP web services.' },
  ],
}

test('regression: a DevOps resume with older web experience ranks DevOps and Cloud above frontend', () => {
  const sourceText = `${devopsResume.professionalSummary}\n${devopsResume.experience.map((item) => `${item.title} ${item.dates} ${item.description}`).join('\n')}`
  const extractedSkills = deterministicResumeProfile(sourceText).skills
  const profile = normalizeResume({ ...devopsResume, skills: [...devopsResume.skills, ...extractedSkills] })
  const matches = deterministicMatches(profile, sourceText)
  const roles = matches.map(({ role }) => role.title)
  const devops = matches.find(({ role }) => role.title === 'DevOps Engineer')
  const cloud = matches.find(({ role }) => role.title === 'Cloud Engineer')
  const frontend = matches.find(({ role }) => role.title === 'Frontend Developer')

  assert.equal(roles[0], 'DevOps Engineer')
  assert.ok(roles.indexOf('Cloud Engineer') > 0)
  assert.ok(cloud.score >= 30)
  assert.ok(!frontend || cloud.score > frontend.score)
  assert.ok(frontend ? frontend.score < devops.score : true)
  assert.equal(profile.primaryProfile, 'DevOps Engineer')
  assert.equal(profile.secondaryProfiles[0], 'Java Developer')
  assert.ok(profile.experienceYearsFromDates >= 10)
  assert.ok(profile.skillCategories.cloudInfrastructure.includes('aws'))
  assert.ok(profile.skillCategories.frontendDevelopment.includes('javascript'))
})

test('DevOps job fit ranks relevant infrastructure work above an older frontend match', () => {
  const resumeText = `${devopsResume.professionalSummary}\n${devopsResume.experience.map((item) => `${item.title}: ${item.description}`).join('\n')}`
  const profileSkills = deterministicResumeProfile(resumeText).skills
  const jobs = [
    { id: 'devops', jobTitle: 'DevOps Engineer', jobDescription: 'Required AWS, Docker, Kubernetes, Jenkins, Terraform, and Ansible. Build CI/CD pipelines, automate cloud deployments, and maintain production infrastructure.', jobGeo: 'India' },
    { id: 'cloud', jobTitle: 'Cloud Engineer', jobDescription: 'Manage AWS cloud infrastructure, CloudFormation, Linux systems, and automated deployments.', jobGeo: 'India' },
    { id: 'frontend', jobTitle: 'Frontend Developer', jobDescription: 'Required React and CSS. Build responsive user interfaces and browser applications with JavaScript.', jobGeo: 'India' },
  ]
  const ranked = jobs.map((job) => ({ id: job.id, ...scoreJobWithContext(job, { role: 'DevOps Engineer', skills: profileSkills, location: 'india', resumeText }) })).sort((a, b) => b.finalScore - a.finalScore)

  assert.equal(ranked[0].id, 'devops')
  assert.ok(ranked.find(({ id }) => id === 'cloud').matchScore > ranked.find(({ id }) => id === 'frontend').matchScore)
  assert.ok(ranked[0].explanation.length > 0)
  assert.ok(ranked[0].matchedSkills.includes('aws'))
})

test('frontend-focused resumes rank frontend roles above adjacent roles', () => {
  const profile = {
    headline: 'Frontend Engineer',
    professionalSummary: 'Frontend engineer focused on React, JavaScript, accessible user interfaces, and responsive design.',
    skills: ['React', 'JavaScript', 'TypeScript', 'HTML', 'CSS', 'Accessibility'],
    experience: [{ title: 'Frontend Engineer', description: 'Built reusable React components, responsive interfaces, keyboard navigation, and accessible web applications.' }],
  }
  assert.equal(deterministicMatches(profile)[0].role.title, 'Frontend Developer')
})

test('full-stack resumes rank full-stack roles above frontend and backend', () => {
  const profile = {
    headline: 'Full Stack Engineer',
    professionalSummary: 'Full stack engineer building React interfaces and Node.js APIs with databases.',
    skills: ['JavaScript', 'React', 'Node.js', 'Express', 'MongoDB', 'REST API', 'Git'],
    experience: [{ title: 'Full Stack Engineer', description: 'Built frontend components, backend REST APIs, and MongoDB persistence for end-to-end applications.' }],
  }
  assert.equal(deterministicMatches(profile)[0].role.title, 'Full Stack Developer')
})

test('ambiguous profiles do not receive a confident career role', () => {
  assert.deepEqual(deterministicMatches({ skills: ['Communication', 'Office software'] }), [])
})

test('empty or incomplete job data stays bounded and title-only evidence is capped', () => {
  assert.deepEqual(deterministicMatches({}, ''), [])
  const job = scoreJob({ jobTitle: 'DevOps Engineer', jobGeo: 'India' }, { role: 'DevOps Engineer', skills: [] })
  assert.ok(job.matchScore <= 45)
  assert.ok(Number.isFinite(job.finalScore))
})

test('job score weights are configurable and normalized', () => {
  const previous = process.env.JOB_MATCH_WEIGHTS
  process.env.JOB_MATCH_WEIGHTS = JSON.stringify({ skills: 0.5, role: 0.2, responsibilities: 0.1, experience: 0.1, semantic: 0.1, location: 0.1, recency: 0.1 })
  try {
    const weights = getJobMatchWeights()
    assert.equal(Math.round(Object.values(weights).reduce((sum, weight) => sum + weight, 0) * 100), 100)
    assert.ok(weights.skills > weights.role)
  } finally {
    if (previous === undefined) delete process.env.JOB_MATCH_WEIGHTS
    else process.env.JOB_MATCH_WEIGHTS = previous
  }
})

test('scoreJob combines available evidence and keeps location and recency separate', () => {
  const result = scoreJob({
    id: 1,
    jobTitle: 'Frontend Developer',
    companyName: 'Example Co.',
    jobDescription: 'Build interfaces with React.',
    jobGeo: 'India',
    pubDate: '2026-10-14',
    url: 'https://example.test/job',
  }, { role: 'Frontend Developer', skills: ['React', 'TypeScript'], location: 'india' })

  assert.equal(result.matchScore, 100)
  assert.equal(result.geographicScore, 100)
  assert.deepEqual(result.matchedSkills, ['React'])
  assert.equal(result.source, 'Jobicy')
  const daysOld = Math.max(0, (Date.now() - new Date('2026-10-14')) / 86400000)
  const recencyScore = Math.max(0, 100 - daysOld * 3)
  assert.equal(result.finalScore, Math.round(100 * 0.9 + 100 * 0.06 + recencyScore * 0.04))
})

test('context-aware scores explain the baseline, context, and skill gaps', () => {
  const result = scoreJobWithContext({
    id: 'explainable',
    jobTitle: 'Backend Developer',
    jobDescription: 'Build Node.js REST API services using PostgreSQL and Docker.',
    jobGeo: 'India',
    pubDate: '2026-10-14',
  }, {
    role: 'Backend Developer',
    skills: ['Node.js', 'JavaScript'],
    location: 'india',
    resumeText: 'Built Node.js APIs for financial account services.',
  })

  assert.deepEqual(result.matchedSkills, ['Node.js'])
  assert.deepEqual(result.missingSkills, [])
  assert.deepEqual(result.unverifiedSkills, ['docker', 'rest api'])
  assert.equal(result.matchMethod, 'deterministic-context')
  assert.equal(result.scoreComponents.baselineWeight + result.scoreComponents.contextualWeight, 1)
  assert.ok(Number.isFinite(result.scoreComponents.baselineScore))
  assert.ok(Number.isFinite(result.scoreComponents.contextualScore))
  assert.ok(result.explanation.includes('Node.js'))
})

test('Gemini retry succeeds after a transient 429 failure', async () => {
  let attempts = 0
  setResumeGeminiClientFactory(() => ({
    models: {
      generateContent: async () => {
        attempts += 1
        if (attempts === 1) {
          const error = new Error('Rate limit exceeded')
          error.status = 429
          throw error
        }
        return { text: JSON.stringify({ name: 'Ada Lovelace', professionalSummary: 'Built analytical systems.', skills: ['JavaScript', 'React'] }) }
      },
    },
  }))

  try {
    process.env.GEMINI_API_KEY = 'test-key'
    const profile = await parseResume('Ada Lovelace built analytical systems with JavaScript and React.')
    assert.equal(profile.name, 'Ada Lovelace')
    assert.equal(attempts, 2)
  } finally {
    resetResumeGeminiClientFactory()
    delete process.env.GEMINI_API_KEY
  }
})

test('resume parsing discards AI skills absent from the source or explicitly negated', async () => {
  const originalKey = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'test-key'
  setResumeGeminiClientFactory(() => ({ models: { generateContent: async () => ({ text: JSON.stringify({ skills: ['AWS', 'React', 'Python'] }) }) } }))
  try {
    const profile = await parseResume('Experienced engineer with React. AWS is not used in my projects. '.padEnd(100, ' '))
    assert.deepEqual(profile.skills, ['React'])
  } finally {
    resetResumeGeminiClientFactory()
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = originalKey
  }
})

test('Gemini retry exhausts after repeated transient failures', async () => {
  let attempts = 0
  setResumeGeminiClientFactory(() => ({
    models: {
      generateContent: async () => {
        attempts += 1
        const error = new Error('This model is currently experiencing high demand.')
        error.status = 503
        throw error
      },
    },
  }))

  try {
    process.env.GEMINI_API_KEY = 'test-key'
    await assert.rejects(parseResume('Ada Lovelace built analytical systems.'), (error) => error.status === 503 && attempts === 3)
  } finally {
    resetResumeGeminiClientFactory()
    delete process.env.GEMINI_API_KEY
  }
})

test('Gemini retry does not retry non-retryable client errors', async () => {
  let attempts = 0
  setResumeGeminiClientFactory(() => ({
    models: {
      generateContent: async () => {
        attempts += 1
        const error = new Error('Invalid request parameters')
        error.status = 400
        throw error
      },
    },
  }))

  try {
    process.env.GEMINI_API_KEY = 'test-key'
    await assert.rejects(parseResume('Ada Lovelace built analytical systems.'), (error) => error.status === 400 && attempts === 1)
  } finally {
    resetResumeGeminiClientFactory()
    delete process.env.GEMINI_API_KEY
  }
})

test('malformed Gemini resume output is rejected as a clear structured error', async () => {
  const originalKey = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'test-key'
  setResumeGeminiClientFactory(() => ({ models: { generateContent: async () => ({ text: 'not valid json' }) } }))
  try {
    await assert.rejects(parseResume('A complete resume with enough readable text to reach structured analysis.'.padEnd(100, ' ')), (error) => error.code === 'GEMINI_INVALID_RESPONSE' && error.status === 502)
  } finally {
    resetResumeGeminiClientFactory()
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = originalKey
  }
})

test('embedding failures fall back to deterministic context scores', async () => {
  const originalFetch = globalThis.fetch
  const originalGeminiKey = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'test-key'
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ jobs: [{ id: 'fallback-embedding', jobTitle: 'Frontend Developer', jobDescription: 'Build React interfaces.', jobGeo: 'India', pubDate: '2026-10-14' }] }),
  })
  setSearchGeminiClientFactory(() => ({
    models: {
      embedContent: async () => {
        const error = new Error('This model is currently experiencing high demand.')
        error.status = 503
        throw error
      },
    },
  }))

  try {
    const result = await findRecommendedJobs({ role: 'Frontend Developer', skills: ['React'], location: 'india', resumeText: 'React frontend systems.' })
    assert.equal(result.recommendationMethod, 'deterministic-context')
    assert.equal(result.jobs[0].matchMethod, 'deterministic-context')
    assert.deepEqual(result.jobs[0].matchedSkills, ['React'])
  } finally {
    globalThis.fetch = originalFetch
    resetSearchGeminiClientFactory()
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = originalGeminiKey
  }
})

test('transient Gemini outages produce a clear user-facing analysis response', () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(payload) { this.body = payload; return this },
  }
  const next = () => { throw new Error('next should not be called') }
  const error = new Error('This model is currently experiencing high demand. Spikes in demand are usually temporary.')
  error.status = 503
  error.retryable = true

  handleResumeAnalysisError(res, error, next)

  assert.equal(res.statusCode, 503)
  assert.equal(res.body.code, 'GEMINI_UNAVAILABLE')
  assert.equal(res.body.message, 'Gemini is temporarily unavailable. Please retry shortly.')
})

test('missing Gemini configuration is distinguished from a temporary outage', () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(payload) { this.body = payload; return this },
  }

  handleResumeAnalysisError(res, Object.assign(new Error('missing key'), { status: 503, code: 'GEMINI_NOT_CONFIGURED' }), () => {})

  assert.equal(res.statusCode, 503)
  assert.match(res.body.message, /requires Gemini configuration/)
})

test('cosine similarity handles vector similarity and invalid embedding shapes', () => {
  assert.equal(cosineSimilarity([1, 0], [2, 0]), 1)
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0)
  assert.equal(cosineSimilarity([1], [1, 0]), null)
  assert.equal(cosineSimilarity([0, 0], [1, 0]), null)
})

test('embedding similarity contributes to the explainable fit score', () => {
  const job = {
    id: 'embedding-fit',
    jobTitle: 'Data Analyst',
    jobDescription: 'Analyze clinical trial data with Python and SQL.',
    jobGeo: 'India',
    pubDate: '2026-10-14',
  }
  const input = { role: 'Data Analyst', skills: ['Python', 'SQL'], location: 'india', resumeText: 'Analyze clinical trial data.' }
  const baseline = scoreJob(job, input)
  const semantic = scoreJobWithContext(job, { ...input, semanticScore: 0.9 })

  assert.equal(semantic.matchMethod, 'gemini-embedding')
  assert.equal(semantic.scoreComponents.semanticScore, 90)
  assert.equal(baseline.matchScore, 93)
  assert.ok(semantic.matchScore > 90)
})

test('manual evaluation examples improve top-one relevance over the baseline', () => {
  let baselineHits = 0
  let contextualHits = 0

  for (const example of evaluationCases) {
    const baselineRanked = example.jobs.map((job) => ({
      id: job.id,
      score: scoreJob(job, { role: example.role, skills: example.skills, location: 'india' }).finalScore,
    })).sort((a, b) => b.score - a.score)
    const contextualRanked = example.jobs.map((job) => ({
      id: job.id,
      score: scoreJobWithContext(job, {
        role: example.role,
        skills: example.skills,
        location: 'india',
        resumeText: example.resumeText,
      }).finalScore,
    })).sort((a, b) => b.score - a.score)

    if (baselineRanked[0].id === example.relevantJobId) baselineHits += 1
    if (contextualRanked[0].id === example.relevantJobId) contextualHits += 1
  }

  assert.equal(evaluationCases.length, 3)
  assert.equal(baselineHits, 0)
  assert.equal(contextualHits, 3)
})

test('different skill sets do not reuse personalized cached job scores', async () => {
  const originalFetch = globalThis.fetch
  let fetchCount = 0
  globalThis.fetch = async () => {
    fetchCount += 1
    return {
      ok: true,
      json: async () => ({
        jobs: [{
          id: 'cache-skills',
          jobTitle: 'Product Specialist',
          jobDescription: 'This role requires React.',
          jobGeo: 'India',
          pubDate: '2026-10-14',
        }],
      }),
    }
  }

  try {
    const shared = { role: 'Cache Isolation Check', location: 'india', tag: 'phase1-cache-skills', resumeText: '' }
    const reactResult = await findRecommendedJobs({ ...shared, skills: ['React'] })
    const pythonResult = await findRecommendedJobs({ ...shared, skills: ['Python'] })

    assert.equal(fetchCount, 2)
    assert.equal(reactResult.jobs[0].matchScore, 73)
    assert.deepEqual(reactResult.jobs[0].matchedSkills, ['React'])
    assert.equal(pythonResult.jobs.length, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('identical job search inputs reuse a consistent cached result', async () => {
  const originalFetch = globalThis.fetch
  let fetchCount = 0
  globalThis.fetch = async () => {
    fetchCount += 1
    return {
      ok: true,
      json: async () => ({
        jobs: [{
          id: 'cache-identical',
          jobTitle: 'Data Analyst',
          jobDescription: 'Analyze data with SQL.',
          jobGeo: 'India',
          pubDate: '2026-10-14',
          url: 'https://jobs.example.test/data-analyst',
        }, {
          id: 'cache-identical-duplicate',
          jobTitle: 'Data Analyst',
          companyName: '',
          jobDescription: 'Analyze data with SQL.',
          jobGeo: 'India',
          pubDate: '2026-10-14',
          url: 'https://jobs.example.test/data-analyst',
        }],
      }),
    }
  }

  try {
    const input = { role: 'Cache Consistency Check', skills: ['SQL'], location: 'india', tag: 'phase1-cache-identical' }
    const first = await findRecommendedJobs(input)
    const second = await findRecommendedJobs(input)

    assert.equal(fetchCount, 1)
    assert.equal(first.jobs.length, 1)
    assert.deepEqual(second, first)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('different resume context does not reuse personalized cached recommendations', async () => {
  const originalFetch = globalThis.fetch
  const originalGeminiKey = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'test-key'
  let fetchCount = 0
  globalThis.fetch = async () => {
    fetchCount += 1
    return {
      ok: true,
      json: async () => ({
        jobs: [{
          id: 'cache-context',
          jobTitle: 'Data Analyst',
          jobDescription: 'Analyze patient clinical trial outcomes.',
          jobGeo: 'India',
          pubDate: '2026-10-14',
        }],
      }),
    }
  }
  setSearchGeminiClientFactory(() => ({ models: { embedContent: async ({ contents }) => ({ embeddings: contents.map(({ parts }) => ({ values: parts[0].text.includes('Clinical') ? [1, 0] : [0, 1] })) }) } }))

  try {
    const shared = { role: 'Resume Context Cache Check', skills: ['SQL'], location: 'india', tag: 'phase2-cache-context' }
    const clinical = await findRecommendedJobs({ ...shared, resumeText: 'Clinical patient trial analysis.' })
    const retail = await findRecommendedJobs({ ...shared, resumeText: 'Retail inventory demand forecasting.' })

    assert.equal(fetchCount, 2)
    assert.notEqual(clinical.jobs[0].scoreComponents.contextualScore, retail.jobs[0].scoreComponents.contextualScore)
  } finally {
    globalThis.fetch = originalFetch
    resetSearchGeminiClientFactory()
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = originalGeminiKey
  }
})
