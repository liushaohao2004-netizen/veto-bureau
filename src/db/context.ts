import { createContext, useContext, useState, useEffect } from 'react';
import { useIsFocused } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import type { BillingProvider } from '@/billing/BillingProvider';
import type { ReplyData } from '@/domain/protocol';
import type { Summary } from './summary';

type Ledger = {
  summary: Summary;
  lifetime: boolean;
  billing: BillingProvider;
  refresh: () => Promise<void>;
  reply: ReplyData | null;
  setReply: (reply: ReplyData | null) => void;
};

export const LedgerContext = createContext<Ledger | null>(null);
export function useLedger() {
  const value = useContext(LedgerContext);
  if (!value) throw new Error('本机账本尚未打开');
  return value;
}

export function useSummary() {
  return useLedger().summary;
}

// Requery only the visible tab. Old reads must not replace a newer result.
export function useRows<T>(sql: string, ...params: (string | number | null)[]) {
  const db = useSQLiteContext();
  const focused = useIsFocused();
  const summary = useSummary();
  const [rows, setRows] = useState<T[]>([]);
  const [error, setError] = useState<Error>();
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!focused) return;
    let alive = true;
    db.getAllAsync<T>(sql, JSON.parse(key)).then(data => {
      if (alive) setRows(data);
    }).catch(() => {
      if (alive) setError(new Error('读取记录失败，请重试'));
    });
    return () => { alive = false; };
  }, [summary, focused, sql, key, db]);
  if (error) throw error;
  return rows;
}
