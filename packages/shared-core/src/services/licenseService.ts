/**
 * Tertaut.com Licensing Service (Tertaut v3)
 *
 * Adapter di atas @tertaut/sdk ^0.3 yang mempertahankan bentuk hasil yang dipakai licenseStore.
 * Prinsip v3:
 * - Klien TIDAK menyimpan API key rahasia. `apiKey` SDK hanya penanda mode (tt_live_client / tt_test_client).
 * - Lease Ed25519 diverifikasi dengan public key produk yang di-pin di klien (VITE_TERTAUT_PUBLIC_KEY),
 *   bukan dengan key yang dikirim server.
 * - Status pembayaran dibaca lewat GET /v1/checkout/status/{transactionId}?ticket=...
 */

import {
  Tertaut,
  TertautError,
  SeatLimitExceededError,
  LicenseExpiredError,
  LicenseRevokedError,
  TertautRateLimitError,
  HeartbeatLeaseError,
  VersionFloorError,
  verifyEd25519LeaseOffline,
  type LicenseActivateResult,
  type LicenseCheckResult,
  type LicenseValidateResult,
  type HeartbeatSession,
  type SignedLicenseLease,
  type LicenseLeasePayload
} from '@tertaut/sdk';
import type { TertautApiConfig } from '@sirka/shared-types';
import { safeParse } from '@sirka/shared-utils';

const CONFIG_STORAGE_KEY = 'sirka_pos_tertaut_config_v3';

type TertautMode = 'live' | 'test';

function envValue(name: string): string | undefined {
  if (typeof import.meta === 'undefined') return undefined;
  const v = (import.meta.env as Record<string, unknown> | undefined)?.[name];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export const DEFAULT_TERTAUT_APP_ID = 'app_c0d2fecb36dd';
export const DEFAULT_TERTAUT_PUBLIC_KEY = 'hherbQmR4uJeFGDAdIB_wRh7Qx1wFfMPX-tw5-3hpyQ';
export const DEFAULT_TERTAUT_MODE: TertautMode = 'test';
export const DEFAULT_TERTAUT_SLUG = 'sirka-pos-suite';
export const DEFAULT_TERTAUT_PRICE = 135000;
export const DEFAULT_TERTAUT_BASE_URL = 'https://api.tertaut.com';
export const DEFAULT_TERTAUT_WEB_URL = 'https://tertaut.com';

function resolveMode(): TertautMode {
  return envValue('VITE_TERTAUT_MODE') === 'live' ? 'live' : envValue('VITE_TERTAUT_MODE') === 'test' ? 'test' : DEFAULT_TERTAUT_MODE;
}

/** Penanda mode non-rahasia agar SDK lolos validasi prefix. Bukan kredensial. */
function clientKeyMarker(mode: TertautMode): string {
  return `tt_${mode}_client`;
}

function normalizeBaseUrl(rawUrl?: string, fallback = DEFAULT_TERTAUT_BASE_URL): string {
  const url = (rawUrl || fallback).trim().replace(/\/+$/, '');
  return url || fallback;
}

function envConfig(): TertautApiConfig {
  return {
    apiKey: clientKeyMarker(resolveMode()),
    appId: envValue('VITE_TERTAUT_APP_ID') || DEFAULT_TERTAUT_APP_ID,
    baseUrl: normalizeBaseUrl(envValue('VITE_TERTAUT_BASE_URL')),
    webUrl: normalizeBaseUrl(envValue('VITE_TERTAUT_WEB_URL'), DEFAULT_TERTAUT_WEB_URL),
    publicKey: envValue('VITE_TERTAUT_PUBLIC_KEY') || DEFAULT_TERTAUT_PUBLIC_KEY,
    slug: envValue('VITE_TERTAUT_SLUG') || DEFAULT_TERTAUT_SLUG,
    targetPrice: Number(envValue('VITE_TERTAUT_PRICE')) || DEFAULT_TERTAUT_PRICE
  };
}

/**
 * Konfigurasi aktif. Di build produksi murni dari env; di dev, localStorage boleh menimpa.
 */
export function getTertautConfig(): TertautApiConfig {
  const base = envConfig();
  if (typeof import.meta !== 'undefined' && import.meta.env?.PROD) {
    return base;
  }

  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(CONFIG_STORAGE_KEY) : null;
  const parsed = safeParse<Partial<TertautApiConfig>>(saved, {}, 'TertautConfig');

  // Bersihkan override lokal warisan (app_2ee4f785d508 / baseUrl tertaut.com tanpa api.) agar dev server langsung memakai env v3.
  const isStaleLegacyOverride =
    parsed.appId === 'app_2ee4f785d508' ||
    parsed.baseUrl === 'https://tertaut.com' ||
    parsed.baseUrl === 'https://tertaut.com/api/v1';

  if (isStaleLegacyOverride) {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('sirka_pos_tertaut_config_v2');
      localStorage.removeItem(CONFIG_STORAGE_KEY);
    }
    return base;
  }

  const savedApiKey = parsed.apiKey === 'tt_live_client' || parsed.apiKey === 'tt_test_client'
    ? parsed.apiKey
    : base.apiKey;

  return {
    apiKey: savedApiKey,
    appId: parsed.appId || base.appId,
    baseUrl: normalizeBaseUrl(parsed.baseUrl || base.baseUrl),
    webUrl: normalizeBaseUrl(parsed.webUrl || base.webUrl, DEFAULT_TERTAUT_WEB_URL),
    publicKey: parsed.publicKey || base.publicKey,
    slug: parsed.slug || base.slug,
    targetPrice: parsed.targetPrice || base.targetPrice
  };
}

