import type { SealKey } from '../db/types.ts';

export type Profile = { user_id: string; code: string; nickname: string; avatar: string };
export type Session = Profile & { token: string; recovery_code: string; public_key: string };
export type Lookup = Omit<Profile, 'user_id'>;
export type Friend = Profile & { id: string; remark: string; message: string };
export type Friends = { friends: Friend[]; incoming: Friend[]; outgoing: Friend[] };

export type Invitation = {
  client_slip_id: string;
  friend_user_id: string;
  title: string;
  price_fen: number;
  category: string;
  reason: string;
  photo_data_url?: string | null;
  created_ms: number;
};
export type Decision = {
  decision: 'vetoed' | 'approved';
  comment: string;
  seal: SealKey;
  angle_deg: number;
  decided_ms: number;
};
export type Approval = Invitation & {
  cloud_id: string;
  sender_id: string;
  sender_name: string;
  updated_ms: number;
} & ({
  status: 'pending';
} | (Omit<Decision, 'decision'> & { status: Decision['decision'] }));
export type Changes = { approvals: Approval[]; cursor: number; more?: boolean };

export type Entitlement = { user_id: string; lifetime: boolean; signature: string | null; public_key: string };
export type RedeemResult = { status: 'granted' | 'already_owned' | 'code_used_by_other' | 'invalid' }
  & Partial<Entitlement>;
