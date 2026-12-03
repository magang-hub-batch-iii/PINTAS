-- =====================================================================
-- Kategori yang masih punya unit tersedia (untuk form peminjaman dan
-- panel Ubah Barang). Kategori dengan stok 0 tidak dikembalikan.
-- "Tersedia" = status 'tersedia' dan tidak terikat peminjaman aktif
-- (aturan yang sama dengan aset_tersedia).
-- =====================================================================

create or replace function public.kategori_tersedia()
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

  return query
    select k.id, k.nama, count(a.id)::int
    from public.kategori k
    join public.aset a on a.kategori_id = k.id
    where a.status = 'tersedia'
      and not public.aset_terikat(a.id)
    group by k.id, k.nama
    having count(a.id) > 0
    order by k.nama;
end;
$$;

revoke execute on function public.kategori_tersedia() from public, anon;
grant execute on function public.kategori_tersedia() to authenticated;
