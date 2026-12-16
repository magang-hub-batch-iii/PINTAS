import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { toWitaInput } from "@/lib/datetime";
import { createClient } from "@/lib/supabase/server";
import { PeminjamanForm } from "./peminjaman-form";

export const metadata: Metadata = { title: "Peminjaman Baru" };

export default async function PeminjamanBaruPage() {
  const user = await requirePermission("peminjaman.create");
  const supabase = await createClient();
  const isUserRole = user.roleNama === "User";

  // Default: keluar sekarang (dibulatkan ke 15 menit), kembali +8 jam.
  await connection(); // waktu "sekarang" dihitung saat request
  const now = new Date();
  now.setSeconds(0, 0);
  now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15);
  const kembali = new Date(now.getTime() + 8 * 3600_000);

  const [{ data: kategori }, { data: peminjam, error: errPeminjam }] = await Promise.all([
    // Kategori yang masih punya unit bebas pada jadwal bawaan; form memuat ulang saat jadwal diubah.
    supabase.rpc("kategori_tersedia", { p_mulai: now.toISOString(), p_selesai: kembali.toISOString() }),
    // Admin memilih peminjam dari daftar akun User aktif.
    isUserRole ? Promise.resolve({ data: [], error: null }) : supabase.rpc("daftar_peminjam"),
  ]);

  return (
    <>
      <PageHeader
        title="Peminjaman Baru"
        description={
          isUserRole
            ? "Ajukan peminjaman barang ke tim Sarpras"
            : "Catat peminjaman lalu kirim ke Sarpras untuk tes & pemasangan"
        }
      />
      <PeminjamanForm
        kategori={(kategori ?? []).map((k) => ({ id: k.id, nama: k.nama, tersedia: k.jumlah_tersedia }))}
        peminjamList={(peminjam ?? []).map((p) => ({
          id: p.id,
          nama: p.nama,
          kontak: p.kontak ?? "",
          unit: p.unit ?? "",
        }))}
        peminjamError={errPeminjam ? `Daftar peminjam gagal dimuat: ${errPeminjam.message}` : undefined}
        defaultKeluar={toWitaInput(now)}
        defaultKembali={toWitaInput(kembali)}
        user={{
          nama: user.nama,
          kontak: user.kontak ?? "",
          unit: user.unit ?? "",
          isUserRole,
        }}
      />
    </>
  );
}
