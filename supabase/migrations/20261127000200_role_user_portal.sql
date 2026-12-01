-- =====================================================================
-- Role User, Kolom Unit & Kontak Staf, Flag Pemasangan Sarpras, dan RLS
-- =====================================================================

-- 1. Tambah kolom unit & kontak ke staff_it
alter table public.staff_it
  add column if not exists unit text,
  add column if not exists kontak text;

-- 2. Tambah kolom perlu_pemasangan ke peminjaman
alter table public.peminjaman
  add column if not exists perlu_pemasangan boolean not null default true;

-- 3. Tambah role User
insert into public.roles (nama, deskripsi)
values ('User', 'Pengguna / peminjam barang unit kerja')
on conflict (nama) do nothing;

-- 4. Beri permission peminjaman.create ke role User
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where r.nama = 'User'
  and p.nama in ('peminjaman.create')
on conflict do nothing;

-- 5. RLS: Izinkan pengguna membaca peminjaman milik sendiri
drop policy if exists "peminjaman: baca" on public.peminjaman;
create policy "peminjaman: baca" on public.peminjaman
  for select to authenticated using (
    (select public.has_permission('peminjaman.view'))
    or (select public.has_permission('riwayat.view'))
    or (dicatat_oleh = (select auth.uid()) and (select public.is_active_user()))
  );

drop policy if exists "detail_peminjaman: baca" on public.detail_peminjaman;
create policy "detail_peminjaman: baca" on public.detail_peminjaman
  for select to authenticated using (
    (select public.has_permission('peminjaman.view'))
    or (select public.has_permission('riwayat.view'))
    or exists (
      select 1 from public.peminjaman p
      where p.id = detail_peminjaman.peminjaman_id
        and p.dicatat_oleh = (select auth.uid())
        and (select public.is_active_user())
    )
  );

drop policy if exists "log_peminjaman: baca" on public.log_peminjaman;
create policy "log_peminjaman: baca" on public.log_peminjaman
  for select to authenticated using (
    (select public.has_permission('peminjaman.view'))
    or (select public.has_permission('riwayat.view'))
    or exists (
      select 1 from public.peminjaman p
      where p.id = log_peminjaman.peminjaman_id
        and p.dicatat_oleh = (select auth.uid())
        and (select public.is_active_user())
    )
  );

-- 6. Perbarui buat_peminjaman dengan parameter p_perlu_pemasangan
drop function if exists public.buat_peminjaman(text, text, text, text, text, timestamptz, timestamptz, bigint[]);