export function saveTertautConfig(config: Partial<TertautApiConfig>): TertautApiConfig {
  const current = getTertautConfig();
  const nextApiKey = config.apiKey !== undefined
    ? (config.apiKey.trim().startsWith('tt_live_') ? 'tt_live_client' : 'tt_test_client')
    : current.apiKey;
  const updated: TertautApiConfig = {
    apiKey: nextApiKey,
    appId: (config.appId !== undefined ? config.appId : current.appId).trim(),
    baseUrl: normalizeBaseUrl(config.baseUrl !== undefined ? config.baseUrl : current.baseUrl),
    webUrl: normalizeBaseUrl(config.webUrl !== undefined ? config.webUrl : current.webUrl, DEFAULT_TERTAUT_WEB_URL),
    publicKey: (config.publicKey !== undefined ? config.publicKey : current.publicKey)?.trim(),
    slug: (config.slug !== undefined ? config.slug : current.slug)?.trim() || DEFAULT_TERTAUT_SLUG,
    targetPrice: config.targetPrice !== undefined ? config.targetPrice : current.targetPrice
  };

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(updated));
  }
  return updated;
}

export function createTertautClient(customConfig?: Partial<TertautApiConfig>): Tertaut {
  const config = { ...getTertautConfig(), ...customConfig };
  return new Tertaut({
    apiKey: config.apiKey,
    appId: config.appId,
    baseUrl: config.baseUrl,
    timeoutMs: 15000
  });
}

/**
 * Mengubah pesan error teknis menjadi pesan ramah pengguna dalam Bahasa Indonesia.
 */
export function formatLicensingError(err: unknown): string {
  if (err instanceof SeatLimitExceededError) {
    return 'Batas kuota perangkat penuh. Lepas perangkat lain atau hubungi admin.';
  }
  if (err instanceof LicenseExpiredError) {
    return 'Masa berlaku lisensi telah berakhir.';
  }
  if (err instanceof LicenseRevokedError) {
    return 'Lisensi telah dicabut.';
  }
  if (err instanceof HeartbeatLeaseError) {
    return 'Sesi lisensi telah berakhir.';
  }
  if (err instanceof VersionFloorError) {
    const minVer = (err as any).details?.minVersion || 'terbaru';
    return `Aplikasi perlu diperbarui minimal ke versi ${minVer}.`;
  }
  if (err instanceof TertautRateLimitError) {
    return 'Terlalu banyak permintaan. Tunggu sebentar.';
  }
  if (err instanceof TertautError) {
    if (err.code === 'LICENSE_NOT_FOUND' || err.status === 404) {
      return 'Kode lisensi tidak ditemukan.';
    }
    if (err.code === 'APP_MISMATCH') {
      return 'Kode lisensi tidak cocok untuk aplikasi ini.';
    }
    if (err.code === 'HARDWARE_MISMATCH') {
      return 'Perangkat tidak cocok dengan data lisensi.';
    }
    return err.message || `Kesalahan Lisensi (${err.code || err.status || 'Unknown'})`;
  }
  if (err instanceof Error) {
    if (err.message.includes('Failed to fetch') || err.message.includes('NetworkError') || err.message.includes('fetch failed')) {
      return 'Gagal terhubung ke server lisensi.';
    }
    return err.message;
  }
  return String(err || 'Terjadi kesalahan sistem lisensi.');
}

