// Daftar permission (sama dengan seed di migration). Aman diimpor dari client.
export const PERMISSIONS = [
  "dashboard.view",
  "user.view",
  "user.create",
  "user.update",
  "user.toggle-status",
  "role.view",
  "role.manage",
  "kategori.view",
  "kategori.create",
  "kategori.update",
  "kategori.delete",
  "aset.view",
  "aset.create",
  "aset.update",
  "aset.delete",
  "peminjaman.view",
  "peminjaman.create",
  "peminjaman.cancel",
  "peminjaman.extend",
  "peminjaman.update",
  "pemasangan.create",
  "pengembalian.create",
  "riwayat.view",
  "laporan.export",
  "debug.reset",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export function hasPermission(perms: readonly string[], p: Permission) {
  return perms.includes(p);
}

/** Role yang boleh menyimpan Telegram Chat ID (penerima notifikasi bot). Sama dengan migration 20261203000200. */
export const ROLE_TELEGRAM: readonly string[] = ["Administrasi", "Sarana dan Prasarana"];
