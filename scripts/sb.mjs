// Menjalankan Supabase CLI dengan env dari .env.local (SUPABASE_DB_PASSWORD).
// Pemakaian: node scripts/sb.mjs <argumen supabase...> [--out <file>]
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
let outFile;
if (outIdx !== -1) {
  outFile = args[outIdx + 1];
  args.splice(outIdx, 2);
}

// Bila port 5432 terblokir firewall/ISP, gunakan pooler port 6543.
// Aktif hanya jika SUPABASE_PROJECT_REF dan SUPABASE_POOLER_HOST diisi di .env.local.
const { SUPABASE_DB_PASSWORD, SUPABASE_PROJECT_REF, SUPABASE_POOLER_HOST } = process.env;
if (SUPABASE_DB_PASSWORD && SUPABASE_PROJECT_REF && SUPABASE_POOLER_HOST) {
  const dbUrl = `postgresql://postgres.${SUPABASE_PROJECT_REF}:${encodeURIComponent(SUPABASE_DB_PASSWORD)}@${SUPABASE_POOLER_HOST}:6543/postgres`;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--remote") {
      args[i] = `--remote=${dbUrl}`;
    }
  }
}

const res = spawnSync("npx", ["supabase", ...args], {
  stdio: ["inherit", outFile ? "pipe" : "inherit", "inherit"],
  shell: process.platform === "win32",
  env: process.env,
  encoding: "utf8",
});

if (outFile && res.status === 0) writeFileSync(outFile, res.stdout);
process.exit(res.status ?? 1);