/** Isi `offlineToken` di store: lease bertanda tangan + key yang dipakai memverifikasinya. */
interface StoredLease {
  signedLease: SignedLicenseLease;
  publicKeyB64: string;
}

function encodeStoredLease(lease: StoredLease): string {
  return JSON.stringify(lease);
}

function decodeStoredLease(raw?: string | null): StoredLease | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredLease>;
    if (parsed?.signedLease?.payload_b64 && parsed.signedLease.signature_b64 && parsed.publicKeyB64) {
      return parsed as StoredLease;
    }
  } catch {
    /* token lama (JWT v2) atau rusak: dianggap tidak ada */
  }
  return null;
}

interface V3ActivateResponse {
  valid?: boolean;
  appId?: string;
  licenseId?: string;
  publicKeyB64?: string;
  signedLease?: SignedLicenseLease;
}

/**
 * Memverifikasi lease dari server dengan public key yang di-pin, lalu menormalisasi
 * ke bentuk yang dipakai store. Melempar Error bila lease tidak sah.
 */
async function verifyV3Activation(
  res: V3ActivateResponse,
  hwid: string,
  config: TertautApiConfig
): Promise<{ stored: StoredLease; payload: LicenseLeasePayload; inGracePeriod: boolean }> {
  if (!res?.signedLease) {
    throw new Error('Respons server tidak berisi lease lisensi.');
  }
  const publicKeyB64 = config.publicKey || res.publicKeyB64;
  if (!publicKeyB64) {
    throw new Error('Public key produk belum dikonfigurasi.');
  }
  const verified = await verifyEd25519LeaseOffline(res.signedLease, {
    publicKeyB64,
    currentHwid: hwid
  });
  if (!verified.valid || !verified.payload) {
    throw new Error(`Lease lisensi tidak sah (${verified.reason || 'INVALID'}).`);
  }
  return {
    stored: { signedLease: res.signedLease, publicKeyB64 },
    payload: verified.payload,
    inGracePeriod: verified.inGracePeriod
  };
}

function toActivateResult(
  stored: StoredLease,
  payload: LicenseLeasePayload,
  inGracePeriod: boolean
): LicenseActivateResult {
  const floating = payload.license_type === 'floating';
  return {
    success: true,
    message: 'Aktivasi lisensi berhasil.',
    activated: true,
    data: {
      licenseToken: encodeStoredLease(stored),
      status: inGracePeriod ? 'GRACE_PERIOD' : 'ACTIVE',
      expiresAt: payload.expires_at ?? null,
      seatsUsed: 1,
      maxSeats: Number((payload.entitlements as any)?.max_seats) || 1,
      floating,
      entitlements: payload.entitlements || {},
      licenseVersion: 1,
      leaseKey: floating ? payload.lease_id : undefined
    }
  };
}

function featureHelpers(feats: Record<string, any>) {
  return {
    hasFeature: (name: string) => Boolean(feats?.[name]),
    getFeature: <T = any>(name: string, defaultValue?: T) =>
      (feats && feats[name] !== undefined ? feats[name] : defaultValue) as T
  };
}

function isAuthoritativeRejection(err: unknown): boolean {
  return (
    err instanceof LicenseRevokedError ||
    err instanceof LicenseExpiredError ||
    err instanceof SeatLimitExceededError ||
    (err instanceof TertautError && [401, 403, 404, 409].includes(err.status ?? 0))
  );
}

