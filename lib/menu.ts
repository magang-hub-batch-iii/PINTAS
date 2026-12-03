import type { Permission } from "@/lib/permissions";

export type MenuIcon = "dashboard" | "baru" | "riwayat" | "aset" | "kategori" | "akun";
/** `permission`: cukup salah satu. */
export type MenuItem = { href: string; label: string; permission: Permission[]; icon: MenuIcon };

// Halaman Debug sengaja tidak ada di menu; tetap bisa dibuka lewat URL /debug.
// Role & Permission digabung ke halaman Kelola Akun (tab).
export const MENU: MenuItem[] = [
  { href: "/", label: "Dashboard", permission: ["dashboard.view"], icon: "dashboard" },
  { href: "/peminjaman/baru", label: "Peminjaman Baru", permission: ["peminjaman.create"], icon: "baru" },
  { href: "/riwayat", label: "Riwayat", permission: ["riwayat.view"], icon: "riwayat" },
  { href: "/aset", label: "Data Barang", permission: ["aset.view"], icon: "aset" },
  { href: "/kategori", label: "Kategori", permission: ["kategori.view"], icon: "kategori" },
  { href: "/akun", label: "Kelola Akun", permission: ["user.view", "role.view"], icon: "akun" },
];

export function menuFor(permissions: readonly string[], roleNama?: string) {
  if (roleNama === "User") {
    return [
      { href: "/", label: "Portal Peminjaman", permission: ["peminjaman.create"] as Permission[], icon: "dashboard" as MenuIcon },
      { href: "/peminjaman/baru", label: "Peminjaman Baru", permission: ["peminjaman.create"] as Permission[], icon: "baru" as MenuIcon },
      { href: "/riwayat", label: "Riwayat Saya", permission: ["peminjaman.create"] as Permission[], icon: "riwayat" as MenuIcon },
    ];
  }
  return MENU.filter((m) => m.permission.some((p) => permissions.includes(p)));
}

/**
 * Maksimal lima menu untuk tab bar bawah (Android / layar tanpa sidebar):
 * - Administrasi: Dashboard, Data Barang, Peminjaman Baru, Riwayat, Kelola Akun
 * - Sarpras: Dashboard, Data Barang, Riwayat, Kategori
 * - User: Portal Peminjaman, Peminjaman Baru, Riwayat Saya
 * Menu akun (avatar) tidak berisi menu navigasi, hanya info akun dan tombol keluar.
 */
export function tabsFor(menu: MenuItem[]) {
  const urutan: MenuIcon[] = ["dashboard", "aset", "baru", "riwayat", "akun", "kategori"];
  const tabs = urutan
    .map((i) => menu.find((m) => m.icon === i))
    .filter((m): m is MenuItem => !!m)
    .slice(0, 5);
  return { tabs };
}
