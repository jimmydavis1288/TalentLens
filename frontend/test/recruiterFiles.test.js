import assert from 'node:assert/strict'
import test from 'node:test'
import { addRecruiterFiles, formatFileSize, MAX_RECRUITER_RESUMES } from '../src/lib/recruiterFiles.js'

const file = (name, size = 100, lastModified = 1, type = 'application/pdf') => ({ name, size, lastModified, type })

test('recruiter uploads can be added in repeated selections but never exceed ten', () => {
  const first = addRecruiterFiles([], Array.from({ length: 8 }, (_, index) => file(`resume-${index}.pdf`, 100, index)))
  const second = addRecruiterFiles(first.files, [file('resume-8.pdf', 100, 8), file('resume-9.pdf', 100, 9), file('resume-10.pdf', 100, 10)])
  assert.equal(first.files.length, 8)
  assert.equal(second.files.length, MAX_RECRUITER_RESUMES)
  assert.equal(second.errors.length, 1)
  assert.match(second.errors[0], /at most 10/)
})

test('recruiter uploader reports duplicate, empty, oversized, and unsupported files', () => {
  const existing = [file('same.pdf')]
  const result = addRecruiterFiles(existing, [file('same.pdf'), file('empty.pdf', 0), file('large.pdf', 10 * 1024 * 1024 + 1), file('notes.txt', 100, 2, 'text/plain')])
  assert.equal(result.files.length, 1)
  assert.equal(result.errors.length, 4)
  assert.equal(formatFileSize(1024 * 1024), '1.0 MB')
})
