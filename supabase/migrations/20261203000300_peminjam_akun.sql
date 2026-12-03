-- =====================================================================
-- Peminjam ditautkan ke akun User (peminjam_id).
-- - Role User: peminjam = dirinya sendiri (aturan 20261203000100 tetap).
-- - Administrasi memilih peminjam dari daftar akun User; nama/kontak/unit
--   diambil dari akun tersebut, bukan dari isian form.
-- - Peminjam bisa melihat peminjaman yang dicatatkan admin untuknya.
-- =====================================================================

-- 1. Kolom peminjam_id
alter table public.peminjaman
  add column if not exists peminjam_id uuid references public.staff_it (id) on delete set null;
create index if not exists peminjaman_peminjam_id_idx on public.peminjaman (peminjam_id);

-- Backfill: peminjaman yang dibuat sendiri oleh akun User.
update public.peminjaman p
set peminjam_id = p.dicatat_oleh
where p.peminjam_id is null
  and exists (
    select 1 from public.staff_it s join public.roles r on r.id = s.role_id
    where s.id = p.dicatat_oleh and r.nama = 'User'
  );

-- 2. Perpanjangan mewarisi peminjam_id dari peminjaman lama.
create or replace function public.warisi_peminjam_perpanjangan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.perpanjangan_dari is not null and new.peminjam_id is null then
    select p.peminjam_id into new.peminjam_id from public.peminjaman p where p.id = new.perpanjangan_dari;
  end if;
  return new;
end;
$$;

revoke execute on function public.warisi_peminjam_perpanjangan() from public, anon, authenticated;

drop trigger if exists peminjaman_warisi_peminjam on public.peminjaman;
create trigger peminjaman_warisi_peminjam
  before insert on public.peminjaman
  for each row execute function public.warisi_peminjam_perpanjangan();

-- 3. RLS: pencatat ATAU peminjam boleh membaca.
drop policy if exists "peminjaman: baca" on public.peminjaman;
create policy "peminjaman: baca" on public.peminjaman
  for select to authenticated using (
    (select public.has_permission('peminjaman.view'))
    or (select public.has_permission('riwayat.view'))
    or (
      (dicatat_oleh = (select auth.uid()) or peminjam_id = (select auth.uid()))
      and (select public.is_active_user())
    )
  );

drop policy if exists "detail_peminjaman: baca" on public.detail_peminjaman;
create policy "detail_peminjaman: baca" on public.detail_peminjaman
  for select to authenticated using (
    (select public.has_permission('peminjaman.view'))
    or (select public.has_permission('riwayat.view'))
    or exists (
      select 1 from public.peminjaman p
      where p.id = detail_peminjaman.peminjaman_id
        and (p.dicatat_oleh = (select auth.uid()) or p.peminjam_id = (select auth.uid()))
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
        and (p.dicatat_oleh = (select auth.uid()) or p.peminjam_id = (select auth.uid()))
        and (select public.is_active_user())
    )
  );

-- 4. buat_peminjaman dengan p_peminjam_id (parameter lama tetap ada).
drop function if exists public.buat_peminjaman(text, text, text, text, text, timestamptz, timestamptz, bigint[], boolean);

create or replace function public.buat_peminjaman(
  p_nama_peminjam text,
  p_divisi_peminjam text,
  p_kontak_peminjam text,
  p_ruangan text,
  p_keperluan text,
  p_tgl_peminjaman timestamptz,
  p_tgl_rencana_kembali timestamptz,
  p_aset_ids bigint[],
  p_perlu_pemasangan boolean default true,
  p_peminjam_id uuid default null
)
returns table (id bigint, kode_peminjaman text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ids          bigint[];
  v_bentrok      text;
  v_hilang       int;
  v_terlambat    boolean := p_tgl_rencana_kembali <= now();
  v_peminjaman   public.peminjaman;
  v_pesan_notif  text;
  v_uid          uuid := (select auth.uid());
  v_role_pemanggil text;
  v_peminjam_id  uuid := p_peminjam_id;
  v_nama         text := p_nama_peminjam;
  v_kontak       text := p_kontak_peminjam;
  v_divisi       text := p_divisi_peminjam;
  v_akun_role    text;
  v_akun_status  public.status_akun;
  v_akun_nama    text;
  v_akun_kontak  text;
  v_akun_unit    text;
begin
  perform public.wajib_permission('peminjaman.create');

  -- Role User selalu meminjam atas nama dirinya sendiri.
  select r.nama into v_role_pemanggil
  from public.staff_it s join public.roles r on r.id = s.role_id
  where s.id = v_uid;
  if v_role_pemanggil = 'User' then
    v_peminjam_id := v_uid;
  end if;

  -- Peminjam diketahui: data diambil dari akunnya.
  if v_peminjam_id is not null then
    select r.nama, s.status, s.nama, s.kontak, s.unit
    into v_akun_role, v_akun_status, v_akun_nama, v_akun_kontak, v_akun_unit
    from public.staff_it s join public.roles r on r.id = s.role_id
    where s.id = v_peminjam_id;

    if v_akun_role is distinct from 'User' or v_akun_status is distinct from 'aktif' then
      raise exception 'Peminjam harus akun User yang aktif.' using errcode = 'P0001';
    end if;
    if coalesce(trim(v_akun_nama), '') = ''
      or coalesce(trim(v_akun_kontak), '') = ''
      or coalesce(trim(v_akun_unit), '') = '' then
      raise exception 'Data akun peminjam belum lengkap (nama, kontak, atau unit). Lengkapi di Kelola Akun.'
        using errcode = 'P0001';
    end if;
    v_nama := v_akun_nama;
    v_kontak := v_akun_kontak;
    v_divisi := v_akun_unit;
  end if;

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
    dicatat_oleh, peminjam_id, nama_peminjam, divisi_peminjam, kontak_peminjam, ruangan, keperluan,
    tgl_peminjaman, tgl_rencana_kembali, status, perlu_pemasangan
  ) values (
    v_uid, v_peminjam_id, trim(v_nama), trim(v_divisi), trim(v_kontak),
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

  perform public.kirim_notifikasi('pemasangan.create', v_peminjaman.id, v_pesan_notif, 'pemasangan');

  -- Admin mencatat untuk seorang User: beri tahu peminjamnya.
  if v_peminjam_id is not null and v_peminjam_id <> v_uid then
    insert into public.notifikasi (user_id, peminjaman_id, pesan, jenis)
    values (
      v_peminjam_id, v_peminjaman.id,
      format('Peminjaman %s (%s) dicatat atas nama Anda.', v_peminjaman.kode_peminjaman, v_peminjaman.ruangan),
      'info'
    );
  end if;

  return query select v_peminjaman.id, v_peminjaman.kode_peminjaman;
end;
$$;

revoke execute on function public.buat_peminjaman(text, text, text, text, text, timestamptz, timestamptz, bigint[], boolean, uuid) from public, anon;
grant execute on function public.buat_peminjaman(text, text, text, text, text, timestamptz, timestamptz, bigint[], boolean, uuid) to authenticated;

-- 5. Daftar akun User aktif untuk dipilih sebagai peminjam.
create or replace function public.daftar_peminjam()
returns table (id uuid, nama text, kontak text, unit text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.wajib_permission('peminjaman.create');
  return query
    select s.id, s.nama, s.kontak, s.unit
    from public.staff_it s
    join public.roles r on r.id = s.role_id
    where r.nama = 'User' and s.status = 'aktif'
    order by s.nama;
end;
$$;

revoke execute on function public.daftar_peminjam() from public, anon;
grant execute on function public.daftar_peminjam() to authenticated;
