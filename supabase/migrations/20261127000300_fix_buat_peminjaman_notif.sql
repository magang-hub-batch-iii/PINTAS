-- =====================================================================
-- Perbaikan: urutan argumen kirim_notifikasi di buat_peminjaman
-- (permission, peminjaman_id, pesan, jenis). Hanya mengganti fungsi,
-- tidak menyentuh tabel atau data.
-- =====================================================================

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
