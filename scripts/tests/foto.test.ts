// Uji route /foto (unggah, hapus, tampil foto) lewat HTTP dengan cookie sesi asli.
// Jalankan server dulu (npm run build && npx next start -p 3123), lalu: npm run test:foto
import { randomUUID } from "node:crypto";
import { admin, check, cleanupUser, signIn, summary, tempUser } from "./helpers";
import { asetIds, bersihkan, DATA_PEMINJAM, JPEG, jadwal } from "./fixtures";
import { sessionCookie } from "./session";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3123";
const BUCKET = "foto-peminjaman";
// Policy Storage hanya memeriksa pola path, jadi ID palsu cukup untuk uji validasi dan akses.
const ID = 900000 + Math.floor(Math.random() * 90000);
const POLA = new RegExp(`^pemasangan/${ID}/[0-9a-f-]{36}\\.jpg$`);

const blobJpeg = () => new Blob([JPEG], { type: "image/jpeg" });

function unggah(
  cookie: string | undefined,
  f: { jenis?: string; id?: string; file?: Blob; origin?: string },
) {
  const form = new FormData();
  if (f.jenis !== undefined) form.set("jenis", f.jenis);
  if (f.id !== undefined) form.set("id", f.id);
  if (f.file) form.set("file", f.file, "foto.jpg");
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (f.origin) headers.origin = f.origin;
  return fetch(`${BASE}/foto`, { method: "POST", body: form, headers, redirect: "manual" });
}

function lihat(cookie: string | undefined, path: string) {
  return fetch(`${BASE}/foto?path=${encodeURIComponent(path)}`, {
    headers: cookie ? { cookie } : {},
    redirect: "manual",
  });
}

function hapus(cookie: string | undefined, body: unknown) {
  return fetch(`${BASE}/foto`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
    redirect: "manual",
  });
}

const adaDiStorage = async (path: string) => !(await admin.storage.from(BUCKET).download(path)).error;

