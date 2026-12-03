"use client";

import Link from "next/link";
import { useState } from "react";
import {
  LuBox,
  LuCalendar,
  LuFilePlus2,
  LuHistory,
  LuMapPin,
  LuPhone,
} from "react-icons/lu";
import {
  StatusPill,
  type PeminjamanRow,
} from "@/components/peminjaman-table";
import { ButtonLink, EmptyState, Pill, StatCard, StatGrid, cn } from "@/components/ui";
import { formatTanggal } from "@/lib/datetime";
import { PeminjamanForm, type KategoriStok } from "./peminjaman/baru/peminjaman-form";

type Props = {
  user: {
    id: string;
    nama: string;
    email: string;
    roleNama: string;
    unit: string | null;
    kontak: string | null;
  };
  kategori: KategoriStok[];
  defaultKeluar: string;
  defaultKembali: string;
  riwayat: PeminjamanRow[];
  initialTab?: string;
};

export function PortalUser({
  user,
  kategori,
  defaultKeluar,
  defaultKembali,
  riwayat,
  initialTab = "form",
}: Props) {
  const [tab, setTab] = useState<"form" | "riwayat">(initialTab === "riwayat" ? "riwayat" : "form");

  const totalDiajukan = riwayat.filter((r) => r.status === "diajukan").length;
  const totalDipinjam = riwayat.filter((r) => r.status === "dipinjam").length;
  const totalTerlambat = riwayat.filter((r) => r.status === "terlambat").length;
  const totalSelesai = riwayat.filter((r) => r.status === "selesai").length;

  return (
    <div className="space-y-4">
      {/* Profil User Header */}
      <div className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 font-bold text-lg">
              {user.nama.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-gray-900">{user.nama}</h1>
                <Pill tone="purple">User / Peminjam</Pill>
              </div>
              <p className="mt-0.5 text-xs text-gray-500">Sistem Peminjaman Perangkat RSUP Prof. Ngoerah</p>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-gray-600">
                <span className="flex items-center gap-1.5 font-medium text-gray-800">
                  <LuBox className="h-3.5 w-3.5 text-brand-700" />
                  Unit: {user.unit || "(Belum diisi)"}
                </span>
                <span className="flex items-center gap-1.5 font-medium text-gray-800">
                  <LuPhone className="h-3.5 w-3.5 text-brand-700" />
                  Kontak: {user.kontak || "(Belum diisi)"}
                </span>
                <span className="text-gray-500">{user.email}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 border-t border-gray-100 pt-3 sm:border-t-0 sm:pt-0">
            <button
              type="button"
              onClick={() => setTab("form")}
              className={cn(
                "flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors duration-150",
                tab === "form"
                  ? "bg-brand-700 text-white shadow-xs"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200",
              )}
            >
              <LuFilePlus2 className="h-4 w-4" />
              Peminjaman Baru
            </button>
            <button
              type="button"
              onClick={() => setTab("riwayat")}
              className={cn(
                "flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors duration-150",
                tab === "riwayat"
                  ? "bg-brand-700 text-white shadow-xs"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200",
              )}
            >
              <LuHistory className="h-4 w-4" />
              Riwayat Saya ({riwayat.length})
            </button>
          </div>
        </div>
      </div>

      {/* Ringkasan Peminjaman User */}
      <StatGrid>
        <StatCard label="Menunggu / Diajukan" value={totalDiajukan} tone="amber" />
        <StatCard label="Sedang Dipinjam" value={totalDipinjam} tone="blue" />
        <StatCard label="Terlambat" value={totalTerlambat} tone="red" />
        <StatCard label="Selesai" value={totalSelesai} tone="green" />
      </StatGrid>

      {/* Konten Tab */}
      {tab === "form" ? (
        <section aria-label="Form Peminjaman Baru">
          <div className="mb-2">
            <h2 className="text-lg font-bold text-gray-900">Form Pengajuan Peminjaman</h2>
            <p className="text-xs text-gray-500">
              Data peminjam diambil otomatis dari akun Anda. Lengkapi ruangan, alasan, jadwal, dan barang yang dipinjam.
            </p>
          </div>
          <PeminjamanForm
            kategori={kategori}
            defaultKeluar={defaultKeluar}
            defaultKembali={defaultKembali}
            user={{
              nama: user.nama,
              kontak: user.kontak ?? "",
              unit: user.unit ?? "",
              isUserRole: true,
            }}
          />
        </section>
      ) : (
        <section aria-label="Riwayat Peminjaman Saya" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-gray-900">Riwayat Peminjaman Saya</h2>
              <p className="text-xs text-gray-500">Semua riwayat peminjaman yang diajukan oleh akun Anda.</p>
            </div>
            <ButtonLink href="/riwayat" variant="secondary" size="sm">
              Lihat di Halaman Riwayat Lengkap
            </ButtonLink>
          </div>

          {riwayat.length === 0 ? (
            <EmptyState>
              Anda belum pernah mengajukan peminjaman. Tekan tombol &quot;Peminjaman Baru&quot; untuk mengajukan peminjaman pertama.
            </EmptyState>
          ) : (
            <ul className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
              {riwayat.map((r) => (
                <li
                  key={r.id}
                  className="rounded-xl border border-gray-200 bg-white p-4 transition-all hover:border-gray-300 hover:shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/peminjaman/${r.id}`}
                      className="font-bold text-brand-800 hover:underline hover:text-brand-900"
                    >
                      {r.kode}
                    </Link>
                    <StatusPill status={r.status} />
                  </div>

                  <div className="mt-2.5 space-y-1.5 text-xs text-gray-600">
                    <p className="flex items-center gap-1.5 font-medium text-gray-900">
                      <LuMapPin className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                      <span>{r.ruangan}</span>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <LuBox className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                      <span className="font-medium text-gray-800">{r.barang}</span>
                    </p>
                    <p className="flex items-center gap-1.5 text-gray-500">
                      <LuCalendar className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                      <span>Keluar: {formatTanggal(r.tglPeminjaman)}</span>
                      <span>·</span>
                      <span>Kembali: {formatTanggal(r.tglRencanaKembali)}</span>
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      {r.perluPemasangan ? (
                        <Pill tone="blue">Pemasangan Sarpras</Pill>
                      ) : (
                        <Pill tone="gray">Tanpa Sarpras</Pill>
                      )}
                    </div>
                  </div>

                  <div className="mt-3.5 border-t border-gray-100 pt-3">
                    <ButtonLink href={`/peminjaman/${r.id}`} variant="secondary" size="sm" block>
                      Lihat Detail
                    </ButtonLink>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
