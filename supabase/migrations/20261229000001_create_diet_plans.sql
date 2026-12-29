-- FoodBridge AI - Diet Plans Table & RLS Policies Migration
-- Safe and idempotent: does not touch profiles or nutrition_assessments.

create table if not exists public.diet_plans (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,

  -- Plan horizon: 'daily' or 'weekly'
  plan_type text not null check (plan_type in ('daily', 'weekly')),

  -- User configuration used for the plan (meal_count, include_snacks, snack_count, calorie_focus, etc.)
  plan_settings jsonb not null default '{}'::jsonb,

  -- Structured generated diet plan payload
  diet_plan jsonb not null default '{}'::jsonb,

  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Index for efficient per-user listing ordered by newest first
create index if not exists idx_diet_plans_user_created_at
  on public.diet_plans (user_id, created_at desc);

-- Enable Row Level Security (RLS) on diet_plans
alter table public.diet_plans enable row level security;

-- Drop existing policies on diet_plans if they exist (idempotent & safe)
drop policy if exists "Users can view own diet plans" on public.diet_plans;
drop policy if exists "Users can insert own diet plans" on public.diet_plans;
drop policy if exists "Users can update own diet plans" on public.diet_plans;
drop policy if exists "Users can delete own diet plans" on public.diet_plans;

-- 1. SELECT Policy: Users can view only their own diet plans
create policy "Users can view own diet plans"
  on public.diet_plans
  for select
  using (auth.uid() = user_id);

-- 2. INSERT Policy: Users can create only their own diet plans
create policy "Users can insert own diet plans"
  on public.diet_plans
  for insert
  with check (auth.uid() = user_id);

-- 3. UPDATE Policy: Users can update only their own diet plans
create policy "Users can update own diet plans"
  on public.diet_plans
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. DELETE Policy: Users can delete only their own diet plans
create policy "Users can delete own diet plans"
  on public.diet_plans
  for delete
  using (auth.uid() = user_id);
