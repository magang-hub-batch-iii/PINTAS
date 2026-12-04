# Deployment PINTAS di VM Debian

Panduan ini menjelaskan cara menjalankan PINTAS di server Linux, dari VM yang masih kosong sampai aplikasi bisa dibuka dari perangkat lain di jaringan yang sama. Lingkungan yang dipakai adalah VM **Debian 13** dengan jaringan **bridge**, tanpa domain, diakses lewat `http://<IP-VM>`.

## Gambaran arsitektur

```
Perangkat pengguna (browser, satu jaringan dengan VM)
        │  HTTP :80
        ▼
┌──────────────────────── VM Debian 13 ────────────────────────┐
│  ufw  ── hanya port SSH dan 80 yang terbuka                  │
│   │                                                          │
│   ▼                                                          │
│  Nginx :80  (reverse proxy, header keamanan, gzip)           │
│   │                                                          │
│   ▼                                                          │
│  Next.js  127.0.0.1:3000  (service systemd "pintas",         │
│                            berjalan sebagai user "pintas")   │
└───────────────────────────────┬──────────────────────────────┘
                                │  HTTPS (internet)
                                ▼
            Supabase (Postgres, Auth, Storage, pg_cron)
            Telegram Bot API (opsional)
```

Di VM hanya ada satu proses aplikasi, yaitu Next.js. Database, login, penyimpanan foto, dan penanda keterlambatan otomatis (pg_cron) semuanya berjalan di Supabase. Karena itu VM wajib punya akses internet keluar. Browser pengguna juga mengunggah foto langsung ke Supabase Storage, jadi perangkat pengguna pun perlu akses internet.

Next.js hanya mendengarkan di `127.0.0.1`, sehingga tidak bisa diakses langsung dari luar. Semua permintaan masuk lewat Nginx di port 80.

## Kebutuhan

| Komponen | Keterangan |
|---|---|
| Sistem operasi | Debian 13 (diuji dengan 13.8.0) |
| CPU / RAM | Minimal 2 vCPU dan 2 GB RAM. `npm run build` butuh sekitar 2 GB. Kalau RAM kurang, tambahkan swap (lihat di bawah). |
| Disk | Sekitar 3 GB kosong untuk kode, `node_modules`, dan hasil build |
| Jaringan | Mode bridge, akses internet keluar ke Supabase, npm, dan GitHub |
| Akun | User dengan akses `sudo` atau root |
| Data | Project Supabase sudah dibuat, migration sudah di-push, dan akun admin sudah di-seed |

Migration (`npm run db:push`) dan seeder (`npm run seed:admin`, `npm run seed:demo`) dijalankan dari laptop developer sesuai README utama, bukan dari server. Server hanya menjalankan aplikasinya.

## Isi folder `deploy/`

| File | Dipasang ke | Fungsi |
|---|---|---|
| `scripts/setup-server.sh` | dijalankan sekali | Memasang paket, Node.js, user `pintas`, clone repo, firewall, service, dan Nginx |
| `scripts/deploy.sh` | dijalankan setiap update | Tarik kode terbaru, build, restart, cek aplikasi merespons |
| `systemd/pintas.service` | `/etc/systemd/system/pintas.service` | Menjalankan aplikasi sebagai service |
| `nginx/pintas.conf` | `/etc/nginx/sites-available/pintas` | Reverse proxy dari port 80 ke aplikasi |
| `env/pintas.env.example` | `/etc/pintas/pintas.env` | Template variabel environment produksi |

Lokasi penting di VM:

| Lokasi | Isi |
|---|---|
| `/opt/pintas/app` | Kode aplikasi (clone repository), milik user `pintas` |
| `/etc/pintas/pintas.env` | Variabel environment asli. Izin `640`, pemilik `root:pintas`. **Tidak pernah masuk Git.** |
| `/var/log/nginx/pintas.*.log` | Log akses dan error Nginx |
| `journalctl -u pintas` | Log aplikasi Next.js |

## Instalasi dari nol

### 1. Siapkan VM

Pasang Debian 13 dengan jaringan bridge. Setelah login, cek IP VM:

```bash
ip a
```

Catat IP pada antarmuka utama, misalnya `192.168.1.20`.

Kalau `sudo` belum terpasang (terjadi bila password root diisi saat instalasi Debian), masuk sebagai root dengan `su -`, lalu jalankan perintah di bawah tanpa awalan `sudo`.

### 2. Ambil repository dan jalankan setup

```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/magang-hub-batch-iii/PINTAS.git
cd PINTAS
sudo bash deploy/scripts/setup-server.sh
```

Skrip ini aman dijalankan ulang. Langkah yang sudah selesai dilewati, dan file env yang sudah diisi tidak ditimpa.

Variabel yang bisa diubah saat menjalankan:

| Variabel | Bawaan | Kapan diubah |
|---|---|---|
| `BRANCH` | `main` | Menguji branch lain, misalnya `BRANCH=infra/deployment` |
| `SSH_PORT` | `22` | SSH memakai port lain. **Ubah ini sebelum menjalankan skrip lewat SSH**, karena firewall akan aktif. |
| `NODE_MAJOR` | `22` | Mengikuti versi Node di `.github/workflows/ci.yml` |

### 3. Isi file environment

```bash
sudo nano /etc/pintas/pintas.env
```

| Variabel | Wajib | Isi |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Ya | URL project Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Ya | Publishable key project |
| `SUPABASE_SERVICE_ROLE_KEY` | Ya | Service role key, **rahasia**, hanya untuk server |
| `NEXT_PUBLIC_APP_URL` | Ya | `http://<IP-VM>` tanpa garis miring di akhir. Dipakai untuk link di pesan Telegram. |
| `TELEGRAM_BOT_TOKEN` | Tidak | Token bot. Kosongkan untuk mematikan notifikasi. |
| `ENABLE_DEBUG_PAGE` | — | Harus `false` |
| `NEXT_TELEMETRY_DISABLED` | — | `1` |

