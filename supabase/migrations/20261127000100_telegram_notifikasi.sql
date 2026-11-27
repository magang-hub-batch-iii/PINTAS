-- =====================================================================
-- Telegram Notification: kolom chat_id di staff_it dan fungsi helper
-- =====================================================================

-- Tambah kolom telegram_chat_id ke tabel staff_it.
-- Nullable: staf yang belum mengatur Telegram tidak mendapat notifikasi Telegram,
-- tetapi notifikasi in-app tetap berjalan seperti biasa.
alter table public.staff_it
  add column if not exists telegram_chat_id text
    check (telegram_chat_id is null or (length(trim(telegram_chat_id)) > 0 and length(telegram_chat_id) <= 50));

-- Fungsi helper: ambil semua telegram_chat_id staf aktif yang punya permission tertentu.
-- Dipakai oleh server action Next.js untuk mengetahui siapa yang perlu dikirimi notif.
create or replace function public.telegram_chat_ids_by_permission(p_permission text)
returns table (chat_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct s.telegram_chat_id
  from public.staff_it s
  join public.role_permissions rp on rp.role_id = s.role_id
  join public.permissions p on p.id = rp.permission_id
  where s.status = 'aktif'
    and p.nama = p_permission
    and s.telegram_chat_id is not null
    and length(trim(s.telegram_chat_id)) > 0;
$$;

-- Hanya service_role dan server action yang boleh memanggil fungsi ini.
revoke execute on function public.telegram_chat_ids_by_permission(text) from public, anon, authenticated;
grant execute on function public.telegram_chat_ids_by_permission(text) to service_role;
