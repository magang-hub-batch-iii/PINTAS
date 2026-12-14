-- =====================================================================
-- Booking berbasis tanggal (tahap 1: dasar, kompatibel ke belakang)
--
-- Unit boleh dipesan beberapa peminjaman selama rentang tanggalnya tidak
-- bertabrakan. Semua parameter tanggal bersifat OPSIONAL: bila tidak
-- diisi, perilaku lama dipertahankan (unit terkunci selama ada peminjaman
-- aktif dan harus berstatus 'tersedia'). Aplikasi yang sudah berjalan
-- tidak terpengaruh sampai tahap form mengirim tanggal.
--
-- Aturan bentrok (peminjaman diajukan / dipinjam / terlambat):
--   tgl_peminjaman < selesai_baru  DAN  tgl_rencana_kembali > mulai_baru
--   - peminjaman 'terlambat' tidak punya akhir efektif (unit belum kembali),
--     jadi cukup tgl_peminjaman < selesai_baru.
--   - rentang bersebelahan (selesai = mulai berikutnya) tidak bentrok.
-- Dengan tanggal, unit 'dipinjam' boleh dipesan untuk rentang setelahnya;
-- unit 'dalam_perbaikan' / 'hilang' tidak pernah bisa dipesan.
-- =====================================================================

-- Tanda tangan fungsi berubah: hapus yang lama agar tidak terjadi overload ambigu.
drop function if exists public.aset_terikat(bigint, bigint);
drop function if exists public.aset_tersedia(bigint, bigint[]);
drop function if exists public.ambil_unit_tersedia(bigint, int, bigint[]);
drop function if exists public.kategori_tersedia();

-- ---------------------------------------------------------------------
-- aset_terikat: unit terikat peminjaman aktif (opsional: pada rentang tertentu)
-- ---------------------------------------------------------------------
create or replace function public.aset_terikat(
  p_aset_id bigint,
  p_kecuali_peminjaman bigint default null,
  p_mulai timestamptz default null,
  p_selesai timestamptz default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.detail_peminjaman d
    join public.peminjaman p on p.id = d.peminjaman_id
    where d.aset_id = p_aset_id
      and p.status in ('diajukan', 'dipinjam', 'terlambat')
      and (p_kecuali_peminjaman is null or p.id <> p_kecuali_peminjaman)
      and (
        p_mulai is null or p_selesai is null
        or (
          p.tgl_peminjaman < p_selesai
          and (p.status = 'terlambat' or p.tgl_rencana_kembali > p_mulai)
        )
      )
  );
$$;

