export type Officer = 'accountant' | 'friend' | 'future' | 'sage';
export type ThemeMode = 'light' | 'dark';
export type SlipStatus = 'pending' | 'cooling' | 'vetoed' | 'approved';
export type ReviewMethod = 'local' | 'face' | 'remote' | 'proxy';
export type Channel = 'XHS' | 'KOL' | 'TEST';

export const sealSeries = [
  { name: '公文典藏', keys: ['standard', 'round', 'steel', 'post'] },
  { name: '传统雅印', keys: ['jade', 'plum', 'gourd', 'fan', 'cloud'] },
  { name: '职场财务', keys: ['void', 'audit', 'receipt', 'clock', 'vault'] },
  { name: '萌趣整活', keys: ['cat', 'dog', 'ticket', 'lantern', 'coffee', 'ribbon'] },
] as const;
export type SealKey = typeof sealSeries[number]['keys'][number];
export const seals: readonly SealKey[] = sealSeries.flatMap<SealKey>(series => series.keys);

export function canUseSeal(key: SealKey, lifetime: boolean): boolean {
  return lifetime || key === 'standard' || key === 'round';
}

export function defaultSeal(key: SealKey, lifetime: boolean): SealKey {
  return canUseSeal(key, lifetime) ? key : 'standard';
}

export function isSeal(value: unknown): value is SealKey {
  return seals.some(key => key === value);
}

export interface Settings {
  id: 1;
  salary_mode: 'hourly' | 'monthly';
  hourly_fen: number;
  monthly_fen: number | null;
  month_minutes: number;
  tea_fen: number;
  officer: Officer;
  seal: SealKey;
  theme: ThemeMode;
  muted: 0 | 1;
  intro_step: 1 | 2 | 3 | 4;
  active_vault_id: string | null;
}

export interface Vault {
  id: string;
  name: string;
  target_fen: number;
  created_ms: number;
  archived_ms: number | null;
}

export interface Slip {
  id: string;
  origin: 'own' | 'guest' | 'demo';
  title: string;
  price_fen: number;
  category: string;
  reason: string;
  image_path: string | null;
  created_ms: number;
  vault_id: string | null;
  hourly_fen: number;
  tea_fen: number;
  target_fen: number | null;
  method: ReviewMethod;
  request_id: string | null;
  request_crc: string | null;
  officer: Officer | null;
  status: SlipStatus;
  cooled_ms: number | null;
  readonly due_ms: number | null;
  decided_ms: number | null;
  case_year: number | null;
  case_no: number | null;
  comment: string | null;
  angle_deg: number | null;
  seal: string | null;
  cloud_user_id: string | null;
  cloud_id: string | null;
  guest_client_id: string | null;
  friend_id: string | null;
  friend_name: string | null;
  photo_data_url: string | null;
  read_ms: number | null;
  sync_state: 'queued' | 'waiting' | 'synced' | null;
}

export interface Redemption {
  digest: string;
  channel: Channel;
  campaign: string;
  redeemed_ms: number;
  signature: string | null;
}

export interface CustomComment {
  id: string;
  officer: Officer;
  body: string;
}
