import type { Officer, Slip } from '../db/types.ts';
import { isNight } from './conversion.ts';
import { cleanText, isCategory, type Category } from './protocol.ts';

export const officers: Record<Officer, string> = {
  accountant: '冷静会计官',
  friend: '毒舌闺蜜',
  future: '十年后的你',
  sage: '佛系哲学家',
};

export const categories: Record<Category, string> = {
  home: '家居', tech: '数码', food: '餐饮', wear: '穿搭', hobby: '爱好', other: '其他',
};

type Lines = {
  byCategory: Record<Category, [string, string]>;
  price: [string, string, string];
  labor: [string, string, string];
  night: [string, string];
  vetoes: string;
  approvals: string;
};

const library: Record<Officer, Lines> = {
  accountant: {
    byCategory: {
      home: ['请补一张橱柜空位的证明。', '省下五分钟，拆洗半小时。净亏二十五分钟。'],
      tech: ['旧机折价多少？先别把它按原价抵扣。', '请列出三个旧设备今天办不到的事。'],
      food: ['差两块免配送，怎么加购了二十？', '第二份半价，第二个胃另计。'],
      wear: ['按只穿一次算，每次穿它要花多少？', '还得配鞋和包？请合并申报。'],
      hobby: ['体验课按次付，年卡按实际出勤算。', '上回那套工具用了几次？我好摊成本。'],
      other: ['优惠券省下的那笔，银行没收到。', '请把赠品估值归零，再算一次。'],
    },
    price: [
      '金额虽小，建议查一下本月同类合计。',
      '先减掉这笔，再看月底还够不够从容。',
      '分十二期填表，合计栏也得写全价。',
    ],
    labor: [
      '不到一小时的工钱。退货来回要多久？',
      '开会坐这么久你都嫌累，付款倒挺快。',
      '一整天班打底，建议让明早的你会签。',
    ],
    night: ['现在下单和明早下单，大概率同一班快递。', '过了十点，预算科已下班，促销科还在值班。'],
    vetoes: '前几笔没花出去的钱，不能重复报成收入。',
    approvals: '连续放行，申请核对一下本月可用余额。',
  },
  friend: {
    byCategory: {
      home: ['想象里你在做早饭，现实里你在按稍后提醒。', '先给它找个家。床底下那块地已经租出去了。'],
      tech: ['你到底想换手机，还是想撕那张膜？', '先把旧屏擦干净，咱俩再看一遍测评。'],
      food: ['你把满减那页关了，还馋这口吗？', '先说好，凑单的那份明早谁吃？'],
      wear: ['图上好看的部分，是衣服还是海边的风？', '拿它跟衣柜里那三件认个亲先。'],
      hobby: ['先玩半小时。要是缺它，回来我陪你挑。', '你收藏夹里那个入门教程，咱点开过吗？'],
      other: ['链接发我，别发优惠倒计时，发差评区。', '今天受的委屈，凭啥让你自己掏钱？'],
    },
    price: [
      '你上回也说就这点钱。我都能接下句了。',
      '我把价格挡住，你再夸夸它哪儿好。',
      '这个价位，咱至少得见一面实物吧？',
    ],
    labor: [
      '这点班我陪你摸个鱼就过去了。真喜欢就说。',
      '把今天最烦的会再开几遍，你还想买吗？',
      '好家伙，你准备给它单独打一天卡？',
    ],
    night: ['手机放枕头边。明天睁眼还记得名字再说。', '这么晚了，先问问自己，想收快递还是想有人回消息？'],
    vetoes: '这几回都忍住了，今天也不用靠下单庆功。',
    approvals: '这几单都过了，快递站都快给你留专座了。',
  },
  future: {
    byCategory: {
      home: ['搬家那天，我最怕听见你说这个以后用得上。', '后来我最喜欢的，是那块终于空出来的台面。'],
      tech: ['十年后照片还在，拍它的设备我真记不清了。', '给旧设备换块电池的那个下午，我也挺开心。'],
      food: ['好多年后，记得最清楚的还是同桌的人。', '如果是想家了，那一口熟悉的味道倒值得。'],
      wear: ['十年后我还在穿的那件，洗完也不必熨。', '你想穿给谁看？要是自己，我站你这边。'],
      hobby: ['我记得你第一次做成功的那晚，没记住工具的牌子。', '每周留一晚上给它，比买齐一整套难多了。'],
      other: ['过几年翻相册，我能在哪一天看见它？', '替搬过几次家的我问一句，它能陪多久？'],
    },
    price: [
      '这笔小钱花了就忘。要是能常用，倒也值。',
      '把这笔留给那个一直没出发的周末，怎么样？',
      '如果只能带一件东西跟我走十年，你选它吗？',
    ],
    labor: [
      '少开一场会的工夫，能换来长久方便吗？',
      '把这几个小时留给自己，你会怎么过？',
      '那时候你总说想多休一天。今天有个机会。',
    ],
    night: ['我还记得那晚你有多累，已经想不起你想买什么了。', '十年都等了，离天亮这几小时也等得起。'],
    vetoes: '前几次关掉付款页，后来我一次也没回去找。',
    approvals: '最近接连买下的东西，先给它们点时间派上用场。',
  },
  sage: {
    byCategory: {
      home: ['屋子也有愿望。它想空一角，晒晒太阳。', '添一件省事的物件，也添一件要擦的物件。'],
      tech: ['内存可以再买，清静得自己腾。', '屏幕越亮，越看不见窗外的月亮。'],
      food: ['肚子说饿，就好好吃。眼睛说饿，先歇一歇。', '慢慢吃第一口，第二份可以慢慢想。'],
      wear: ['试衣镜前站一会儿。肩膀放松了才算合身。', '若无人看见，你也愿意这样穿着出门吗？'],
      hobby: ['喜欢画画的话，现在拿支铅笔就能开始。', '入门的门开着，门口倒摆满了装备。'],
      other: ['把购物车合上，看看那份喜欢还在不在。', '让它在收藏夹里住两天，那里免租。'],
    },
    price: [
      '一滴水很轻，攒着也能泡壶茶。',
      '给它留一晚。心意稳了，价格也看得清。',
      '大件进门前，先想想自己愿意送走什么。',
    ],
    labor: [
      '片刻辛苦换片刻欢喜，也算一笔明白账。',
      '几小时的光阴，想拿去换物，还是换闲？',
      '若把一天装进这个包裹，拆开时会开心吗？',
    ],
    night: ['夜深了。心事先搁在这里，人可以去睡。', '月亮也没买那盏灯，天还是亮了。'],
    vetoes: '放下几次之后，连忍住这件事也可以放下了。',
    approvals: '门开了好几回，坐下来看看屋里已有些什么。',
  },
};

