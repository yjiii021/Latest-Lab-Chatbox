
-- PROFILES
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default 'Lab Member',
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles readable by authenticated" on public.profiles for select to authenticated using (true);
create policy "users update own profile" on public.profiles for update to authenticated using (auth.uid() = id);
create policy "users insert own profile" on public.profiles for insert to authenticated with check (auth.uid() = id);

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, nickname)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nickname', 'Lab-' || substr(new.id::text, 1, 4))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- GROUPS
create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  emoji text not null default '🧪',
  description text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.groups enable row level security;
create policy "groups readable by authenticated" on public.groups for select to authenticated using (true);
create policy "any authed user creates group" on public.groups for insert to authenticated with check (auth.uid() = created_by);
create policy "creator deletes group" on public.groups for delete to authenticated using (auth.uid() = created_by);
create policy "creator updates group" on public.groups for update to authenticated using (auth.uid() = created_by);

-- GROUP MEMBERS
create table public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  unique (group_id, user_id)
);
alter table public.group_members enable row level security;
create policy "members readable by authenticated" on public.group_members for select to authenticated using (true);
create policy "self join" on public.group_members for insert to authenticated with check (auth.uid() = user_id);
create policy "self leave" on public.group_members for delete to authenticated using (auth.uid() = user_id);

-- MESSAGES
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  content text,
  reply_to uuid references public.messages(id) on delete set null,
  attachment_url text,
  attachment_type text check (attachment_type in ('image','file','voice')),
  created_at timestamptz not null default now()
);
alter table public.messages enable row level security;
create policy "messages readable by authenticated" on public.messages for select to authenticated using (true);
create policy "authed user posts message" on public.messages for insert to authenticated with check (auth.uid() = user_id);
create policy "author deletes message" on public.messages for delete to authenticated using (auth.uid() = user_id);

create index messages_group_created_idx on public.messages (group_id, created_at desc);

-- REACTIONS
create table public.reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  unique (message_id, user_id, emoji)
);
alter table public.reactions enable row level security;
create policy "reactions readable" on public.reactions for select to authenticated using (true);
create policy "self react" on public.reactions for insert to authenticated with check (auth.uid() = user_id);
create policy "self unreact" on public.reactions for delete to authenticated using (auth.uid() = user_id);

-- NOTES
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Untitled',
  body text not null default '',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.notes enable row level security;
create policy "own notes select" on public.notes for select to authenticated using (auth.uid() = user_id);
create policy "own notes insert" on public.notes for insert to authenticated with check (auth.uid() = user_id);
create policy "own notes update" on public.notes for update to authenticated using (auth.uid() = user_id);
create policy "own notes delete" on public.notes for delete to authenticated using (auth.uid() = user_id);

create or replace function public.touch_notes()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger notes_touch before update on public.notes
  for each row execute function public.touch_notes();

-- STORAGE BUCKET
insert into storage.buckets (id, name, public) values ('chat-uploads', 'chat-uploads', true);

create policy "public read chat-uploads"
on storage.objects for select
using (bucket_id = 'chat-uploads');

create policy "authed upload chat-uploads"
on storage.objects for insert to authenticated
with check (bucket_id = 'chat-uploads');
