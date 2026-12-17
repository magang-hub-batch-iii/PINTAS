// Foto peminjaman lewat server aplikasi, bukan langsung dari browser ke Supabase.
// Memakai klien Supabase milik pengguna (bukan service role), jadi policy Storage tetap berlaku
// sebagai lapis kedua setelah pemeriksaan izin di sini.
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import {
  BUCKET_FOTO,
  isJpeg,
  JENIS_FOTO,
  MAKS_BYTE_FOTO,
  POLA_PATH_FOTO,
  type JenisFoto,
} from "@/lib/foto";
import type { Permission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

const IZIN_UNGGAH: Record<JenisFoto, Permission> = {
  pemasangan: "pemasangan.create",
  pengembalian: "pengembalian.create",
};
const IZIN_LIHAT: Permission[] = ["peminjaman.view", "riwayat.view"];

const idSchema = z.coerce.number().int().positive();
const hapusSchema = z.object({
  paths: z.array(z.string().regex(POLA_PATH_FOTO)).min(1).max(30),
});

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const galat = (status: number, error: string) => json({ error }, status);

/** Route handler tidak punya perlindungan CSRF bawaan seperti Server Actions: tolak permintaan lintas-origin. */
function asalTidakSama(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

async function userAtauGalat(): Promise<{ user: CurrentUser } | { res: Response }> {
  const user = await getCurrentUser();
  if (!user) return { res: galat(401, "Sesi Anda berakhir. Silakan login kembali.") };
  return { user };
}

/** Unggah satu foto. Body: FormData { jenis, id, file }. Path dibuat di server. */
export async function POST(request: NextRequest) {
  if (asalTidakSama(request)) return galat(403, "Permintaan ditolak.");
  const a = await userAtauGalat();
  if ("res" in a) return a.res;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return galat(400, "Data unggahan tidak valid.");
  }

  const jenis = form.get("jenis");
  if (typeof jenis !== "string" || !(JENIS_FOTO as readonly string[]).includes(jenis)) {
    return galat(400, "Jenis foto tidak valid.");
  }
  if (!a.user.permissions.includes(IZIN_UNGGAH[jenis as JenisFoto])) {
    return galat(403, "Anda tidak punya izin untuk mengunggah foto ini.");
  }
  const id = idSchema.safeParse(form.get("id"));
  if (!id.success) return galat(400, "ID tidak valid.");

  const file = form.get("file");
  if (!(file instanceof File)) return galat(400, "File foto tidak ditemukan.");
  if (file.size < 1 || file.size > MAKS_BYTE_FOTO) return galat(400, "Ukuran foto harus antara 1 byte dan 5 MB.");
  if (file.type !== "image/jpeg") return galat(400, "Foto harus berformat JPEG.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isJpeg(bytes)) return galat(400, "Isi file bukan gambar JPEG.");

  const path = `${jenis}/${id.data}/${crypto.randomUUID()}.jpg`;
  const supabase = await createClient();
  const { error } = await supabase.storage
    .from(BUCKET_FOTO)
    .upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) return galat(400, "Gagal mengunggah foto.");
  return json({ path });
}

/** Hapus foto yang sudah terunggah tapi gagal disimpan. Body: { paths }. RLS: hanya milik sendiri yang belum tercatat. */
export async function DELETE(request: NextRequest) {
  if (asalTidakSama(request)) return galat(403, "Permintaan ditolak.");
  const a = await userAtauGalat();
  if ("res" in a) return a.res;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return galat(400, "Data tidak valid.");
  }
  const parsed = hapusSchema.safeParse(body);
  if (!parsed.success) return galat(400, "Daftar path foto tidak valid.");

  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(BUCKET_FOTO).remove(parsed.data.paths);
  if (error) return galat(400, "Gagal menghapus foto.");
  return json({ removed: data?.length ?? 0 });
}

/** Tampilkan satu foto. Query: ?path={jenis}/{id}/{uuid}.jpg. */
export async function GET(request: NextRequest) {
  const a = await userAtauGalat();
  if ("res" in a) return a.res;
  if (!IZIN_LIHAT.some((p) => a.user.permissions.includes(p))) return galat(403, "Akses ditolak.");

  const path = request.nextUrl.searchParams.get("path") ?? "";
  if (!POLA_PATH_FOTO.test(path)) return galat(400, "Path foto tidak valid.");

  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(BUCKET_FOTO).download(path);
  if (error || !data) return galat(404, "Foto tidak ditemukan.");

  return new Response(await data.arrayBuffer(), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
