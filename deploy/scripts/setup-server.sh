#!/usr/bin/env bash
# =============================================================================
# PINTAS — penyiapan awal server (Debian 13)
# =============================================================================
# Dijalankan SEKALI pada VM Debian yang masih baru, sebagai root:
#
#   sudo bash deploy/scripts/setup-server.sh
#
# Yang dilakukan:
#   1. Memasang paket dasar: git, nginx, ufw, curl
#   2. Memasang Node.js 22 LTS dari repository resmi NodeSource
#   3. Membuat user sistem "pintas" (aplikasi tidak berjalan sebagai root)
#   4. Meng-clone repository ke /opt/pintas/app
#   5. Menyiapkan /etc/pintas/pintas.env dari template
#   6. Memasang service systemd dan konfigurasi Nginx
#   7. Mengaktifkan firewall: hanya SSH dan HTTP yang dibuka
#
# Variabel yang bisa diubah saat menjalankan, contoh:
#   sudo BRANCH=infra/deployment SSH_PORT=2222 bash deploy/scripts/setup-server.sh
#
# Skrip ini aman dijalankan ulang: langkah yang sudah selesai dilewati,
# dan file /etc/pintas/pintas.env yang sudah diisi tidak ditimpa.
# =============================================================================
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/magang-hub-batch-iii/PINTAS.git}"
BRANCH="${BRANCH:-main}"
APP_USER="pintas"
BASE_DIR="/opt/pintas"
APP_DIR="${BASE_DIR}/app"
ENV_DIR="/etc/pintas"
ENV_FILE="${ENV_DIR}/pintas.env"
NODE_MAJOR="${NODE_MAJOR:-22}"   # samakan dengan .github/workflows/ci.yml
SSH_PORT="${SSH_PORT:-22}"

# Folder deploy/ tempat skrip ini berada (dipakai untuk mengambil file konfigurasi).
DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[peringatan]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[gagal]\033[0m %s\n' "$*" >&2; exit 1; }

# --- Pemeriksaan awal --------------------------------------------------------
[[ $EUID -eq 0 ]] || die "Jalankan sebagai root, contoh: sudo bash $0"

if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    [[ "${ID:-}" == "debian" ]] || warn "Skrip ini dibuat untuk Debian, terdeteksi: ${PRETTY_NAME:-tidak diketahui}"
fi

for f in env/pintas.env.example systemd/pintas.service nginx/pintas.conf; do
    [[ -f "${DEPLOY_DIR}/${f}" ]] || die "File ${DEPLOY_DIR}/${f} tidak ditemukan."
done

# --- 1. Paket dasar ----------------------------------------------------------
log "Memasang paket dasar"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg git nginx ufw

# --- 2. Node.js --------------------------------------------------------------
current_major="$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || true)"
if [[ "${current_major}" != "${NODE_MAJOR}" ]]; then
    log "Memasang Node.js ${NODE_MAJOR} dari NodeSource"
    install -d -m 0755 /usr/share/keyrings
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
        | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
    echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
        > /etc/apt/sources.list.d/nodesource.list
    apt-get update
    apt-get install -y nodejs
else
    log "Node.js $(node -v) sudah terpasang"
fi

# --- 3. User sistem ----------------------------------------------------------
if ! id "${APP_USER}" &>/dev/null; then
    log "Membuat user sistem ${APP_USER}"
    useradd --system --home-dir "${BASE_DIR}" --create-home --shell /usr/sbin/nologin "${APP_USER}"
fi
install -d -m 0755 -o "${APP_USER}" -g "${APP_USER}" "${BASE_DIR}"

# --- 4. Kode aplikasi --------------------------------------------------------
if [[ -d "${APP_DIR}/.git" ]]; then
    log "Repository sudah ada di ${APP_DIR}, dilewati (pembaruan lewat deploy.sh)"
else
    log "Meng-clone ${REPO_URL} (branch ${BRANCH}) ke ${APP_DIR}"
    runuser -u "${APP_USER}" -- git clone --branch "${BRANCH}" "${REPO_URL}" "${APP_DIR}"
fi

# --- 5. File environment -----------------------------------------------------
install -d -m 0750 -o root -g "${APP_USER}" "${ENV_DIR}"
if [[ -f "${ENV_FILE}" ]]; then
    log "${ENV_FILE} sudah ada, tidak ditimpa"
else
    log "Membuat ${ENV_FILE} dari template"
    install -m 0640 -o root -g "${APP_USER}" "${DEPLOY_DIR}/env/pintas.env.example" "${ENV_FILE}"
fi

# --- 6. systemd dan Nginx ----------------------------------------------------
log "Memasang service systemd"
install -m 0644 "${DEPLOY_DIR}/systemd/pintas.service" /etc/systemd/system/pintas.service
systemctl daemon-reload
# Hanya di-enable, belum dijalankan: env belum diisi dan aplikasi belum di-build.
systemctl enable pintas

log "Memasang konfigurasi Nginx"
install -m 0644 "${DEPLOY_DIR}/nginx/pintas.conf" /etc/nginx/sites-available/pintas
ln -sf /etc/nginx/sites-available/pintas /etc/nginx/sites-enabled/pintas
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl reload nginx || systemctl restart nginx

# --- 7. Firewall -------------------------------------------------------------
log "Mengatur firewall (SSH port ${SSH_PORT} dan HTTP 80)"
ufw default deny incoming
ufw default allow outgoing
ufw allow "${SSH_PORT}/tcp" comment 'SSH'
ufw allow 80/tcp comment 'HTTP PINTAS'
ufw --force enable

# --- Pemeriksaan memori ------------------------------------------------------
mem_mb="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
swap_mb="$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)"
if (( mem_mb + swap_mb < 2048 )); then
    warn "RAM + swap hanya ${mem_mb}+${swap_mb} MB. 'npm run build' butuh sekitar 2 GB."
    warn "Naikkan RAM VM atau tambahkan swap (lihat DEPLOYMENT.md)."
fi

# --- Selesai -----------------------------------------------------------------
ip_vm="$(hostname -I 2>/dev/null | awk '{print $1}')"
cat <<EOF

Penyiapan server selesai.

Langkah berikutnya:
  1. Isi nilai di ${ENV_FILE}
       sudo nano ${ENV_FILE}
     NEXT_PUBLIC_APP_URL diisi: http://${ip_vm:-<IP-VM>}
  2. Build dan jalankan aplikasi:
       sudo bash ${DEPLOY_DIR}/scripts/deploy.sh
  3. Buka dari perangkat di jaringan yang sama:
       http://${ip_vm:-<IP-VM>}
EOF
