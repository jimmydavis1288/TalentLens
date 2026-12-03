import { createHash } from 'node:crypto'
import { GoogleGenAI } from '@google/genai'
import jobRoles from '../data/jobRoles.js'
import { classifyGeminiError, redactContactInformation, withGeminiRetry } from './resumePipelineService.js'
import { detectJobDomain } from './domainWeighting.js'
import { getSkillCatalog } from './skillCatalogService.js'
import Skill from '../models/Skill.js'
import mongoose from 'mongoose'
import { boundedScore } from './scoreContract.js'

const cache = new Map()
const clean = (text = '') => text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const normalizedSkill = (skill = '') => skill.toLowerCase().replace(/react\s*\.?(js)?/g, 'react').replace(/node\s*\.?(js)?/g, 'node').replace(/mongo\s*db/g, 'mongodb').replace(/type\s*script/g, 'typescript').replace(/java\s*script/g, 'javascript').replace(/\W/g, '')
const roleWords = (role = '') => role.toLowerCase().split(/\W+/).filter((word) => word.length > 2 && !['developer', 'engineer', 'software', 'senior', 'junior', 'full', 'stack'].includes(word))
const embeddingModel = () => process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001'
const stopWords = new Set('a an and are as at be been by for from had has have in into is it its of on or our that the their then this to was were will with we you your'.split(' '))
const defaultMatchWeights = Object.freeze({ skills: 0.4, role: 0.15, responsibilities: 0.2, experience: 0.1, semantic: 0.15, location: 0.06, recency: 0.04 })
let createGeminiClient = () => new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })

export function getJobMatchWeights() {
  let configured = {}
  try {
    const parsed = process.env.JOB_MATCH_WEIGHTS ? JSON.parse(process.env.JOB_MATCH_WEIGHTS) : {}
    configured = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch { configured = {} }
  const weights = { ...defaultMatchWeights }
  for (const key of Object.keys(weights)) {
    const value = Number(configured[key])
    if (Number.isFinite(value) && value >= 0 && value <= 1) weights[key] = value
  }
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0)
  return total > 0 ? Object.fromEntries(Object.entries(weights).map(([key, value]) => [key, value / total])) : defaultMatchWeights
}

function weightedAvailableScore(components, weights) {
  const available = Object.entries(components).filter(([, value]) => Number.isFinite(value))
  const totalWeight = available.reduce((sum, [key]) => sum + weights[key], 0)
  return totalWeight ? boundedScore(available.reduce((sum, [key, value]) => sum + value * weights[key], 0) / totalWeight) : null
}

