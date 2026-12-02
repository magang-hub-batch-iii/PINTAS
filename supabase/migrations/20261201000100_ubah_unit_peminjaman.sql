-- =====================================================================
-- Admin dapat mengubah unit peminjaman sebelum pemasangan/pemberian.
-- Unit lama TIDAK ditandai rusak (tetap tersedia), beda dengan
-- ganti_unit_pemasangan yang khusus untuk unit bermasalah saat pemasangan.
-- =====================================================================

-- Daftar unit pengganti juga boleh dilihat oleh pemegang peminjaman.update.
create or replace function public.aset_tersedia(p_kategori_id bigint, p_kecuali_aset bigint[] default '{}')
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

  return query
    select a.id, a.kode_aset, a.nama_aset, a.kategori_id, k.nama
    from public.aset a
    join public.kategori k on k.id = a.kategori_id
    where a.kategori_id = p_kategori_id
      and a.status = 'tersedia'
      and not (a.id = any (coalesce(p_kecuali_aset, '{}')))
      and not public.aset_terikat(a.id)
    order by length(a.kode_aset), a.kode_aset;
end;
$$;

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
  perform public.wajib_permission('peminjaman.update');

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
end;
$$;

revoke execute on function public.ubah_unit_peminjaman(bigint, bigint) from public, anon;
grant execute on function public.ubah_unit_peminjaman(bigint, bigint) to authenticated;
