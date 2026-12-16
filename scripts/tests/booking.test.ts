// Uji jaring pengaman booking (unit rusak/hilang sebelum dipasang): npm run test:booking
import { admin, check, cleanupUser, signIn, summary, tempUser } from "./helpers";
import { asetIds, bersihkan, DATA_PEMINJAM, unggahFoto } from "./fixtures";

const ASET_UJI = ["TI-LPT-001", "TI-LPT-002", "TI-LPT-003"];
const T0 = Date.now();

function rentang(dariJam: number, sampaiJam: number) {
  return {
    p_tgl_peminjaman: new Date(T0 + dariJam * 3600_000).toISOString(),
    p_tgl_rencana_kembali: new Date(T0 + sampaiJam * 3600_000).toISOString(),
  };
}

async function setStatus(id: number, status: "tersedia" | "dalam_perbaikan" | "hilang") {
  const { error } = await admin.from("aset").update({ status }).eq("id", id);
  if (error) throw new Error(error.message);
}

async function main() {
  console.log("Uji jaring pengaman booking (database)");
  const adm = await tempUser("Administrasi", "badm");
  const sar = await tempUser("Sarana dan Prasarana", "bsar");
  const dibuat: number[] = [];

  try {
    const a = await signIn(adm.email, adm.password);
    const s = await signIn(sar.email, sar.password);
    const [lpt1, lpt2, lpt3] = await asetIds(a, ASET_UJI);

    // B1 memegang TI-LPT-001 pada +24..+48 jam.
    const { data: b1, error: e1 } = await a.rpc("buat_peminjaman", { ...DATA_PEMINJAM, ...rentang(24, 48), p_aset_ids: [lpt1] });
    if (e1) throw e1;
    const pid1 = b1![0].id;
    dibuat.push(pid1);
    const detail1 = async () => {
      const { data } = await admin.from("detail_peminjaman").select("id, aset_id, perlu_ganti_unit").eq("peminjaman_id", pid1).single();
      return data!;
    };

    await check("Unit rusak: booking mendatang otomatis pindah ke unit bebas (kode terkecil)", async () => {
      await setStatus(lpt1, "dalam_perbaikan");
      const d = await detail1();
      return (d.aset_id === lpt2 && !d.perlu_ganti_unit) || JSON.stringify(d);
    });

    await check("Penggantian otomatis dicatat di log dan diberitahukan ke peminjam & Sarpras", async () => {
      const { data: log } = await admin.from("log_peminjaman").select("keterangan").eq("peminjaman_id", pid1).like("keterangan", "%otomatis diganti%");
      const { data: nPeminjam } = await a.from("notifikasi").select("pesan").eq("peminjaman_id", pid1).like("pesan", "%diganti dengan TI-LPT-002%");
      const { data: nSarpras } = await s.from("notifikasi").select("pesan").eq("peminjaman_id", pid1).like("pesan", "%otomatis diganti%");
      return (log?.length === 1 && nPeminjam?.length === 1 && nSarpras?.length === 1) ||
        JSON.stringify({ log: log?.length, nPeminjam: nPeminjam?.length, nSarpras: nSarpras?.length });
    });

    // B2 mengambil TI-LPT-003 pada rentang yang sama → tidak ada lagi unit bebas.
    const { data: b2, error: e2 } = await a.rpc("buat_peminjaman", { ...DATA_PEMINJAM, ...rentang(24, 48), p_aset_ids: [lpt3] });
    if (e2) throw e2;
    const pid2 = b2![0].id;
    dibuat.push(pid2);

    await check("Tanpa pengganti: booking ditandai perlu_ganti_unit, TIDAK dibatalkan, Sarpras diberi tahu", async () => {
      await setStatus(lpt2, "hilang");
      const d = await detail1();
      const { data: p } = await admin.from("peminjaman").select("status").eq("id", pid1).single();
      const { data: n } = await s.from("notifikasi").select("pesan").eq("peminjaman_id", pid1).like("pesan", "%Perlu unit pengganti%");
      return (d.aset_id === lpt2 && d.perlu_ganti_unit && p!.status === "diajukan" && n?.length === 1) ||
        JSON.stringify({ d, status: p?.status, notif: n?.length });
    });

    await check("Booking lain pada unit yang tidak bermasalah tidak terpengaruh", async () => {
      const { data } = await admin.from("detail_peminjaman").select("aset_id, perlu_ganti_unit").eq("peminjaman_id", pid2).single();
      return (data!.aset_id === lpt3 && !data!.perlu_ganti_unit) || JSON.stringify(data);
    });

    await check("Pemasangan unit yang tidak tersedia ditolak dengan pesan jelas", async () => {
      const { data: rid } = await s.rpc("reservasi_id_kejadian", { p_jenis: "pemasangan", p_peminjaman_id: pid1 });
      const foto = await unggahFoto(s, "pemasangan", rid!, 1);
      const d = await detail1();
      const { error } = await s.rpc("simpan_pemasangan", {
        p_peminjaman_id: pid1, p_pemasangan_id: rid!, p_units: [{ detail_id: d.id, kondisi_keluar: "baik" }], p_foto: foto,
      });
      await s.storage.from("foto-peminjaman").remove(foto);
      return !!error?.message.includes("belum bisa dipasang") || `error: ${error?.message}`;
    });

    await check("Menukar unit (ubah_unit_peminjaman) menghapus tanda perlu_ganti_unit", async () => {
      await setStatus(lpt1, "tersedia");
      const before = await detail1();
      const { error } = await s.rpc("ubah_unit_peminjaman", { p_detail_id: before.id, p_aset_baru_id: lpt1 });
      if (error) return error.message;
      const d = await detail1();
      return (d.aset_id === lpt1 && !d.perlu_ganti_unit) || JSON.stringify(d);
    });

    await check("Unit pulih (kembali tersedia) menghapus tanda pada booking yang menunggunya", async () => {
      await setStatus(lpt1, "hilang"); // tidak ada pengganti lagi → ditandai
      const ditandai = await detail1();
      await setStatus(lpt1, "tersedia");
      const pulih = await detail1();
      return (ditandai.perlu_ganti_unit && !pulih.perlu_ganti_unit) || JSON.stringify({ ditandai, pulih });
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
