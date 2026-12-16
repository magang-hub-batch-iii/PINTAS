"use client";

import { useEffect, useState } from "react";
import { LuArrowLeftRight } from "react-icons/lu";
import { ResultAlert, useAction } from "@/components/feedback";
import { Sheet, SheetActions } from "@/components/overlay";
import { Alert, Button, Field, Select, Spinner } from "@/components/ui";
import { opsiGantiUnit, ubahUnitPeminjaman, type UnitTersedia } from "../actions";

/** Admin: ubah unit sebelum pemasangan. Unit lama tetap tersedia. */
export function UbahUnit({
  detailId,
  kodeAset,
  kategoriId,
  kategoriNama,
  kecuali,
  tglMulai,
  tglSelesai,
}: {
  detailId: number;
  kodeAset: string;
  kategoriId: number;
  kategoriNama: string;
  kecuali: number[];
  /** Rentang peminjaman (ISO): hanya unit yang bebas pada rentang ini yang ditawarkan. */
  tglMulai: string;
  tglSelesai: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <LuArrowLeftRight className="h-4 w-4" aria-hidden />
        Ubah
      </Button>
      {open && (
        <UbahUnitSheet
          detailId={detailId}
          kodeAset={kodeAset}
          kategoriId={kategoriId}
          kategoriNama={kategoriNama}
          kecuali={kecuali}
          tglMulai={tglMulai}
          tglSelesai={tglSelesai}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function UbahUnitSheet({
  detailId,
  kodeAset,
  kategoriId,
  kategoriNama,
  kecuali,
  tglMulai,
  tglSelesai,
  onClose,
}: {
  detailId: number;
  kodeAset: string;
  kategoriId: number;
  kategoriNama: string;
  kecuali: number[];
  tglMulai: string;
  tglSelesai: string;
  onClose: () => void;
}) {
  const action = useAction();
  const [opsi, setOpsi] = useState<UnitTersedia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pilihan, setPilihan] = useState("");
  const [kecualiAwal] = useState(kecuali);

  useEffect(() => {
    let aktif = true;
    opsiGantiUnit(kategoriId, kecualiAwal, tglMulai, tglSelesai).then((res) => {
      if (!aktif) return;
      if (res.ok) setOpsi(res.data ?? []);
      else setError(res.error);
    });
    return () => {
      aktif = false;
    };
  }, [kategoriId, kecualiAwal, tglMulai, tglSelesai]);

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Ubah Unit ${kodeAset}`}
      description={`Pilih unit ${kategoriNama} lain yang tersedia`}
      footer={
        <SheetActions>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            disabled={!pilihan}
            loading={action.pending}
            onClick={() => action.run(() => ubahUnitPeminjaman(detailId, Number(pilihan)), onClose)}
          >
            Ubah Unit
          </Button>
        </SheetActions>
      }
    >
      {error && (
        <Alert tone="danger" className="mb-4">
          {error}
        </Alert>
      )}
      {action.result && !action.result.ok && <ResultAlert result={action.result} onDismiss={action.reset} />}
      {opsi === null && !error ? (
        <p className="flex items-center gap-2 text-sm text-gray-500">
          <Spinner className="h-4 w-4" /> Memuat unit tersedia...
        </p>
      ) : opsi && opsi.length === 0 ? (
        <p className="text-sm text-gray-500">Tidak ada unit lain yang tersedia di kategori ini.</p>
      ) : (
        <Field id="unit_baru" label={`Unit pengganti (${kategoriNama})`}>
          <Select
            id="unit_baru"
            aria-label={`Ubah ${kodeAset}`}
            value={pilihan}
            onChange={(e) => setPilihan(e.target.value)}
          >
            <option value="" disabled>
              Pilih unit pengganti
            </option>
            {(opsi ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.kode_aset} — {o.nama_aset}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </Sheet>
  );
}
