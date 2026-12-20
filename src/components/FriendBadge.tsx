import { Text, View } from 'react-native';
import type { Lookup } from '@/cloud/contracts';
import { usePaper } from '@/theme/theme';
import { radius, size, type, type PlateGround } from '@/theme/tokens';

export function FriendBadge({ person }: { person: Lookup }) {
  const c = usePaper();
  const ground = Object.hasOwn(c.plate, person.avatar) ? person.avatar as PlateGround : 'straw';
  return (
    <View
      accessible={false}
      style={{
        width: size.emblem,
        height: size.emblem,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: c.plate[ground],
      }}
    >
      <Text style={[type.note, { color: c.plateInk }]}>{[...person.nickname][0]}</Text>
    </View>
  );
}
