#!/usr/bin/env bun
/**
 * CLI Lisensi Tertaut v3 (Server-to-Server) untuk Sirka POS Suite.
 * Memakai API key produk (x-tertaut-api-key). Di v3, API key hanya dapat menerbitkan lisensi
 * (POST /v1/licenses/issue). Daftar, pencabutan, dan pelepasan perangkat dilakukan di Dashboard Tertaut.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

function loadEnv() {
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

loadEnv();

const API_KEY = process.env.TERTAUT_API_KEY || '';
const APP_ID = process.env.TERTAUT_APP_ID || process.env.VITE_TERTAUT_APP_ID || 'app_c0d2fecb36dd';
const BASE_URL = (process.env.TERTAUT_BASE_URL || 'https://api.tertaut.com').replace(/\/+$/, '');
const DASHBOARD_URL = 'https://tertaut.com/dashboard';

async function issueLicense(email: string, maxSeats: number) {
  if (!/^tt_(live|test)_/.test(API_KEY) || API_KEY.includes('ganti_dengan')) {
    console.error('❌ TERTAUT_API_KEY belum diisi di file .env (format tt_test_... atau tt_live_...).');
    console.error('👉 Salin dari Workspace Produk → Overview di https://tertaut.com/dashboard');
    process.exit(1);
  }

  console.log(`📝 Menerbitkan lisensi untuk ${email} (${maxSeats} perangkat) di ${APP_ID} ...`);
  const res = await fetch(`${BASE_URL}/v1/licenses/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-tertaut-api-key': API_KEY },
    body: JSON.stringify({ appId: APP_ID, customerEmail: email, maxSeats })
  });
  const data = (await res.json().catch(() => ({}))) as any;

  if (!res.ok) {
    console.error(`❌ Gagal menerbitkan lisensi (HTTP ${res.status}):`, data?.error?.message || data);
    process.exit(1);
  }

  console.log('\n🎉 LISENSI BERHASIL DITERBITKAN:');
  console.log('----------------------------------------------------');
  console.log(`  🔑 License Key : ${data.licenseKey ?? data.license_key ?? '(lihat dashboard)'}`);
  console.log(`  📧 Email       : ${email}`);
  console.log(`  🏷️ App ID      : ${APP_ID}`);
  console.log('----------------------------------------------------\n');
}

const [, , command, ...args] = process.argv;

switch (command) {
  case 'issue':
    if (!args[0]) {
      console.log('Usage: bun run scripts/tertaut-s2s.ts issue <customerEmail> [maxSeats]');
      process.exit(1);
    }
    await issueLicense(args[0], Number(args[1]) || 3);
    break;
  case 'list':
  case 'revoke':
  case 'release':
    console.log(`ℹ️  "${command}" tidak tersedia lewat API key di Tertaut v3.`);
    console.log(`👉 Lakukan di Dashboard: ${DASHBOARD_URL} → Licensing & Security → Keys & Devices`);
    break;
  default:
    console.log(`
🛠️  Sirka POS Suite - Tertaut v3 S2S License CLI
-----------------------------------------------------------
Command:
  issue <email> [seats]   Menerbitkan lisensi baru (API key produk)
  list | revoke | release Dilakukan di Dashboard Tertaut

Contoh:
  bun run scripts/tertaut-s2s.ts issue toko@example.com 3
`);
}