type Case = Pick<Slip, 'id' | 'price_fen' | 'hourly_fen' | 'category' | 'created_ms'>;

function pick(lines: string[], key: string): string {
  let seed = 5381;
  for (let index = 0; index < key.length; index++) {
    seed = (Math.imul(seed, 33) ^ key.charCodeAt(index)) >>> 0;
  }
  return lines[seed % lines.length]!;
}

// History arrives newest first. Positive streaks are vetoes, negative ones approvals.
export function chooseComment(
  slip: Case,
  officer: Officer,
  recent: readonly string[] = [],
  streak = 0,
  custom: readonly string[] = [],
): string {
  const avoid = new Set(recent.slice(0, 3));
  const key = officer + '/' + slip.id;
  const supplied = custom.map(line => line.trim()).filter(line =>
    line && !avoid.has(line) && cleanText(line, 120));
  if (supplied.length) return pick(supplied, key);

  const lines = library[officer];
  const price = slip.price_fen;
  const hours = price / slip.hourly_fen;
  // Two category lines plus two independent tiers leave a choice after three skips.
  const pool = [
    ...lines.byCategory[isCategory(slip.category) ? slip.category : 'other'],
    lines.price[price < 5000 ? 0 : price < 100000 ? 1 : 2],
    lines.labor[hours < 1 ? 0 : hours < 8 ? 1 : 2],
  ];
  if (isNight(slip.created_ms)) pool.push(...lines.night);
  if (streak >= 2) pool.push(lines.vetoes);
  if (streak <= -2) pool.push(lines.approvals);
  return pick(pool.filter(line => !avoid.has(line)), key);
}
