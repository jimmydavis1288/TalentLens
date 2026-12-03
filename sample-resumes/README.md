# TalentLens synthetic recruiter sample resumes

This folder contains ten fictional, machine-readable PDF resumes for local demonstration and testing. Every candidate name and project is invented. The `.invalid` email addresses are reserved placeholders; the files contain no real contact details. Do not use these sample profiles for real hiring decisions.

## Contents

Upload the ten `candidate-*.pdf` files individually on the recruiter dashboard. They are designed for the sample entry-level Backend Engineer / Fintech role in the project brief and cover a range from strong Node.js backend evidence to beginner and frontend-focused experience. The ranking is calculated by the application from extracted evidence; no scores are preassigned in the documents.

The `talentlens-synthetic-resumes.zip` archive contains the same ten PDFs and this README.

## Regenerate the PDFs

From the project root, install the small authoring dependency if needed and run:

```powershell
python -m pip install reportlab
python sample-resumes/generate_sample_resumes.py
```

PDFs are ATS-friendly, text-based documents. The backend can extract them through its existing `pdf-parse` pipeline.
