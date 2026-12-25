-- Sri Gayatri Tuition Center — Reference PostgreSQL / Supabase Schema
-- Note: Inside AI Studio, live persistence runs on Firebase Firestore + Auth
-- (see firestore.rules & firebase-blueprint.json). Apply this migration if
-- deploying externally to Supabase PostgreSQL.

create extension if not exists "pgcrypto";

-- 1. Roles & Permissions
create table if not exists public.roles (
  id uuid primary key default gen_random_uuid(),
  name text unique not null check (name in ('head', 'admin', 'teacher', 'student', 'parent')),
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.permissions (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  description text
);

create table if not exists public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

-- 2. Profiles & Registration Approval
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null,
  phone text,
  education_level text,
  requested_role text not null check (requested_role in ('student', 'teacher', 'parent', 'head')),
  role text not null default 'pending' check (role in ('pending', 'student', 'teacher', 'parent', 'admin', 'head')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'suspended')),
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Parent-Student Links
create table if not exists public.parent_student_links (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  relationship text not null default 'Guardian',
  created_at timestamptz not null default now(),
  unique (parent_id, student_id)
);

-- 4. Academic Catalog
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  title text not null,
  level text not null check (level in ('kindergarten', 'primary', 'school', 'intermediate', 'undergraduate', 'postgraduate')),
  teaching_mode text not null check (teaching_mode in ('individual', 'group', 'both')),
  summary text not null,
  monthly_fee numeric(10, 2) not null check (monthly_fee >= 0),
  duration text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  name text not null,
  code text not null,
  unique (course_id, code)
);

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete restrict,
  subject_name text not null,
  teacher_id uuid references public.profiles(id) on delete set null,
  name text not null,
  mode text not null check (mode in ('individual', 'group')),
  schedule_text text not null,
  room text not null,
  academic_year text not null,
  max_students integer not null default 12 check (max_students >= 1),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.enrollments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'completed', 'withdrawn')),
  created_at timestamptz not null default now(),
  unique (class_id, student_id)
);

-- 5. Attendance, Assignments, Marks & Materials
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  teacher_id uuid references public.profiles(id) on delete set null,
  session_date date not null,
  status text not null check (status in ('present', 'absent', 'late', 'excused')),
  notes text,
  created_at timestamptz not null default now(),
  unique (class_id, student_id, session_date)
);

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete restrict,
  title text not null,
  description text not null,
  due_date date not null,
  max_marks numeric(6, 2) not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  content text not null,
  attachment_url text,
  status text not null default 'submitted' check (status in ('submitted', 'graded', 'returned')),
  marks numeric(6, 2),
  feedback text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (assignment_id, student_id)
);

create table if not exists public.marks (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete restrict,
  exam_title text not null,
  marks_obtained numeric(6, 2) not null check (marks_obtained >= 0),
  max_marks numeric(6, 2) not null check (max_marks > 0),
  grade text not null,
  exam_date date not null,
  remarks text,
  created_at timestamptz not null default now()
);

create table if not exists public.study_materials (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete restrict,
  title text not null,
  description text,
  resource_url text not null,
  file_type text not null,
  created_at timestamptz not null default now()
);

-- 6. Student Fees & Payments
create table if not exists public.student_fee_accounts (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_title text not null,
  academic_year text not null,
  total_fee numeric(10, 2) not null check (total_fee >= 0),
  paid_amount numeric(10, 2) not null default 0 check (paid_amount >= 0),
  due_amount numeric(10, 2) generated always as (greatest(total_fee - paid_amount, 0)) stored,
  next_due_date date,
  status text not null default 'pending' check (status in ('pending', 'partial', 'paid', 'overdue')),
  updated_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  fee_account_id uuid not null references public.student_fee_accounts(id) on delete restrict,
  student_id uuid not null references public.profiles(id) on delete restrict,
  recorded_by uuid not null references public.profiles(id) on delete restrict,
  amount numeric(10, 2) not null check (amount > 0),
  method text not null check (method in ('razorpay', 'upi', 'cash', 'bank_transfer', 'cheque')),
  reference_id text unique not null,
  razorpay_order_id text,
  status text not null default 'pending_verification' check (status in ('pending_verification', 'verified', 'rejected', 'refunded')),
  receipt_number text unique not null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 7. Teacher Compensation
create table if not exists public.teacher_rate_cards (
  teacher_id uuid primary key references public.profiles(id) on delete cascade,
  rate_type text not null check (rate_type in ('per_class', 'per_hour')),
  rate_amount numeric(10, 2) not null check (rate_amount >= 0),
  effective_from date not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.teaching_sessions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete restrict,
  session_date date not null,
  duration_hours numeric(4, 2) not null check (duration_hours > 0),
  rate_applied numeric(10, 2) not null,
  computed_amount numeric(10, 2) not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'paid')),
  notes text,
  created_at timestamptz not null default now()
);

-- 8. AI Assistant, Enquiries, Notifications, Settings & Audit Logs
create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  subject text not null default 'General',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  sender text not null check (sender in ('user', 'assistant')),
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  phone text not null,
  education_level text not null check (education_level in ('kindergarten', 'primary', 'school', 'intermediate', 'undergraduate', 'postgraduate')),
  subject text not null,
  message text not null,
  status text not null default 'new' check (status in ('new', 'contacted', 'closed')),
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  message text not null,
  category text not null check (category in ('approval', 'fee', 'academic', 'announcement', 'system')),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_email text not null,
  action text not null,
  target_type text not null,
  target_id text not null,
  details text not null,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table public.profiles enable row level security;
alter table public.parent_student_links enable row level security;
alter table public.enquiries enable row level security;
alter table public.student_fee_accounts enable row level security;
alter table public.payments enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

-- Helper function for admin checks
create or replace function public.is_admin()
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('head', 'admin') and status = 'approved'
  );
$$;

-- Key RLS Policies
create policy "Public can submit enquiries" on public.enquiries for insert with check (status = 'new');
create policy "Admins manage enquiries" on public.enquiries for all using (public.is_admin());

create policy "Users view own profile" on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy "Users update own bio/phone" on public.profiles for update using (id = auth.uid());

create policy "Owner reads AI conversations" on public.ai_conversations for all using (user_id = auth.uid() or public.is_admin());
create policy "Owner reads AI messages" on public.ai_messages for all using (user_id = auth.uid() or public.is_admin());

create policy "Fee access for owner, linked parent, admin" on public.student_fee_accounts for select
using (
  student_id = auth.uid()
  or public.is_admin()
  or exists (select 1 from public.parent_student_links l where l.parent_id = auth.uid() and l.student_id = student_id)
);

create policy "Notifications private to recipient" on public.notifications for select using (recipient_id = auth.uid() or public.is_admin());
create policy "Audit logs admin only" on public.audit_logs for select using (public.is_admin());
