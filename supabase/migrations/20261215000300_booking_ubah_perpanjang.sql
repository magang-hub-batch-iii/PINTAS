-- =====================================================================
-- Booking berbasis tanggal (tahap 3: ubah, tukar unit, dan perpanjangan)
--
-- Semua fungsi yang mengubah unit atau tanggal sebuah peminjaman kini
-- memeriksa bentrok berdasarkan RENTANG TANGGAL (aset_terikat dengan
-- p_mulai/p_selesai dari tahap 1), bukan "ada peminjaman aktif apa pun".
-- Tanda tangan fungsi tidak berubah, jadi hak akses tetap.
--
--   ubah_unit_peminjaman   : unit pengganti boleh sedang dipinjam booking
--                            lain asalkan rentangnya tidak bertabrakan.
--   ganti_unit_pemasangan  : unit pengganti harus tersedia SEKARANG (akan
--                            dipasang), dan bebas pada rentang peminjaman.
--   ubah_item_peminjaman   : unit yang ditambahkan dipilih berdasarkan
--                            rentang peminjaman.
--   ubah_peminjaman        : mengubah tanggal / mengaktifkan kembali ditolak
--                            bila bentrok dengan peminjaman lain.
--   perpanjang_peminjaman  : ditolak bila menabrak booking berikutnya pada
--                            unit yang sama (menyebut kode booking-nya).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tukar unit (Sarpras, sebelum pemasangan)
-- ---------------------------------------------------------------------
create or replace function public.ubah_unit_peminjaman(p_detail_id bigint, p_aset_baru_id bigint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_detail  public.detail_peminjaman;
  v_status  public.status_peminjaman;
  v_mulai   timestamptz;
  v_selesai timestamptz;
  v_lama    public.aset;
  v_baru    public.aset;
begin
  perform public.wajib_permission('pemasangan.create');

  select * into v_detail from public.detail_peminjaman where id = p_detail_id;
  if v_detail.id is null then
    raise exception 'Unit peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;

  select status, tgl_peminjaman, tgl_rencana_kembali into v_status, v_mulai, v_selesai
  from public.peminjaman where id = v_detail.peminjaman_id for update;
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
  if v_baru.status in ('dalam_perbaikan', 'hilang')
     or public.aset_terikat(v_baru.id, null, v_mulai, v_selesai) then
    raise exception 'Unit % sudah tidak tersedia. Pilih unit lain.', v_baru.kode_aset using errcode = 'P0001';
  end if;

  update public.detail_peminjaman set aset_id = v_baru.id, kondisi_keluar = null where id = v_detail.id;

  insert into public.log_peminjaman (peminjaman_id, status_lama, status_baru, staff_id, keterangan)
  values (v_detail.peminjaman_id, v_status, v_status, (select auth.uid()),
          format('Unit %s ditukar dengan %s.', v_lama.kode_aset, v_baru.kode_aset));
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Ganti unit saat pemasangan (unit lama bermasalah → ditandai dalam_perbaikan)
-- ---------------------------------------------------------------------
create or replace function public.ganti_unit_pemasangan(p_detail_id bigint, p_aset_baru_id bigint, p_alasan text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_detail   public.detail_peminjaman;
  v_status   public.status_peminjaman;
  v_mulai    timestamptz;
  v_selesai  timestamptz;
  v_lama     public.aset;
  v_baru     public.aset;
begin
  perform public.wajib_permission('pemasangan.create');

  if p_alasan is null or length(trim(p_alasan)) = 0 then
    raise exception 'Alasan penggantian wajib diisi.' using errcode = 'P0001';
  end if;

  select * into v_detail from public.detail_peminjaman where id = p_detail_id;
  if v_detail.id is null then
    raise exception 'Unit peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;

  select status, tgl_peminjaman, tgl_rencana_kembali into v_status, v_mulai, v_selesai
  from public.peminjaman where id = v_detail.peminjaman_id for update;
  if not (v_status in ('diajukan', 'terlambat') and not public.sudah_terpasang(v_detail.peminjaman_id)) then
    raise exception 'Unit hanya dapat diganti sebelum pemasangan disimpan.' using errcode = 'P0001';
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
  -- Akan dipasang sekarang: harus berstatus tersedia, dan bebas pada rentang peminjaman ini.
  if v_baru.status <> 'tersedia' or public.aset_terikat(v_baru.id, null, v_mulai, v_selesai) then
    raise exception 'Unit % sudah tidak tersedia. Pilih unit lain.', v_baru.kode_aset using errcode = 'P0001';
  end if;

  update public.detail_peminjaman set aset_id = v_baru.id, kondisi_keluar = null where id = v_detail.id;
  update public.aset set status = 'dalam_perbaikan' where id = v_lama.id and status = 'tersedia';

  insert into public.penggantian_unit (detail_peminjaman_id, aset_lama_id, aset_baru_id, alasan, staff_id)
  values (v_detail.id, v_lama.id, v_baru.id, trim(p_alasan), (select auth.uid()));
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Ubah barang per kategori (unit tambahan dipilih menurut rentang peminjaman)
-- ---------------------------------------------------------------------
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
      -- Ambil unit yang bebas pada rentang peminjaman ini (kode terkecil); bila kurang, batalkan semuanya.
      select count(*) into v_tersedia
      from public.aset a
      where a.kategori_id = v_baris.kategori_id
        and a.status not in ('dalam_perbaikan', 'hilang')
        and not public.aset_terikat(a.id, null, v_p.tgl_peminjaman, v_p.tgl_rencana_kembali);

      if v_tersedia < v_baris.target - v_baris.sekarang then
        raise exception 'Hanya tersedia % unit %. Tidak ada perubahan yang disimpan.', v_tersedia, v_baris.kategori_nama
          using errcode = 'P0001';
      end if;

      with ambil as (
        select a.id, a.kode_aset
        from public.aset a
        where a.kategori_id = v_baris.kategori_id
          and a.status not in ('dalam_perbaikan', 'hilang')
          and not public.aset_terikat(a.id, null, v_p.tgl_peminjaman, v_p.tgl_rencana_kembali)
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

-- ---------------------------------------------------------------------
-- 4. Koreksi manual (Administrasi): tanggal / aktivasi ulang tidak boleh bentrok
-- ---------------------------------------------------------------------
create or replace function public.ubah_peminjaman(
  p_peminjaman_id bigint,
  p_nama_peminjam text,
  p_divisi_peminjam text,
  p_kontak_peminjam text,
  p_ruangan text,
  p_keperluan text,
  p_tgl_peminjaman timestamptz,
  p_tgl_rencana_kembali timestamptz,
  p_status public.status_peminjaman,
  p_keterangan text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_p            public.peminjaman;
  v_terpasang    boolean;
  v_dikembalikan boolean;
  v_diperpanjang boolean;
  v_aktif_lama   boolean;
  v_aktif_baru   boolean;
  v_bentrok      text;
  v_berubah      text[] := '{}';
  v_ket          text := nullif(trim(coalesce(p_keterangan, '')), '');
begin
  perform public.wajib_permission('peminjaman.update');

  select * into v_p from public.peminjaman where id = p_peminjaman_id for update;
  if v_p.id is null then
    raise exception 'Peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;
  if p_status is null then
    raise exception 'Status wajib dipilih.' using errcode = 'P0001';
  end if;
  if p_tgl_rencana_kembali <= p_tgl_peminjaman then
    raise exception 'Tanggal rencana kembali harus setelah tanggal keluar.' using errcode = 'P0001';
  end if;

  v_terpasang    := public.sudah_terpasang(v_p.id);
  v_dikembalikan := exists (select 1 from public.pengembalian where peminjaman_id = v_p.id);
  v_diperpanjang := exists (select 1 from public.peminjaman where perpanjangan_dari = v_p.id);

  if p_status <> v_p.status then
    if v_dikembalikan then
      raise exception 'Status tidak dapat diubah karena pengembalian sudah dicatat.' using errcode = 'P0001';
    end if;
    if v_diperpanjang then
      raise exception 'Status tidak dapat diubah karena peminjaman ini sudah diperpanjang.' using errcode = 'P0001';
    end if;
    if v_terpasang and p_status not in ('dipinjam', 'terlambat', 'selesai') then
      raise exception 'Unit sudah dipasang: status hanya bisa Dipinjam, Terlambat, atau Selesai.' using errcode = 'P0001';
    end if;
    if not v_terpasang and p_status not in ('diajukan', 'terlambat', 'dibatalkan') then
      raise exception 'Unit belum dipasang: status hanya bisa Diajukan, Terlambat, atau Dibatalkan.' using errcode = 'P0001';
    end if;
  end if;

  if p_status = 'terlambat' and p_tgl_rencana_kembali > now() then
    raise exception 'Status Terlambat hanya untuk rencana kembali yang sudah lewat.' using errcode = 'P0001';
  end if;
  if p_status in ('diajukan', 'dipinjam') and p_tgl_rencana_kembali <= now() then
    raise exception 'Rencana kembali sudah lewat, pilih status Terlambat.' using errcode = 'P0001';
  end if;

  v_aktif_lama := v_p.status in ('diajukan', 'dipinjam', 'terlambat');
  v_aktif_baru := p_status in ('diajukan', 'dipinjam', 'terlambat');

  perform 1 from public.aset a
  where a.id in (select aset_id from public.detail_peminjaman where peminjaman_id = v_p.id)
  order by a.id for update;

  -- Diaktifkan kembali, atau tanggal aktif berubah: unit tidak boleh bentrok dengan peminjaman lain
  -- pada rentang baru. Aktivasi ulang peminjaman yang sudah dipasang tetap mensyaratkan unit
  -- berstatus tersedia (status akan diset 'dipinjam'); yang belum dipasang cukup tidak rusak/hilang.
  if v_aktif_baru
     and (
       not v_aktif_lama
       or p_tgl_peminjaman is distinct from v_p.tgl_peminjaman
       or p_tgl_rencana_kembali is distinct from v_p.tgl_rencana_kembali
     ) then
    select string_agg(a.kode_aset, ', ' order by a.kode_aset) into v_bentrok
    from public.detail_peminjaman d
    join public.aset a on a.id = d.aset_id
    where d.peminjaman_id = v_p.id
      and (
        (
          not v_aktif_lama
          and case when v_terpasang then a.status <> 'tersedia'
                   else a.status in ('dalam_perbaikan', 'hilang') end
        )
        or public.aset_terikat(a.id, v_p.id, p_tgl_peminjaman, p_tgl_rencana_kembali)
      );
    if v_bentrok is not null then
      if not v_aktif_lama then
        raise exception 'Unit % sudah tidak tersedia, peminjaman tidak dapat diaktifkan kembali.', v_bentrok
          using errcode = 'P0001';
      else
        raise exception 'Unit % bentrok dengan peminjaman lain pada tanggal tersebut. Tanggal tidak diubah.', v_bentrok
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  if trim(p_nama_peminjam)   is distinct from v_p.nama_peminjam   then v_berubah := array_append(v_berubah, 'nama'); end if;
  if trim(p_divisi_peminjam) is distinct from v_p.divisi_peminjam then v_berubah := array_append(v_berubah, 'divisi'); end if;
  if trim(p_kontak_peminjam) is distinct from v_p.kontak_peminjam then v_berubah := array_append(v_berubah, 'kontak'); end if;
  if trim(p_ruangan)         is distinct from v_p.ruangan         then v_berubah := array_append(v_berubah, 'ruangan'); end if;
  if trim(p_keperluan)       is distinct from v_p.keperluan       then v_berubah := array_append(v_berubah, 'keperluan'); end if;
  if p_tgl_peminjaman        is distinct from v_p.tgl_peminjaman  then v_berubah := array_append(v_berubah, 'tanggal keluar'); end if;
  if p_tgl_rencana_kembali   is distinct from v_p.tgl_rencana_kembali then v_berubah := array_append(v_berubah, 'rencana kembali'); end if;

  if cardinality(v_berubah) = 0 and p_status = v_p.status then
    return; -- tidak ada perubahan
  end if;

  update public.peminjaman
     set nama_peminjam = trim(p_nama_peminjam),
         divisi_peminjam = trim(p_divisi_peminjam),
         kontak_peminjam = trim(p_kontak_peminjam),
         ruangan = trim(p_ruangan),
         keperluan = trim(p_keperluan),
         tgl_peminjaman = p_tgl_peminjaman,
         tgl_rencana_kembali = p_tgl_rencana_kembali
   where id = v_p.id;

  -- Catatan perubahan data di timeline (status lama = status baru).
  if cardinality(v_berubah) > 0 then
    insert into public.log_peminjaman (peminjaman_id, status_lama, status_baru, staff_id, keterangan)
    values (v_p.id, v_p.status, v_p.status, (select auth.uid()),
            'Data diperbaiki: ' || array_to_string(v_berubah, ', ') || '.' || coalesce(' ' || v_ket, ''));
  end if;

  if p_status <> v_p.status then
    perform set_config('app.ubah_manual', 'on', true);
    perform set_config('app.alur_peminjaman', 'on', true);
    perform set_config('app.keterangan_log', 'Status diubah manual.' || coalesce(' ' || v_ket, ''), true);

    update public.peminjaman set status = p_status where id = v_p.id;

    if v_terpasang then
      if v_aktif_lama and not v_aktif_baru then
        -- Ditutup manual tanpa pengembalian: unit yang masih dipinjam kembali tersedia.
        update public.aset a set status = 'tersedia'
          from public.detail_peminjaman d
         where d.peminjaman_id = v_p.id and a.id = d.aset_id and a.status = 'dipinjam';
      elsif v_aktif_baru and not v_aktif_lama then
        update public.aset a set status = 'dipinjam'
          from public.detail_peminjaman d
         where d.peminjaman_id = v_p.id and a.id = d.aset_id;
      end if;
    end if;

    perform set_config('app.keterangan_log', '', true);
    perform set_config('app.alur_peminjaman', '', true);
    perform set_config('app.ubah_manual', '', true);

    if p_status = 'terlambat' then
      perform public.kirim_notifikasi(
        'peminjaman.view',
        v_p.id,
        format('Peminjaman %s (%s, %s) terlambat. Rencana kembali %s WITA.',
               v_p.kode_peminjaman, trim(p_nama_peminjam), trim(p_ruangan),
               to_char(p_tgl_rencana_kembali at time zone 'Asia/Makassar', 'DD/MM/YYYY HH24:MI')),
        'terlambat'
      );
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Perpanjangan: tidak boleh menabrak booking berikutnya pada unit yang sama
-- ---------------------------------------------------------------------
create or replace function public.perpanjang_peminjaman(
  p_peminjaman_id bigint,
  p_tgl_rencana_kembali timestamptz,
  p_alasan text
)
returns table (id bigint, kode_peminjaman text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_lama     public.peminjaman;
  v_baru     public.peminjaman;
  v_now      timestamptz := now();
  v_bentrok  text;
begin
  perform public.wajib_permission('peminjaman.extend');

  if p_alasan is null or length(trim(p_alasan)) = 0 then
    raise exception 'Alasan perpanjangan wajib diisi.' using errcode = 'P0001';
  end if;

  select * into v_lama from public.peminjaman where public.peminjaman.id = p_peminjaman_id for update;
  if v_lama.id is null then
    raise exception 'Peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;
  if v_lama.status not in ('dipinjam', 'terlambat') then
    raise exception 'Perpanjangan hanya untuk peminjaman berstatus dipinjam atau terlambat.' using errcode = 'P0001';
  end if;
  if not public.sudah_terpasang(v_lama.id) then
    raise exception 'Unit belum dipasang. Catat pemasangan terlebih dahulu.' using errcode = 'P0001';
  end if;
  if p_tgl_rencana_kembali is null or p_tgl_rencana_kembali <= v_now then
    raise exception 'Tanggal rencana kembali baru harus setelah waktu sekarang.' using errcode = 'P0001';
  end if;

  -- Kunci unit (urut id, sama seperti buat_peminjaman) lalu cek booking berikutnya pada unit yang sama.
  perform 1 from public.aset a
  where a.id in (select aset_id from public.detail_peminjaman where peminjaman_id = v_lama.id)
  order by a.id for update;

  select string_agg(distinct a.kode_aset || ' (' || p.kode_peminjaman || ')', ', ') into v_bentrok
  from public.detail_peminjaman d
  join public.aset a on a.id = d.aset_id
  join public.detail_peminjaman d2 on d2.aset_id = d.aset_id and d2.peminjaman_id <> v_lama.id
  join public.peminjaman p on p.id = d2.peminjaman_id
  where d.peminjaman_id = v_lama.id
    and p.status in ('diajukan', 'dipinjam', 'terlambat')
    and p.tgl_peminjaman < p_tgl_rencana_kembali
    and (p.status = 'terlambat' or p.tgl_rencana_kembali > v_now);
  if v_bentrok is not null then
    raise exception 'Perpanjangan bentrok dengan peminjaman berikutnya: %. Pilih tanggal kembali yang lebih awal.', v_bentrok
      using errcode = 'P0001';
  end if;

  perform set_config('app.keterangan_log',
    format('Perpanjangan dari %s. Alasan: %s', v_lama.kode_peminjaman, trim(p_alasan)), true);

  insert into public.peminjaman (
    dicatat_oleh, perpanjangan_dari, nama_peminjam, divisi_peminjam, kontak_peminjam, ruangan,
    keperluan, tgl_peminjaman, tgl_rencana_kembali, status
  ) values (
    (select auth.uid()), v_lama.id, v_lama.nama_peminjam, v_lama.divisi_peminjam, v_lama.kontak_peminjam,
    v_lama.ruangan, v_lama.keperluan || E'\n— Perpanjangan: ' || trim(p_alasan),
    v_now, p_tgl_rencana_kembali, 'dipinjam'
  )
  returning * into v_baru;

  insert into public.detail_peminjaman (peminjaman_id, aset_id, kondisi_keluar)
  select v_baru.id, d.aset_id, d.kondisi_keluar
  from public.detail_peminjaman d
  where d.peminjaman_id = v_lama.id;

  perform set_config('app.keterangan_log',
    format('Ditutup karena diperpanjang menjadi %s (tanpa pengembalian).', v_baru.kode_peminjaman), true);
  update public.peminjaman set status = 'selesai' where public.peminjaman.id = v_lama.id;
  perform set_config('app.keterangan_log', '', true);

  return query select v_baru.id, v_baru.kode_peminjaman;
end;
$$;
