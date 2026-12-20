import type { Slip, Vault } from './types.ts';

export type VaultBalance = Vault & { total: number };
export type VaultEntry = Pick<Slip, 'id' | 'title' | 'price_fen'> & {
  decided_ms: number;
  vault_id: string;
  vault_name: string;
  archived_ms: number | null;
};

export const vaultBalances = `
  SELECT v.*, COALESCE(SUM(s.price_fen), 0) AS total
  FROM vaults v LEFT JOIN savings s ON s.vault_id = v.id
  GROUP BY v.id ORDER BY v.created_ms DESC, v.id`;

// Archived wishes remain visible in the full ledger so their savings can be moved out.
export const vaultEntries = `
  SELECT s.slip_id AS id, l.title, s.price_fen, s.decided_ms, s.vault_id, v.name AS vault_name, v.archived_ms
  FROM savings s JOIN slips l ON l.id = s.slip_id JOIN vaults v ON v.id = s.vault_id
  WHERE (? IS NULL OR s.vault_id = ?)
  ORDER BY s.decided_ms DESC, s.slip_id LIMIT ?`;

export function progressPercent(total: number, target: number) {
  return Math.min(100, Math.floor(total * 100 / target));
}
