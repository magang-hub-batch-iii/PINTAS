-- =====================================================================
-- Booking berbasis tanggal (tahap 2: jaring pengaman unit rusak / hilang)
--
-- Booking ke depan memegang unit tertentu. Bila unit itu menjadi
-- 'dalam_perbaikan' atau 'hilang' sebelum dipasang, sistem:
--   1. mengganti otomatis ke unit lain di kategori yang sama yang bebas
--      pada rentang tanggal booking tersebut (kode terkecil), atau
--   2. bila tidak ada pengganti, menandai detail dengan perlu_ganti_unit
--      dan memberi tahu Sarpras serta peminjam. Booking TIDAK dibatalkan.
-- Tanda dihapus saat unit ditukar (ubah/ganti unit) atau saat unit yang
-- bermasalah kembali berstatus bukan rusak/hilang.
-- Berlaku untuk booking yang belum dipasang (diajukan / terlambat belum
-- dipasang), baik unit bermasalah akibat pengembalian maupun diubah manual.
-- =====================================================================

alter table public.detail_peminjaman
  add column perlu_ganti_unit boolean not null default false;

-- Tanda otomatis hilang kapan pun unit pada detail ditukar.
create or replace function public.reset_perlu_ganti_unit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.aset_id is distinct from old.aset_id then
    new.perlu_ganti_unit := false;
  end if;
  return new;
end;
$$;

create trigger detail_peminjaman_reset_perlu_ganti
  before update of aset_id on public.detail_peminjaman
  for each row execute function public.reset_perlu_ganti_unit();

-- ---------------------------------------------------------------------
-- Unit menjadi rusak / hilang → amankan booking yang belum dipasang
-- ---------------------------------------------------------------------
create or replace function public.amankan_booking_unit_bermasalah()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  r            record;
  v_cand       bigint;
  v_baru_id    bigint;
  v_baru_kode  text;
  v_pesan      text;
begin
  -- Unit pulih (bukan rusak / hilang lagi): hapus tanda pada booking yang masih menunggu unit ini.
  if new.status not in ('dalam_perbaikan', 'hilang') then
    update public.detail_peminjaman
       set perlu_ganti_unit = false
     where aset_id = new.id and perlu_ganti_unit;
    return new;
  end if;

  for r in
    select d.id as detail_id, p.id as peminjaman_id, p.kode_peminjaman, p.status,
           p.tgl_peminjaman, p.tgl_rencana_kembali, p.peminjam_id, p.dicatat_oleh
    from public.detail_peminjaman d
    join public.peminjaman p on p.id = d.peminjaman_id
    where d.aset_id = new.id
      and p.status in ('diajukan', 'terlambat')
      and not public.sudah_terpasang(p.id)
    order by p.tgl_peminjaman, p.id
  loop
    v_baru_id := null;

    -- Cari pengganti: kategori sama, bukan rusak/hilang, bebas pada rentang booking.
    for v_cand in
      select a.id
      from public.aset a
      where a.kategori_id = new.kategori_id
        and a.id <> new.id
        and a.status not in ('dalam_perbaikan', 'hilang')
      order by length(a.kode_aset), a.kode_aset
    loop
      -- Kunci kandidat lalu cek ulang (pernyataan baru → melihat booking yang baru commit).
      perform 1 from public.aset where id = v_cand for update;
      if not exists (
           select 1 from public.aset a where a.id = v_cand and a.status not in ('dalam_perbaikan', 'hilang')
         ) then
        continue;
      end if;
      if not public.aset_terikat(v_cand, null, r.tgl_peminjaman, r.tgl_rencana_kembali) then
        v_baru_id := v_cand;
        exit;
      end if;
    end loop;

    if v_baru_id is not null then
      update public.detail_peminjaman
         set aset_id = v_baru_id, kondisi_keluar = null, perlu_ganti_unit = false
       where id = r.detail_id;
      select kode_aset into v_baru_kode from public.aset where id = v_baru_id;

      insert into public.log_peminjaman (peminjaman_id, status_lama, status_baru, staff_id, keterangan)
      values (r.peminjaman_id, r.status, r.status, (select auth.uid()),
              format('Unit %s %s, otomatis diganti dengan %s.', new.kode_aset,
                     case new.status when 'hilang' then 'hilang' else 'dalam perbaikan' end, v_baru_kode));

      v_pesan := format('Peminjaman %s: unit %s %s, otomatis diganti dengan %s.',
                        r.kode_peminjaman, new.kode_aset,
                        case new.status when 'hilang' then 'hilang' else 'dalam perbaikan' end, v_baru_kode);
      perform public.kirim_notifikasi('pemasangan.create', r.peminjaman_id, v_pesan, 'info');
    else
      update public.detail_peminjaman set perlu_ganti_unit = true where id = r.detail_id;

      insert into public.log_peminjaman (peminjaman_id, status_lama, status_baru, staff_id, keterangan)
      values (r.peminjaman_id, r.status, r.status, (select auth.uid()),
              format('Unit %s %s dan belum ada unit pengganti yang bebas. Perlu diganti.', new.kode_aset,
                     case new.status when 'hilang' then 'hilang' else 'dalam perbaikan' end));

      v_pesan := format('Peminjaman %s: unit %s %s dan belum ada unit pengganti yang bebas. Perlu unit pengganti.',
                        r.kode_peminjaman, new.kode_aset,
                        case new.status when 'hilang' then 'hilang' else 'dalam perbaikan' end);
      perform public.kirim_notifikasi('pemasangan.create', r.peminjaman_id, v_pesan, 'info');
    end if;

    -- Beri tahu peminjam (bila akunnya diketahui).
    if coalesce(r.peminjam_id, r.dicatat_oleh) is not null then
      insert into public.notifikasi (user_id, peminjaman_id, pesan, jenis)
      values (
        coalesce(r.peminjam_id, r.dicatat_oleh), r.peminjaman_id,
        case when v_baru_id is not null
          then format('Unit %s pada peminjaman %s diganti dengan %s.', new.kode_aset, r.kode_peminjaman, v_baru_kode)
          else format('Unit %s pada peminjaman %s bermasalah. Sarpras akan menyiapkan unit pengganti.', new.kode_aset, r.kode_peminjaman)
        end,
        'info'
      );
    end if;
  end loop;

  return new;
