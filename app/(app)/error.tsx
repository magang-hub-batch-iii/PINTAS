"use client";

import { useEffect } from "react";
import { Button, ButtonLink } from "@/components/ui";

/** Error tak terduga di halaman aplikasi: tampilkan pesan, jangan biarkan halaman menggantung. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[50dvh] max-w-md flex-col items-center justify-center px-6 py-16 text-center">
      <p className="text-5xl font-bold text-brand-700">Oops</p>
      <h1 className="mt-3 text-xl font-bold text-gray-900">Terjadi kesalahan</h1>
      <p className="mt-2 text-sm text-gray-500">Halaman ini gagal dimuat. Coba lagi, atau kembali ke Dashboard.</p>
      <div className="mt-6 flex gap-2">
        <Button type="button" onClick={() => reset()}>
          Coba Lagi
        </Button>
        <ButtonLink href="/" variant="secondary">
          Kembali ke Dashboard
        </ButtonLink>
      </div>
    </div>
  );
}
