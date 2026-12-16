/**
 * Booking berbasis tanggal lewat UI: dua user meminjam kategori yang sama pada tanggal berbeda.
 * Jalankan: npm run build && npx playwright test booking-tanggal
 * Prasyarat: data demo (aset TI-* tersedia/baik) dan belum ada peminjaman aktif untuk kategori Proyektor.
 *
 *  1. User A meminjam SEMUA unit Proyektor pada rentang W1 → berhasil.
 *  2. User B membuka form dengan rentang W1 yang sama → Proyektor tidak ditawarkan.
 *  3. User B mengganti jadwal ke W2 (setelah W1) → Proyektor ditawarkan lagi, dan peminjaman berhasil.
 */
import { expect, test, type Page } from "@playwright/test";
import { db, HARI, JAM, witaInput } from "./support";

test.describe.configure({ mode: "serial" });

const PASSWORD = "Test-Pass-12345";
const KATEGORI = "Proyektor";

type Akun = { id: string; email: string; nama: string };
let userA: Akun;
let userB: Akun;
let kategoriId: number;
let jumlahUnit: number;
const peminjamanDibuat: number[] = [];

async function buatUser(tag: string): Promise<Akun> {
  const email = `e2e.booking.${tag}.${Date.now()}@example.test`;
  const nama = `E2E Booking ${tag.toUpperCase()}`;
  const { data: role } = await db.from("roles").select("id").eq("nama", "User").single();
  const { data, error } = await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  const { error: e2 } = await db
    .from("staff_it")
    .insert({ id: data.user.id, nama, email, role_id: role!.id, unit: "Instalasi Uji", kontak: "081234567890" });
  if (e2) throw e2;
  return { id: data.user.id, email, nama };
}

async function login(page: Page, akun: Akun) {
  await page.goto("/login");
  await page.locator("#email").fill(akun.email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** Isi jadwal; urutan keluar → kembali supaya tidak sempat berstatus tidak valid. */
async function isiJadwal(page: Page, keluar: string, kembali: string) {
  await page.locator("#tgl_peminjaman").fill(keluar);
  await page.locator("#tgl_rencana_kembali").fill(kembali);
}

async function pinjamSemuaProyektor(page: Page) {
  await page.locator("#kategori").selectOption(String(kategoriId));
  await page.locator("#jumlah").fill(String(jumlahUnit));
  await page.getByRole("button", { name: "Tambah Barang" }).click();
  await page.getByRole("button", { name: "Simpan" }).click();
  await page.waitForURL(/\/peminjaman\/\d+/);
  const id = Number(new URL(page.url()).pathname.split("/").pop());
  peminjamanDibuat.push(id);
  return id;
}

test.beforeAll(async () => {
  const { data: k } = await db.from("kategori").select("id").eq("nama", KATEGORI).single();
  kategoriId = k!.id;
  const { count } = await db
    .from("aset")
    .select("id", { count: "exact", head: true })
    .eq("kategori_id", kategoriId)
    .eq("status", "tersedia");
  jumlahUnit = count ?? 0;
  expect(jumlahUnit, `Butuh unit ${KATEGORI} berstatus tersedia`).toBeGreaterThan(0);
  [userA, userB] = [await buatUser("a"), await buatUser("b")];
});

test.afterAll(async () => {
  if (peminjamanDibuat.length) await db.from("peminjaman").delete().in("id", peminjamanDibuat);
  for (const u of [userA, userB]) if (u) await db.auth.admin.deleteUser(u.id);
});

const W1 = { keluar: () => witaInput(2 * HARI), kembali: () => witaInput(2 * HARI + 4 * JAM) };
const W2 = { keluar: () => witaInput(4 * HARI), kembali: () => witaInput(4 * HARI + 4 * JAM) };

test("User A meminjam semua Proyektor pada rentang W1", async ({ page }) => {
  await login(page, userA);
  await page.goto("/peminjaman/baru");
  await page.locator("#ruangan").fill("R. Uji A");
  await page.locator("#keperluan").fill("Uji booking tanggal A");
  await isiJadwal(page, W1.keluar(), W1.kembali());
  await expect(page.locator("#kategori")).toContainText(KATEGORI);
  await pinjamSemuaProyektor(page);

  const { data } = await db.from("peminjaman").select("status").eq("id", peminjamanDibuat[0]).single();
  expect(data?.status).toBe("diajukan");
});

test("User B: Proyektor tidak ditawarkan pada W1, tersedia lagi pada W2", async ({ page }) => {
  await login(page, userB);
  await page.goto("/peminjaman/baru");
  await page.locator("#ruangan").fill("R. Uji B");
  await page.locator("#keperluan").fill("Uji booking tanggal B");

  // W1 bentrok dengan User A → kategori Proyektor hilang dari daftar.
  await isiJadwal(page, W1.keluar(), W1.kembali());
  await expect(page.locator("#kategori")).not.toContainText(KATEGORI);

  // W2 setelah W1 → Proyektor kembali tersedia, peminjaman berhasil.
  await isiJadwal(page, W2.keluar(), W2.kembali());
  await expect(page.locator("#kategori")).toContainText(KATEGORI);
  await pinjamSemuaProyektor(page);

  const { data } = await db.from("peminjaman").select("status").eq("id", peminjamanDibuat[1]).single();
  expect(data?.status).toBe("diajukan");
});

test("Kedua peminjaman memegang unit yang sama pada tanggal berbeda", async () => {
  const { data } = await db.from("detail_peminjaman").select("peminjaman_id, aset_id").in("peminjaman_id", peminjamanDibuat);
  const unitA = (data ?? []).filter((d) => d.peminjaman_id === peminjamanDibuat[0]).map((d) => d.aset_id).sort();
  const unitB = (data ?? []).filter((d) => d.peminjaman_id === peminjamanDibuat[1]).map((d) => d.aset_id).sort();
  expect(unitA).toHaveLength(jumlahUnit);
  expect(unitB).toEqual(unitA);
});
