-- =====================================================================
-- Telegram Chat ID hanya untuk akun Administrasi dan Sarana dan Prasarana.
-- Akun role lain (mis. User) tidak boleh menyimpan Chat ID.
-- Daftar role sama dengan ROLE_TELEGRAM di lib/permissions.ts.
-- =====================================================================

-- 1. Bersihkan data lama: akun di luar dua role tersebut.
update public.staff_it s
set telegram_chat_id = null
where s.telegram_chat_id is not null
  and not exists (
    select 1 from public.roles r
    where r.id = s.role_id and r.nama in ('Administrasi', 'Sarana dan Prasarana')
  );

-- 2. Pengaman di database: Chat ID otomatis dikosongkan bila role bukan
--    Administrasi/Sarpras (termasuk saat role akun diganti menjadi User).
create or replace function public.guard_telegram_chat_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.telegram_chat_id is not null and not exists (
    select 1 from public.roles r
    where r.id = new.role_id and r.nama in ('Administrasi', 'Sarana dan Prasarana')
  ) then
    new.telegram_chat_id := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.guard_telegram_chat_id() from public, anon, authenticated;

drop trigger if exists staff_it_guard_telegram on public.staff_it;
create trigger staff_it_guard_telegram
  before insert or update of telegram_chat_id, role_id on public.staff_it
  for each row execute function public.guard_telegram_chat_id();
