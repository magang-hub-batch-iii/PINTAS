#!/usr/bin/env bash
# =============================================================================
# PINTAS — build dan jalankan versi terbaru
# =============================================================================
# Dijalankan setiap kali ada pembaruan kode di GitHub, sebagai root:
#
#   sudo bash /opt/pintas/app/deploy/scripts/deploy.sh
#
# Juga dijalankan ulang setelah mengubah variabel NEXT_PUBLIC_* di
# /etc/pintas/pintas.env (misalnya IP VM berubah), karena nilai itu
# ditanam ke hasil build.
#
# Urutan:
#   1. Ambil perubahan terbaru dari branch yang dipilih (git pull --ff-only)
#   2. Muat /etc/pintas/pintas.env, lalu npm ci dan npm run build
#   3. Restart service pintas dan pastikan aplikasi merespons
#
# Contoh memakai branch lain:
#   sudo BRANCH=infra/deployment bash deploy.sh
#
# Catatan: selama build berjalan (beberapa menit), aplikasi lama bisa error
# karena folder .next sedang ditimpa. Untuk lingkungan uji, ini wajar.
# =============================================================================
set -euo pipefail

BRANCH="${BRANCH:-main}"
APP_USER="pintas"
BASE_DIR="/opt/pintas"
APP_DIR="${BASE_DIR}/app"
ENV_FILE="/etc/pintas/pintas.env"
HEALTH_URL="http://127.0.0.1:3000/"

log()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[gagal]\033[0m %s\n' "$*" >&2; exit 1; }

# Jalankan perintah sebagai user pintas.
as_app() { runuser -u "${APP_USER}" -- env HOME="${BASE_DIR}" "$@"; }

# --- Pemeriksaan awal --------------------------------------------------------
[[ $EUID -eq 0 ]] || die "Jalankan sebagai root, contoh: sudo bash $0"
[[ -d "${APP_DIR}/.git" ]] || die "${APP_DIR} belum ada. Jalankan setup-server.sh dulu."
[[ -f "${ENV_FILE}" ]] || die "${ENV_FILE} belum ada. Jalankan setup-server.sh dulu."

for var in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY SUPABASE_SERVICE_ROLE_KEY; do
    grep -Eq "^${var}=.+" "${ENV_FILE}" || die "${var} di ${ENV_FILE} masih kosong."
done
if grep -Eq '^[[:space:]]*NODE_ENV=' "${ENV_FILE}"; then
    die "Hapus NODE_ENV dari ${ENV_FILE}. NODE_ENV sudah diatur di pintas.service."
fi
if grep -Eq '^ENABLE_DEBUG_PAGE=true' "${ENV_FILE}"; then
    printf '\033[1;33m[peringatan]\033[0m ENABLE_DEBUG_PAGE=true: halaman /debug aktif dan bisa menghapus data.\n' >&2
fi

# --- 1. Ambil kode terbaru ---------------------------------------------------
log "Mengambil perubahan terbaru dari branch ${BRANCH}"
as_app git -C "${APP_DIR}" fetch origin "${BRANCH}"
as_app git -C "${APP_DIR}" checkout "${BRANCH}"
as_app git -C "${APP_DIR}" pull --ff-only origin "${BRANCH}"
commit="$(as_app git -C "${APP_DIR}" log -1 --format='%h %s')"

# --- 2. Install dependency dan build ----------------------------------------
log "Install dependency dan build (bisa beberapa menit)"
# Path dikirim sebagai argumen ($1, $2), bukan disisipkan ke string perintah.
# shellcheck disable=SC2016
as_app bash -c '
    set -euo pipefail
    set -a
    . "$1"
    set +a
    cd "$2"
    npm ci --no-audit --no-fund
    npm run build
' _ "${ENV_FILE}" "${APP_DIR}"

# --- 3. Restart dan cek ------------------------------------------------------
log "Restart service pintas"
systemctl restart pintas

log "Menunggu aplikasi merespons"
code="000"
for _ in $(seq 1 30); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "${HEALTH_URL}" || true)"
    # 2xx/3xx dianggap sehat (halaman awal biasanya mengalihkan ke /login).
    if [[ "${code}" =~ ^[23] ]]; then
        break
    fi
    sleep 1
done

if [[ ! "${code}" =~ ^[23] ]]; then
    journalctl -u pintas -n 30 --no-pager || true
    die "Aplikasi tidak merespons dengan benar (HTTP ${code}). Cek log di atas."
fi

ip_vm="$(hostname -I 2>/dev/null | awk '{print $1}')"
cat <<EOF

Deploy selesai.
  Commit : ${commit}
  Status : HTTP ${code} dari ${HEALTH_URL}
  Akses  : http://${ip_vm:-<IP-VM>}
EOF