end;
$$;

create trigger aset_amankan_booking
  after update of status on public.aset
  for each row
  when (new.status is distinct from old.status)
  execute function public.amankan_booking_unit_bermasalah();

revoke execute on function public.amankan_booking_unit_bermasalah() from public, anon, authenticated;
revoke execute on function public.reset_perlu_ganti_unit() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- simpan_pemasangan: pesan lebih jelas bila unit belum berstatus tersedia.
-- Unit bisa masih dipinjam booking sebelumnya (bukan rusak). Menyarankan
-- "ganti unit" keliru karena ganti_unit_pemasangan menandai unit lama
-- rusak. Isi fungsi sama persis dengan versi sebelumnya; hanya pesan berubah.
-- =====================================================================
create or replace function public.simpan_pemasangan(
  p_peminjaman_id bigint,
  p_pemasangan_id bigint,
  p_units jsonb,
  p_foto text[]
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_p         public.peminjaman;
  v_foto      text[];
  v_jumlah    int;
  v_cocok     int;
  v_bentrok   text;
begin
  perform public.wajib_permission('pemasangan.create');

  select * into v_p from public.peminjaman where id = p_peminjaman_id for update;
  if v_p.id is null then
    raise exception 'Peminjaman tidak ditemukan.' using errcode = 'P0001';
  end if;
  if not (v_p.status in ('diajukan', 'terlambat') and not public.sudah_terpasang(v_p.id)) then
    raise exception 'Pemasangan hanya untuk peminjaman yang belum dipasang (status sekarang: %).', v_p.status
      using errcode = 'P0001';
  end if;

  select count(*) into v_jumlah from public.detail_peminjaman where peminjaman_id = v_p.id;
  select count(*) into v_cocok
  from jsonb_to_recordset(coalesce(p_units, '[]'::jsonb)) as u(detail_id bigint, kondisi_keluar text)
  join public.detail_peminjaman d on d.id = u.detail_id and d.peminjaman_id = v_p.id
  where u.kondisi_keluar in ('baik', 'rusak');
  if v_cocok <> v_jumlah or jsonb_array_length(coalesce(p_units, '[]'::jsonb)) <> v_jumlah then
    raise exception 'Isi kondisi keluar (baik/rusak) untuk semua unit.' using errcode = 'P0001';
  end if;

  v_foto := public.validasi_foto(p_foto, 'pemasangan/' || p_pemasangan_id || '/');

  perform 1 from public.aset a
  where a.id in (select aset_id from public.detail_peminjaman where peminjaman_id = v_p.id)
  order by a.id for update;

  select string_agg(a.kode_aset || ' (' || a.status || ')', ', ' order by a.kode_aset) into v_bentrok
  from public.detail_peminjaman d
  join public.aset a on a.id = d.aset_id
  where d.peminjaman_id = v_p.id and a.status <> 'tersedia';
  if v_bentrok is not null then
    raise exception 'Unit % belum bisa dipasang karena tidak berstatus tersedia (masih dipinjam, atau rusak/hilang). Tukar dengan unit lain, atau tunggu unit dikembalikan.', v_bentrok
      using errcode = 'P0001';
  end if;

  perform set_config('app.alur_peminjaman', 'on', true);

  insert into public.pemasangan (id, peminjaman_id, staff_id, tgl_pemasangan)
  values (p_pemasangan_id, v_p.id, (select auth.uid()), now());

  insert into public.foto_pemasangan (pemasangan_id, path_foto)
  select p_pemasangan_id, x from unnest(v_foto) x;

  update public.detail_peminjaman d
     set kondisi_keluar = u.kondisi_keluar::public.kondisi_aset
    from jsonb_to_recordset(p_units) as u(detail_id bigint, kondisi_keluar text)
   where d.id = u.detail_id and d.peminjaman_id = v_p.id;

  update public.aset a
     set status = 'dipinjam',
         kondisi = d.kondisi_keluar
    from public.detail_peminjaman d
   where d.peminjaman_id = v_p.id and a.id = d.aset_id;

  perform set_config('app.keterangan_log',
    format('Pemasangan %s unit dengan %s foto.', v_jumlah, cardinality(v_foto)), true);
  update public.peminjaman set status = 'dipinjam' where id = v_p.id;

  -- Rencana kembali sudah lewat: langsung kembali ke Terlambat.
  if v_p.tgl_rencana_kembali <= now() then
    perform set_config('app.keterangan_log', 'Rencana kembali sudah lewat.', true);
    update public.peminjaman set status = 'terlambat' where id = v_p.id;
  end if;

  perform set_config('app.keterangan_log', '', true);
  perform set_config('app.alur_peminjaman', '', true);
end;
$$;
