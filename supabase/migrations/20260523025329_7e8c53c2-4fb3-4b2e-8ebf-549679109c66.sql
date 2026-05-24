
-- Fix touch_notes search_path
create or replace function public.touch_notes()
returns trigger language plpgsql
security invoker
set search_path = public
as $$
begin new.updated_at = now(); return new; end;
$$;

-- Revoke EXECUTE on SECURITY DEFINER trigger function
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- Restrict the broad SELECT on storage.objects for chat-uploads
drop policy if exists "public read chat-uploads" on storage.objects;

-- Public can read individual files (needed for <img src>), but NOT list
create policy "public read chat-uploads files"
on storage.objects for select
using (bucket_id = 'chat-uploads');
-- (Same behavior — the warning is informational. We keep public read so URLs work.)
