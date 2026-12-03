"use client";

import { useState } from "react";
import { LuMinus, LuPackagePlus, LuPlus } from "react-icons/lu";
import { ResultAlert, useAction } from "@/components/feedback";
import { Sheet, SheetActions } from "@/components/overlay";
import { Alert, Button, Field, InfoNote, Input, Select } from "@/components/ui";
import { BATAS, hanyaAngka } from "@/lib/validation";
import type { KategoriStok } from "../baru/peminjaman-form";
import { ubahItemPeminjaman } from "../actions";

export type ItemKategori = { kategori_id: number; kategori_nama: string; jumlah: number };

/**
 * Administrasi & User: ubah barang per kategori sebelum pemasangan
 * (tambah kategori, ubah jumlah, hapus kategori). Unit dipilihkan sistem.
 */
export function UbahItem({
  peminjamanId,
  items,
  kategori,
}: {
  peminjamanId: number;
  items: ItemKategori[];
  /** Hanya kategori yang masih punya unit tersedia. */
  kategori: KategoriStok[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <LuPackagePlus className="h-4 w-4" aria-hidden />
        Ubah Barang
      </Button>
      {open && (
        <UbahItemSheet peminjamanId={peminjamanId} awal={items} kategori={kategori} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function UbahItemSheet({
  peminjamanId,
  awal,
  kategori,
  onClose,
}: {
  peminjamanId: number;
  awal: ItemKategori[];
  /** Hanya kategori yang masih punya unit tersedia. */
  kategori: KategoriStok[];
  onClose: () => void;
}) {
  const action = useAction();
  const [rows, setRows] = useState<ItemKategori[]>(awal);
  const [kategoriId, setKategoriId] = useState("");
  const [jumlah, setJumlah] = useState("1");
  const [tambahError, setTambahError] = useState<string | null>(null);

  const total = rows.reduce((s, r) => s + r.jumlah, 0);
  // Batas per kategori: unit yang sudah ada di peminjaman ini + unit yang masih tersedia.
  const batas = (id: number) =>
    Math.min(
      BATAS.jumlahUnitMax,
      (awal.find((a) => a.kategori_id === id)?.jumlah ?? 0) + (kategori.find((k) => k.id === id)?.tersedia ?? 0),
    );
  const kunci = (list: ItemKategori[]) =>
    JSON.stringify([...list].filter((r) => r.jumlah > 0).sort((a, b) => a.kategori_id - b.kategori_id).map((r) => [r.kategori_id, r.jumlah]));
  const berubah = kunci(rows) !== kunci(awal);

  function ubahJumlah(id: number, delta: number) {
    setRows((prev) =>
      prev.map((r) =>
        r.kategori_id === id ? { ...r, jumlah: Math.min(batas(id), Math.max(1, r.jumlah + delta)) } : r,
      ),
    );
  }

  function tambah() {
    setTambahError(null);
    const kat = kategori.find((k) => String(k.id) === kategoriId);
    if (!kat) {
      setTambahError("Pilih kategori terlebih dahulu.");
      return;
    }
    const n = Number(jumlah);
    if (!Number.isInteger(n) || n < 1 || n > BATAS.jumlahUnitMax) {
      setTambahError(`Jumlah harus angka 1–${BATAS.jumlahUnitMax}.`);
      return;
    }
    const sekarang = rows.find((r) => r.kategori_id === kat.id)?.jumlah ?? 0;
    if (sekarang + n > BATAS.jumlahUnitMax) {
      setTambahError(`Jumlah ${kat.nama} maksimal ${BATAS.jumlahUnitMax}.`);
      return;
    }
    if (sekarang + n > batas(kat.id)) {
      const sisa = batas(kat.id) - sekarang;
      setTambahError(`Hanya tersedia ${Math.max(0, sisa)} unit ${kat.nama} lagi.`);
      return;
    }
    setRows((prev) =>
      prev.some((r) => r.kategori_id === kat.id)
        ? prev.map((r) => (r.kategori_id === kat.id ? { ...r, jumlah: r.jumlah + n } : r))
        : [...prev, { kategori_id: kat.id, kategori_nama: kat.nama, jumlah: n }],
    );
    setKategoriId("");
    setJumlah("1");
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title="Ubah Barang"
      description="Ubah jumlah per kategori, tambah kategori, atau hapus kategori. Unit dipilihkan otomatis oleh sistem."
      dismissible={!action.pending}
      footer={
        <SheetActions>
          <Button variant="secondary" onClick={onClose} disabled={action.pending}>
            Batal
          </Button>
          <Button
            disabled={!berubah || total < 1}
            loading={action.pending}
            onClick={() =>
              action.run(
                () =>
                  ubahItemPeminjaman({
                    peminjamanId,
                    permintaan: rows.map((r) => ({ kategori_id: r.kategori_id, jumlah: r.jumlah })),
                  }),
                onClose,
              )
            }
          >
            Simpan
          </Button>
        </SheetActions>
      }
    >
      <div className="space-y-4">
        {action.result && !action.result.ok && <ResultAlert result={action.result} onDismiss={action.reset} />}

        {rows.length > 0 && (
          <ul className="space-y-2.5" aria-label="Barang dipinjam">
            {rows.map((r) => (
              <li
                key={r.kategori_id}
                className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3"
              >
                <div className="min-w-0">
                  <p className="font-bold break-words text-gray-900">{r.kategori_nama}</p>
                  <p className="text-sm text-gray-500">{r.jumlah} unit</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Kurangi ${r.kategori_nama}`}
                    disabled={r.jumlah <= 1}
                    onClick={() => ubahJumlah(r.kategori_id, -1)}
                  >
                    <LuMinus className="h-4 w-4" aria-hidden />
                  </Button>
                  <span className="w-6 text-center text-sm font-semibold tabular-nums">{r.jumlah}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Tambah ${r.kategori_nama}`}
                    disabled={r.jumlah >= batas(r.kategori_id)}
                    onClick={() => ubahJumlah(r.kategori_id, 1)}
                  >
                    <LuPlus className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-800 hover:bg-red-50"
                    onClick={() => setRows((prev) => prev.filter((x) => x.kategori_id !== r.kategori_id))}
                  >
                    Hapus
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {total < 1 && (
          <Alert tone="warning">
            Peminjaman harus memiliki minimal 1 unit. Jika tidak jadi meminjam, gunakan Batalkan Peminjaman.
          </Alert>
        )}

        <div className="rounded-xl border border-gray-200 p-3.5">
          <p className="mb-3 text-sm font-semibold text-gray-900">Tambah Kategori</p>
          {kategori.length === 0 ? (
            <Alert tone="warning">Tidak ada barang yang tersedia untuk dipinjam.</Alert>
          ) : (
          <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem]">
            <Field id="ubah_kategori" label="Kategori">
              <Select id="ubah_kategori" value={kategoriId} onChange={(e) => setKategoriId(e.target.value)}>
                <option value="">Pilih kategori</option>
                {kategori.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.nama} ({k.tersedia} tersedia)
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="ubah_jumlah" label="Jumlah">
              <Input
                id="ubah_jumlah"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={2}
                value={jumlah}
                onChange={(e) => setJumlah(hanyaAngka(e.target.value).slice(0, 2))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    tambah();
                  }
                }}
              />
            </Field>
          </div>
          <Button variant="secondary" block className="mt-3" onClick={tambah}>
            <LuPlus className="h-4 w-4" aria-hidden />
            Tambah
          </Button>
          {tambahError && (
            <Alert tone="danger" onDismiss={() => setTambahError(null)} className="mt-3">
              {tambahError}
            </Alert>
          )}
          </>
          )}
        </div>

        <InfoNote>
          Total {total} unit. Saat disimpan, sistem mengambil unit tersedia dengan kode terkecil untuk jumlah yang
          bertambah, dan melepas unit untuk jumlah yang berkurang. Bila unit tidak cukup, tidak ada yang disimpan.
        </InfoNote>
      </div>
    </Sheet>
  );
}
