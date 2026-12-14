import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LuCamera } from "react-icons/lu";
import { StatusPill } from "@/components/peminjaman-table";
import { PhotoGallery } from "@/components/photo-gallery";
import { Alert, Card, CardTitle, InfoGrid, InfoItem, PageHeader, Pill } from "@/components/ui";
import { requireAnyPermission } from "@/lib/auth";
import { formatWaktu, menitSejak } from "@/lib/datetime";
import { KONDISI, labelStatus } from "@/lib/labels";
import { getPeminjaman } from "@/lib/peminjaman";
import type { Permission } from "@/lib/permissions";
import { AksiPeminjaman } from "./aksi-peminjaman";
import { createClient } from "@/lib/supabase/server";
import { Timeline } from "./timeline";
import { UbahItem, type ItemKategori } from "./ubah-item";
import { UbahUnit } from "./ubah-unit";

export const metadata: Metadata = { title: "Detail Peminjaman" };

export default async function DetailPeminjamanPage({ params, searchParams }: PageProps<"/peminjaman/[id]">) {
  const user = await requireAnyPermission("peminjaman.view", "riwayat.view", "peminjaman.create");
  const { id } = await params;
  const { baru, perpanjangan, diubah } = await searchParams;
  const pid = Number(id);
  if (!Number.isInteger(pid) || pid <= 0) notFound();

  await connection(); // waktu "sekarang" dihitung saat request
  const p = await getPeminjaman(pid);
  if (!p) notFound();

  const terlambatMenit = p.status === "terlambat" ? menitSejak(p.tglRencanaKembali) : 0;
  const can = (perm: Permission) => user.permissions.includes(perm);
  const belumDipasang = (p.status === "diajukan" || p.status === "terlambat") && !p.terpasang;
  // Sarpras: tukar unit di kategori yang sama selama belum dipasang.
  const bisaUbahUnit = can("pemasangan.create") && belumDipasang;
  // Administrasi & pencatat/peminjam: ubah barang per kategori selama belum dipasang (tidak memilih unit).
  const bisaUbahBarang =
    belumDipasang && (can("peminjaman.update") || p.dicatatOlehId === user.id || p.peminjamId === user.id);
  const itemPerKategori = Object.values(
    p.units.reduce<Record<number, ItemKategori>>((acc, u) => {
      acc[u.kategoriId] ??= { kategori_id: u.kategoriId, kategori_nama: u.kategoriNama, jumlah: 0 };
      acc[u.kategoriId].jumlah += 1;
      return acc;
    }, {}),
  );
  // Hanya kategori yang masih punya unit bebas pada rentang peminjaman ini.
  const { data: kategori } = bisaUbahBarang
    ? await (await createClient()).rpc("kategori_tersedia", { p_mulai: p.tglPeminjaman, p_selesai: p.tglRencanaKembali })
    : { data: [] };
  const unitPerluGanti = p.units.filter((u) => u.perluGantiUnit);

  const aksi = (
    <AksiPeminjaman
      id={p.id}
      kode={p.kode}
      status={p.status}
      terpasang={p.terpasang}
      can={{
        update: can("peminjaman.update"),
        pemasangan: can("pemasangan.create"),
        pengembalian: can("pengembalian.create"),
        extend: can("peminjaman.extend"),
        // Admin & Sarpras (peminjaman.cancel), pencatat, atau peminjamnya sendiri.
        cancel: can("peminjaman.cancel") || p.dicatatOlehId === user.id || p.peminjamId === user.id,
      }}
    />
  );

  return (
    <>
      <PageHeader
        back={{ href: "/", label: "Kembali ke Dashboard" }}
        title={
          <>
            <span className="font-bold">Detail Peminjaman · </span>
            <span data-kode>{p.kode}</span>
          </>
        }
        description={`Dicatat oleh ${p.dicatatOleh} · ${formatWaktu(p.createdAt)}`}
      />

      <div className="space-y-3">
        {baru === "1" && (
          <Alert tone={p.status === "terlambat" ? "warning" : "success"}>
            Peminjaman {p.kode} tersimpan dengan status {labelStatus(p.status, p.perluPemasangan).label}
            {p.status === "terlambat" && " karena rencana kembali sudah lewat"}.{" "}
            {p.perluPemasangan
              ? "Petugas Sarpras sudah diberi notifikasi."
              : "Peminjaman ini diajukan tanpa pemasangan oleh tim Sarpras."}
          </Alert>
        )}
        {diubah === "1" && <Alert tone="success">Perubahan {p.kode} tersimpan.</Alert>}
        {perpanjangan === "1" && p.sebelumnya && (
          <Alert tone="success">
            Perpanjangan berhasil. {p.kode} langsung berstatus Dipinjam; {p.sebelumnya.kode_peminjaman} ditutup menjadi
            Selesai.
          </Alert>
        )}
        {belumDipasang && unitPerluGanti.length > 0 && (
          <Alert tone="danger">
            Unit {unitPerluGanti.map((u) => u.kodeAset).join(", ")} rusak atau hilang dan belum ada unit pengganti yang
            bebas pada tanggal peminjaman ini.{" "}
            {bisaUbahUnit
              ? "Tukar dengan unit lain lewat tombol Ubah pada unit tersebut sebelum pemasangan."
              : "Sarpras perlu menyiapkan unit pengganti sebelum pemasangan."}
          </Alert>
        )}
        {p.status === "terlambat" && (
          <Alert tone="danger">
            Terlambat {formatDurasi(terlambatMenit)} dari tanggal kembali ({formatWaktu(p.tglRencanaKembali)}).
            {!p.terpasang && " Unit belum dipasang."}
          </Alert>
        )}
      </div>

      <div className="mt-3 grid gap-3 lg:mt-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-4">
        <div className="space-y-3 lg:space-y-4">
          <Card>
            <CardTitle className="mb-3.5">Informasi Peminjaman</CardTitle>
            <InfoGrid>
              <InfoItem label="Nama Peminjam">{p.namaPeminjam}</InfoItem>
              <InfoItem label="Nomor Kontak">
                <a href={`tel:${p.kontak}`} className="hover:text-brand-700 hover:underline">
                  {p.kontak}
                </a>
              </InfoItem>
              <InfoItem label="Unit Peminjam">{p.divisi}</InfoItem>
              <InfoItem label="Ruangan">{p.ruangan}</InfoItem>
              <InfoItem label="Tanggal Keluar">{formatWaktu(p.tglPeminjaman)}</InfoItem>
              <InfoItem label="Tanggal Kembali">{formatWaktu(p.tglRencanaKembali)}</InfoItem>
              <InfoItem label="Status">
                <StatusPill status={p.status} perluPemasangan={p.perluPemasangan} />
              </InfoItem>
              <InfoItem label="Pemasangan Sarpras">
                {p.perluPemasangan ? (
                  <Pill tone="blue">Perlu Dipasang Sarpras</Pill>
                ) : (
                  <Pill tone="gray">Tanpa Pemasangan Sarpras</Pill>
                )}
              </InfoItem>
              <InfoItem label="Validasi Pemasangan">
                {p.pemasangan ? (
                  <Pill tone="green" wrap>
                    {p.pemasangan.staffNama ?? "Sarpras"} · {formatWaktu(p.pemasangan.tgl)}
                  </Pill>
                ) : p.terpasang ? (
                  <Pill tone="teal">Lanjutan perpanjangan</Pill>
                ) : (
                  <Pill tone="gray">Belum divalidasi</Pill>
                )}
              </InfoItem>
              {p.pengembalian && (
                <InfoItem label="Validasi Pengembalian">
                  <Pill tone="green" wrap>
                    {p.pengembalian.staffNama ?? "Sarpras"} · {formatWaktu(p.pengembalian.tgl)}
                  </Pill>
                </InfoItem>
              )}
              <InfoItem label="Alasan Peminjaman" className="col-span-2 md:col-span-3">
                {p.keperluan}
              </InfoItem>
              {p.status === "dibatalkan" && p.alasanPembatalan && (
                <InfoItem label="Alasan Pembatalan" className="col-span-2 md:col-span-3">
                  <span className="text-red-800">{p.alasanPembatalan}</span>
                </InfoItem>
              )}
            </InfoGrid>
          </Card>

          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Unit Dipinjam ({p.units.length})</CardTitle>
              {bisaUbahBarang && <UbahItem
                  peminjamanId={p.id}
                  items={itemPerKategori}
                  kategori={(kategori ?? []).map((k) => ({ id: k.id, nama: k.nama, tersedia: k.jumlah_tersedia }))}
                />}
            </div>
            <ul className="grid gap-3 md:grid-cols-2">
              {p.units.map((u) => {
                const kondisi = u.kondisiMasuk ? KONDISI[u.kondisiMasuk] : null;
                return (
                  <li key={u.detailId} className="rounded-lg border border-gray-200 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/aset/${u.asetId}`}
                        className="font-bold text-gray-900 hover:text-brand-700 hover:underline"
                      >
                        {u.kodeAset}
                      </Link>
                      {kondisi ? (
                        <Pill tone={kondisi.tone}>Kembali: {kondisi.label}</Pill>
                      ) : p.terpasang && (p.status === "dipinjam" || p.status === "terlambat") ? (
                        <Pill tone="blue">Dipinjam</Pill>
                      ) : p.status === "dibatalkan" ? (
                        <Pill tone="gray">Dibatalkan</Pill>
                      ) : u.perluGantiUnit ? (
                        <Pill tone="red">Perlu unit pengganti</Pill>
                      ) : (
                        <Pill tone="gray">Belum dipasang</Pill>
                      )}
                    </div>
                    <p className="mt-0.5 text-[15px] break-words text-gray-900">{u.namaAset}</p>
                    <p className="text-sm text-gray-500">{u.kategoriNama}</p>
                    {bisaUbahUnit && (
                      <div className="mt-1 flex justify-end">
                        <UbahUnit
                          detailId={u.detailId}
                          kodeAset={u.kodeAset}
                          kategoriId={u.kategoriId}
                          kategoriNama={u.kategoriNama}
                          kecuali={p.units.map((x) => x.asetId)}
                          tglMulai={p.tglPeminjaman}
                          tglSelesai={p.tglRencanaKembali}
                        />
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                      <span className="text-gray-600">
                        Kondisi keluar: {u.kondisiKeluar ? KONDISI[u.kondisiKeluar].label : "—"}
                      </span>
                      <span className="min-w-0 break-words text-gray-600">Keterangan: {u.catatan || "—"}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          {(p.pemasangan || p.pengembalian) && (
            <div className="grid gap-3 md:grid-cols-2 lg:gap-4">
              {p.pemasangan && (
                <Card>
                  <FotoTitle judul="Foto Pemasangan" jumlah={p.pemasangan.foto.length} />
                  <PhotoGallery title={`Foto pemasangan ${p.kode}`} photos={p.pemasangan.foto} />
                </Card>
              )}
              {p.pengembalian && (
                <Card>
                  <FotoTitle judul="Foto Pengembalian" jumlah={p.pengembalian.foto.length} />
                  <PhotoGallery title={`Foto pengembalian ${p.kode}`} photos={p.pengembalian.foto} />
                </Card>
              )}
            </div>
          )}
        </div>

        <div className="space-y-3 lg:sticky lg:top-20 lg:space-y-4">
          {(p.sebelumnya || p.sesudahnya) && (
            <Card>
              <CardTitle className="mb-2">Rantai Perpanjangan</CardTitle>
              <ol className="space-y-2 text-sm">
                {p.sebelumnya && (
                  <li>
                    <span className="text-gray-500">Perpanjangan dari </span>
                    <Link
                      href={`/peminjaman/${p.sebelumnya.id}`}
                      className="font-semibold text-brand-700 hover:underline"
                    >
                      {p.sebelumnya.kode_peminjaman}
                    </Link>
                  </li>
                )}
                {p.sesudahnya && (
                  <li className="flex flex-wrap items-center gap-2">
                    <span className="text-gray-500">Diperpanjang menjadi </span>
                    <Link
                      href={`/peminjaman/${p.sesudahnya.id}`}
                      className="font-semibold text-brand-700 hover:underline"
                    >
                      {p.sesudahnya.kode_peminjaman}
                    </Link>
                    <StatusPill status={p.sesudahnya.status} />
                  </li>
                )}
              </ol>
            </Card>
          )}

          <Card>
            <CardTitle className="mb-3">Timeline</CardTitle>
            <Timeline events={p.timeline} />
          </Card>

          {aksi}
        </div>
      </div>
    </>
  );
}

function FotoTitle({ judul, jumlah }: { judul: string; jumlah: number }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <CardTitle>{judul}</CardTitle>
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700">
        <LuCamera className="h-4 w-4" aria-hidden />
        {jumlah} foto
      </span>
    </div>
  );
}

function formatDurasi(menit: number) {
  const hari = Math.floor(menit / 1440);
  const jam = Math.floor((menit % 1440) / 60);
  const m = menit % 60;
  return [hari && `${hari} hari`, jam && `${jam} jam`, `${m} menit`].filter(Boolean).join(" ");
}
