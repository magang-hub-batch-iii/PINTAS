// Konstanta dan helper foto peminjaman. Aman diimpor dari client maupun server.

export const BUCKET_FOTO = "foto-peminjaman";

/** Sama dengan file_size_limit bucket (5 MB). */
export const MAKS_BYTE_FOTO = 5 * 1024 * 1024;

export const JENIS_FOTO = ["pemasangan", "pengembalian"] as const;
export type JenisFoto = (typeof JENIS_FOTO)[number];

/** Pola yang sama dengan policy Storage: {jenis}/{id}/{uuid}.jpg */
export const POLA_PATH_FOTO = /^(pemasangan|pengembalian)\/[0-9]+\/[0-9a-f-]{36}\.jpg$/;

/** URL halaman aplikasi untuk menampilkan foto (query, bukan path berekstensi, agar proxy tetap memperbarui sesi). */
export function urlFoto(path: string): string {
  return `/foto?path=${encodeURIComponent(path)}`;
}

/** File JPEG selalu diawali FF D8 FF. */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
