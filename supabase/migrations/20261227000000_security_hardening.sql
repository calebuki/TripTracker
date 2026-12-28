-- Security hardening migration for Crumbs (2026-12-27)
-- 1. Remove broad anon/authenticated SELECT policies on public.trips and public.moments
--    so callers cannot enumerate all private_link trips, crumb codes, passcode hashes,
--    or delayed/real-time GPS coordinates via PostgREST. Shared trips are served via
--    server-side Next.js API routes (/api/trips/resolve-code, /api/trips/shared/[slug],
--    /api/trips/watched) which enforce exact slug/code lookup, server-side passcodes,
--    and publish_delay_hours.
-- 2. Prevent users from spoofing their own email column on public.users.
-- 3. Drop anonymous storage.objects SELECT policy on legacy trip-moments bucket
--    (prevents anonymous bucket file listing; direct public URLs remain unaffected)
--    and restrict allowed MIME types / file size on that bucket.
-- 4. Restrict trip_watches writes to valid shared or owned trips.

drop policy if exists "Shared trips can be viewed" on public.trips;
drop policy if exists "Visible shared moments can be viewed" on public.moments;
drop policy if exists "Trip moments are publicly viewable" on storage.objects;

-- Restrict legacy Supabase Storage bucket MIME types (no SVG/HTML) and size (50 MB)
update storage.buckets
set
  file_size_limit = 52428800,
  allowed_mime_types = array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
    'image/heic',
    'image/heif',
    'video/mp4',
    'video/quicktime',
    'video/webm'
  ]
where id = 'trip-moments';

-- Prevent users from modifying public.users.email directly via PostgREST
create or replace function public.prevent_user_email_tampering()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_user <> 'service_role'
     and auth.role() is distinct from 'service_role'
     and new.email is distinct from old.email then
    raise exception 'Email cannot be changed directly.';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_public_users_email_change on public.users;
create trigger prevent_public_users_email_change
before update on public.users
for each row
execute function public.prevent_user_email_tampering();

-- Require watched trips to be either owned by the user or shared via private_link
drop policy if exists "Users can manage their own trip watches" on public.trip_watches;

create policy "Users can read their own trip watches"
on public.trip_watches
for select
using ((select auth.uid()) = user_id);

create policy "Users can delete their own trip watches"
on public.trip_watches
for delete
using ((select auth.uid()) = user_id);

create or replace function public.can_watch_trip(p_trip_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.trips
    where id = p_trip_id
      and (privacy_mode = 'private_link' or owner_id = auth.uid())
  );
$$;

revoke all on function public.can_watch_trip(uuid) from public, anon;
grant execute on function public.can_watch_trip(uuid) to authenticated;

create policy "Users can add valid trip watches"
on public.trip_watches
for insert
with check (
  (select auth.uid()) = user_id
  and public.can_watch_trip(trip_id)
);

create policy "Users can update valid trip watches"
on public.trip_watches
for update
using ((select auth.uid()) = user_id)
with check (
  (select auth.uid()) = user_id
  and public.can_watch_trip(trip_id)
);
