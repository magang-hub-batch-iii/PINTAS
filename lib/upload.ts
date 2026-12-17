// Unggah foto lewat server aplikasi (route /foto). Browser tidak berhubungan langsung dengan Supabase;
// login, izin, dan validasi file diperiksa di server.
import type { JenisFoto } from "@/lib/foto";

const SESI_BERAKHIR = "Sesi Anda berakhir. Silakan login kembali.";

/** Baca balasan JSON dari /foto. Balasan non-JSON atau redirect berarti sesi sudah berakhir (proxy mengalihkan ke /login). */
async function bacaBalasan<T>(res: Response): Promise<T> {
  const jenis = res.headers.get("content-type") ?? "";
  if (res.redirected || !jenis.includes("application/json")) throw new Error(SESI_BERAKHIR);
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? "Permintaan gagal.");
  return body;
}

export async function uploadPhotos(
  jenis: JenisFoto,
  id: number,
  blobs: Blob[],
  onProgress?: (done: number) => void,
): Promise<string[]> {
  const paths: string[] = [];
  try {
    for (const blob of blobs) {
      const form = new FormData();
      form.set("jenis", jenis);
      form.set("id", String(id));
      form.set("file", new File([blob], "foto.jpg", { type: "image/jpeg" }));
      const res = await fetch("/foto", { method: "POST", body: form });
      const { path } = await bacaBalasan<{ path: string }>(res).catch((e: Error) => {
        throw new Error(`Gagal mengunggah foto: ${e.message}`);
      });
      paths.push(path);
      onProgress?.(paths.length);
    }
    return paths;
  } catch (e) {
    // Kegagalan pembersihan tidak boleh menimpa error aslinya.
    await removePhotos(paths).catch(() => {});
    throw e;
  }
}

/** Hapus foto yang sudah terunggah tetapi gagal disimpan. */
export async function removePhotos(paths: string[]) {
  if (!paths.length) return;
  const res = await fetch("/foto", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paths }),
  });
  await bacaBalasan<{ removed: number }>(res);
}
