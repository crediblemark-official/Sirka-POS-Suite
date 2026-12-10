/**
 * Definisi Tipe Sistem Lisensi Tertaut (tertaut.com)
 */

export type LicenseStatus =
  | 'UNREGISTERED'   // Belum ada lisensi yang dimasukkan (Fitur Terkunci)
  | 'ACTIVE'         // Aktif dan sah (terverifikasi online atau via offline token)
  | 'EXPIRED'        // Masa berlaku lisensi telah habis
  | 'REVOKED'        // Lisensi dicabut atau dibatalkan oleh penerbit
  | 'SEAT_FULL'      // Batas kuota kursi/perangkat telah tercapai
  | 'LEASE_EXPIRED'  // Floating seat lease habis masa berlakunya
  | 'OFFLINE_GRACE'  // Terverifikasi lokal via Ed25519 (mode offline)
  | 'CHECKING'       // Sedang memvalidasi ke server
  | 'ERROR';         // Terjadi kesalahan jaringan / kredensial

export interface LicenseInfo {
  licenseKey: string;
  status: LicenseStatus;
  isValid: boolean;
  source: 'online' | 'offline' | null;
  expiresAt: string | null;
  seatsUsed: number;
  maxSeats: number;
  floating: boolean;
  leaseKey?: string | null;
  leaseTtlSeconds?: number;
  heartbeatIntervalSeconds?: number;
  offlineToken?: string | null;
  licenseVersion: number;
  entitlements: Record<string, any>;
  lastCheckedAt: string | null;
  hwid: string;
  deviceName: string;
  customerEmail?: string;
  customerName?: string;
  minVersion?: string;
}

export interface TertautApiConfig {
  /** Penanda mode non-rahasia (tt_live_client / tt_test_client). Bukan kredensial. */
  apiKey: string;
  appId: string;
  /** Base URL API, mis. https://api.tertaut.com */
  baseUrl: string;
  /** Base URL web checkout, mis. https://tertaut.com */
  webUrl?: string;
  /** Public key Ed25519 produk (base64url) untuk verifikasi lease. */
  publicKey?: string;
  slug?: string;
  targetPrice?: number;
}

export interface TertautCheckoutSessionResult {
  success: boolean;
  transactionId: string;
  ticket?: string;
  checkoutUrl: string;
  hostedPayUrl?: string;
  amount?: number;
  status?: string;
}

export interface LicenseActivationPayload {
  licenseKey: string;
  deviceName?: string;
}

export interface LicenseCheckResultPayload {
  valid: boolean;
  source: 'online' | 'offline';
  status: string;
  expiresAt: string | null;
  entitlements: Record<string, any>;
  licenseVersion: number;
  reason?: string;
  message?: string;
}
