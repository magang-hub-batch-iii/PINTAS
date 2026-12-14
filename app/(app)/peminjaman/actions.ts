"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  authorize,
  dbErrorMessage,
  runAction,
  validationError,
  type ActionResult,
} from "@/lib/action";
import { witaInputToIso, formatWita } from "@/lib/datetime";
import { STATUS_PEMINJAMAN_LIST, type StatusPeminjaman } from "@/lib/labels";
import { BATAS, namaOrang, nomorKontak, teks } from "@/lib/validation";
import { createAdminClient } from "@/lib/supabase/admin";
import { kirimNotifikasiTelegram, pesanBarangDiubah, pesanPembatalan, pesanPengajuanBaru } from "@/lib/telegram";

const HARI_MS = 24 * 3600_000;
import { createClient } from "@/lib/supabase/server";

export type UnitTersedia = {
  id: number;
  kode_aset: string;
  nama_aset: string;
  kategori_id: number;
  kategori_nama: string;
};

const idSchema = z.coerce.number().int().positive();
const idsSchema = z.array(idSchema).max(200);

const isoSchema = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Tanggal tidak valid.");

/**
 * Opsi untuk aksi Ganti/Ubah (Sarpras): unit lain yang tersedia di kategori yang sama.
 * Bila tanggal peminjaman diberikan, hanya unit yang bebas pada rentang itu yang ditampilkan.
 */
