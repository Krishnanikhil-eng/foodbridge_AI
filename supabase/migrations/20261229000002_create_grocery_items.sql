-- FoodBridge AI - Smart Grocery Inventory & Expiry Tracking Migration
-- Safe and idempotent: does not touch profiles, nutrition_assessments, or diet_plans.

create table if not exists public.grocery_items (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,

  -- Product identification (from barcode lookup or manual entry)
  barcode text,
  product_name text not null,
  brand text,
  category text,
  quantity numeric(8, 2) not null default 1 check (quantity > 0),
  unit text not null default 'pcs',
  image_url text,
  nutrition_summary jsonb not null default '{}'::jsonb,

  -- Expiry & OCR extraction details
  expiry_date date,
  manufactured_date date,
  date_label_type text not null default 'EXP'
    check (date_label_type in ('EXP', 'BEST_BEFORE', 'USE_BY', 'MFD', 'UNKNOWN', 'MANUAL')),
  ocr_raw_text text,
  ocr_confidence text not null default 'manual'
    check (ocr_confidence in ('high', 'medium', 'low', 'manual')),
  source text not null default 'barcode_scan'
    check (source in ('barcode_scan', 'manual')),

  -- Inventory lifecycle
  status text not null default 'active'
    check (status in ('active', 'consumed', 'expired', 'discarded')),

  -- Future expiry notification support
  notify_days_before integer not null default 3 check (notify_days_before >= 0 and notify_days_before <= 90),
  notification_enabled boolean not null default true,
  last_notified_at timestamp with time zone,

  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Indexes for fast inventory retrieval and future expiry notification queries
create index if not exists idx_grocery_items_user_expiry
  on public.grocery_items (user_id, expiry_date asc);

create index if not exists idx_grocery_items_user_status_created
  on public.grocery_items (user_id, status, created_at desc);

-- Enable Row Level Security (RLS) on grocery_items
alter table public.grocery_items enable row level security;

-- Drop existing policies if re-run (idempotent)
drop policy if exists "Users can view own grocery items" on public.grocery_items;
drop policy if exists "Users can insert own grocery items" on public.grocery_items;
drop policy if exists "Users can update own grocery items" on public.grocery_items;
drop policy if exists "Users can delete own grocery items" on public.grocery_items;

-- 1. SELECT Policy: Users can view only their own grocery items
create policy "Users can view own grocery items"
  on public.grocery_items
  for select
  using (auth.uid() = user_id);

-- 2. INSERT Policy: Users can insert only their own grocery items
create policy "Users can insert own grocery items"
  on public.grocery_items
  for insert
  with check (auth.uid() = user_id);

-- 3. UPDATE Policy: Users can update only their own grocery items
create policy "Users can update own grocery items"
  on public.grocery_items
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. DELETE Policy: Users can delete only their own grocery items
create policy "Users can delete own grocery items"
  on public.grocery_items
  for delete
  using (auth.uid() = user_id);