async function main() {
  console.log(`Uji route /foto (${BASE})`);
  const adm = await tempUser("Administrasi", "fotoadm");
  const sar = await tempUser("Sarana dan Prasarana", "fotosar");
  const usr = await tempUser("User", "fotousr");
  const dibuat: string[] = [];
  try {
    const ca = await sessionCookie(adm.email, adm.password);
    const cs = await sessionCookie(sar.email, sar.password);
    const cu = await sessionCookie(usr.email, usr.password);

    /** Unggah satu foto valid sebagai Sarpras; path dicatat untuk dibersihkan. */
    async function unggahValid() {
      const r = await unggah(cs, { jenis: "pemasangan", id: String(ID), file: blobJpeg() });
      const body = (await r.json()) as { path?: string };
      if (r.status !== 200 || !body.path) throw new Error(`unggah gagal (status ${r.status})`);
      dibuat.push(body.path);
      return body.path;
    }

    await check("Tanpa login: POST, GET, dan DELETE dialihkan ke /login", async () => {
      const hasil = [
        await unggah(undefined, { jenis: "pemasangan", id: String(ID), file: blobJpeg() }),
        await lihat(undefined, `pemasangan/${ID}/${randomUUID()}.jpg`),
        await hapus(undefined, { paths: [`pemasangan/${ID}/${randomUUID()}.jpg`] }),
      ];
      const salah = hasil.filter((r) => !(r.status === 307 && r.headers.get("location")?.endsWith("/login")));
      return salah.length === 0 || `status ${hasil.map((r) => r.status).join(", ")}`;
    });

    await check("Permintaan lintas-origin ditolak (403)", async () => {
      const r = await unggah(cs, {
        jenis: "pemasangan", id: String(ID), file: blobJpeg(), origin: "https://situs-lain.example",
      });
      return r.status === 403 || `status ${r.status}`;
    });

    await check("Tanpa izin: POST dan GET ditolak (403)", async () => {
      const post = await unggah(cu, { jenis: "pemasangan", id: String(ID), file: blobJpeg() });
      const get = await lihat(cu, `pemasangan/${ID}/${randomUUID()}.jpg`);
      return (post.status === 403 && get.status === 403) || `POST ${post.status}, GET ${get.status}`;
    });

    await check("Admin tidak punya izin pemasangan: POST pemasangan → 403", async () => {
      const r = await unggah(ca, { jenis: "pemasangan", id: String(ID), file: blobJpeg() });
      return r.status === 403 || `status ${r.status}`;
    });

    await check("Validasi unggahan: jenis, ID, file, tipe, isi, dan ukuran", async () => {
      const png = new Blob([JPEG], { type: "image/png" });
      const teksPuraPura = new Blob(["bukan gambar"], { type: "image/jpeg" });
      const terlaluBesar = new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: "image/jpeg" });
      const kasus: [string, Promise<Response>][] = [
        ["jenis salah", unggah(cs, { jenis: "lain", id: String(ID), file: blobJpeg() })],
        ["jenis kosong", unggah(cs, { id: String(ID), file: blobJpeg() })],
        ["ID bukan angka", unggah(cs, { jenis: "pemasangan", id: "abc", file: blobJpeg() })],
        ["ID nol", unggah(cs, { jenis: "pemasangan", id: "0", file: blobJpeg() })],
        ["tanpa file", unggah(cs, { jenis: "pemasangan", id: String(ID) })],
        ["tipe PNG", unggah(cs, { jenis: "pemasangan", id: String(ID), file: png })],
        ["isi bukan JPEG", unggah(cs, { jenis: "pemasangan", id: String(ID), file: teksPuraPura })],
        ["lebih dari 5 MB", unggah(cs, { jenis: "pemasangan", id: String(ID), file: terlaluBesar })],
      ];
      const salah: string[] = [];
      for (const [nama, req] of kasus) {
        const r = await req;
        if (r.status !== 400) salah.push(`${nama}: ${r.status}`);
      }
      return salah.length === 0 || salah.join("; ");
    });

    await check("Sarpras: unggah JPEG valid → 200, path dibuat server, file ada di Storage", async () => {
      const path = await unggahValid();
      if (!POLA.test(path)) return `path tidak sesuai pola: ${path}`;
      return (await adaDiStorage(path)) || "file tidak ada di Storage";
    });

    await check("GET: Admin dan Sarpras menerima gambar yang sama (image/jpeg, cache privat)", async () => {
      const path = await unggahValid();
      for (const [nama, cookie] of [["admin", ca], ["sarpras", cs]] as const) {
        const r = await lihat(cookie, path);
        if (r.status !== 200) return `${nama}: status ${r.status}`;
        if (r.headers.get("content-type") !== "image/jpeg") return `${nama}: content-type ${r.headers.get("content-type")}`;
        if (!r.headers.get("cache-control")?.startsWith("private")) return `${nama}: cache-control tidak privat`;
        if (!Buffer.from(await r.arrayBuffer()).equals(JPEG)) return `${nama}: isi gambar berbeda`;
      }
      return true;
    });

    await check("GET: path tidak valid atau path traversal → 400", async () => {
      const salah: string[] = [];
      for (const p of [
        "",
        "../../etc/passwd",
        `pemasangan/${ID}/../../x.jpg`,
        `pemasangan/${ID}/abc.jpg`,
        `pemasangan/${ID}/${randomUUID()}.png`,
        `lain/${ID}/${randomUUID()}.jpg`,
      ]) {
        const r = await lihat(cs, p);
        if (r.status !== 400) salah.push(`"${p}": ${r.status}`);
      }
      return salah.length === 0 || salah.join("; ");
    });

    await check("GET: foto yang tidak ada → 404", async () => {
      const r = await lihat(cs, `pemasangan/${ID}/${randomUUID()}.jpg`);
      return r.status === 404 || `status ${r.status}`;
    });

    await check("DELETE: foto milik sendiri yang belum tercatat terhapus; path tidak valid → 400", async () => {
      const path = await unggahValid();
      const r = await hapus(cs, { paths: [path] });
      const body = (await r.json()) as { removed?: number };
      if (r.status !== 200 || body.removed !== 1) return `status ${r.status}, removed ${body.removed}`;
      if (await adaDiStorage(path)) return "file masih ada di Storage";
      const buruk = await hapus(cs, { paths: ["../../x.jpg"] });
      const kosong = await hapus(cs, { paths: [] });
      return (buruk.status === 400 && kosong.status === 400) || `path buruk ${buruk.status}, kosong ${kosong.status}`;
    });

    await check("DELETE: foto yang sudah tercatat pada pemasangan tidak ikut terhapus", async () => {
      const a = await signIn(adm.email, adm.password);
      const s = await signIn(sar.email, sar.password);
      const [unit] = await asetIds(a, ["TI-LPT-003"]);
      const { data, error } = await a.rpc("buat_peminjaman", { ...DATA_PEMINJAM, ...jadwal(), p_aset_ids: [unit] });
      if (error) return error.message;
      const pid = data![0].id;
      try {
        const { data: rid } = await s.rpc("reservasi_id_kejadian", { p_jenis: "pemasangan", p_peminjaman_id: pid });
        const up = await unggah(cs, { jenis: "pemasangan", id: String(rid), file: blobJpeg() });
        const { path } = (await up.json()) as { path: string };
        const { data: det } = await s.from("detail_peminjaman").select("id").eq("peminjaman_id", pid).single();
        const sp = await s.rpc("simpan_pemasangan", {
          p_peminjaman_id: pid, p_pemasangan_id: rid!, p_units: [{ detail_id: det!.id, kondisi_keluar: "baik" }], p_foto: [path],
        });
        if (sp.error) return sp.error.message;
        const r = await hapus(cs, { paths: [path] });
        const body = (await r.json()) as { removed?: number };
        if (body.removed !== 0) return `removed ${body.removed}, seharusnya 0`;
        return (await adaDiStorage(path)) || "foto tercatat ikut terhapus";
      } finally {
        await bersihkan([pid], ["TI-LPT-003"]);
      }
    });
  } finally {
    if (dibuat.length) await admin.storage.from(BUCKET).remove(dibuat);
    await cleanupUser(adm.id);
    await cleanupUser(sar.id);
    await cleanupUser(usr.id);
  }
  summary();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
