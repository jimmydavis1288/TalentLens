"""Generate ATS-readable synthetic TalentLens recruiter demo resumes."""

from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import HRFlowable, KeepTogether, Paragraph, SimpleDocTemplate, Spacer


OUT = Path(__file__).resolve().parent
PEOPLE = [
    {
        "name": "Maya Chen", "title": "Junior Backend Engineer", "email": "candidate01@example.invalid",
        "summary": "Entry-level backend engineer with internship and academic experience building Node.js and Express.js services. Implemented REST APIs, MongoDB persistence, JWT authentication, request validation, automated tests, and AWS deployment for a payment ledger demo.",
        "skills": "Node.js, Express.js, JavaScript, REST APIs, MongoDB, SQL, JWT authentication, data validation, Git, testing, Jest, Supertest, AWS EC2, Docker, CI/CD, secure API development, payment processing, transaction processing",
        "education": "B.Tech, Computer Science - Lakeside Institute of Technology, 2025 | Coursework: databases, software engineering, networks, information security",
        "experience": [("Backend Engineering Intern | CedarPay Labs | Jan 2025 - Jun 2025", "Built Node.js and Express.js REST endpoints for a sandbox payment service. Added JWT authentication, schema validation, idempotency keys, MongoDB transaction records, Jest and Supertest coverage, Git pull request reviews, Docker packaging, and AWS EC2 deployment. Wrote API notes and fixed issues found during staging verification.")],
        "projects": [("LedgerLite payment sandbox", "Created a fictional payment and transaction ledger with Express.js APIs, MongoDB, input validation, duplicate-request protection, and role-based JWT checks. Added integration tests and deployed a demo to AWS EC2 with Docker.")],
    },
    {
        "name": "Arjun Mehta", "title": "Backend Developer - New Graduate", "email": "candidate02@example.invalid",
        "summary": "Computer science graduate focused on backend API design, relational data modeling, authentication, and testable services. Completed a year-long capstone with practical delivery comparable to an entry-level internship; limited cloud exposure.",
        "skills": "Node.js, Express.js, JavaScript, REST APIs, PostgreSQL, SQL, database design, JWT authentication, input validation, Git, Jest, Supertest, API security, software engineering, Docker basics",
        "education": "B.Sc. Computer Science - Northbridge College, 2025 | Relevant study: database systems, operating systems, secure programming",
        "experience": [("Software Developer Intern | Campus Systems Studio | Aug 2024 - May 2025", "Implemented Express.js routes for a student finance mock service. Designed PostgreSQL tables and indexes, added JWT access checks and request validation, wrote Jest and Supertest cases, documented REST contracts, and collaborated through Git branches and reviews.")],
        "projects": [("Budget API", "Designed REST APIs for budgets and account activity using Node.js, Express.js, PostgreSQL, and SQL constraints. Added pagination, validation errors, database migrations, and tests for duplicate and invalid transactions. Ran locally with Docker; no production cloud deployment.")],
    },
    {
        "name": "Leah Okafor", "title": "Full-Stack Engineer", "email": "candidate03@example.invalid",
        "summary": "Entry-level full-stack developer with practical MERN project experience and a stronger backend focus. Comfortable turning product requirements into tested APIs and integrating them with React interfaces.",
        "skills": "MongoDB, Express.js, React, Node.js, JavaScript, REST APIs, JWT authentication, validation, Git, Vitest, Postman, AWS Lightsail, responsive UI",
        "education": "B.Eng. Software Engineering - Redwood Polytechnic, 2025 | Final-year project in digital commerce systems",
        "experience": [("Web Development Intern | BrightCart Learning | Feb 2025 - Jul 2025", "Added Express and Node.js endpoints for a training storefront, stored catalog and order data in MongoDB, checked request bodies, and connected API responses to React screens. Used Git reviews and Postman collections; helped deploy a student demo to AWS Lightsail.")],
        "projects": [("MarketBasket", "Built a MERN shopping demonstration with REST APIs, JWT sign-in, MongoDB order records, and a React client. Added validation and basic tests for cart totals and order status; documented that payment actions are simulated and never charge a real account.")],
    },
    {
        "name": "Daniel Kim", "title": "Backend Engineering Intern", "email": "candidate04@example.invalid",
        "summary": "Recent graduate with a year of internship experience supporting small backend services. Demonstrates dependable API, database, testing, and team practices; has not yet deployed production systems to a cloud platform.",
        "skills": "Node.js, Express.js, REST APIs, MySQL, SQL, JavaScript, Git, data validation, Mocha, Chai, authentication basics, API documentation, Linux",
        "education": "B.Sc. Information Technology - Silverline University, 2025 | Coursework: web services, relational databases, software testing",
        "experience": [("Backend Intern | OpenPath Student Services | Jun 2024 - May 2025", "Maintained Express.js endpoints for an internal booking tool. Added SQL queries and input checks, reproduced API defects, wrote Mocha and Chai tests, and updated setup notes. Used Git feature branches and reviewed changes with a mentor.")],
        "projects": [("Room reservation service", "Implemented REST endpoints for room availability and booking using Node.js, Express.js, and MySQL. Added server-side validation and duplicate booking checks. Ran the service locally and documented example requests in Postman.")],
    },
    {
        "name": "Sofia Alvarez", "title": "Fintech Software Developer", "email": "candidate05@example.invalid",
        "summary": "Early-career engineer interested in financial technology and reliable data handling. Academic projects emphasize transaction workflows, validation, audit history, and practical API security.",
        "skills": "Node.js, Express.js, JavaScript, REST APIs, MongoDB, SQL, JWT authentication, data validation, Git, Jest, testing, payment processing, transaction processing, idempotency, secure API development",
        "education": "B.Tech, Information Systems - Eastfield Institute, 2025 | Coursework: fintech systems, databases, application security",
        "experience": [("Software Project Assistant | Eastfield Fintech Lab | Sep 2024 - Apr 2025", "Helped maintain a classroom payment simulator. Reviewed API test failures, improved field validation, and documented transaction state changes. Work was performed in a supervised academic lab and used synthetic records only.")],
        "projects": [("PayTrack transaction simulator", "Built Node.js and Express.js REST APIs for simulated deposits and transfers. Stored accounts and ledger entries in MongoDB, checked balances before updates, used idempotency tokens to avoid duplicate transfer records, added JWT authentication, and tested validation and transaction consistency with Jest. No real payments are processed.")],
    },
    {
        "name": "Ethan Brooks", "title": "Software Engineer I", "email": "candidate06@example.invalid",
        "summary": "Computer science graduate with sound programming foundations, object-oriented design, relational data concepts, version control, and team projects. Interested in moving into backend service development; framework experience is introductory.",
        "skills": "Java, Python, object-oriented programming, data structures, SQL, PostgreSQL basics, Git, unit testing, software engineering principles, command line, JavaScript fundamentals",
        "education": "B.S. Computer Science - Pinecrest State College, 2025 | Coursework: algorithms, OOP, database fundamentals, software design",
        "experience": [("Teaching Lab Assistant | Pinecrest Computing Lab | Sep 2024 - May 2025", "Supported introductory programming labs, helped students debug Java assignments, and maintained clear Git-based examples. Reviewed unit test output and explained relational table exercises under faculty supervision.")],
        "projects": [("Library inventory coursework", "Created a Java application for catalog and checkout records using object-oriented classes and PostgreSQL basics. Added input checks, simple SQL queries, and unit tests. The project was a local academic application rather than a deployed web API.")],
    },
    {
        "name": "Priya Nair", "title": "Frontend Developer", "email": "candidate07@example.invalid",
        "summary": "Entry-level frontend developer with strong JavaScript and React coursework. Built accessible, responsive interfaces and connected them to public demo endpoints; backend development is limited to introductory exercises.",
        "skills": "JavaScript, React, HTML, CSS, responsive design, accessibility, Git, browser testing, UI prototyping, REST API consumption",
        "education": "BCA, Computer Applications - Meadowbrook College, 2025 | Coursework: web development, user experience, programming fundamentals",
        "experience": [("Frontend Intern | PixelGarden Studio | Jan 2025 - Apr 2025", "Implemented responsive React components, form states, and accessible navigation for a student event portal. Integrated existing REST endpoints, reported API errors to backend teammates, and used Git pull requests for review.")],
        "projects": [("Campus Events UI", "Built a React and JavaScript interface that reads event data from a demo API. Added client-side form checks and browser tests. Did not implement the server, database, authentication, or payment flow.")],
    },
    {
        "name": "Noah Williams", "title": "Cloud Support Associate", "email": "candidate08@example.invalid",
        "summary": "Early-career cloud and Linux enthusiast with hands-on container and deployment labs. Understands deployment operations and basic monitoring; application API and database development experience is limited.",
        "skills": "AWS EC2, AWS S3, Linux, Docker, Git, shell scripting, cloud deployment, networking basics, CI/CD fundamentals, monitoring basics",
        "education": "B.Sc. Computer Networks - West Harbor University, 2025 | Coursework: cloud foundations, Linux administration, network services",
        "experience": [("Cloud Lab Assistant | West Harbor Computing Center | Oct 2024 - May 2025", "Prepared Linux lab environments, maintained Docker images, and helped students deploy static class projects to AWS EC2. Followed change notes and Git instructions; did not build application APIs or database schemas.")],
        "projects": [("Cloud deployment practice", "Deployed a sample web application to AWS EC2 using Linux, Docker, and a simple CI workflow. Added deployment notes and checked service availability. Application-side API and persistence were supplied by the course starter project.")],
    },
    {
        "name": "Amina Yusuf", "title": "Python API Developer", "email": "candidate09@example.invalid",
        "summary": "Entry-level backend developer with practical Python API work, SQL data modeling, authentication, and testing. Backend fundamentals transfer across frameworks; current hands-on API projects use Python rather than Node.js.",
        "skills": "Python, FastAPI, Flask, REST APIs, PostgreSQL, SQL, OAuth2 basics, input validation, Git, Pytest, API documentation, Docker basics",
        "education": "B.Eng. Computer Engineering - Brookfield Technical University, 2025 | Coursework: databases, web services, application security",
        "experience": [("API Development Intern | Civic Data Workshop | Jul 2024 - Dec 2024", "Built FastAPI endpoints for a fictional community-grant directory. Used PostgreSQL, validated request schemas, added token-based access for protected routes, and tested responses with Pytest. Documented API behavior and reviewed changes through Git.")],
        "projects": [("GrantLedger API", "Created Flask and FastAPI prototypes for grant application status, using REST endpoints, SQL persistence, validation, and basic authentication. Added tests for authorization and malformed data. No Node.js or Express.js implementation was part of the project.")],
    },
    {
        "name": "Oliver Reed", "title": "Junior Software Developer", "email": "candidate10@example.invalid",
        "summary": "Beginner software developer completing foundational programming and database coursework. Small academic projects show curiosity and basic coding practice, with limited evidence of production-style backend services.",
        "skills": "Python basics, Java fundamentals, SQL basics, Git basics, programming logic, HTML, introductory JavaScript",
        "education": "Diploma in Software Development - Fairview Technical College, expected 2026 | Coursework: programming fundamentals, database introduction, web basics",
        "experience": [("Student Technology Volunteer | Fairview Coding Club | Jan 2025 - May 2025", "Helped organize beginner coding sessions and tested example exercises. Practiced version control and recorded setup issues for the club mentor.")],
        "projects": [("Student reading list", "Built a small Python command-line program to add and list books using a local text file. Completed an introductory SQL exercise for storing sample titles. No web API, authentication, cloud deployment, or automated test suite was included.")],
    },
]


styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="ResumeName", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=21, leading=24, textColor=colors.HexColor("#102a56"), alignment=TA_LEFT, spaceAfter=2))
styles.add(ParagraphStyle(name="ResumeTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=10, leading=13, textColor=colors.HexColor("#2563eb"), spaceAfter=4))
styles.add(ParagraphStyle(name="Contact", parent=styles["Normal"], fontSize=8.5, leading=11, textColor=colors.HexColor("#475569"), spaceAfter=8))
styles.add(ParagraphStyle(name="SectionHeading", parent=styles["Heading2"], fontName="Helvetica-Bold", fontSize=10, leading=12, textColor=colors.HexColor("#102a56"), spaceBefore=7, spaceAfter=3, keepWithNext=True))
styles.add(ParagraphStyle(name="BodySmall", parent=styles["BodyText"], fontSize=8.8, leading=12, textColor=colors.HexColor("#27364b"), spaceAfter=3))
styles.add(ParagraphStyle(name="EntryTitle", parent=styles["BodyText"], fontName="Helvetica-Bold", fontSize=8.8, leading=11, textColor=colors.HexColor("#172554"), spaceBefore=2, spaceAfter=2, keepWithNext=True))


def para(text, style="BodySmall"):
    return Paragraph(escape(text), styles[style])


def make_resume(index, person):
    safe = person["name"].lower().replace(" ", "-")
    path = OUT / f"candidate-{index:02d}-{safe}.pdf"
    doc = SimpleDocTemplate(str(path), pagesize=letter, rightMargin=.65 * inch, leftMargin=.65 * inch, topMargin=.55 * inch, bottomMargin=.55 * inch, title=f"Synthetic Resume - Candidate {index:02d} - {person['name']}", author="TalentLens Synthetic Demo Data")
    story = [para(person["name"], "ResumeName"), para(person["title"], "ResumeTitle"), para(f"{person['email']} | Synthetic demo candidate {index:02d}", "Contact"), HRFlowable(width="100%", thickness=1, color=colors.HexColor("#dbeafe")), para("PROFESSIONAL SUMMARY", "SectionHeading"), para(person["summary"]), para("TECHNICAL SKILLS", "SectionHeading"), para(person["skills"]), para("EDUCATION", "SectionHeading"), para(person["education"]), para("EXPERIENCE", "SectionHeading")]
    for title, description in person["experience"]:
        story.append(KeepTogether([para(title, "EntryTitle"), para(description)]))
    story.append(para("PROJECTS", "SectionHeading"))
    for title, description in person["projects"]:
        story.append(KeepTogether([para(title, "EntryTitle"), para(description)]))
    doc.build(story)
    return path


if __name__ == "__main__":
    for number, profile in enumerate(PEOPLE, start=1):
        print(make_resume(number, profile))
