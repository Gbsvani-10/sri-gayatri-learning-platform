# Sri Gayatri Tuition Center

Full-stack multi-user education management platform built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **Express**, **Firebase (Auth + Firestore)**, and **Google Gemini AI**.

## Architecture
- **Public Website (14 Routes)**: Home (configurable closed-admissions status notice), About, Courses (live Firestore + fallback catalog), School / Intermediate / Undergraduate / Postgraduate programs, Teaching Methodology, Individual Learning, Group Learning, Doubt Clearing, Contact, Enquiry (persisted to Firestore), and Get Started portal hub.
- **Four Protected Portals**:
  - **Tuition Center Head (`/portal/head`)**: Approvals/rejections/suspensions, enquiry management, course/batch creation, student enrollment, parent-child linking, fee ledgers & offline payment verification, teacher rate cards & payout approval, multi-admin access, operational status settings, audit logs, and AI assistant.
  - **Student Portal (`/portal/student`)**: Enrolled classes, attendance logs, assignment submission, marks trend chart, study materials, offline fee payment submission, printable receipts, Razorpay order trigger, notifications, and private Gemini AI learning assistant (English & Telugu).
  - **Teacher Portal (`/portal/teacher`)**: Assigned classes/rosters, attendance marking, assignment publishing & grading, exam marks entry (auto grade calculation), study material sharing, teaching session logging & compensation view, and AI teaching assistant.
  - **Parent Portal (`/portal/parent`)**: Multi-child switcher (strictly restricted to Head-authorized links), attendance, marks chart, fee payment submission, printable receipts, and notifications.
- **Backend API (`server.ts`)**:
  - `POST /api/ai/chat`: Server-side Gemini (`@google/genai`, `ai.interactions.create` with `gemini-helium`), Firebase ID token verification, sliding-window rate limit, English & Telugu support.
  - `GET /api/payments/razorpay/config`, `POST /api/payments/razorpay/create-order`, `POST /api/payments/razorpay/verify`, `POST /api/payments/razorpay/webhook`: HMAC-SHA256 verified Razorpay endpoints (returns clear `503` guidance if keys are not configured).
  - `GET /api/health`: Server capability check.
- **Database & Security**:
  - Active live database: **Firebase Firestore** (`firebase-blueprint.json`, `firestore.rules`, `security_spec.md`).
  - Reference SQL migration for external Supabase PostgreSQL deployment: `supabase/schema.sql`.

## Environment Variables
See `.env.example`:
- `GEMINI_API_KEY`: Injected via AI Studio **Settings > Secrets** for the AI assistant.
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`: Optional until live online fee payments are enabled.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`: Optional reference if migrating externally using `supabase/schema.sql`.

## Authentication Notes
- **Google Sign-In** works immediately via Firebase Auth.
- **Bootstrapped Head Administrator**: The verified workspace owner email configured in `firestore.rules` has immediate access to `/portal/head` and can grant sub-admin roles inside the Administrators tab.
- **Email/Password Sign-In**: Supported in the UI; enable *Authentication → Sign-in method → Email/Password* inside the Firebase Console to activate email/password registration.

## Running Locally
```bash
npm install
npm run dev      # Starts Express + Vite middleware on port 3000
npm run lint     # Runs TypeScript type checking
npm run build    # Produces production bundle in dist/
```

## Security Review Reminder
Please review and verify `firestore.rules` and `security_spec.md` before sharing the platform broadly with real students, parents, and faculty. Test cross-role isolation (pending vs. approved, student vs. student, unlinked parent) using separate accounts.
