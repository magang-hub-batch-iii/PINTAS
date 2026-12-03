"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { LuArrowLeftRight, LuPlus, LuX } from "react-icons/lu";
import { DateTimeField } from "@/components/datetime-field";
import { Sheet, SheetActions } from "@/components/overlay";
import {
  Alert,
  Button,
  ButtonLink,
  Card,
  CardTitle,
  Field,
  FieldError,
  InfoNote,
  Input,
  Pill,
  Select,
  Spinner,
  Textarea,
  cn,
} from "@/components/ui";
import { BATAS, hanyaAngka } from "@/lib/validation";
import { ambilUnit, buatPeminjaman, opsiGantiUnit, type UnitTersedia } from "../actions";

type FieldErrors = Record<string, string[] | undefined>;

export type PeminjamanFormUser = {
  nama: string;
  kontak: string;
  unit: string;
  isUserRole: boolean;
};

// Kolom yang terisi dari akun dan tidak bisa diubah. Pakai "!" supaya menimpa bg-white & text-gray-900 bawaan Input.
const TERKUNCI = "bg-gray-100! text-gray-600! border-gray-300! font-medium cursor-not-allowed select-none focus:ring-0!";

type PermintaanBarang ={ kategori_id: number; kategori_nama: string; jumlah: number };

/** Akun User yang bisa dipilih admin sebagai peminjam. */
export type OpsiPeminjam = { id: string; nama: string; kontak: string; unit: string };

