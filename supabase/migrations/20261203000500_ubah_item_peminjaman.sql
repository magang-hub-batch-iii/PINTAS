-- =====================================================================
-- Perubahan barang sebelum pemasangan:
-- - Sarpras  : boleh MENUKAR unit dengan unit lain di kategori yang sama
--              (ubah_unit_peminjaman, sebelumnya khusus Administrasi).
-- - Administrasi & User (pencatat/peminjam): mengubah barang per KATEGORI
--              (tambah kategori, ubah jumlah, hapus kategori), tidak memilih unit.
--              Unit dipilihkan sistem (kode terkecil yang tersedia).
-- - Peminjaman wajib punya minimal 1 unit; bila unit tidak cukup, tidak ada
--   yang disimpan.
-- =====================================================================

-- 1. Tukar unit: kini untuk Sarpras (pemasangan.create).
create or replace function public.ubah_unit_peminjaman(p_detail_id bigint, p_aset_baru_id bigint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_detail public.detail_peminjaman;
  v_status public.status_peminjaman;
  v_lama   public.aset;
  v_baru   public.aset;
begin
  perform public.wajib_permission('pemasangan.create');

  select * into v_detail from public.detail_peminjaman where id = p_detail_id;
  if v_detail.id is null then
    raise exception 'Unit peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;

  select status into v_status from public.peminjaman where id = v_detail.peminjaman_id for update;
  if not (v_status in ('diajukan', 'terlambat') and not public.sudah_terpasang(v_detail.peminjaman_id)) then
    raise exception 'Unit hanya dapat diubah sebelum pemasangan disimpan.' using errcode = 'P0001';
  end if;

  perform 1 from public.aset where id in (v_detail.aset_id, p_aset_baru_id) order by id for update;
  select * into v_lama from public.aset where id = v_detail.aset_id;
  select * into v_baru from public.aset where id = p_aset_baru_id;

  if v_baru.id is null then
    raise exception 'Unit pengganti tidak ditemukan.' using errcode = 'P0001';
  end if;
  if v_baru.id = v_lama.id then
    raise exception 'Unit pengganti harus berbeda.' using errcode = 'P0001';
  end if;
  if v_baru.kategori_id <> v_lama.kategori_id then
    raise exception 'Unit pengganti harus dari kategori yang sama.' using errcode = 'P0001';
  end if;
  if v_baru.status <> 'tersedia' or public.aset_terikat(v_baru.id) then
    raise exception 'Unit % sudah tidak tersedia. Pilih unit lain.', v_baru.kode_aset using errcode = 'P0001';
  end if;

  update public.detail_peminjaman set aset_id = v_baru.id, kondisi_keluar = null where id = v_detail.id;

  insert into public.log_peminjaman (peminjaman_id, status_lama, status_baru, staff_id, keterangan)
  values (v_detail.peminjaman_id, v_status, v_status, (select auth.uid()),
          format('Unit %s ditukar dengan %s.', v_lama.kode_aset, v_baru.kode_aset));
end;
$$;

revoke execute on function public.ubah_unit_peminjaman(bigint, bigint) from public, anon;
grant execute on function public.ubah_unit_peminjaman(bigint, bigint) to authenticated;

-- 2. Ubah barang per kategori.
--    p_permintaan = KONDISI AKHIR yang diinginkan: [{"kategori_id": 1, "jumlah": 2}, ...].
--    Kategori yang tidak ada di daftar akan dihapus dari peminjaman.
create or replace function public.ubah_item_peminjaman(p_peminjaman_id bigint, p_permintaan jsonb)
returns table (ditambah text, dihapus text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_p         public.peminjaman;
  v_uid       uuid := (select auth.uid());
  v_total     int;
  v_target_kat bigint[];
  v_target_jml int[];
  v_baris     record;
  v_tersedia  int;
  v_ditambah  text[] := '{}';
  v_dihapus   text[] := '{}';
  v_kode      text[];
  v_nama_staf text;
begin
  select * into v_p from public.peminjaman where id = p_peminjaman_id for update;
  if v_p.id is null then
    raise exception 'Peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;

  if not (
    public.has_permission('peminjaman.update')
    or (
      (v_p.dicatat_oleh = v_uid or v_p.peminjam_id = v_uid)
      and public.has_permission('peminjaman.create')
      and public.is_active_user()
    )
  ) then
    raise exception 'Anda tidak punya izin untuk melakukan aksi ini.' using errcode = '42501';
  end if;

  if not (v_p.status in ('diajukan', 'terlambat') and not public.sudah_terpasang(v_p.id)) then
    raise exception 'Barang hanya dapat diubah sebelum pemasangan disimpan.' using errcode = 'P0001';
  end if;

  if p_permintaan is null or jsonb_typeof(p_permintaan) <> 'array' then
    raise exception 'Daftar barang tidak valid.' using errcode = 'P0001';
  end if;

  -- Kondisi akhir per kategori (jumlah digabung bila kategori muncul dua kali).
  select coalesce(array_agg(kid order by kid), '{}'), coalesce(array_agg(jml order by kid), '{}')
  into v_target_kat, v_target_jml
  from (
    select (e->>'kategori_id')::bigint as kid, sum((e->>'jumlah')::int)::int as jml
    from jsonb_array_elements(p_permintaan) e
    group by 1
  ) x;

  if exists (
    select 1 from unnest(v_target_kat, v_target_jml) t(kid, jml)
    where kid is null or jml is null or jml < 0 or jml > 50
  ) then
    raise exception 'Jumlah per kategori harus 0–50.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from unnest(v_target_kat) t(kid)
    where not exists (select 1 from public.kategori k where k.id = t.kid)
  ) then
    raise exception 'Kategori tidak ditemukan. Muat ulang halaman.' using errcode = 'P0001';
  end if;

  select coalesce(sum(jml), 0) into v_total from unnest(v_target_jml) jml;
  if v_total < 1 then
    raise exception 'Peminjaman harus memiliki minimal 1 unit. Jika tidak jadi meminjam, gunakan Batalkan Peminjaman.'
      using errcode = 'P0001';
  end if;

  -- Bandingkan jumlah sekarang vs target per kategori.
  for v_baris in
    select coalesce(t.kategori_id, s.kategori_id) as kategori_id,
           coalesce(s.jumlah, 0) as sekarang,
           coalesce(t.jumlah, 0) as target,
           k.nama as kategori_nama
    from unnest(v_target_kat, v_target_jml) t(kategori_id, jumlah)
    full join (
      select a.kategori_id, count(*)::int as jumlah
      from public.detail_peminjaman d join public.aset a on a.id = d.aset_id
      where d.peminjaman_id = v_p.id
      group by a.kategori_id
    ) s on s.kategori_id = t.kategori_id
    join public.kategori k on k.id = coalesce(t.kategori_id, s.kategori_id)
    order by 1
  loop
    if v_baris.target < v_baris.sekarang then
      -- Lepas unit dengan kode terbesar lebih dulu.
      with lepas as (
        select d.id, a.kode_aset
        from public.detail_peminjaman d join public.aset a on a.id = d.aset_id
        where d.peminjaman_id = v_p.id and a.kategori_id = v_baris.kategori_id
        order by length(a.kode_aset) desc, a.kode_aset desc
        limit v_baris.sekarang - v_baris.target
      ), hapus as (
        delete from public.detail_peminjaman d using lepas l where d.id = l.id returning l.kode_aset
      )
      select array_agg(kode_aset) into v_kode from hapus;
      v_dihapus := v_dihapus || coalesce(v_kode, '{}');

    elsif v_baris.target > v_baris.sekarang then
      -- Ambil unit tersedia dengan kode terkecil; bila kurang, batalkan semuanya.
      select count(*) into v_tersedia
      from public.aset a
      where a.kategori_id = v_baris.kategori_id and a.status = 'tersedia' and not public.aset_terikat(a.id);

      if v_tersedia < v_baris.target - v_baris.sekarang then
        raise exception 'Hanya tersedia % unit %. Tidak ada perubahan yang disimpan.', v_tersedia, v_baris.kategori_nama
          using errcode = 'P0001';
      end if;

      with ambil as (
        select a.id, a.kode_aset
        from public.aset a
        where a.kategori_id = v_baris.kategori_id and a.status = 'tersedia' and not public.aset_terikat(a.id)
        order by length(a.kode_aset), a.kode_aset
        limit v_baris.target - v_baris.sekarang
        for update of a
      ), tambah as (
        insert into public.detail_peminjaman (peminjaman_id, aset_id)
        select v_p.id, ambil.id from ambil
        returning aset_id
      )
      select array_agg(a.kode_aset order by length(a.kode_aset), a.kode_aset) into v_kode
      from tambah t join public.aset a on a.id = t.aset_id;
      v_ditambah := v_ditambah || coalesce(v_kode, '{}');
    end if;
  end loop;

  if cardinality(v_ditambah) = 0 and cardinality(v_dihapus) = 0 then
    raise exception 'Tidak ada perubahan barang.' using errcode = 'P0001';
  end if;

  -- Timeline (status tidak berubah).
  insert into public.log_peminjaman (peminjaman_id, status_lama, status_baru, staff_id, keterangan)
  values (
    v_p.id, v_p.status, v_p.status, v_uid,
    concat_ws('. ',
      'Daftar barang diubah',
      case when cardinality(v_ditambah) > 0 then 'Ditambah: ' || array_to_string(v_ditambah, ', ') end,
      case when cardinality(v_dihapus) > 0 then 'Dihapus: ' || array_to_string(v_dihapus, ', ') end
    )
  );

  -- Notifikasi in-app ke Sarpras.
  select nama into v_nama_staf from public.staff_it where id = v_uid;
  perform public.kirim_notifikasi(
    'pemasangan.create',
    v_p.id,
    format('Barang peminjaman %s diubah oleh %s.%s%s', v_p.kode_peminjaman, coalesce(v_nama_staf, '-'),
      case when cardinality(v_ditambah) > 0 then ' Ditambah: ' || array_to_string(v_ditambah, ', ') || '.' else '' end,
      case when cardinality(v_dihapus) > 0 then ' Dihapus: ' || array_to_string(v_dihapus, ', ') || '.' else '' end),
    'info'
  );

  return query select array_to_string(v_ditambah, ', '), array_to_string(v_dihapus, ', ');
end;
$$;

revoke execute on function public.ubah_item_peminjaman(bigint, jsonb) from public, anon;
grant execute on function public.ubah_item_peminjaman(bigint, jsonb) to authenticated;