export async function opsiGantiUnit(
  kategoriId: number,
  kecuali: number[],
  tglMulai?: string,
  tglSelesai?: string,
): Promise<ActionResult<UnitTersedia[]>> {
  return runAction<UnitTersedia[]>(async () => {
    await authorize("pemasangan.create");
    const kid = idSchema.parse(kategoriId);
    const ids = idsSchema.parse(kecuali);
    const mulai = tglMulai ? isoSchema.parse(tglMulai) : undefined;
    const selesai = tglSelesai ? isoSchema.parse(tglSelesai) : undefined;

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("aset_tersedia", {
      p_kategori_id: kid,
      p_kecuali_aset: ids,
      p_mulai: mulai,
      p_selesai: selesai,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    return { ok: true, data: data ?? [] };
  });
}

export type KategoriPadaRentang = { id: number; nama: string; tersedia: number };

/**
 * Form peminjaman: kategori yang masih punya unit bebas pada rentang tanggal yang dipilih
 * (format WITA yyyy-MM-ddTHH:mm). Dipanggil ulang setiap tanggal keluar/kembali berubah.
 */
export async function kategoriPadaRentang(
  tglKeluar: string,
  tglKembali: string,
): Promise<ActionResult<KategoriPadaRentang[]>> {
  return runAction<KategoriPadaRentang[]>(async () => {
    await authorize(["peminjaman.create", "peminjaman.update"]);
    let mulai: string;
    let selesai: string;
    try {
      mulai = witaInputToIso(tglKeluar);
      selesai = witaInputToIso(tglKembali);
    } catch {
      return { ok: false, error: "Tanggal/jam tidak valid." };
    }
    if (new Date(selesai).getTime() <= new Date(mulai).getTime()) {
      return { ok: false, error: "Tanggal kembali harus setelah tanggal keluar." };
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("kategori_tersedia", { p_mulai: mulai, p_selesai: selesai });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    return { ok: true, data: (data ?? []).map((k) => ({ id: k.id, nama: k.nama, tersedia: k.jumlah_tersedia })) };
  });
}

/** Sarpras: tukar unit dengan unit lain di kategori yang sama sebelum pemasangan (unit lama tetap tersedia). */
export async function ubahUnitPeminjaman(detailId: number, asetBaruId: number): Promise<ActionResult> {
  return runAction(async () => {
    await authorize("pemasangan.create");
    const parsed = z.object({ detailId: idSchema, asetBaruId: idSchema }).safeParse({ detailId, asetBaruId });
    if (!parsed.success) return validationError(parsed.error);

    const supabase = await createClient();
    const { error } = await supabase.rpc("ubah_unit_peminjaman", {
      p_detail_id: parsed.data.detailId,
      p_aset_baru_id: parsed.data.asetBaruId,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };

    refresh();
    return { ok: true, message: "Unit berhasil diubah." };
  });
}

const ubahItemSchema = z.object({
  peminjamanId: idSchema,
  // Kondisi akhir per kategori; jumlah 0 = kategori dihapus.
  permintaan: z
    .array(
      z.object({
        kategori_id: idSchema,
        jumlah: z.coerce
          .number("Jumlah harus angka.")
          .int("Jumlah harus bilangan bulat.")
          .min(0, "Jumlah minimal 0.")
          .max(BATAS.jumlahUnitMax, `Jumlah maksimal ${BATAS.jumlahUnitMax}.`),
      }),
    )
    .max(20),
});

/**
 * Administrasi & User (pencatat/peminjam): ubah barang per kategori sebelum pemasangan.
 * Unit dipilihkan / dilepas oleh sistem. Minimal 1 unit; bila unit kurang, tidak ada yang disimpan.
 */
export async function ubahItemPeminjaman(input: z.input<typeof ubahItemSchema>): Promise<ActionResult> {
  return runAction(async () => {
    // Izin per peminjaman (pencatat/peminjam) dicek di database.
    const user = await authorize(["peminjaman.update", "peminjaman.create"]);
    const parsed = ubahItemSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
    const { peminjamanId, permintaan } = parsed.data;
    if (permintaan.reduce((s, p) => s + p.jumlah, 0) < 1) {
      return {
        ok: false,
        error: "Peminjaman harus memiliki minimal 1 unit. Jika tidak jadi meminjam, gunakan Batalkan Peminjaman.",
      };
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("ubah_item_peminjaman", {
      p_peminjaman_id: peminjamanId,
      p_permintaan: permintaan,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    const hasil = data?.[0];

    // ── Notifikasi Telegram ke Sarpras (pemasangan.create) ──────────────
    const admin = createAdminClient();
    const { data: chatRows } = await admin.rpc("telegram_chat_ids_by_permission", {
      p_permission: "pemasangan.create",
    });
    const chatIds = (chatRows ?? []).map((r: { chat_id: string }) => r.chat_id);
    if (chatIds.length > 0) {
      const [{ data: pmj }, { data: detailRows }] = await Promise.all([
        admin
          .from("peminjaman")
          .select("kode_peminjaman, nama_peminjam, divisi_peminjam, ruangan")
          .eq("id", peminjamanId)
          .single(),
        admin.from("detail_peminjaman").select("aset:aset_id(kode_aset)").eq("peminjaman_id", peminjamanId),
      ]);
      if (pmj) {
        const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
        await kirimNotifikasiTelegram(
          chatIds,
          pesanBarangDiubah({
            kodePeminjaman: pmj.kode_peminjaman,
            namaPeminjam: pmj.nama_peminjam,
            divisi: pmj.divisi_peminjam,
            ruangan: pmj.ruangan,
            barang:
              (detailRows ?? [])
                .map((r: { aset: { kode_aset: string } | null }) => r.aset?.kode_aset)
                .filter(Boolean)
                .join(", ") || "-",
            ditambah: hasil?.ditambah || "-",
            dihapus: hasil?.dihapus || "-",
            diubahOleh: `${user.nama} (${user.roleNama})`,
            linkDetail: `${appUrl}/peminjaman/${peminjamanId}`,
          }),
        );
      }
    }
    // ────────────────────────────────────────────────────────────────────

    refresh();
    return { ok: true, message: "Barang peminjaman berhasil diubah." };
  });
}

/** Tanggal WITA (yyyy-MM-ddTHH:mm) → ISO; tambahkan issue bila tidak valid. */
function keIso(v: string, ctx: z.RefinementCtx, path: string): string {
  try {
    return witaInputToIso(v);
  } catch {
    ctx.addIssue({ code: "custom", message: "Tanggal/jam tidak valid. Format: dd/mm/yyyy jj:mm.", path: [path] });
    return z.NEVER;
  }
}

const permintaanItemSchema = z.object({
  kategori_id: idSchema,
  jumlah: z.coerce
    .number("Jumlah harus angka.")
    .int("Jumlah harus bilangan bulat.")
    .min(1, "Jumlah minimal 1.")
    .max(BATAS.jumlahUnitMax, `Jumlah maksimal ${BATAS.jumlahUnitMax}.`),
});

const dataPeminjamSchema = z.object({
  nama_peminjam: namaOrang("Nama peminjam"),
  kontak_peminjam: nomorKontak,
  divisi_peminjam: teks("Divisi", BATAS.divisi),
  ruangan: teks("Ruangan", BATAS.ruangan),
  keperluan: teks("Keperluan", BATAS.keperluan),
  // Administrasi & User hanya mengirim kategori + jumlah; unit dipilihkan sistem (kode terkecil yang tersedia).
  permintaan: z.array(permintaanItemSchema).max(20).optional().default([]),
  perlu_pemasangan: z.boolean().optional().default(true),
});

// Jadwal divalidasi terpisah supaya error tanggal tetap tampil walaupun kolom lain juga salah
// (refinement zod tidak berjalan bila objek yang sama sudah punya error).
const jadwalSchema = z
  .object({
    tgl_peminjaman: z.string().min(1, "Tanggal keluar wajib diisi."),
    tgl_rencana_kembali: z.string().min(1, "Tanggal rencana kembali wajib diisi."),
  })
  .transform((v, ctx) => ({
    tgl_peminjaman: keIso(v.tgl_peminjaman, ctx, "tgl_peminjaman"),
    tgl_rencana_kembali: keIso(v.tgl_rencana_kembali, ctx, "tgl_rencana_kembali"),
  }))
  .superRefine((v, ctx) => {
    const keluar = new Date(v.tgl_peminjaman).getTime();
    const kembali = new Date(v.tgl_rencana_kembali).getTime();
    if (keluar < Date.now() - BATAS.mundurMaksHari * HARI_MS) {
      ctx.addIssue({
        code: "custom",
        path: ["tgl_peminjaman"],
        message: `Tanggal keluar paling lama ${BATAS.mundurMaksHari} hari ke belakang.`,
      });
    }
    if (kembali <= keluar) {
      ctx.addIssue({ code: "custom", path: ["tgl_rencana_kembali"], message: "Rencana kembali harus setelah tanggal keluar." });
    } else if (kembali - keluar > BATAS.durasiMaksHari * HARI_MS) {
      ctx.addIssue({
        code: "custom",
        path: ["tgl_rencana_kembali"],
        message: `Lama peminjaman maksimal ${BATAS.durasiMaksHari} hari.`,
      });
    }
  });

type PeminjamanInputData = z.input<typeof dataPeminjamSchema> &
  z.input<typeof jadwalSchema> & {
    /** Admin: id akun User yang dipilih sebagai peminjam. Diabaikan untuk role User. */
    peminjam_id?: string;
  };

export type PeminjamanInput = PeminjamanInputData;

export async function buatPeminjaman(input: PeminjamanInput): Promise<ActionResult> {
  const result = await runAction<{ id: number }>(async () => {
    const user = await authorize("peminjaman.create");
    const supabase = await createClient();
    let peminjamId: string | undefined;
    // Role User: data peminjam selalu dari akun (staff_it), isian dari browser diabaikan.
    if (user.roleNama !== "User") {
      // Admin wajib memilih peminjam dari daftar akun User; datanya diambil dari akun tersebut.
      const pid = z.uuid().safeParse(input.peminjam_id);
      if (!pid.success) {
        return { ok: false, error: "Periksa kembali isian Anda.", fieldErrors: { peminjam_id: ["Pilih peminjam terlebih dahulu."] } };
      }
      const { data: daftar, error: errDaftar } = await supabase.rpc("daftar_peminjam");
      if (errDaftar) return { ok: false, error: dbErrorMessage(errDaftar) };
      const akun = (daftar ?? []).find((p) => p.id === pid.data);
      if (!akun) {
        return { ok: false, error: "Periksa kembali isian Anda.", fieldErrors: { peminjam_id: ["Peminjam tidak ditemukan atau sudah non-aktif."] } };
      }
      const nama = akun.nama?.trim() ?? "";
      const kontak = akun.kontak?.trim() ?? "";
      const unit = akun.unit?.trim() ?? "";
      if (!nama || !kontak || !unit) {
        return { ok: false, error: `Data akun ${nama || "peminjam"} belum lengkap (nama, kontak, atau unit). Lengkapi di Kelola Akun.` };
      }
      peminjamId = akun.id;
      input = { ...input, nama_peminjam: nama, kontak_peminjam: kontak, divisi_peminjam: unit };
    } else {
      const nama = user.nama?.trim() ?? "";
      const kontak = user.kontak?.trim() ?? "";
      const unit = user.unit?.trim() ?? "";
      if (!nama || !kontak || !unit) {
        return {
          ok: false,
          error: "Data akun Anda belum lengkap (nama, kontak, atau unit). Hubungi admin untuk melengkapinya di Kelola Akun.",
        };
      }
      input = { ...input, nama_peminjam: nama, kontak_peminjam: kontak, divisi_peminjam: unit };
    }
    const dataP = dataPeminjamSchema.safeParse(input);
    const jadwal = jadwalSchema.safeParse(input);
    if (!dataP.success || !jadwal.success) {
      const issues = [...(dataP.error?.issues ?? []), ...(jadwal.error?.issues ?? [])];
      return validationError(new z.ZodError(issues));
    }
    const d = { ...dataP.data, ...jadwal.data };

    // Kategori + jumlah → sistem memilihkan unit (kode terkecil yang tersedia). Minimal 1 unit.
    if (d.permintaan.length === 0) {
      return { ok: false, error: "Periksa kembali isian Anda.", fieldErrors: { permintaan: ["Tambahkan minimal satu barang."] } };
    }
    const asetIds: number[] = [];
    for (const row of d.permintaan) {
      const { data: unit, error: errUnit } = await supabase.rpc("ambil_unit_tersedia", {
        p_kategori_id: row.kategori_id,
        p_jumlah: row.jumlah,
        p_kecuali_aset: asetIds,
        // Unit dipilih menurut rentang tanggal: booking di tanggal lain tidak menghalangi.
        p_mulai: d.tgl_peminjaman,
        p_selesai: d.tgl_rencana_kembali,
      });
      if (errUnit) {
        return { ok: false, error: "Periksa kembali isian Anda.", fieldErrors: { permintaan: [dbErrorMessage(errUnit)] } };
      }
      asetIds.push(...(unit ?? []).map((u: { id: number }) => u.id));
    }

    const { data, error } = await supabase.rpc("buat_peminjaman", {
      p_nama_peminjam: d.nama_peminjam,
      p_divisi_peminjam: d.divisi_peminjam,
      p_kontak_peminjam: d.kontak_peminjam,
      p_ruangan: d.ruangan,
      p_keperluan: d.keperluan,
      p_tgl_peminjaman: d.tgl_peminjaman,
      p_tgl_rencana_kembali: d.tgl_rencana_kembali,
      p_aset_ids: asetIds,
      p_perlu_pemasangan: d.perlu_pemasangan,
      p_peminjam_id: peminjamId,
    });
    if (error || !data?.[0]) return { ok: false, error: error ? dbErrorMessage(error) : "Gagal menyimpan." };

    // ── Notifikasi Telegram ke semua Sarpras aktif ──────────────────────
    const peminjamanId = data[0].id;
    const kodePeminjaman = data[0].kode_peminjaman;
    const admin = createAdminClient();

    // Ambil chat_id staf dengan permission pemasangan.create (= Sarpras)
    const { data: chatRows } = await admin.rpc("telegram_chat_ids_by_permission", {
      p_permission: "pemasangan.create",
    });
    const chatIds = (chatRows ?? []).map((r: { chat_id: string }) => r.chat_id);

    if (chatIds.length > 0) {
      // Ambil nama unit yang baru dibuat untuk pesan
      const { data: detailRows } = await admin
        .from("detail_peminjaman")
        .select("aset:aset_id(kode_aset)")
        .eq("peminjaman_id", peminjamanId);
      const namaBarang =
        (detailRows ?? [])
          .map((r: { aset: { kode_aset: string } | null }) => r.aset?.kode_aset)
          .filter(Boolean)
          .join(", ") || d.keperluan;

      const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
      await kirimNotifikasiTelegram(
        chatIds,
        pesanPengajuanBaru({
          kodePeminjaman,
          namaPeminjam: d.nama_peminjam,
          divisi: d.divisi_peminjam,
          ruangan: d.ruangan,
          barang: namaBarang,
          tglPeminjaman: formatWita(d.tgl_peminjaman),
          tglRencanaKembali: formatWita(d.tgl_rencana_kembali),
          linkDetail: `${appUrl}/peminjaman/${peminjamanId}`,
        }),
      );
    }
    // ────────────────────────────────────────────────────────────────────

    return { ok: true, data: { id: peminjamanId } };
  });

  if (result.ok && result.data) redirect(`/peminjaman/${result.data.id}?baru=1`);
  return result.ok ? { ok: true } : result;
}

export async function batalkanPeminjaman(id: number, alasan: string): Promise<ActionResult> {
  return runAction(async () => {
    // Admin & Sarpras punya peminjaman.cancel; pencatat/peminjam (role User) cukup peminjaman.create.
    // Database (batalkan_peminjaman) yang memutuskan boleh tidaknya untuk peminjaman ini.
    const user = await authorize(["peminjaman.cancel", "peminjaman.create"]);
    const pid = idSchema.parse(id);
    const cek = teks("Alasan pembatalan", BATAS.alasan).safeParse(alasan ?? "");
    if (!cek.success) return { ok: false, error: cek.error.issues[0].message, fieldErrors: { alasan: [cek.error.issues[0].message] } };
    const alasanBersih = cek.data;

    const supabase = await createClient();
    const { error } = await supabase.rpc("batalkan_peminjaman", {
      p_peminjaman_id: pid,
      p_alasan: alasanBersih,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };

    // ── Notifikasi Telegram ke Administrasi (peminjaman.view) ────────────
    const admin = createAdminClient();
    const { data: chatRows } = await admin.rpc("telegram_chat_ids_by_permission", {
      p_permission: "peminjaman.view",
    });
    const chatIds = (chatRows ?? []).map((r: { chat_id: string }) => r.chat_id);
    if (chatIds.length > 0) {
      const [{ data: pmj }, { data: detailRows }] = await Promise.all([
        admin
          .from("peminjaman")
          .select("kode_peminjaman, nama_peminjam, divisi_peminjam, ruangan")
          .eq("id", pid)
          .single(),
        admin.from("detail_peminjaman").select("aset:aset_id(kode_aset)").eq("peminjaman_id", pid),
      ]);
      if (pmj) {
        const namaBarang =
          (detailRows ?? [])
            .map((r: { aset: { kode_aset: string } | null }) => r.aset?.kode_aset)
            .filter(Boolean)
            .join(", ") || "-";
        const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
        await kirimNotifikasiTelegram(
          chatIds,
          pesanPembatalan({
            kodePeminjaman: pmj.kode_peminjaman,
            namaPeminjam: pmj.nama_peminjam,
            divisi: pmj.divisi_peminjam,
            ruangan: pmj.ruangan,
            barang: namaBarang,
            dibatalkanOleh: `${user.nama} (${user.roleNama})`,
            alasan: alasanBersih,
            linkDetail: `${appUrl}/peminjaman/${pid}`,
          }),
        );
      }
    }
    // ────────────────────────────────────────────────────────────────────

    refresh();
    return { ok: true, message: "Peminjaman dibatalkan. Unit kembali tersedia." };
  });
}

const perpanjangSchema = z.object({
  peminjamanId: idSchema,
  tgl_rencana_kembali: z.string().min(1, "Tanggal rencana kembali baru wajib diisi."),
  alasan: teks("Alasan perpanjangan", BATAS.alasan),
});

export async function perpanjangPeminjaman(input: z.input<typeof perpanjangSchema>): Promise<ActionResult> {
  const result = await runAction<{ id: number }>(async () => {
    await authorize("peminjaman.extend");
    const parsed = perpanjangSchema.safeParse(input);
    // Cek tanggal terpisah supaya error tanggal & alasan tampil bersamaan.
    const errTgl: string[] = [];
    let tgl = "";
    try {
      tgl = witaInputToIso(String(input?.tgl_rencana_kembali ?? ""));
      const t = new Date(tgl).getTime();
      if (t <= Date.now()) errTgl.push("Rencana kembali baru harus setelah waktu sekarang.");
      else if (t > Date.now() + BATAS.durasiMaksHari * HARI_MS) {
        errTgl.push(`Perpanjangan maksimal ${BATAS.durasiMaksHari} hari dari sekarang.`);
      }
    } catch {
      errTgl.push("Tanggal/jam tidak valid. Format: dd/mm/yyyy jj:mm.");
    }
    if (!parsed.success || errTgl.length) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of parsed.error?.issues ?? []) (fieldErrors[issue.path.join(".")] ??= []).push(issue.message);
      if (errTgl.length) fieldErrors.tgl_rencana_kembali = errTgl;
      return { ok: false, error: "Periksa kembali isian Anda.", fieldErrors };
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc("perpanjang_peminjaman", {
      p_peminjaman_id: parsed.data.peminjamanId,
      p_tgl_rencana_kembali: tgl,
      p_alasan: parsed.data.alasan,
    });
    if (error || !data?.[0]) return { ok: false, error: error ? dbErrorMessage(error) : "Gagal memperpanjang." };
    return { ok: true, data: { id: data[0].id } };
  });

  if (result.ok && result.data) redirect(`/peminjaman/${result.data.id}?perpanjangan=1`);
  return result.ok ? { ok: true } : result;
}

// ---------------------------------------------------------------------
// Koreksi riwayat (Administrasi): ubah data peminjam, jadwal, dan status.
// ---------------------------------------------------------------------
const ubahSchema = z
  .object({
    peminjamanId: idSchema,
    nama_peminjam: namaOrang("Nama peminjam"),
    kontak_peminjam: nomorKontak,
    divisi_peminjam: teks("Divisi", BATAS.divisi),
    ruangan: teks("Ruangan", BATAS.ruangan),
    keperluan: teks("Keperluan", BATAS.keperluanDb),
    status: z.enum(STATUS_PEMINJAMAN_LIST as [StatusPeminjaman, ...StatusPeminjaman[]], "Status tidak valid."),
    keterangan: z
      .string()
      .trim()
      .max(BATAS.alasan, `Keterangan maksimal ${BATAS.alasan} karakter.`)
      .optional()
      .transform((v) => v || null),
  });

const jadwalUbahSchema = z
  .object({
    tgl_peminjaman: z.string().min(1, "Tanggal keluar wajib diisi."),
    tgl_rencana_kembali: z.string().min(1, "Tanggal rencana kembali wajib diisi."),
  })
  .transform((v, ctx) => ({
    tgl_peminjaman: keIso(v.tgl_peminjaman, ctx, "tgl_peminjaman"),
    tgl_rencana_kembali: keIso(v.tgl_rencana_kembali, ctx, "tgl_rencana_kembali"),
  }))
  .superRefine((v, ctx) => {
    if (new Date(v.tgl_rencana_kembali).getTime() <= new Date(v.tgl_peminjaman).getTime()) {
      ctx.addIssue({ code: "custom", path: ["tgl_rencana_kembali"], message: "Rencana kembali harus setelah tanggal keluar." });
    }
  });

export type UbahPeminjamanInput = z.input<typeof ubahSchema> & z.input<typeof jadwalUbahSchema>;

export async function ubahPeminjaman(input: UbahPeminjamanInput): Promise<ActionResult> {
  const result = await runAction<{ id: number }>(async () => {
    await authorize("peminjaman.update");
    const dataP = ubahSchema.safeParse(input);
    const jadwal = jadwalUbahSchema.safeParse(input);
    if (!dataP.success || !jadwal.success) {
      const issues = [...(dataP.error?.issues ?? []), ...(jadwal.error?.issues ?? [])];
      return validationError(new z.ZodError(issues));
    }
    const d = { ...dataP.data, ...jadwal.data };

    // Status harus sesuai jadwal (aturan yang sama dicek ulang di database).
    const lewat = new Date(d.tgl_rencana_kembali).getTime() <= Date.now();
    if (d.status === "terlambat" && !lewat) {
      return {
        ok: false,
        error: "Periksa kembali isian Anda.",
        fieldErrors: { status: ["Status Terlambat hanya untuk rencana kembali yang sudah lewat."] },
      };
    }
    if ((d.status === "diajukan" || d.status === "dipinjam") && lewat) {
      return {
        ok: false,
        error: "Periksa kembali isian Anda.",
        fieldErrors: { status: ["Rencana kembali sudah lewat, pilih status Terlambat."] },
      };
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc("ubah_peminjaman", {
      p_peminjaman_id: d.peminjamanId,
      p_nama_peminjam: d.nama_peminjam,
      p_divisi_peminjam: d.divisi_peminjam,
      p_kontak_peminjam: d.kontak_peminjam,
      p_ruangan: d.ruangan,
      p_keperluan: d.keperluan,
      p_tgl_peminjaman: d.tgl_peminjaman,
      p_tgl_rencana_kembali: d.tgl_rencana_kembali,
      p_status: d.status,
      p_keterangan: d.keterangan ?? undefined,
    });
    if (error) return { ok: false, error: dbErrorMessage(error) };
    return { ok: true, data: { id: d.peminjamanId } };
  });

  if (result.ok && result.data) redirect(`/peminjaman/${result.data.id}?diubah=1`);
  return result.ok ? { ok: true } : result;
}
