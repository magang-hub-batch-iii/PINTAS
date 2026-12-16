// Uji booking berbasis tanggal pada perpanjangan, koreksi tanggal, tukar unit, dan ubah barang: npm run test:booking-ubah
import { admin, check, cleanupUser, signIn, summary, tempUser, type Db } from "./helpers";
import { asetIds, bersihkan, DATA_PEMINJAM, unggahFoto } from "./fixtures";

const ASET_UJI = ["TI-PRJ-001", "TI-PRJ-002"];
const T0 = Date.now();
const jam = (n: number) => new Date(T0 + n * 3600_000).toISOString();

function rentang(dariJam: number, sampaiJam: number) {
  return { p_tgl_peminjaman: jam(dariJam), p_tgl_rencana_kembali: jam(sampaiJam) };
}

/** Koreksi manual: semua isian diambil dari data sekarang, lalu ditimpa `timpa`. */
async function ubah(db: Db, id: number, timpa: { p_tgl_peminjaman?: string; p_tgl_rencana_kembali?: string }) {
  const { data: p } = await admin.from("peminjaman").select("*").eq("id", id).single();
  return db.rpc("ubah_peminjaman", {
    p_peminjaman_id: id,
    p_nama_peminjam: p!.nama_peminjam,
    p_divisi_peminjam: p!.divisi_peminjam,
    p_kontak_peminjam: p!.kontak_peminjam,
    p_ruangan: p!.ruangan,
    p_keperluan: p!.keperluan,
    p_tgl_peminjaman: p!.tgl_peminjaman,
    p_tgl_rencana_kembali: p!.tgl_rencana_kembali,
    p_status: p!.status,
    ...timpa,
  });
}

async function main() {
  console.log("Uji booking tanggal: perpanjangan, koreksi, tukar unit, ubah barang (database + storage)");
  const adm = await tempUser("Administrasi", "uadm");
  const sar = await tempUser("Sarana dan Prasarana", "usar");
  const dibuat: number[] = [];

  try {
    const a = await signIn(adm.email, adm.password);
    const s = await signIn(sar.email, sar.password);
    const [prj1, prj2] = await asetIds(a, ASET_UJI);
    const { data: kat } = await a.from("kategori").select("id").eq("nama", "Proyektor").single();
    const PRJ = kat!.id;

    const buat = async (aset: number[], dari: number, sampai: number) => {
      const { data, error } = await a.rpc("buat_peminjaman", { ...DATA_PEMINJAM, ...rentang(dari, sampai), p_aset_ids: aset });
      if (error) throw error;
      dibuat.push(data![0].id);
      return data![0];
    };

    // A: TI-PRJ-001 dipasang sekarang sampai +4 jam. B: TI-PRJ-001 untuk +24..+48 jam (booking berikutnya).
    const A = await buat([prj1], 0, 4);
    const { data: detA } = await s.from("detail_peminjaman").select("id").eq("peminjaman_id", A.id);
    const { data: rid } = await s.rpc("reservasi_id_kejadian", { p_jenis: "pemasangan", p_peminjaman_id: A.id });
    const foto = await unggahFoto(s, "pemasangan", rid!, 1);
    const { error: ePasang } = await s.rpc("simpan_pemasangan", {
      p_peminjaman_id: A.id, p_pemasangan_id: rid!,
      p_units: detA!.map((d) => ({ detail_id: d.id, kondisi_keluar: "baik" })), p_foto: foto,
    });
    if (ePasang) throw ePasang;
    const B = await buat([prj1], 24, 48);

    await check("Perpanjangan yang menabrak booking berikutnya ditolak dan menyebut kodenya", async () => {
      const { error } = await a.rpc("perpanjang_peminjaman", {
        p_peminjaman_id: A.id, p_tgl_rencana_kembali: jam(30), p_alasan: "Uji bentrok",
      });
      return (!!error?.message.includes("bentrok") && error.message.includes(B.kode_peminjaman)) || `error: ${error?.message}`;
    });

    await check("Perpanjangan yang selesai sebelum booking berikutnya berhasil", async () => {
      const { data, error } = await a.rpc("perpanjang_peminjaman", {
        p_peminjaman_id: A.id, p_tgl_rencana_kembali: jam(20), p_alasan: "Uji perpanjangan aman",
      });
      if (error) return error.message;
      dibuat.push(data![0].id);
      return true;
    });

    await check("Koreksi: menggeser tanggal booking hingga menabrak perpanjangan ditolak", async () => {
      const { error } = await ubah(a, B.id, { p_tgl_peminjaman: jam(10), p_tgl_rencana_kembali: jam(34) });
      return !!error?.message.includes("bentrok") || `error: ${error?.message}`;
    });

    await check("Koreksi: menggeser tanggal booking hingga bersebelahan dengan perpanjangan berhasil", async () => {
      const { error } = await ubah(a, B.id, { p_tgl_peminjaman: jam(20), p_tgl_rencana_kembali: jam(44) });
      return !error || error.message;
    });

    // C: TI-PRJ-002 pada +30..+40 jam (tumpang tindih dengan B yang kini +20..+44).
    const C = await buat([prj2], 30, 40);

    await check("Tukar unit: unit pengganti yang bentrok pada rentang booking ditolak", async () => {
      const { data: d } = await admin.from("detail_peminjaman").select("id").eq("peminjaman_id", B.id).single();
      const { error } = await s.rpc("ubah_unit_peminjaman", { p_detail_id: d!.id, p_aset_baru_id: prj2 });
      return !!error?.message.includes("sudah tidak tersedia") || `error: ${error?.message}`;
    });

    // E: TI-PRJ-002 untuk +100..+110 jam, jauh setelah semua booking lain.
    const E = await buat([prj2], 100, 110);

    await check("Tukar unit: unit yang sedang dipinjam tetapi bebas pada rentang booking boleh dipakai", async () => {
      const { data: d } = await admin.from("detail_peminjaman").select("id").eq("peminjaman_id", E.id).single();
      const { error } = await s.rpc("ubah_unit_peminjaman", { p_detail_id: d!.id, p_aset_baru_id: prj1 });
      if (error) return error.message;
      const { data: sesudah } = await admin.from("detail_peminjaman").select("aset_id").eq("id", d!.id).single();
      return sesudah!.aset_id === prj1 || JSON.stringify(sesudah);
    });

    await check("Ubah barang: tambah unit yang bentrok pada rentang peminjaman ditolak", async () => {
      const { error } = await a.rpc("ubah_item_peminjaman", {
        p_peminjaman_id: C.id, p_permintaan: [{ kategori_id: PRJ, jumlah: 2 }],
      });
      return !!error?.message.includes("Hanya tersedia") || `error: ${error?.message}`;
    });

    await check("Ubah barang: tambah unit yang bebas pada rentang peminjaman berhasil", async () => {
      const { data, error } = await a.rpc("ubah_item_peminjaman", {
        p_peminjaman_id: E.id, p_permintaan: [{ kategori_id: PRJ, jumlah: 2 }],
      });
      if (error) return error.message;
      return data?.[0]?.ditambah === "TI-PRJ-002" || JSON.stringify(data);
    });
  } finally {
    await bersihkan(dibuat, ASET_UJI);
    await cleanupUser(adm.id);
    await cleanupUser(sar.id);
  }
  summary();
}

main().catch(async (e) => {
  console.error(e);
  await admin.from("aset").update({ status: "tersedia", kondisi: "baik" }).in("kode_aset", ASET_UJI);
  process.exit(1);
});