export function PeminjamanForm({
  kategori,
  defaultKeluar,
  defaultKembali,
  user,
  peminjamList = [],
  peminjamError,
}: {
  kategori: { id: number; nama: string }[];
  defaultKeluar: string;
  defaultKembali: string;
  user?: PeminjamanFormUser;
  peminjamList?: OpsiPeminjam[];
  /** Pesan bila daftar peminjam gagal dimuat (mis. migration belum dijalankan). */
  peminjamError?: string;
}) {
  const [units, setUnits] = useState<UnitTersedia[]>([]);
  const [kategoriId, setKategoriId] = useState<string>("");
  const [jumlah, setJumlah] = useState("1");
  const [unitError, setUnitError] = useState<string | null>(null);
  const [adding, startAdding] = useTransition();
  const [ganti, setGanti] = useState<UnitTersedia | null>(null);
  // Role User: hanya kategori + jumlah, unit dipilihkan sistem saat disimpan.
  const [permintaan, setPermintaan] = useState<PermintaanBarang[]>([]);
  const isUserRole = !!user?.isUserRole;

  // Admin memilih peminjam dari daftar akun User (tanpa isi manual).
  const [peminjamId, setPeminjamId] = useState("");
  const dipilih = peminjamList.find((p) => p.id === peminjamId);

  // Data peminjam selalu dari akun (akun sendiri untuk User, akun terpilih untuk admin) dan tidak bisa diubah.
  const sumber = isUserRole ? user : dipilih;
  const dataNama = sumber?.nama ?? "";
  const dataKontak = sumber?.kontak ?? "";
  const dataUnit = sumber?.unit ?? "";
  const dataAkunKosong = sumber
    ? [!dataNama.trim() && "nama", !dataKontak.trim() && "kontak", !dataUnit.trim() && "unit"].filter(
        (x): x is string => !!x,
      )
    : [];
  const dataAkunKurang = dataAkunKosong.length > 0;
  const keteranganTerisi = isUserRole ? "Terisi otomatis dari akun Anda." : "Terisi otomatis dari akun peminjam.";

  const [keperluan, setKeperluan] = useState("");
  const [perluPemasangan, setPerluPemasangan] = useState(true);

  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const fe = (k: string) => fieldErrors[k]?.[0];

  function tambahUnit() {
    setUnitError(null);
    if (!kategoriId) {
      setUnitError("Pilih kategori terlebih dahulu.");
      return;
    }
    const n = Number(jumlah);
    if (!Number.isInteger(n) || n < 1 || n > BATAS.jumlahUnitMax) {
      setUnitError(`Jumlah harus angka 1–${BATAS.jumlahUnitMax}.`);
      return;
    }
    startAdding(async () => {
      const res = await ambilUnit(Number(kategoriId), n, units.map((u) => u.id));
      if (!res.ok) {
        setUnitError(res.fieldErrors?.jumlah?.[0] ?? res.error);
        return;
      }
      setUnits((prev) => [...prev, ...(res.data ?? [])]);
      setJumlah("1");
    });
  }

  function tambahPermintaan() {
    setUnitError(null);
    const kat = kategori.find((k) => String(k.id) === kategoriId);
    if (!kat) {
      setUnitError("Pilih kategori terlebih dahulu.");
      return;
    }
    const n = Number(jumlah);
    if (!Number.isInteger(n) || n < 1 || n > BATAS.jumlahUnitMax) {
      setUnitError(`Jumlah harus angka 1–${BATAS.jumlahUnitMax}.`);
      return;
    }
    const total = (permintaan.find((p) => p.kategori_id === kat.id)?.jumlah ?? 0) + n;
    if (total > BATAS.jumlahUnitMax) {
      setUnitError(`Jumlah ${kat.nama} maksimal ${BATAS.jumlahUnitMax}.`);
      return;
    }
    setPermintaan((prev) =>
      prev.some((p) => p.kategori_id === kat.id)
        ? prev.map((p) => (p.kategori_id === kat.id ? { ...p, jumlah: total } : p))
        : [...prev, { kategori_id: kat.id, kategori_nama: kat.nama, jumlah: n }],
    );
    setJumlah("1");
  }

  function simpan(formData: FormData) {
    setSaveError(null);
    setFieldErrors({});
    startSaving(async () => {
      // Nama/kontak/unit hanya untuk validasi tampilan; server mengambil ulang dari akun peminjam.
      const res = await buatPeminjaman({
        peminjam_id: isUserRole ? undefined : peminjamId,
        nama_peminjam: dataNama,
        kontak_peminjam: dataKontak,
        divisi_peminjam: dataUnit,
        ruangan: String(formData.get("ruangan") ?? ""),
        keperluan,
        tgl_peminjaman: String(formData.get("tgl_peminjaman") ?? ""),
        tgl_rencana_kembali: String(formData.get("tgl_rencana_kembali") ?? ""),
        aset_ids: isUserRole ? [] : units.map((u) => u.id),
        permintaan: isUserRole ? permintaan.map((p) => ({ kategori_id: p.kategori_id, jumlah: p.jumlah })) : [],
        perlu_pemasangan: perluPemasangan,
      });
      // Kalau berhasil, server action melakukan redirect ke halaman detail.
      if (res && !res.ok) {
        setSaveError(res.error);
        setFieldErrors(res.fieldErrors ?? {});
      }
    });
  }


  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        simpan(new FormData(e.currentTarget));
      }}
      className="grid gap-3 lg:grid-cols-2 lg:items-start lg:gap-4"
      noValidate
    >
      <div className="space-y-3 lg:space-y-4">
        <Card>
          <CardTitle className="mb-3">Data Peminjam</CardTitle>
          {dataAkunKurang && (
            <Alert tone="warning" className="mb-4">
              {isUserRole
                ? `Data akun Anda belum lengkap (${dataAkunKosong.join(", ")} masih kosong). Hubungi admin untuk melengkapinya di Kelola Akun sebelum mengajukan peminjaman.`
                : `Data akun ${dataNama} belum lengkap (${dataAkunKosong.join(", ")} masih kosong). Lengkapi di Kelola Akun terlebih dahulu.`}
            </Alert>
          )}
          <div className="space-y-4">
            {!isUserRole && (
              <Field id="peminjam_id" label="Pilih Peminjam" error={fe("peminjam_id")}>
                {peminjamError ? (
                  <Alert tone="danger">{peminjamError}</Alert>
                ) : peminjamList.length === 0 ? (
                  <InfoNote>Belum ada akun User yang aktif. Buat akun peminjam di Kelola Akun terlebih dahulu.</InfoNote>
                ) : (
                  <PilihPeminjam
                    opsi={peminjamList}
                    value={peminjamId}
                    onChange={setPeminjamId}
                    invalid={!!fe("peminjam_id")}
                  />
                )}
              </Field>
            )}
            <Field id="nama_peminjam" label="Nama Peminjam" error={fe("nama_peminjam")}>
              <Input
                id="nama_peminjam"
                name="nama_peminjam"
                placeholder={isUserRole ? "" : "Pilih peminjam di atas"}
                value={dataNama}
                readOnly
                tabIndex={-1}
                invalid={!!fe("nama_peminjam")}
                className={TERKUNCI}
              />
              {sumber && <p className="mt-1 text-xs text-gray-500">{keteranganTerisi}</p>}
            </Field>
            <Field id="kontak_peminjam" label="Nomor Kontak" error={fe("kontak_peminjam")}>
              <Input
                id="kontak_peminjam"
                name="kontak_peminjam"
                type="tel"
                placeholder={isUserRole ? "" : "Pilih peminjam di atas"}
                value={dataKontak}
                readOnly
                tabIndex={-1}
                invalid={!!fe("kontak_peminjam")}
                className={TERKUNCI}
              />
              {sumber && <p className="mt-1 text-xs text-gray-500">{keteranganTerisi}</p>}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <Field id="divisi_peminjam" label="Unit Peminjam" error={fe("divisi_peminjam")}>
                <Input
                  id="divisi_peminjam"
                  name="divisi_peminjam"
                  placeholder={isUserRole ? "" : "Pilih peminjam di atas"}
                  value={dataUnit}
                  readOnly
                  tabIndex={-1}
                  invalid={!!fe("divisi_peminjam")}
                  className={TERKUNCI}
                />
                {sumber && <p className="mt-1 text-xs text-gray-500">{keteranganTerisi}</p>}
              </Field>
              <Field id="ruangan" label="Ruangan Tempat Peminjaman" error={fe("ruangan")}>
                <Input
                  id="ruangan"
                  name="ruangan"
                  placeholder="Contoh: R. Rapat Lt.2"
                  maxLength={BATAS.ruangan}
                  invalid={!!fe("ruangan")}
                  required
                />
              </Field>
            </div>
            <Field id="keperluan" label="Alasan Peminjaman" error={fe("keperluan")}>
              <Textarea
                id="keperluan"
                name="keperluan"
                placeholder="Jelaskan keperluan peminjaman"
                maxLength={BATAS.keperluan}
                value={keperluan}
                onChange={(e) => setKeperluan(e.target.value)}
                invalid={!!fe("keperluan")}
                required
              />
            </Field>
          </div>
        </Card>

        <Card>
          <CardTitle className="mb-3">Jadwal</CardTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="tgl_peminjaman" label="Tanggal Keluar">
              <DateTimeField
                id="tgl_peminjaman"
                name="tgl_peminjaman"
                defaultValue={defaultKeluar}
                required
                error={fe("tgl_peminjaman")}
              />
            </Field>
            <Field id="tgl_rencana_kembali" label="Tanggal Kembali">
              <DateTimeField
                id="tgl_rencana_kembali"
                name="tgl_rencana_kembali"
                defaultValue={defaultKembali}
                required
                error={fe("tgl_rencana_kembali")}
              />
            </Field>
          </div>
          <p className="mt-2 text-xs text-gray-500">Waktu dalam WITA, format 24 jam.</p>
        </Card>
      </div>

      <div className="space-y-3 lg:sticky lg:top-20 lg:space-y-4">
        <Card>
          <CardTitle className="mb-3">{isUserRole ? "Barang yang Diminta" : "Barang yang Dipinjam"}</CardTitle>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
            <Field id="kategori" label="Kategori">
              <Select id="kategori" value={kategoriId} onChange={(e) => setKategoriId(e.target.value)}>
                <option value="">Pilih kategori</option>
                {kategori.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.nama}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="jumlah" label="Jumlah">
              <Input
                id="jumlah"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={2}
                value={jumlah}
                onChange={(e) => setJumlah(hanyaAngka(e.target.value).slice(0, 2))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (isUserRole) tambahPermintaan();
                    else tambahUnit();
                  }
                }}
              />
            </Field>
          </div>
          <Button
            variant="secondary"
            block
            className="mt-4"
            onClick={isUserRole ? tambahPermintaan : tambahUnit}
            loading={!isUserRole && adding}
          >
            {(isUserRole || !adding) && <LuPlus className="h-4 w-4" aria-hidden />}
            {isUserRole ? "Tambah Barang" : "Tambah Unit"}
          </Button>
          {unitError && (
            <Alert tone="danger" onDismiss={() => setUnitError(null)} className="mt-3">
              {unitError}
            </Alert>
          )}

          {isUserRole && permintaan.length > 0 && (
            <ul className="mt-4 space-y-3" aria-label="Barang diminta">
              {permintaan.map((p) => (
                <li
                  key={p.kategori_id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3.5"
                >
                  <div className="min-w-0">
                    <p className="font-bold break-words text-gray-900">{p.kategori_nama}</p>
                    <p className="text-sm text-gray-500">{p.jumlah} unit</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-800 hover:bg-red-50"
                    onClick={() => setPermintaan((prev) => prev.filter((x) => x.kategori_id !== p.kategori_id))}
                  >
                    Hapus
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {!isUserRole && units.length > 0 && (
            <ul className="mt-4 space-y-3" aria-label="Unit dipilih">
              {units.map((u) => (
                <li key={u.id} data-unit-draft className="rounded-lg border border-gray-200 p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p data-kode-unit className="font-bold text-gray-900">
                        {u.kode_aset}
                      </p>
                      <p className="mt-0.5 text-[15px] break-words text-gray-900">{u.nama_aset}</p>
                      <p className="text-sm text-gray-500">{u.kategori_nama}</p>
                    </div>
                    <Pill tone="green">Ready</Pill>
                  </div>
                  <div className="mt-2 flex justify-end gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setGanti(u)}>
                      <LuArrowLeftRight className="h-4 w-4" aria-hidden />
                      Ganti
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-800 hover:bg-red-50"
                      onClick={() => setUnits((prev) => prev.filter((x) => x.id !== u.id))}
                    >
                      Hapus
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50/70 p-3.5">
            <label className="flex items-start gap-3 cursor-pointer select-none">
              <input
                type="checkbox"
                id="perlu_pemasangan"
                name="perlu_pemasangan"
                checked={perluPemasangan}
                onChange={(e) => setPerluPemasangan(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-700 focus:ring-brand-600"
              />
              <div className="text-sm">
                <span className="font-semibold text-gray-900">Pemasangan oleh tim sarpras</span>
                <span className="ms-1.5 text-xs font-normal text-gray-500">(opsional)</span>
                <p className="mt-0.5 text-xs text-gray-600">
                  Centang bila memerlukan tim Sarpras untuk mengantar dan memasang perangkat di ruangan.
                </p>
              </div>
            </label>
          </div>

          <InfoNote className="mt-4">
            {isUserRole
              ? permintaan.length === 0
                ? "Belum ada barang. Pilih kategori dan jumlah, lalu tekan Tambah Barang. Unit dipilihkan otomatis oleh sistem saat disimpan; Sarpras dapat menyesuaikan sebelum pemasangan."
                : `${permintaan.reduce((s, p) => s + p.jumlah, 0)} unit diminta. Unit dipilihkan otomatis saat disimpan.`
              : units.length === 0
                ? "Belum ada unit. Pilih kategori dan jumlah, lalu tekan Tambah Unit. Sistem mengambil unit tersedia dengan kode terkecil."
                : `${units.length} unit dipilih.`}
          </InfoNote>
          <FieldError>{fe("aset_ids") ?? fe("permintaan")}</FieldError>
        </Card>

        {saveError && (
          <Alert tone="danger" onDismiss={() => setSaveError(null)}>
            {saveError}
          </Alert>
        )}
        <div className="grid grid-cols-2 gap-3">
          <ButtonLink href="/" variant="secondary">
            Batal
          </ButtonLink>
          <Button type="submit" loading={saving} disabled={!sumber || dataAkunKurang || (isUserRole ? permintaan.length === 0 : units.length === 0)}>
            Simpan
          </Button>
        </div>
      </div>

      {ganti && (
        <GantiDraftSheet
          unit={ganti}
          kecuali={units.map((u) => u.id)}
          onClose={() => setGanti(null)}
          onPilih={(baru) => {
            setUnits((prev) => prev.map((u) => (u.id === ganti.id ? baru : u)));
            setGanti(null);
          }}
        />
      )}
    </form>
  );
}

/** Ganti: pilih unit lain yang tersedia di kategori yang sama (aturan 6.1). */
function GantiDraftSheet({
  unit,
  kecuali,
  onClose,
  onPilih,
}: {
  unit: UnitTersedia;
  kecuali: number[];
  onClose: () => void;
  onPilih: (baru: UnitTersedia) => void;
}) {
  const [opsi, setOpsi] = useState<UnitTersedia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pilihan, setPilihan] = useState("");
  const [kecualiAwal] = useState(kecuali);

  useEffect(() => {
    let aktif = true;
    opsiGantiUnit(unit.kategori_id, kecualiAwal).then((res) => {
      if (!aktif) return;
      if (res.ok) setOpsi(res.data ?? []);
      else setError(res.error);
    });
    return () => {
      aktif = false;
    };
  }, [unit.kategori_id, kecualiAwal]);

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Ganti Unit ${unit.kode_aset}`}
      description={`Pilih unit ${unit.kategori_nama} lain yang tersedia`}
      footer={
        <SheetActions>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button
            disabled={!pilihan}
            onClick={() => {
              const baru = opsi?.find((o) => o.id === Number(pilihan));
              if (baru) onPilih(baru);
            }}
          >
            Ganti Unit
          </Button>
        </SheetActions>
      }
    >
      {error && (
        <Alert tone="danger" className="mb-4">
          {error}
        </Alert>
      )}
      {opsi === null && !error ? (
        <p className="flex items-center gap-2 text-sm text-gray-500">
          <Spinner className="h-4 w-4" /> Memuat unit tersedia...
        </p>
      ) : opsi && opsi.length === 0 ? (
        <p className="text-sm text-gray-500">Tidak ada unit lain yang tersedia di kategori ini.</p>
      ) : (
        <Field id="unit_pengganti" label={`Unit pengganti (${unit.kategori_nama})`}>
          <Select
            id="unit_pengganti"
            aria-label={`Ganti ${unit.kode_aset}`}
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

/**
 * Satu kolom untuk mencari sekaligus memilih peminjam (combobox).
 * Ketik nama/unit → daftar yang cocok muncul → klik (atau ↑/↓ + Enter) untuk memilih.
 */
function PilihPeminjam({
  opsi,
  value,
  onChange,
  invalid,
}: {
  opsi: OpsiPeminjam[];
  value: string;
  onChange: (id: string) => void;
  invalid?: boolean;
}) {
  const listId = useId();
  const [cari, setCari] = useState("");
  const [buka, setBuka] = useState(false);
  const [aktif, setAktif] = useState(0);
  const dipilih = opsi.find((p) => p.id === value);
  const label = (p: OpsiPeminjam) => (p.unit ? `${p.nama} — ${p.unit}` : p.nama);

  const kata = cari.trim().toLowerCase();
  const cocok = kata ? opsi.filter((p) => `${p.nama} ${p.unit}`.toLowerCase().includes(kata)) : opsi;

  function pilih(p: OpsiPeminjam) {
    onChange(p.id);
    setCari("");
    setBuka(false);
  }

  return (
    <div className="relative">
      <Input
        id="peminjam_id"
        role="combobox"
        aria-expanded={buka}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={buka && cocok[aktif] ? `${listId}-${aktif}` : undefined}
        placeholder="Ketik nama atau unit peminjam"
        autoComplete="off"
        invalid={invalid}
        value={buka || !dipilih ? cari : label(dipilih)}
        onFocus={() => {
          setBuka(true);
          setAktif(0);
        }}
        onBlur={() => setBuka(false)}
        onChange={(e) => {
          setCari(e.target.value);
          setBuka(true);
          setAktif(0);
          if (value) onChange(""); // mengetik ulang = ganti peminjam
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setBuka(true);
            setAktif((i) => Math.min(i + 1, cocok.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setAktif((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault(); // jangan submit form
            if (buka && cocok[aktif]) pilih(cocok[aktif]);
          } else if (e.key === "Escape") {
            setBuka(false);
          }
        }}
        className={dipilih ? "pr-10" : ""}
      />
      {dipilih && !buka && (
        <button
          type="button"
          onClick={() => {
            onChange("");
            setCari("");
          }}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center text-gray-500 hover:text-gray-900"
          aria-label="Hapus pilihan peminjam"
        >
          <LuX className="h-4 w-4" aria-hidden />
        </button>
      )}
      {buka && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
        >
          {cocok.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-gray-500">Tidak ada peminjam yang cocok.</li>
          ) : (
            cocok.map((p, i) => (
              <li
                key={p.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={p.id === value}
                // mousedown supaya terpilih sebelum input kehilangan fokus (blur menutup daftar)
                onMouseDown={(e) => {
                  e.preventDefault();
                  pilih(p);
                }}
                onMouseEnter={() => setAktif(i)}
                className={cn(
                  "cursor-pointer px-3 py-2 text-sm",
                  i === aktif ? "bg-brand-50" : "",
                  p.id === value ? "font-semibold text-brand-800" : "text-gray-900",
                )}
              >
                <span className="block break-words">{p.nama}</span>
                <span className="block text-xs text-gray-500">
                  {p.unit || "Unit belum diisi"}
                  {p.kontak ? ` · ${p.kontak}` : ""}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
