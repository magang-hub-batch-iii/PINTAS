-- =====================================================================
-- Pembatalan peminjaman:
-- - Sarpras boleh membatalkan (mis. tidak ada unit pengganti / unit rusak saat dicek).
-- - Alasan pembatalan WAJIB untuk semua yang membatalkan; disimpan di kolom
--   alasan_pembatalan dan dicatat di timeline.
-- - Peminjam (peminjam_id) juga boleh membatalkan peminjaman atas namanya.
-- - Peminjam dan pencatat diberi notifikasi (kecuali yang membatalkan sendiri).
-- Aturan status tetap: hanya sebelum pemasangan.
-- =====================================================================

-- 1. Sarpras mendapat permission peminjaman.cancel
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where r.nama = 'Sarana dan Prasarana'
  and p.nama = 'peminjaman.cancel'
on conflict do nothing;

-- 2. Kolom alasan pembatalan
alter table public.peminjaman
  add column if not exists alasan_pembatalan text
    check (alasan_pembatalan is null or length(alasan_pembatalan) <= 500);

-- 3. batalkan_peminjaman: alasan wajib (parameter tidak lagi punya default)
drop function if exists public.batalkan_peminjaman(bigint, text);

create or replace function public.batalkan_peminjaman(p_peminjaman_id bigint, p_alasan text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_p      public.peminjaman;
  v_uid    uuid := (select auth.uid());
  v_alasan text := nullif(trim(coalesce(p_alasan, '')), '');
  v_nama   text;
  v_pesan  text;
begin
  select * into v_p from public.peminjaman where id = p_peminjaman_id for update;

  if v_p.id is null then
    raise exception 'Peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;

  if not (
    public.has_permission('peminjaman.cancel')
    or ((v_p.dicatat_oleh = v_uid or v_p.peminjam_id = v_uid) and public.is_active_user())
  ) then
    raise exception 'Anda tidak punya izin untuk membatalkan peminjaman ini.' using errcode = '42501';
  end if;

  if v_alasan is null then
    raise exception 'Alasan pembatalan wajib diisi.' using errcode = 'P0001';
  end if;
  if length(v_alasan) > 500 then
    raise exception 'Alasan pembatalan maksimal 500 karakter.' using errcode = 'P0001';
  end if;

  if not (v_p.status in ('diajukan', 'terlambat') and not public.sudah_terpasang(p_peminjaman_id)) then
    raise exception 'Hanya peminjaman yang belum dipasang yang dapat dibatalkan.' using errcode = 'P0001';
  end if;

  perform set_config('app.keterangan_log', 'Alasan: ' || v_alasan, true);
  update public.peminjaman
  set status = 'dibatalkan', alasan_pembatalan = v_alasan
  where id = p_peminjaman_id;
  perform set_config('app.keterangan_log', '', true);

  select nama into v_nama from public.staff_it where id = v_uid;
  v_pesan := format('Peminjaman %s dibatalkan oleh %s. Alasan: %s', v_p.kode_peminjaman, coalesce(v_nama, '-'), v_alasan);

  -- Notifikasi ke peminjam dan pencatat (kecuali yang membatalkan sendiri).
  insert into public.notifikasi (user_id, peminjaman_id, pesan, jenis)
  select distinct u, v_p.id, v_pesan, 'batal'
  from unnest(array[v_p.peminjam_id, v_p.dicatat_oleh]) u
  where u is not null and u <> v_uid;
end;
$$;

revoke execute on function public.batalkan_peminjaman(bigint, text) from public, anon;
grant execute on function public.batalkan_peminjaman(bigint, text) to authenticated;