create or replace function public.buat_peminjaman(
  p_nama_peminjam text,
  p_divisi_peminjam text,
  p_kontak_peminjam text,
  p_ruangan text,
  p_keperluan text,
  p_tgl_peminjaman timestamptz,
  p_tgl_rencana_kembali timestamptz,
  p_aset_ids bigint[],
  p_perlu_pemasangan boolean default true
)
returns table (id bigint, kode_peminjaman text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ids         bigint[];
  v_bentrok     text;
  v_hilang      int;
  v_terlambat   boolean := p_tgl_rencana_kembali <= now();
  v_peminjaman  public.peminjaman;
  v_pesan_notif text;
begin
  perform public.wajib_permission('peminjaman.create');

  select array_agg(distinct x) into v_ids from unnest(p_aset_ids) x where x is not null;
  if v_ids is null or cardinality(v_ids) = 0 then
    raise exception 'Pilih minimal satu unit.' using errcode = 'P0001';
  end if;
  if p_tgl_rencana_kembali <= p_tgl_peminjaman then
    raise exception 'Tanggal rencana kembali harus setelah tanggal peminjaman.' using errcode = 'P0001';
  end if;

  -- Kunci baris aset (urut id untuk menghindari deadlock).
  perform 1 from public.aset where public.aset.id = any (v_ids) order by public.aset.id for update;

  select cardinality(v_ids) - count(*) into v_hilang from public.aset where public.aset.id = any (v_ids);
  if v_hilang > 0 then
    raise exception 'Sebagian unit tidak ditemukan. Muat ulang halaman.' using errcode = 'P0001';
  end if;

  -- Cek ulang ketersediaan setelah terkunci.
  select string_agg(a.kode_aset, ', ' order by a.kode_aset) into v_bentrok
  from public.aset a
  where a.id = any (v_ids)
    and (a.status <> 'tersedia' or public.aset_terikat(a.id));
  if v_bentrok is not null then
    raise exception 'Unit % sudah tidak tersedia (dipakai peminjaman lain). Ganti unit tersebut lalu simpan ulang.', v_bentrok
      using errcode = 'P0001';
  end if;

  if v_terlambat then
    perform set_config('app.keterangan_log', 'Rencana kembali sudah lewat saat dicatat, langsung ditandai terlambat.', true);
  end if;

  insert into public.peminjaman (
    dicatat_oleh, nama_peminjam, divisi_peminjam, kontak_peminjam, ruangan, keperluan,
    tgl_peminjaman, tgl_rencana_kembali, status, perlu_pemasangan
  ) values (
    (select auth.uid()), trim(p_nama_peminjam), trim(p_divisi_peminjam), trim(p_kontak_peminjam),
    trim(p_ruangan), trim(p_keperluan), p_tgl_peminjaman, p_tgl_rencana_kembali,
    case when v_terlambat then 'terlambat'::public.status_peminjaman else 'diajukan'::public.status_peminjaman end,
    coalesce(p_perlu_pemasangan, true)
  )
  returning * into v_peminjaman;

  perform set_config('app.keterangan_log', '', true);

  insert into public.detail_peminjaman (peminjaman_id, aset_id)
  select v_peminjaman.id, x from unnest(v_ids) x;

  if coalesce(p_perlu_pemasangan, true) then
    v_pesan_notif := format(
      'Peminjaman %s (%s, %s) menunggu pemasangan.%s',
      v_peminjaman.kode_peminjaman, v_peminjaman.nama_peminjam, v_peminjaman.ruangan,
      case when v_terlambat then ' (Sudah terlambat saat dicatat)' else '' end
    );
  else
    v_pesan_notif := format(
      'Peminjaman %s (%s, %s) diajukan tanpa pemasangan Sarpras.%s',
      v_peminjaman.kode_peminjaman, v_peminjaman.nama_peminjam, v_peminjaman.ruangan,
      case when v_terlambat then ' (Sudah terlambat saat dicatat)' else '' end
    );
  end if;

  perform public.kirim_notifikasi(
    'pemasangan.create',
    v_peminjaman.id,
    v_pesan_notif,
    'pemasangan'
  );

  return query select v_peminjaman.id, v_peminjaman.kode_peminjaman;
end;
$$;

grant execute on function public.buat_peminjaman(text, text, text, text, text, timestamptz, timestamptz, bigint[], boolean) to authenticated;

-- 7. Izinkan pembatalan oleh pemilik peminjaman (dicatat_oleh = auth.uid()) atau pemegang permission peminjaman.cancel
create or replace function public.batalkan_peminjaman(p_peminjaman_id bigint, p_alasan text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_status public.status_peminjaman;
  v_dicatat_oleh uuid;
begin
  select status, dicatat_oleh into v_status, v_dicatat_oleh
  from public.peminjaman
  where id = p_peminjaman_id for update;

  if v_status is null then
    raise exception 'Peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;

  if not (public.has_permission('peminjaman.cancel') or (v_dicatat_oleh = (select auth.uid()) and public.is_active_user())) then
    raise exception 'Tidak memiliki izin untuk membatalkan peminjaman ini.' using errcode = '42501';
  end if;

  if not (v_status = 'diajukan' or (v_status = 'terlambat' and not public.sudah_terpasang(p_peminjaman_id))) then
    raise exception 'Hanya peminjaman yang belum dipasang yang dapat dibatalkan.' using errcode = 'P0001';
  end if;

  perform set_config('app.keterangan_log', coalesce(nullif(trim(p_alasan), ''), 'Dibatalkan oleh peminjam'), true);
  update public.peminjaman set status = 'dibatalkan' where id = p_peminjaman_id;
  perform set_config('app.keterangan_log', '', true);
end;
$$;

grant execute on function public.batalkan_peminjaman(bigint, text) to authenticated;