Jangan menambahkan `NODE_ENV` ke file ini. `NODE_ENV=production` sudah diatur di `pintas.service`. Kalau ikut terbaca saat `npm ci`, devDependencies (Tailwind, TypeScript) tidak terpasang dan build gagal. `deploy.sh` akan menolak berjalan kalau menemukan `NODE_ENV` di file ini.

### 4. Build dan jalankan

```bash
sudo bash /opt/pintas/app/deploy/scripts/deploy.sh
```

Kalau berhasil, skrip menampilkan commit yang sedang berjalan dan alamat aksesnya.

### 5. Uji dari perangkat lain

Dari HP atau laptop yang tersambung ke jaringan yang sama, buka `http://<IP-VM>`. Halaman login PINTAS akan muncul.

## Memperbarui aplikasi

Setelah ada perubahan yang di-merge ke `main`:

```bash
sudo bash /opt/pintas/app/deploy/scripts/deploy.sh
```

Skrip memakai `git pull --ff-only`, jadi jangan mengedit file langsung di `/opt/pintas/app`. Semua perubahan lewat GitHub.

Selama build berjalan (beberapa menit), aplikasi lama bisa error karena folder `.next` sedang ditimpa. Untuk lingkungan uji ini wajar.

## Kalau IP VM berubah

IP dari DHCP bisa berubah setelah restart atau saat pindah jaringan. Konfigurasi Nginx menerima IP apa pun, jadi aplikasi tetap bisa dibuka dengan IP baru. Yang perlu diperbarui hanya `NEXT_PUBLIC_APP_URL`, karena nilainya ditanam saat build:

```bash
sudo nano /etc/pintas/pintas.env                     # ubah NEXT_PUBLIC_APP_URL
sudo bash /opt/pintas/app/deploy/scripts/deploy.sh   # build ulang
```

Kalau VM selalu dipakai di jaringan yang sama, IP bisa dibuat tetap lewat reservasi DHCP di router atau IP statis di VM.

## Perintah harian

```bash
systemctl status pintas            # status aplikasi
journalctl -u pintas -f            # log aplikasi secara langsung
journalctl -u pintas -n 100        # 100 baris log terakhir
sudo systemctl restart pintas      # restart (misalnya setelah mengubah TELEGRAM_BOT_TOKEN)

sudo nginx -t                      # cek konfigurasi Nginx
sudo tail -f /var/log/nginx/pintas.error.log

sudo ufw status verbose            # cek firewall
```

Mengubah variabel tanpa awalan `NEXT_PUBLIC_` (misalnya `TELEGRAM_BOT_TOKEN`) cukup dengan `systemctl restart pintas`. Mengubah variabel berawalan `NEXT_PUBLIC_` wajib menjalankan `deploy.sh` agar di-build ulang.

## Menambah swap

Kalau build berhenti tiba-tiba atau log menunjukkan proses dihentikan karena kehabisan memori:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Mengatasi masalah

| Gejala | Kemungkinan penyebab | Cara cek atau perbaikan |
|---|---|---|
| Browser tidak bisa membuka `http://<IP-VM>` sama sekali | IP salah, firewall, atau jaringan memakai *client isolation* | Cek `ip a`, `sudo ufw status`. Coba `curl http://<IP-VM>` dari VM sendiri. WiFi kantor sering memblokir perangkat saling mengakses. Uji dengan hotspot atau router sendiri. |
| `nginx -t` gagal dengan pesan *Address family not supported by protocol* | IPv6 dimatikan di VM | Hapus baris `listen [::]:80 default_server;` dari konfigurasi Nginx |
| Muncul **502 Bad Gateway** | Service `pintas` mati atau belum selesai menyala | `systemctl status pintas`, `journalctl -u pintas -n 50` |
| Build gagal karena modul Tailwind atau TypeScript tidak ditemukan | `NODE_ENV=production` terbaca saat `npm ci` | Hapus `NODE_ENV` dari `/etc/pintas/pintas.env` |
| Login atau aksi form gagal dengan pesan *Invalid Server Actions request* | Header Host tidak diteruskan dengan benar | Pastikan `/etc/nginx/sites-available/pintas` sama dengan `deploy/nginx/pintas.conf` |
| Halaman terbuka tapi data tidak muncul atau login gagal | Kunci Supabase salah atau VM tidak bisa menjangkau internet | Cek isi env, lalu `curl -I <NEXT_PUBLIC_SUPABASE_URL>` dari VM |
| Link di pesan Telegram mengarah ke IP lama | `NEXT_PUBLIC_APP_URL` belum diperbarui | Lihat bagian "Kalau IP VM berubah" |

## Langkah lanjutan: domain dan HTTPS

Konfigurasi saat ini sengaja hanya HTTP karena VM memakai IP privat tanpa domain. Kalau aplikasi dipindah ke server yang punya IP publik dan domain:

1. Arahkan DNS domain (record A) ke IP publik server.
2. Ganti `server_name _;` di konfigurasi Nginx dengan nama domain.
3. Buka port HTTPS: `sudo ufw allow 443/tcp`.
4. Pasang sertifikat Let's Encrypt:
   ```bash
   sudo apt-get install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d nama-domain.contoh
   ```
5. Ubah `NEXT_PUBLIC_APP_URL` menjadi `https://nama-domain.contoh`, lalu jalankan `deploy.sh`.
6. Setelah HTTPS berjalan stabil, pertimbangkan menambahkan header `Strict-Transport-Security`.
