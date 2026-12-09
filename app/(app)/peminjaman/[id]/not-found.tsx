import { ButtonLink } from "@/components/ui";

/** Dipakai saat id peminjaman tidak ada (atau tidak boleh dilihat), tetap di dalam tampilan aplikasi. */
export default function PeminjamanNotFound() {
  return (
    <div className="mx-auto flex min-h-[50dvh] max-w-md flex-col items-center justify-center px-6 py-16 text-center">
      <p className="text-5xl font-bold text-brand-700">404</p>
      <h1 className="mt-3 text-xl font-bold text-gray-900">Peminjaman tidak ditemukan</h1>
      <p className="mt-2 text-sm text-gray-500">
        Data peminjaman yang Anda buka tidak ada, sudah dihapus, atau tidak dapat Anda akses.
      </p>
      <ButtonLink href="/" className="mt-6">
        Kembali ke Dashboard
      </ButtonLink>
    </div>
  );
}