export const licenseService = {
  /**
   * Mengaktivasi lisensi dan mengunci ke perangkat (HWID).
   */
  async activate(payload: {
    licenseKey: string;
    hwid: string;
    deviceName?: string;
    config?: Partial<TertautApiConfig>;
  }): Promise<LicenseActivateResult> {
    const config = { ...getTertautConfig(), ...payload.config };
    const client = createTertautClient(payload.config);
    const raw = (await client.licensing.activate({
      licenseKey: payload.licenseKey.trim(),
      hwid: payload.hwid,
      deviceName: payload.deviceName
    })) as unknown as V3ActivateResponse;
    const { stored, payload: leasePayload, inGracePeriod } = await verifyV3Activation(raw, payload.hwid, config);
    return toActivateResult(stored, leasePayload, inGracePeriod);
  },

  /**
   * Memeriksa lisensi: online lebih dulu (aktivasi idempoten per perangkat), lalu
   * verifikasi Ed25519 lokal dari lease tersimpan hanya bila server tidak terjangkau.
   * Penolakan otoritatif server (dicabut/kedaluwarsa/tidak ditemukan) tidak jatuh ke offline.
   */
  async check(payload: {
    licenseKey: string;
    hwid: string;
    offlineToken?: string | null;
    allowOfflineFallback?: boolean;
    appVersion?: string;
    platform?: 'android' | 'desktop';
    config?: Partial<TertautApiConfig>;
  }): Promise<LicenseCheckResult> {
    const config = { ...getTertautConfig(), ...payload.config };
    const client = createTertautClient(payload.config);
    const fallbackAllowed = payload.allowOfflineFallback !== false;

    try {
      const raw = (await client.licensing.activate({
        licenseKey: payload.licenseKey.trim(),
        hwid: payload.hwid
      })) as unknown as V3ActivateResponse;
      const { payload: p, inGracePeriod } = await verifyV3Activation(raw, payload.hwid, config);
      const feats = (p.entitlements || {}) as Record<string, any>;
      return {
        valid: true,
        source: 'online',
        status: inGracePeriod ? 'GRACE_PERIOD' : 'ACTIVE',
        expiresAt: p.expires_at ?? null,
        entitlements: feats,
        licenseVersion: 1,
        ...featureHelpers(feats)
      };
    } catch (err) {
      if (isAuthoritativeRejection(err)) {
        const code = err instanceof TertautError ? err.code : undefined;
        return {
          valid: false,
          source: 'online',
          status: code === 'LICENSE_REVOKED' ? 'REVOKED' : code === 'LICENSE_EXPIRED' ? 'EXPIRED' : code || 'INVALID',
          expiresAt: null,
          entitlements: {},
          licenseVersion: 1,
          reason: code,
          message: formatLicensingError(err),
          ...featureHelpers({})
        };
      }
      if (!fallbackAllowed) throw err;
    }

    const stored = decodeStoredLease(payload.offlineToken);
    if (stored) {
      const off = await verifyEd25519LeaseOffline(stored.signedLease, {
        publicKeyB64: config.publicKey || stored.publicKeyB64,
        currentHwid: payload.hwid
      });
      const feats = (off.payload?.entitlements || {}) as Record<string, any>;
      return {
        valid: off.valid,
        source: 'offline',
        status: off.valid ? (off.inGracePeriod ? 'GRACE_PERIOD' : 'ACTIVE') : 'INVALID',
        expiresAt: off.payload?.expires_at ?? null,
        entitlements: feats,
        licenseVersion: 1,
        reason: off.reason,
        ...featureHelpers(feats)
      };
    }

    return {
      valid: false,
      source: 'offline',
      status: 'UNAVAILABLE',
      expiresAt: null,
      entitlements: {},
      licenseVersion: 1,
      reason: 'SERVER_UNREACHABLE_NO_OFFLINE_TOKEN',
      ...featureHelpers({})
    };
  },

  /**
   * Validasi online penuh untuk memperbarui lease tersimpan.
   * `offlineGraceToken` berisi lease baru (format StoredLease) untuk disimpan store.
   */
  async validate(payload: {
    licenseKey: string;
    hwid: string;
    appVersion?: string;
    platform?: 'android' | 'desktop';
    config?: Partial<TertautApiConfig>;
  }): Promise<LicenseValidateResult> {
    const config = { ...getTertautConfig(), ...payload.config };
    const client = createTertautClient(payload.config);
    const raw = (await client.licensing.activate({
      licenseKey: payload.licenseKey.trim(),
      hwid: payload.hwid
    })) as unknown as V3ActivateResponse;
    const { stored, payload: p, inGracePeriod } = await verifyV3Activation(raw, payload.hwid, config);
    return {
      valid: true,
      licenseKey: payload.licenseKey.trim(),
      status: inGracePeriod ? 'GRACE_PERIOD' : 'ACTIVE',
      expiresAt: p.expires_at ?? null,
      offlineGraceToken: encodeStoredLease(stored),
      entitlements: p.entitlements || {},
      licenseVersion: 1
    };
  },

  /**
   * Melepas kursi perangkat (lisensi floating). Lisensi non-floating dilepas lewat dashboard Tertaut.
   */
  async deactivate(payload: {
    licenseKey: string;
    hwid: string;
    config?: Partial<TertautApiConfig>;
  }): Promise<boolean> {
    const client = createTertautClient(payload.config);
    const result = await client.licensing.deactivate({
      licenseKey: payload.licenseKey.trim(),
      hwid: payload.hwid
    });
    return result.success;
  },

  /**
   * Memulai sesi heartbeat berkala untuk lisensi tipe floating seat.
   */
  startHeartbeatSession(options: {
    licenseKey: string;
    hwid: string;
    leaseKey: string;
    intervalSeconds?: number;
    deviceName?: string;
    onSuccess?: (res: any) => void;
    onLeaseExpired?: (err: Error) => void;
    onError?: (err: Error) => void;
    config?: Partial<TertautApiConfig>;
  }): HeartbeatSession {
    const client = createTertautClient(options.config);
    return client.licensing.startHeartbeatSession({
      licenseKey: options.licenseKey,
      hwid: options.hwid,
      leaseKey: options.leaseKey,
      deviceName: options.deviceName,
      intervalSeconds: options.intervalSeconds || 60,
      autoReacquire: true,
      onSuccess: options.onSuccess,
      onLeaseExpired: options.onLeaseExpired,
      onError: options.onError
    });
  },

  /**
   * URL halaman checkout hosted Tertaut: {web}/pay/?app={appId}.
   * Produk mode test membutuhkan &test=1.
   */
  getOfficialCheckoutUrl(_slug?: string): string {
    const config = getTertautConfig();
    const testSuffix = config.apiKey.startsWith('tt_test_') ? '&test=1' : '';
    return `${config.webUrl}/pay/?app=${encodeURIComponent(config.appId)}${testSuffix}`;
  },

  /**
   * Membuat sesi checkout (POST /v1/checkout/session). Harga ditentukan server dari paket produk;
   * klien tidak boleh menentukan nominal. Pembayaran diselesaikan di halaman hosted (`checkoutUrl`),
   * lalu status dipantau dengan getPaymentStatus.
   */
  async createCheckout(options: {
    customerEmail?: string;
    customerName?: string;
    amount?: number;
    preferredPaymentChannel?: string;
    redirectUrl?: string;
    hwid?: string;
    config?: Partial<TertautApiConfig>;
  }): Promise<{
    success: boolean;
    transactionId: string;
    ticket?: string;
    checkoutUrl: string;
    hostedPayUrl?: string;
    amount?: number;
    expiresAt?: string;
    status?: string;
  }> {
    const config = { ...getTertautConfig(), ...options.config };
    const email = (options.customerEmail || 'pos-kasir@sirkapos.com').trim();

    const client = createTertautClient(options.config);
    const res = await client.checkout({
      customerEmail: email,
      customerName: options.customerName?.trim(),
      preferredPaymentChannel: options.preferredPaymentChannel,
      autoRedirect: false
    });

    const raw = res as unknown as Record<string, any>;
    const fallbackUrl = `${config.webUrl}/pay/?app=${encodeURIComponent(config.appId)}${config.apiKey.startsWith('tt_test_') ? '&test=1' : ''}`;
    const checkoutUrl = res.checkoutUrl || res.hostedPayUrl || fallbackUrl;

    return {
      success: true,
      transactionId: res.transactionId || raw.transactionId,
      ticket: res.ticket,
      checkoutUrl,
      hostedPayUrl: res.hostedPayUrl || checkoutUrl,
      amount: res.amount ?? raw.amountCents,
      expiresAt: res.expiresAt,
      status: 'PENDING'
    };
  },

  /**
   * Status pembayaran: GET /v1/checkout/status/{transactionId}?ticket=...
   * Mengembalikan license key setelah status PAID.
   */
  async getPaymentStatus(
    transactionId: string,
    ticket?: string,
    config?: Partial<TertautApiConfig>
  ): Promise<{
    success: boolean;
    transactionId: string;
    paymentStatus: 'PENDING' | 'PAID' | 'EXPIRED' | 'FAILED' | string;
    licenseKey?: string | null;
    amount?: number;
    checkoutUrl?: string | null;
    paidAt?: string | null;
  }> {
    const cfg = { ...getTertautConfig(), ...config };
    const url = `${cfg.baseUrl}/v1/checkout/status/${encodeURIComponent(transactionId)}?ticket=${encodeURIComponent(ticket || '')}`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    const text = await response.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      /* body bukan JSON */
    }
    if (!response.ok) {
      throw new Error(data?.error?.message || data?.message || `Gagal membaca status pembayaran (HTTP ${response.status}).`);
    }
    return data;
  }
};
