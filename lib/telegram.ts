import "server-only";

/**
 * Utilitas pengiriman pesan Telegram via Bot API.
 * Hanya dijalankan di sisi server (server action / route handler).
 *
 * Setup:
 *  1. Buat bot lewat @BotFather → dapatkan TELEGRAM_BOT_TOKEN
 *  2. Setiap staf Sarpras perlu memulai percakapan dengan bot (@namabot /start)
 *     agar bot mengetahui chat_id mereka.
 *  3. Simpan chat_id masing-masing staf di kolom telegram_chat_id tabel staff_it.
 */

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

export type TelegramPesan = {
  chatId: string;
  teks: string;
};

/**
 * Kirim satu pesan Telegram ke satu chat_id.
 * Gagal secara senyap (tidak melempar exception) agar tidak memblokir alur utama.
 */
async function kirimSatu(chatId: string, teks: string): Promise<void> {
  if (!BOT_TOKEN) {
    console.warn("[Telegram] TELEGRAM_BOT_TOKEN belum diatur, pesan tidak dikirim.");
    return;
  }
  try {
    const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: teks,
        parse_mode: "HTML",
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      console.error("[Telegram] Gagal kirim ke", chatId, body);
    }
  } catch (err) {
    console.error("[Telegram] Error kirim ke", chatId, err);
  }
}

/**
 * Kirim pesan ke banyak chat_id sekaligus (paralel).
 * Hanya chat_id yang tidak kosong yang dikirimi.
 */
export async function kirimNotifikasiTelegram(chatIds: string[], teks: string): Promise<void> {
  const aktif = chatIds.filter(Boolean);
  if (!aktif.length) return;
  await Promise.all(aktif.map((id) => kirimSatu(id, teks)));
}

// ─────────────────────────────────────────────
// Template pesan standar
// ─────────────────────────────────────────────

type InfoPeminjaman = {
  kodePeminjaman: string;
  namaPeminjam: string;
  divisi: string;
  ruangan: string;
  barang: string;        // daftar unit, mis. "TI-LPT-001, TI-PRY-002"
  tglPeminjaman: string; // sudah diformat WITA
  tglRencanaKembali: string;
  linkDetail: string;    // URL lengkap ke halaman detail, mis. https://...
};

export function pesanPengajuanBaru(info: InfoPeminjaman): string {
  return (
    `🔔 <b>Pengajuan Peminjaman Baru</b>\n\n` +
    `📋 Kode: <b>${info.kodePeminjaman}</b>\n` +
    `👤 Peminjam: ${info.namaPeminjam} (${info.divisi})\n` +
    `📍 Ruangan: ${info.ruangan}\n` +
    `📦 Barang: ${info.barang}\n` +
    `📅 Keluar: ${info.tglPeminjaman}\n` +
    `🔙 Rencana kembali: ${info.tglRencanaKembali}\n\n` +
    `Silakan pasang perangkat sesuai jadwal.\n` +
    `🔗 <a href="${info.linkDetail}">Lihat detail</a>`
  );
}

export function pesanPemasanganSelesai(info: InfoPeminjaman & { dicatatOleh: string }): string {
  return (
    `✅ <b>Pemasangan Selesai</b>\n\n` +
    `📋 Kode: <b>${info.kodePeminjaman}</b>\n` +
    `👤 Peminjam: ${info.namaPeminjam} (${info.divisi})\n` +
    `📍 Ruangan: ${info.ruangan}\n` +
    `📦 Barang: ${info.barang}\n` +
    `🔙 Rencana kembali: ${info.tglRencanaKembali}\n` +
    `🧑‍🔧 Dipasang oleh: ${info.dicatatOleh}\n\n` +
    `Status peminjaman berubah menjadi <b>Dipinjam</b>.\n` +
    `🔗 <a href="${info.linkDetail}">Lihat detail</a>`
  );
}

export function pesanPengembalianSelesai(
  info: InfoPeminjaman & { dicatatOleh: string; kondisi: string },
): string {
  return (
    `📥 <b>Pengembalian Dicatat</b>\n\n` +
    `📋 Kode: <b>${info.kodePeminjaman}</b>\n` +
    `👤 Peminjam: ${info.namaPeminjam} (${info.divisi})\n` +
    `📍 Ruangan: ${info.ruangan}\n` +
    `📦 Barang: ${info.barang}\n` +
    `📊 Kondisi kembali: ${info.kondisi}\n` +
    `🧑‍🔧 Dicatat oleh: ${info.dicatatOleh}\n\n` +
    `Status peminjaman berubah menjadi <b>Selesai</b>.\n` +
    `🔗 <a href="${info.linkDetail}">Lihat detail</a>`
  );
}

/** Escape teks bebas (mis. alasan) supaya aman untuk parse_mode HTML. */
function escapeHtml(teks: string): string {
  return teks.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function pesanPembatalan(
  info: Omit<InfoPeminjaman, "tglPeminjaman" | "tglRencanaKembali"> & { dibatalkanOleh: string; alasan: string },
): string {
  return (
    `❌ <b>Peminjaman Dibatalkan</b>\n\n` +
    `📋 Kode: <b>${info.kodePeminjaman}</b>\n` +
    `👤 Peminjam: ${info.namaPeminjam} (${info.divisi})\n` +
    `📍 Ruangan: ${info.ruangan}\n` +
    `📦 Barang: ${info.barang}\n` +
    `🙋 Dibatalkan oleh: ${info.dibatalkanOleh}\n` +
    `📝 Alasan: ${escapeHtml(info.alasan)}\n\n` +
    `Unit kembali tersedia.\n` +
    `🔗 <a href="${info.linkDetail}">Lihat detail</a>`
  );
}

export function pesanBarangDiubah(
  info: Omit<InfoPeminjaman, "tglPeminjaman" | "tglRencanaKembali"> & {
    ditambah: string;
    dihapus: string;
    diubahOleh: string;
  },
): string {
  return (
    `✏️ <b>Barang Peminjaman Diubah</b>\n\n` +
    `📋 Kode: <b>${info.kodePeminjaman}</b>\n` +
    `👤 Peminjam: ${info.namaPeminjam} (${info.divisi})\n` +
    `📍 Ruangan: ${info.ruangan}\n` +
    `➕ Ditambah: ${info.ditambah}\n` +
    `➖ Dihapus: ${info.dihapus}\n` +
    `📦 Barang sekarang: ${info.barang}\n` +
    `🙋 Diubah oleh: ${info.diubahOleh}\n\n` +
    `Siapkan unit sesuai daftar terbaru.\n` +
    `🔗 <a href="${info.linkDetail}">Lihat detail</a>`
  );
}
