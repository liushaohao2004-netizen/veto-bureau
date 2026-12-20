import { View } from 'react-native';
import House from 'lucide-react-native/icons/house';
import Smartphone from 'lucide-react-native/icons/smartphone';
import Coffee from 'lucide-react-native/icons/coffee';
import Shirt from 'lucide-react-native/icons/shirt';
import Palette from 'lucide-react-native/icons/palette';
import Package from 'lucide-react-native/icons/package';
import type { Slip } from '@/db/types';
import { convert } from '@/domain/conversion';
import { categories } from '@/domain/officers';
import { isCategory } from '@/domain/protocol';
import { photoUri } from '@/photos';
import { space, type } from '@/theme/tokens';
import { PicturePlate, NumberText } from './paper';
import { Copy } from './paper/Controls';
import { money } from './paper/Journal';

const plates = {
  home: [House, 'straw'],
  tech: [Smartphone, 'dusk'],
  food: [Coffee, 'clay'],
  wear: [Shirt, 'plum'],
  hobby: [Palette, 'sage'],
  other: [Package, 'olive'],
} as const;

export function ProductPlate({
  slip,
  width,
}: {
  slip: Pick<Slip, 'title' | 'image_path' | 'category'> & { photo_data_url?: string | null };
  width?: number;
}) {
  const [icon, ground] = plates[isCategory(slip.category) ? slip.category : 'other'];
  const uri = photoUri(slip.image_path)
    ?? (slip.photo_data_url?.startsWith('data:image/jpeg;base64,') ? slip.photo_data_url : null);
  return uri ? (
    <PicturePlate
      ground={ground}
      width={width}
      uri={uri}
      label={slip.title}
      tilted={width === undefined || width >= 80}
    />
  ) : (
    <PicturePlate ground={ground} width={width} icon={icon} tilted={width === undefined || width >= 80} />
  );
}

export function Conversion({
  price,
  rate,
  tea,
  goal,
}: {
  price: number;
  rate: number;
  tea: number;
  goal: number | null;
}) {
  const value = convert(price, rate, tea, goal);
  return (
    <View style={{ gap: space.xs }} accessibilityLiveRegion="polite">
      <Copy role="section">要加班 {value.hours} 小时</Copy>
      <Copy role="aside" muted>
        能喝 {value.cups} 杯奶茶{goal ? ' · 占心愿目标 ' + value.percent + '%' : ''}
      </Copy>
    </View>
  );
}

export function dateLabel(ms: number) {
  return new Date(ms + 8 * 3600000)
    .toISOString()
    .slice(5, 16)
    .replace('T', ' ')
    .replace('-', '月')
    .replace(' ', '日 ');
}

export function Petition({ slip, privateView }: { slip: Slip; privateView?: boolean }) {
  return (
    <View style={{ gap: space.pad }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.side }}>
        <ProductPlate slip={slip} width={90} />
        <View style={{ flex: 1, gap: space.xs }}>
          <Copy role="caption" muted>
            {dateLabel(slip.created_ms)} 递交
            {slip.cloud_id && isCategory(slip.category) ? ' · ' + categories[slip.category] : ''}
          </Copy>
          <Copy role="section">{slip.title}</Copy>
          <NumberText style={type.detail}>{money(slip.price_fen)}</NumberText>
        </View>
      </View>
      {!!slip.reason && <Copy>「{slip.reason}」</Copy>}
      {!privateView && (
        <Conversion price={slip.price_fen} rate={slip.hourly_fen} tea={slip.tea_fen} goal={slip.target_fen} />
      )}
    </View>
  );
}
