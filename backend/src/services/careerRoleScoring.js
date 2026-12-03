import { boundedScore } from './scoreContract.js'

export function scoreCareerRoles(matches = [], analysis = {}) {
  return matches.flatMap((match, index) => {
    const structuredScore = boundedScore(match?.score)
    if (structuredScore === null) return []
    const semanticScore = analysis.semanticScores?.[index]
    const hasContext = typeof semanticScore === 'number' && Number.isFinite(semanticScore) && semanticScore >= 0 && semanticScore <= 100
    // Explicit resume evidence remains the primary signal; model ranking can
    // refine a close result but cannot overturn a strong title/history match.
    const score = boundedScore(structuredScore * (hasContext ? 0.8 : 1) + (hasContext ? semanticScore * 0.2 : 0))
    if (score === null) return []
    const evidence = match.evidence || {}
    const reasons = [
      ...(evidence.titleSignals?.length ? [`Title: ${evidence.titleSignals.slice(0, 2).join(', ')}`] : []),
      ...(evidence.relatedTitleSignals?.length ? [`Related title: ${evidence.relatedTitleSignals.slice(0, 2).join(', ')}`] : []),
      ...(evidence.summarySignals?.length ? [`Summary: ${evidence.summarySignals.slice(0, 2).join(', ')}`] : []),
      ...(evidence.responsibilitySignals?.length ? [`Work evidence: ${evidence.responsibilitySignals.slice(0, 3).join(', ')}`] : []),
      ...(match.matched?.length ? [`Skills: ${match.matched.slice(0, 5).join(', ')}`] : []),
    ]
    return [{
      title: match.role.title,
      score,
      matchingMethod: hasContext ? 'structured-plus-contextual' : 'structured-evidence',
      reason: reasons.length ? reasons.join('. ') : 'No direct resume evidence was available.',
      scoreComponents: {
        ...(match.components || {}),
        structuredEvidenceScore: structuredScore,
        semanticScore: hasContext ? semanticScore : null,
        structuredWeight: hasContext ? 0.8 : 1,
        semanticWeight: hasContext ? 0.2 : 0,
      },
    }]
  })
}