function skillFit(jobText, skills, skillCatalog) {
  const jobSkills = skillCatalog.filter((skill) => skillOccursInText(skill, jobText))
  const candidateKeys = new Set(skills.map(normalizedSkill))
  const candidateLabels = new Map(skills.map((skill) => [normalizedSkill(skill), skill]))
  const required = []
  const preferred = []
  for (const skill of jobSkills) {
    const variants = [skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')]
    const index = variants.map((variant) => jobText.search(new RegExp(`\\b${variant}\\b`, 'i'))).find((value) => value >= 0) ?? -1
    const context = index >= 0 ? jobText.slice(Math.max(0, index - 100), index + skill.length + 100) : ''
    const item = { skill, matched: candidateKeys.has(normalizedSkill(skill)) }
    if (/\b(?:required|must(?:-have)?|essential|minimum|need to have)\b/i.test(context)) required.push(item)
    else preferred.push(item)
  }
  if (!jobSkills.length) return { score: null, matched: [], missingRequired: [], required: [], preferred: [] }
  const total = required.length * 2 + preferred.length
  const covered = required.filter((item) => item.matched).length * 2 + preferred.filter((item) => item.matched).length
  const unmatched = jobSkills.filter((skill) => !candidateKeys.has(normalizedSkill(skill)))
  return {
    score: total ? Math.round((covered / total) * 100) : null,
    matched: jobSkills.filter((skill) => candidateKeys.has(normalizedSkill(skill))).map((skill) => candidateLabels.get(normalizedSkill(skill)) || skill),
    missing: unmatched,
    missingRequired: required.filter((item) => !item.matched).map((item) => item.skill),
    missingPreferred: preferred.filter((item) => !item.matched).map((item) => item.skill),
    required: required.map((item) => item.skill),
    preferred: preferred.map((item) => item.skill),
  }
}

function experienceAlignment(resumeText, jobText) {
  const resumeYears = resumeText.match(/\b(\d{1,2}(?:\.\d+)?)\s+years? from employment dates\b/i)?.[1] || resumeText.match(/\b(?:over\s+|more than\s+)?(\d{1,2})\+?\s+years?\b/i)?.[1]
  const jobYears = jobText.match(/\b(?:minimum of\s+|at least\s+|minimum\s+)?(\d{1,2})\+?\s+years?\b/i)?.[1]
  if (resumeYears && jobYears) return Number(resumeYears) >= Number(jobYears) ? 100 : Math.round((Number(resumeYears) / Number(jobYears)) * 100)
  if (/\b(?:senior|staff|principal|lead)\b/.test(jobText.toLowerCase()) && (Number(resumeYears) >= 5 || /\b(?:senior|staff|principal|lead|manager)\b/.test(resumeText.toLowerCase()))) return 85
  if (/\b(?:intern|entry level|junior)\b/.test(jobText.toLowerCase()) && /\b(?:intern|entry level|junior|graduate)\b/.test(resumeText.toLowerCase())) return 85
  return null
}

function resumeEvidence(resumeText, skills, role) {
  const terms = [...skills, ...roleWords(role)]
  return String(resumeText || '').split(/(?<=[.!?])\s+|\n+/).map((item) => item.trim()).filter((item) => item && terms.some((term) => skillOccursInText(term, item) || item.toLowerCase().includes(term.toLowerCase()))).slice(0, 3).map((item) => redactContactInformation(item.slice(0, 280)))
}

function normalizeAndDeduplicateJobs(jobs = []) {
  const seen = new Set()
  return jobs.filter((item) => item && typeof item === 'object').map((job) => {
    const title = clean(String(job.jobTitle || job.title || ''))
    const companyName = clean(String(job.companyName || job.company || ''))
    const jobDescription = clean(String(job.jobDescription || job.jobExcerpt || job.description || ''))
    const url = typeof job.url === 'string' && /^https?:\/\//i.test(job.url) ? job.url : ''
    const id = String(job.id || url || `${title}|${companyName}|${job.jobGeo || job.location || ''}`).toLowerCase()
    return { ...job, id, jobTitle: title, companyName, jobDescription, jobGeo: clean(String(job.jobGeo || job.location || '')), url }
  }).filter((job) => {
    const keys = [
      job.url && job.url.replace(/#.*$/, '').replace(/\/$/, '').toLowerCase(),
      `${job.jobTitle}|${job.companyName}|${job.jobGeo}`.toLowerCase(),
    ].filter(Boolean)
    if (!job.jobTitle || keys.some((key) => seen.has(key))) return false
    keys.forEach((key) => seen.add(key))
    return true
  })
}

export function setGeminiClientFactory(factory) {
  if (typeof factory !== 'function') throw new TypeError('A Gemini client factory must be a function.')
  createGeminiClient = factory
}

export function resetGeminiClientFactory() {
  createGeminiClient = () => new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
}

export function scoreJob(job, { role, skills = [], location = 'india', resumeText = '', semanticScore = null, skillCatalog = getSkillCatalog() }) {
  const title = job.jobTitle || ''
  const jobDescription = clean(job.jobDescription || job.jobExcerpt || '')
  const text = clean(`${title} ${job.jobLevel || ''} ${jobDescription}`).toLowerCase()
  const originalLocation = job.jobGeo || ''
  const geographicScore = geographyScore(originalLocation, location)
  const profileSkills = [...new Map([...(resumeText ? skillCatalog.filter((skill) => skillOccursInText(skill, resumeText)) : []), ...skills].map((skill) => [normalizedSkill(skill), skill])).values()]
  const requirements = skillFit(text, profileSkills, skillCatalog)
  const titleTerms = roleWords(role)
  const titleScore = titleTerms.length ? Math.round(titleTerms.filter((term) => title.toLowerCase().includes(term)).length / titleTerms.length * 100) : null
  const responsibilitiesScore = resumeText ? contextualOverlapScore(resumeText, text) : null
  const experienceScore = experienceAlignment(resumeText, text)
  const embeddingScore = Number.isFinite(semanticScore) ? Math.round(Math.max(0, Math.min(1, semanticScore)) * 100) : null
  const weights = getJobMatchWeights()
  const matchingWeights = { skills: weights.skills, role: weights.role, responsibilities: weights.responsibilities, experience: weights.experience, semantic: weights.semantic }
  const components = { skills: requirements.score, role: titleScore, responsibilities: responsibilitiesScore, experience: experienceScore, semantic: embeddingScore }
  const availableBaselineWeight = ['skills', 'role', 'experience'].reduce((sum, key) => sum + (Number.isFinite(components[key]) ? matchingWeights[key] : 0), 0)
  const availableContextWeight = ['responsibilities', 'semantic'].reduce((sum, key) => sum + (Number.isFinite(components[key]) ? matchingWeights[key] : 0), 0)
  const availableWeight = availableBaselineWeight + availableContextWeight
  const baselineWeight = availableWeight ? availableBaselineWeight / availableWeight : 0
  const contextualWeight = availableWeight ? availableContextWeight / availableWeight : 0
  const contextualScore = weightedAvailableScore({ responsibilities: responsibilitiesScore, semantic: embeddingScore }, matchingWeights)
  const availableMatchingSignals = Object.values(components).filter(Number.isFinite).length
  const rawMatchScore = weightedAvailableScore(components, matchingWeights)
  // A title by itself is weak evidence and cannot produce a high match score.
  const matchScore = availableMatchingSignals === 1 && Number.isFinite(titleScore) ? Math.min(45, rawMatchScore) : rawMatchScore
  const dateValue = job.pubDate ? new Date(job.pubDate).getTime() : null
  const recencyScore = Number.isFinite(dateValue) ? Math.max(0, 100 - Math.max(0, (Date.now() - dateValue) / 86400000) * 3) : 50
  const finalScore = matchScore === null ? 0 : weightedAvailableScore({ match: matchScore, location: geographicScore, recency: recencyScore }, { match: 0.9, location: weights.location, recency: weights.recency })
  const domain = detectJobDomain({ jobTitle: title, jobDescription })
  return {
    id: job.id, title, company: job.companyName, location: originalLocation, originalLocation,
    type: job.jobType || [], level: job.jobLevel, excerpt: job.jobExcerpt || jobDescription,
    publishedAt: job.pubDate, url: job.url, source: 'Jobicy',
    matchScore: matchScore > 0 ? matchScore : null, geographicScore, matchedSkills: requirements.matched,
    missingSkills: requirements.missingRequired, missingRequiredSkills: requirements.missingRequired, unverifiedSkills: requirements.missing, unverifiedPreferredSkills: requirements.missingPreferred,
    domain, domainWeightedScore: requirements.score, finalScore,
    scoreComponents: { baselineScore: matchScore, domainWeightedScore: requirements.score, skillScore: requirements.score, roleScore: titleScore, responsibilitiesScore, experienceScore, semanticScore: embeddingScore, contextualScore, baselineWeight, contextualWeight, locationScore: geographicScore, recencyScore, weights },
  }
}

export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || !left.length || left.length !== right.length) return null
  let dot = 0; let leftMagnitude = 0; let rightMagnitude = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = Number(left[index]); const b = Number(right[index])
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null
    dot += a * b; leftMagnitude += a * a; rightMagnitude += b * b
  }
  if (!leftMagnitude || !rightMagnitude) return null
  return Math.max(-1, Math.min(1, dot / Math.sqrt(leftMagnitude * rightMagnitude)))
}

