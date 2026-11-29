
# Career Counsellor — by WAECS (WAE Consultancy Services)

An AI-powered career counselling agent for school students choosing undergraduate courses, graduates planning postgraduate studies, and working professionals exploring career transitions.

## 🔗 Project Links

- **Live Application:** https://counsellor-agent.netlify.app/
- **GitHub Repository:** https://github.com/rameshthanikonda/counsellor-agent.git

---

## 1. Overview

The Career Counsellor Agent provides personalized, AI-driven career guidance through a complete counselling workflow:

**Learner → Assess → Interpret → Compare → Plan → Human Counsellor Review**

The agent plans its own steps, uses tools, reads documents, researches official websites, remembers learners, and schedules follow-ups.

It follows responsible counselling principles:
- No promises of admission or placement.
- Psychometric results are indicative.
- Learner information remains confidential.
- Every counselling report requires human counsellor approval.

## 2. Key Features

| # | Feature | Description |
|---|---|---|
| 1 | Learner Profiling | Collects and remembers academic details, interests, goals and budget. |
| 2 | Psychometric Assessment | 48-question assessment covering RIASEC, aptitude, creativity and work style. |
| 3 | Result Interpretation | Explains Holland codes, strengths and working preferences. |
| 4 | Career Recommendations | Matches learners with suitable courses and career paths. |
| 5 | Course Comparison | Compares eligibility, fees, duration and outcomes. |
| 6 | Personalized Roadmap | Creates a customized 12-month learning and career plan. |
| 7 | Document Analysis | Extracts academic information from marksheets, PDFs and CVs. |
| 8 | Web Research | Researches current information using official sources. |
| 9 | Follow-up Automation | Schedules progress reviews and reminders. |
| 10 | Counselling Reports | Generates reports for human counsellor review. |
| 11 | Voice Assistance | Reads responses aloud using text-to-speech. |
| 12 | Scenario Lab | Evaluates alternative academic and career scenarios. |
| 13 | Journey Dashboard | Tracks readiness, progress and upcoming milestones. |
| 14 | Notifications | Provides exam reminders, deadlines and progress updates. |
| 15 | Dark and Light Mode | Supports personalized interface themes. |
| 16 | Privacy and Security | Implements guest privacy, authentication and safety guardrails. |

## 3. Technology Stack

- **Frontend:** Next.js, React, TypeScript
- **Backend:** Next.js API Routes, Node.js
- **AI Integration:** Google Gemini API
- **Database:** Supabase / Local File Storage
- **Authentication:** Session-based authentication, optional Firebase Google Sign-in
- **Document Processing:** Structured document extraction
- **Styling:** Responsive UI with dark and light themes
- **Testing:** TypeScript, ESLint, Unit Tests, Selenium

## 4. Agent Architecture

The application follows an agent-based architecture:

1. **Learner Profiling:** Collects and stores learner information.
2. **Assessment Engine:** Conducts psychometric assessments.
3. **Interpretation Engine:** Analyzes assessment results.
4. **Recommendation Engine:** Identifies suitable courses and careers.
5. **Comparison Engine:** Evaluates shortlisted options.
6. **Planning Engine:** Generates personalized roadmaps.
7. **Research Tools:** Retrieves information from official websites.
8. **Human Review:** Ensures counselling reports are reviewed and approved.

The agent uses 16 tools to perform its counselling workflow.

## 5. Project Structure

```text
career-counsellor/
├── src/
│   ├── app/
│   ├── components/
│   ├── lib/
│   └── ...
├── data/
│   ├── catalog.json
│   ├── exams.json
│   ├── funding.json
│   └── app.json
├── evals/
│   ├── fixtures/
│   └── reports/
├── supabase/
│   └── schema.sql
├── public/
├── README.md
└── package.json
```

## 6. Getting Started

### Prerequisites

- Node.js 20+
- npm
- Google Gemini API Key
- Supabase account (optional)

### Installation

```bash
git clone https://github.com/rameshthanikonda/counsellor-agent.git

cd counsellor-agent

npm install
```

### Environment Configuration

Create a `.env.local` file and configure the required environment variables.

```env
GEMINI_API_KEY=your_gemini_api_key
AUTH_SECRET=your_random_secret
COUNSELLOR_ACCESS_CODE=your_access_code
```

Configure optional Supabase and Firebase variables if required.

### Run the Application

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

## 7. Testing and Evaluation

| Test | Result |
|---|---|
| TypeScript | 0 errors |
| ESLint | 0 errors, 0 warnings |
| Unit Tests | 12/12 passed |
| Browser End-to-End Testing | 17/17 steps passed |
| Guest Privacy and Recovery | 14/14 checks passed |
| Security URL Validation | All 9 attack URLs blocked |
| Dependency Audit | 0 vulnerabilities |

*Results based on the project test report dated 29 November 2026.*

## 8. Demo Guide

Explore the live application:

**https://counsellor-agent.netlify.app/**

Suggested workflow:

1. Open the application.
2. Create a learner profile.
3. Complete the psychometric assessment.
4. Explore personalized career recommendations.
5. Compare suitable academic options.
6. Generate a personalized 12-month roadmap.
7. Explore document analysis and web research.
8. Review the journey dashboard.
9. Generate a counselling report.
10. Explore the human counsellor review workflow.

## 9. Responsible AI and Security

- Protects learner information.
- Implements authentication and access controls.
- Uses server-side assessment scoring.
- Prevents unauthorized access to assessment answer keys.
- Validates external URLs to prevent SSRF attacks.
- Avoids misleading admission and placement guarantees.
- Requires human approval before finalizing counselling reports.

## 10. Future Enhancements

- Expanded career and university database.
- More regional language support.
- Advanced career analytics.
- Additional psychometric assessment models.
- Enhanced integrations with educational platforms.

---

## Project Links

| Resource | Link |
|---|---|
| Live Application | https://counsellor-agent.netlify.app/ |
| GitHub Repository | https://github.com/rameshthanikonda/counsellor-agent.git |

**Developed for the Agent Maker-2026 Contest by WAE Consultancy Services.**
