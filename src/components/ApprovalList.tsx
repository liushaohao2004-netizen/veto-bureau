import { router } from 'expo-router';
import type { Slip } from '@/db/types';
import { Dialog, MenuRow } from './paper/Controls';

export type ApprovalRow = Pick<Slip, 'id' | 'title' | 'friend_name' | 'status' | 'read_ms'>;

function label(row: ApprovalRow) {
  if (row.status === 'pending') return row.read_ms ? '待批' : '未读';
  return row.status === 'vetoed' ? '驳回' : '准奏';
}

export function ApprovalList({ rows, title, onClose }: {
  rows: ApprovalRow[];
  title: string;
  onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      {rows.map(row => (
        <MenuRow
          key={row.id}
          label={row.title}
          value={row.friend_name + ' · ' + label(row)}
          onPress={() => {
            onClose();
            router.push({ pathname: '/chamber', params: { id: row.id } });
          }}
        />
      ))}
    </Dialog>
  );
}