revoke execute on function public.aset_terikat(bigint, bigint, timestamptz, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- aset_tersedia: unit bebas pada sebuah kategori (opsional: pada rentang tertentu)
-- ---------------------------------------------------------------------
create or replace function public.aset_tersedia(
  p_kategori_id bigint,
  p_kecuali_aset bigint[] default '{}',
  p_mulai timestamptz default null,
  p_selesai timestamptz default null
)
returns table (id bigint, kode_aset text, nama_aset text, kategori_id bigint, kategori_nama text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (
    public.has_permission('peminjaman.create')
    or public.has_permission('pemasangan.create')
    or public.has_permission('peminjaman.update')
  ) then
    raise exception 'Anda tidak punya izin untuk melakukan aksi ini.' using errcode = '42501';
  end if;

  if (p_mulai is null) <> (p_selesai is null) then
    raise exception 'Tanggal mulai dan selesai harus diisi bersamaan.' using errcode = 'P0001';
  end if;
  if p_mulai is not null and p_selesai <= p_mulai then
    raise exception 'Tanggal rencana kembali harus setelah tanggal peminjaman.' using errcode = 'P0001';
  end if;

  return query
    select a.id, a.kode_aset, a.nama_aset, a.kategori_id, k.nama
    from public.aset a
    join public.kategori k on k.id = a.kategori_id
    where a.kategori_id = p_kategori_id
      and (
        case
          when p_mulai is null then a.status = 'tersedia'
          else a.status not in ('dalam_perbaikan', 'hilang')
        end
      )
      and not (a.id = any (coalesce(p_kecuali_aset, '{}')))
      and not public.aset_terikat(a.id, null, p_mulai, p_selesai)
    order by length(a.kode_aset), a.kode_aset;
end;
$$;

revoke execute on function public.aset_tersedia(bigint, bigint[], timestamptz, timestamptz) from public, anon;
grant execute on function public.aset_tersedia(bigint, bigint[], timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- ambil_unit_tersedia: ambil N unit bebas dengan kode terkecil, atau tolak semuanya
-- ---------------------------------------------------------------------
create or replace function public.ambil_unit_tersedia(
  p_kategori_id bigint,
  p_jumlah int,
  p_kecuali_aset bigint[] default '{}',
  p_mulai timestamptz default null,
  p_selesai timestamptz default null
)
returns table (id bigint, kode_aset text, nama_aset text, kategori_id bigint, kategori_nama text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tersedia int;
  v_kategori text;
begin
  perform public.wajib_permission('peminjaman.create');

  if p_jumlah is null or p_jumlah < 1 then
    raise exception 'Jumlah unit minimal 1.' using errcode = 'P0001';
  end if;

  select nama into v_kategori from public.kategori where public.kategori.id = p_kategori_id;
  if v_kategori is null then
    raise exception 'Kategori tidak ditemukan.' using errcode = 'P0001';
  end if;

  select count(*) into v_tersedia
  from public.aset_tersedia(p_kategori_id, p_kecuali_aset, p_mulai, p_selesai);
  if v_tersedia < p_jumlah then
    raise exception 'Hanya tersedia % unit %.', v_tersedia, v_kategori using errcode = 'P0001';
  end if;

  return query
    select * from public.aset_tersedia(p_kategori_id, p_kecuali_aset, p_mulai, p_selesai) limit p_jumlah;
end;
$$;

revoke execute on function public.ambil_unit_tersedia(bigint, int, bigint[], timestamptz, timestamptz) from public, anon;
grant execute on function public.ambil_unit_tersedia(bigint, int, bigint[], timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- kategori_tersedia: kategori yang masih punya unit bebas (opsional: pada rentang tertentu)
-- ---------------------------------------------------------------------
create or replace function public.kategori_tersedia(
  p_mulai timestamptz default null,
  p_selesai timestamptz default null
)
returns table (id bigint, nama text, jumlah_tersedia int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (public.has_permission('peminjaman.create') or public.has_permission('peminjaman.update')) then
    raise exception 'Anda tidak punya izin untuk melakukan aksi ini.' using errcode = '42501';
  end if;

  if (p_mulai is null) <> (p_selesai is null) then
    raise exception 'Tanggal mulai dan selesai harus diisi bersamaan.' using errcode = 'P0001';
  end if;
  if p_mulai is not null and p_selesai <= p_mulai then
    raise exception 'Tanggal rencana kembali harus setelah tanggal peminjaman.' using errcode = 'P0001';
  end if;

  return query
    select k.id, k.nama, count(a.id)::int
    from public.kategori k
    join public.aset a on a.kategori_id = k.id
    where (
        case
          when p_mulai is null then a.status = 'tersedia'
          else a.status not in ('dalam_perbaikan', 'hilang')
        end
      )
      and not public.aset_terikat(a.id, null, p_mulai, p_selesai)
    group by k.id, k.nama
    having count(a.id) > 0
    order by k.nama;
end;
$$;

revoke execute on function public.kategori_tersedia(timestamptz, timestamptz) from public, anon;
grant execute on function public.kategori_tersedia(timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- buat_peminjaman: cek ulang ketersediaan memakai rentang tanggal peminjaman.
-- Tanda tangan tidak berubah (hak akses tetap). Satu-satunya perubahan ada pada
-- pengecekan bentrok setelah baris aset terkunci.
-- ---------------------------------------------------------------------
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

  -- Cek ulang ketersediaan setelah terkunci: unit rusak/hilang, atau bentrok pada rentang ini.
  select string_agg(a.kode_aset, ', ' order by a.kode_aset) into v_bentrok
  from public.aset a
  where a.id = any (v_ids)
    and (
      a.status in ('dalam_perbaikan', 'hilang')
      or public.aset_terikat(a.id, null, p_tgl_peminjaman, p_tgl_rencana_kembali)
    );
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
