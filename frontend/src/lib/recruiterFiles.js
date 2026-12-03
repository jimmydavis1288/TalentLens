export const MAX_RECRUITER_RESUMES = 10
export const MAX_RESUME_BYTES = 10 * 1024 * 1024

export function addRecruiterFiles(current, incoming) {
  const files = [...current]
  const errors = []
  const existing = new Set(files.map((file) => `${file.name}\0${file.size}\0${file.lastModified}`))
  for (const file of incoming) {
    const extension = file.name.toLowerCase().split('.').pop()
    const acceptedType = !file.type || (extension === 'pdf' && file.type === 'application/pdf') || (extension === 'docx' && file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    if (!['pdf', 'docx'].includes(extension) || !acceptedType) { errors.push(`${file.name}: choose a PDF or DOCX resume.`); continue }
    if (!file.size || file.size > MAX_RESUME_BYTES) { errors.push(`${file.name}: the file must be under 10 MB and cannot be empty.`); continue }
    const key = `${file.name}\0${file.size}\0${file.lastModified}`
    if (existing.has(key)) { errors.push(`${file.name}: this file is already selected.`); continue }
    if (files.length >= MAX_RECRUITER_RESUMES) { errors.push(`${file.name}: a batch can contain at most 10 resumes.`); continue }
    files.push(file)
    existing.add(key)
  }
  return { files, errors }
}

export function formatFileSize(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export async function downloadRecruiterCsv(analysisId) {
  const token = localStorage.getItem('jobekaa_token')
  const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
  const response = await fetch(`${base}/analysis/recruiter/analyses/${analysisId}/export`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(payload.message || 'Could not download the candidate CSV.')
  }
  const url = URL.createObjectURL(await response.blob())
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `talentlens-ranking-${analysisId}.csv`
  anchor.click()
  URL.revokeObjectURL(url)
}