export function contextualOverlapScore(resumeText, jobText) {
  const tokens = (text) => new Set(clean(text).toLowerCase().match(/[a-z0-9+#.]+/g)?.map((token) => token.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')).filter((token) => token.length > 2 && !stopWords.has(token)) || [])
  const resumeTokens = tokens(resumeText); const jobTokens = tokens(jobText)
  if (!resumeTokens.size || !jobTokens.size) return 0
  let overlap = 0
  for (const token of resumeTokens) if (jobTokens.has(token)) overlap += 1
  return Math.round((2 * overlap / (resumeTokens.size + jobTokens.size)) * 100)
}

export function scoreJobWithContext(job, { role, skills = [], location = 'india', resumeText = '', semanticScore = null, skillCatalog = getSkillCatalog() }) {
  const baseline = scoreJob(job, { role, skills, location, resumeText, semanticScore, skillCatalog })
  const matchedSkills = baseline.matchedSkills || []
  const missingSkills = baseline.missingRequiredSkills || []
  const relevantResumeEvidence = resumeEvidence(resumeText, matchedSkills, role)
  const explanation = matchedSkills.length
    ? `Matches ${matchedSkills.slice(0, 4).join(', ')}${relevantResumeEvidence.length ? `, supported by ${relevantResumeEvidence[0]}` : ''}.`
    : relevantResumeEvidence.length ? `Relevant experience evidence: ${relevantResumeEvidence[0]}.` : 'Limited matching evidence is available in the resume and job description.'
  return {
    ...baseline,
    matchMethod: Number.isFinite(semanticScore) ? 'gemini-embedding' : resumeText ? 'deterministic-context' : 'keyword-baseline',
    relevantResumeEvidence,
    experienceAlignment: Number.isFinite(baseline.scoreComponents.experienceScore) ? baseline.scoreComponents.experienceScore : null,
    explanation,
  }
}

function skillOccursInText(skill, text) {
  const key = normalizedSkill(skill)
  const variants = {
    node: ['node\\s*\\.?\\s*js', 'nodejs', 'node'],
    react: ['react\\s*\\.?\\s*js', 'reactjs', 'react'],
    express: ['express\\s*\\.?\\s*js', 'expressjs', 'express'],
    mongodb: ['mongodb', 'mongo\\s*db'],
    javascript: ['javascript', 'java\\s*script'],
    typescript: ['typescript', 'type\\s*script'],
    cicd: ['ci\\s*/?\\s*cd', 'continuous integration', 'continuous delivery', 'continuous deployment'],
    restapi: ['rest(?:\\s*ful)?\\s*apis?'],
    kubernetes: ['kubernetes', 'k8s'],
    cloudformation: ['cloudformation', 'cloud formation'],
    shellscript: ['shell scripting', 'shell scripts?', 'bash scripting'],
  }[key] || [String(skill).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')]
  return variants.some((variant) => new RegExp(`(^|[^a-z0-9])${variant}(?=$|[^a-z0-9])`, 'i').test(text))
}

async function embedTexts(texts) {
  const ai = createGeminiClient()
  try {
    return await withGeminiRetry('embedding generation', async () => {
      const response = await ai.models.embedContent({
        model: embeddingModel(),
        contents: texts.map((text) => ({ role: 'user', parts: [{ text: text.slice(0, 12000) }] })),
        config: { taskType: 'SEMANTIC_SIMILARITY' },
      })
      const embeddings = response.embeddings?.map((item) => item.values)
      if (embeddings?.length !== texts.length || embeddings.some((item) => !Array.isArray(item) || !item.length)) {
        throw Object.assign(new Error('The embedding service returned an incomplete response.'), { status: 502, code: 'GEMINI_INVALID_RESPONSE', failureCategory: 'gemini_invalid_response' })
      }
      return embeddings
    }, { maxAttempts: 3, baseDelayMs: 150 })
  } catch (error) {
    error.failureCategory ||= classifyGeminiError(error)
    throw error
  }
}

export async function findRecommendedJobs({ role, skills = [], location = 'india', tag = '', resumeText = '' }) {
  const profileHash = createHash('sha256').update(resumeText).digest('hex')
  const usesEmbeddings = Boolean(resumeText)
  const canUseEmbeddings = usesEmbeddings && Boolean(process.env.GEMINI_API_KEY)
  const storedSkills = mongoose.connection.readyState === 1 ? await Skill.find({}, { name: 1, _id: 0 }).lean().catch(() => []) : []
  const skillCatalog = [...new Set([...getSkillCatalog(), ...storedSkills.map(({ name }) => name)])]
  const key = JSON.stringify({ role, skills, location, tag, profileHash, skillCatalog, embeddingModel: canUseEmbeddings ? embeddingModel() : null })
  const cached = cache.get(key)
  if (cached && cached.expires > Date.now()) return cached.value
  const params = new URLSearchParams({ count: '50', tag: tag || role })
  try {
    const response = await fetch(`https://jobicy.com/api/v2/remote-jobs?${params}`); if (!response.ok) throw new Error('Jobicy unavailable')
    const jobs = normalizeAndDeduplicateJobs((await response.json())?.jobs)
    const eligible = jobs.map((job) => ({ job, baseline: scoreJob(job, { role, skills, location, resumeText, skillCatalog }) }))
      .filter(({ baseline }) => baseline.geographicScore > 0)
      .sort((a, b) => b.baseline.finalScore - a.baseline.finalScore)
      .slice(0, 20)
    if (canUseEmbeddings && eligible.length) {
      try {
        const embeddings = await embedTexts([resumeText, ...eligible.map(({ job }) => clean(`${job.jobTitle || ''} ${job.jobDescription || ''}`))])
        const value = eligible.map(({ job }, index) => {
          const similarity = cosineSimilarity(embeddings[0], embeddings[index + 1])
          if (!Number.isFinite(similarity)) throw Object.assign(new Error('Gemini returned invalid recommendation embeddings.'), { status: 502, code: 'GEMINI_INVALID_RESPONSE', failureCategory: 'gemini_invalid_response' })
          return scoreJobWithContext(job, { role, skills, location, resumeText, semanticScore: (similarity + 1) / 2, skillCatalog })
        }).filter((job) => job.matchScore !== null).sort((a, b) => b.finalScore - a.finalScore).slice(0, 8)
        const result = { source: 'Jobicy', jobs: value, recommendationMethod: 'gemini-embedding', fallbackSearchLinks: fallbackLinks(role) }; cache.set(key, { value: result, expires: Date.now() + 15 * 60 * 1000 }); return result
      } catch (error) {
        console.warn('[Jobs] embedding unavailable; using deterministic context scoring', { category: error?.failureCategory || classifyGeminiError(error) })
      }
    }
    const value = eligible.map(({ job }) => scoreJobWithContext(job, { role, skills, location, resumeText, skillCatalog }))
      .filter((job) => job.matchScore !== null).sort((a, b) => b.finalScore - a.finalScore).slice(0, 8)
    const result = { source: 'Jobicy', jobs: value, recommendationMethod: 'deterministic-context', fallbackSearchLinks: fallbackLinks(role) }; cache.set(key, { value: result, expires: Date.now() + 15 * 60 * 1000 }); return result
  } catch (error) {
    if (usesEmbeddings) throw error
    return { source: null, jobs: [], fallbackSearchLinks: fallbackLinks(role) }
  }
}
function geographyScore(location, scope) { if (scope === 'global') return 70; const value = location.toLowerCase(); const foreignOnly = /united states|\busa\b|canada|united kingdom|\buk\b|europe only|us only/.test(value); if (foreignOnly) return 0; if (/india|\bin\b/.test(value)) return 100; if (/anywhere|worldwide|global/.test(value)) return scope === 'remote-india' ? 70 : 70; return scope === 'remote-india' && /remote/.test(value) ? 70 : 0 }
function fallbackLinks(role) { const query = encodeURIComponent(`${role} India`); return [{ name: 'LinkedIn Jobs', url: `https://www.linkedin.com/jobs/search/?keywords=${query}` }, { name: 'Naukri', url: 'https://www.naukri.com/' }, { name: 'Indeed India', url: `https://in.indeed.com/jobs?q=${query}` }, { name: 'Internshala', url: 'https://internshala.com/jobs' }, { name: 'Wellfound', url: 'https://wellfound.com/jobs' }, { name: 'Cutshort', url: 'https://cutshort.io/jobs' }] }
