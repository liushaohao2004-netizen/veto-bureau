import { memo } from 'react';
import { View } from 'react-native';
import Svg, { Circle, G, Path, Rect, Text } from 'react-native-svg';
import { isSeal, type SealKey } from '@/db/types';
import { usePaper } from '@/theme/theme';

export type Decision = 'vetoed' | 'approved';
export const sealNames: Record<SealKey, string> = {
  standard: '公文方章', round: '圆月官印', steel: '复古钢印', post: '旧邮戳',
  jade: '鎏金玉玺', plum: '梅花印', gourd: '葫芦福印', fan: '折扇雅印', cloud: '祥云匾印',
  void: '财务作废章', audit: '审计复核章', receipt: '小票锯齿章', clock: '加班工时章', vault: '金库封条章',
  cat: '猫爪章', dog: '柴犬汪印', ticket: '复古车票章', lantern: '深夜灯笼章', coffee: '咖啡杯垫章', ribbon: '礼盒丝带章',
};

// 每方印面单独留字口。主文按 78 × 36 的刻字缩放，副标以基线定位。
type Setting = { top: number; width: number; baseline: number; caption: string | [string, string] };
const settings: Record<SealKey, Setting> = {
  standard: { top: 36, width: 79, baseline: 96, caption: '剁手审批局' },
  round:    { top: 39, width: 78, baseline: 91, caption: '月下亲批' },
  steel:    { top: 39, width: 74, baseline: 91, caption: '验讫留档' },
  post:     { top: 41, width: 72, baseline: 93, caption: '本局收讫' },
  jade:     { top: 36, width: 75, baseline: 87, caption: '御笔亲裁' },
  plum:     { top: 39, width: 74, baseline: 89, caption: '一枝为凭' },
  gourd:    { top: 55, width: 70, baseline: 101, caption: '守财纳福' },
  fan:      { top: 29, width: 65, baseline: 73, caption: ['清风劝止', '清风放行'] },
  cloud:    { top: 39, width: 74, baseline: 88, caption: ['高抬贵手', '鸿运当头'] },
  void:     { top: 39, width: 80, baseline: 94, caption: ['财务作废', '财务核准'] },
  audit:    { top: 39, width: 74, baseline: 91, caption: ['预算超标', '预算达标'] },
  receipt:  { top: 36, width: 68, baseline: 85, caption: ['当场拦截', '记账放行'] },
  clock:    { top: 42, width: 70, baseline: 90, caption: ['少加点班', '辛苦值回'] },
  vault:    { top: 45, width: 74, baseline: 96, caption: ['钱包已锁', '准予开库'] },
  cat:      { top: 46, width: 70, baseline: 94, caption: '猫咪监制' },
  dog:      { top: 51, width: 73, baseline: 99, caption: '狗头保命' },
  ticket:   { top: 42, width: 70, baseline: 91, caption: ['下班改签', '准点发车'] },
  lantern:  { top: 35, width: 67, baseline: 81, caption: ['早点睡觉', '夜宵特批'] },
  coffee:   { top: 40, width: 70, baseline: 88, caption: ['省杯拿铁', '续命特批'] },
  ribbon:   { top: 48, width: 74, baseline: 98, caption: ['冷静两天', '奖励自己'] },
};

// 刀口留钝角和收笔，避免主印文随设备上的中文字体改变。
const veto = `
  M1 3L12 2 14 1 18 4 16 6 15 16 18 15 20 18 18 20
  C17 30 17 35 10 36Q10 33 5 31L5 30 12 30Q13 28 14 19L5 20 2 21 1 18 3 16 4 7 9 8 7 16 11 16 12 5 2 6Z
  M0 24L12 22 12 24 2 29Z
  M18 3L20 1Q25 3 28 6L32 0 36 3 30 9 36 14 33 18 27 12Q23 16 18 17L17 16 24 9Z
  M19 20L21 18 27 23 31 16 36 19Q34 23 30 27L38 32 34 36 27 30Q22 34 16 36L15 34Q20 31 24 27Z
  M42 2L47 3 72 2 74 1 78 4 77 7 77 34 72 35 72 32 47 33 47 35 42 35Z
  M47 6L47 30 72 29 72 5Z
  M51 10L56 11 64 10 66 9 69 12 68 14 68 25 63 26 63 24 56 24 56 26 51 26Z
  M56 14L56 21 63 21 63 13Z`;
const approve = `
  M1 4L2 2Q10 4 10 9L6 12Z M0 25L4 24 11 15 12 16 6 31 6 34 2 34Z
  M15 0L21 2 18 7 34 6 36 8 34 10 28 10 28 15 33 14 35 16 34 18 28 18 28 22 34 21 36 23 34 25 28 25 28 30 35 29 38 33 17 34 17 36 12 36 13 15 9 18 8 16Q14 7 15 0Z
  M18 10L17 15 24 15 24 10Z M17 18V22H24V18Z M17 25V30H24V25Z M22 1L25 0 30 4 26 7Z
  M44 4L57 3 58 0 64 1 63 3 71 2 74 5 62 6 61 8 69 7 72 10 60 11 59 13 75 12 78 15 66 16Q70 20 79 21L75 26Q66 23 62 16L57 16Q51 24 41 27L40 25Q47 21 51 16L41 17 40 14 53 13 54 11 46 12 45 9 55 8 56 6 45 7Z
  M53 20L65 19 67 22 62 23 61 25 70 25 72 28 64 28Q68 31 76 32L72 36Q64 34 60 29Q55 35 43 36L42 34Q51 32 55 29L47 29 46 26 56 26 57 23 52 23Z`;

const serration = Array.from({ length: 84 }, (_, i) => {
  const a = (i * Math.PI) / 42;
  const r = i % 2 ? 54 : 58;
  return (i ? 'L' : 'M') + (60 + Math.cos(a) * r).toFixed(1) + ' ' + (60 + Math.sin(a) * r).toFixed(1);
}).join('') + 'Z';

// 固定的缺墨细点和短擦痕，落章、预览、重导出的纸纹一致。
const specks = Array.from({ length: 420 }, (_, i) => {
  const x = (i * 739 % 1151) / 10 + 2;
  const y = ((i + 37) * (i + 53) * 17 % 1153) / 10 + 2;
  return 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + (i % 7 ? 'l.3 -.2' : 'l2.1 -.7');
});
// 小格只画粗颗粒，避免每次打开柜子同时解析二十份完整纹理。
const thumbnailGrain = specks.filter((_, i) => i % 7 === 0).join('');
const grain = specks.join('');
const scuffs = 'M8 16l3 -1m-6 3l5 -1 M27 9l5 -.6 M13 46l2 -.4 M108 23l4 -1 M107 25l2 -.5 M32 57l5 -1M29 59l4 -1M66 43l6 -2M69 44l2 -.4M53 74l3 -1M89 69l5 -1 M7 81l6 -1M11 82l4 -.6M83 103l6 -1M85 104l2 -.2M39 110l4 -1M44 98l1.6 -.7M104 88l7 -2';

function Die({ seal, color }: { seal: SealKey; color: string }) {
  const c = usePaper();
  switch (seal) {
    case 'standard':
      return <>
        <Path d="M14 9L103 8Q113 8 113 18L112 101Q113 111 103 111L16 112Q7 112 7 103L6 20Q6 9 14 9Z" strokeWidth="5.5" />
        <Path d="M15 29V18Q15 16 18 16L102 15Q105 15 105 18V50M105 55L104 103L15 104V34" strokeWidth="1.9" />
        <Path d="M22 27L48 26M72 26H98M22 79H98M22 86V96M98 86V96" strokeWidth="2.4" />
        <Path d="M53 26L60 20L67 26L60 32ZM23 21H34L23 24ZM97 20H86L97 23Z" fill={color} stroke="none" />
      </>;
    case 'round':
      return <>
        <Path d="M60 5C90 4 115 29 115 59C116 91 92 115 61 115C28 116 5 91 5 61C4 29 28 5 60 5Z" strokeWidth="5" />
        <Circle cx="60" cy="60" r="48" strokeWidth="1.7" />
        <Path d="M69 30C56 33 52 21 59 16C45 16 46 36 60 36Q66 36 69 30Z" fill={color} stroke="none" />
        <Path d="M23 38Q25 32 32 32Q35 24 42 26Q46 28 41 31H35M27 37H46M73 31H93M78 26Q83 20 87 26M83 36H99M31 84H23M89 84H97" strokeWidth="2" />
        <Path d="M42 98Q51 95 60 98T78 98M53 102Q60 104 67 102" strokeWidth="1.8" />
      </>;
    case 'steel':
      return <>
        <Path d={serration} strokeWidth="2.5" fill={color} fillOpacity={0.08} />
        <Circle cx="60" cy="60" r="49" strokeWidth="3.3" />
        <Circle cx="60" cy="60" r="44.5" strokeWidth="1.7" strokeDasharray="0.6 3" />
        <Path d="M30 35H90M29 78H91M41 31L36 30L33 26M45 30L41 25M50 29L47 23M79 31L84 30L87 26M75 30L79 25M70 29L73 23" strokeWidth="1.9" />
        <Path d="M60 18L62 23L68 23L63 27L65 33L60 29L55 33L57 27L52 23L58 23ZM50 96H70L60 101Z" fill={color} stroke="none" />
      </>;
    case 'post':
      return <>
        <Path d="M9 37C27 -6 93 -7 111 37M111 79C95 126 26 127 9 79" strokeWidth="4.2" />
        <Path d="M17 36C35 3 84 1 103 36M103 79C85 117 33 114 17 79" strokeDasharray="6 4" strokeWidth="2" />
        <Path d="M6 37L114 36M5 78L115 77M12 39V76M108 38V76" />
        <Path d="M2 49Q7 45 17 48M2 57Q7 53 17 56M2 65Q7 61 17 64M103 51Q110 54 118 50M103 59Q110 62 118 58M103 67Q110 70 118 66M47 32V21H73V32ZM48 22L60 29L72 22M35 90H29M85 90H91" strokeWidth="2" />
      </>;
    case 'jade':
      return <>
        <Rect x="7" y="7" width="106" height="106" rx="12" strokeWidth="9" />
        <Rect x="7" y="7" width="106" height="106" rx="12" stroke={c.butter} strokeWidth="2" />
        <Path d="M16 39V19H31V29H23V25M104 39V19H89V29H97V25M16 78V101H31V92H23V96M104 78V101H89V92H97V96M16 47V69M104 47V69" />
        <Path d="M37 29V18H47V23H42M83 29V18H73V23H78M51 24L60 16L69 24L60 31ZM37 95H49L60 103L71 95H83M46 103H37M74 103H83" strokeWidth="2.7" />
        <Path d="M57 24L60 21L63 24L60 26Z" stroke={c.butter} fill={c.butter} />
      </>;
    case 'plum':
      return <>
        <Path d="M35 25C34 -3 86 -4 85 24C113 14 129 57 107 69C124 97 85 125 60 104C38 124 -4 101 13 69C-10 53 7 15 35 25Z" strokeWidth="4.5" />
        <Path d="M12 53Q9 33 27 32M42 24Q46 10 60 11M94 31Q109 33 109 51M104 81Q102 100 85 102M35 103Q19 99 18 84" strokeWidth="1.7" />
        <Path d="M59 34C43 39 40 25 52 25C48 14 65 12 65 23C79 19 80 32 68 32C66 38 61 37 59 34Z" strokeWidth="2.4" />
        <Path d="M58 28L54 23M61 28L64 26M58 31L54 32M16 66L21 70M104 66L99 70M60 96V99M53 95L50 99M67 95L70 99" strokeWidth="2" />
        <Circle cx="59" cy="29" r="1.7" fill={color} />
      </>;
    case 'gourd':
      return <>
        <Path d="M59 16C30 13 24 35 38 46C-5 65 2 115 57 114C108 118 132 68 83 46C96 34 89 14 59 16Z" strokeWidth="4.3" />
        <Path d="M60 15C57 1 77 0 77 8C77 14 69 13 71 9M55 14Q48 2 30 9Q38 20 55 14Z" strokeWidth="2.8" />
        <Path d="M38 45Q59 50 83 45M39 50Q60 54 83 50M43 39Q38 30 47 25M76 40Q81 34 76 27M18 76Q15 87 27 97M101 75Q103 88 91 98" strokeWidth="2" />
        <Circle cx="60" cy="32" r="9.5" strokeWidth="2.8" />
        <Path d="M57 29H63V35H57ZM33 43L22 37Q16 54 33 43L25 51M22 53L16 57" strokeWidth="2.4" />
      </>;
    case 'fan':
      return <>
        <Path d="M3 39Q55 -18 117 38L82 86Q61 76 38 86Z" strokeWidth="4" />
        <Path d="M9 47L22 36M111 46L98 35M15 36Q58 -2 105 35M24 32L20 25M34 27L30 19M45 23L43 15M60 22V11M75 23L77 15M86 26L90 19M96 32L100 25" strokeWidth="1.9" />
        <Path d="M38 86L58 109Q60 111 62 109L82 86M45 84L60 106L75 84M52 83L60 106L68 83M60 82V106" strokeWidth="2.7" />
        <Path d="M63 108C72 116 78 98 87 102L92 108M85 104L101 109L96 114L85 107Z" strokeWidth="2.2" />
        <Circle cx="60" cy="105" r="3" fill={color} />
      </>;
    case 'cloud':
      return <>
        <Path d="M19 37Q17 23 36 25C40 12 50 12 54 15C70 -2 88 12 87 24Q107 21 104 40C121 43 122 66 106 70Q113 90 92 92Q84 108 69 103Q61 115 51 103Q34 108 28 92Q7 91 14 72C-3 65 -1 43 19 37Z" strokeWidth="4" />
        <Path d="M12 55Q13 47 23 46M21 38Q27 33 39 34Q42 20 55 23M48 34H68Q82 34 79 23C77 16 66 16 65 23Q65 29 72 26M84 33Q95 29 97 39M107 55Q111 60 104 63" strokeWidth="2.3" />
        <Path d="M23 78Q19 85 28 85M97 78Q101 85 92 85M36 94H50Q60 94 59 99Q57 103 54 100M65 95H83" strokeWidth="2.4" />
      </>;
    case 'void':
      return <>
        <Path d="M6 17L114 16V103L5 104Z" strokeWidth="5.6" />
        <Path d="M7 34H113M7 80H113" strokeWidth="2.8" />
        <Path d="M14 28H106" strokeWidth="6.5" strokeDasharray="0.4 7.4" />
        <Path d="M14 95L20 86M21 95L27 86M28 95L33 87M87 95L93 86M94 95L100 86M101 95L107 86M13 46V69M107 46V69" strokeWidth="2.5" />
      </>;
    case 'audit':
      return <>
        <Path d="M27 9L92 8L113 29L114 89L92 111L28 112L6 91L7 30Z" strokeWidth="4.7" />
        <Path d="M31 16H89L106 33V86L88 104H32L14 87V33ZM23 34H43M77 34H97M25 79H95" strokeWidth="1.9" />
        <Path d="M47 33L47 22L67 22M72 30V35H50M53 26L58 31L72 18" strokeWidth="3.4" />
        <Path d="M31 24H40M80 24H89M22 85L29 92M98 85L91 92M39 97H80" strokeWidth="2.3" strokeDasharray="1 4" />
      </>;
    case 'receipt':
      return <>
        <Path d="M15 7L23 13L30 6L37 12L45 6L52 12L60 6L67 12L75 6L82 12L89 6L97 13L105 7L104 113L97 107L90 114L82 107L74 113L67 107L60 114L52 107L45 114L38 107L30 114L23 107L15 113Z" strokeWidth="3.9" />
        <Path d="M24 22L48 21M88 21H95M24 27H39M63 21H81" strokeWidth="2.6" />
        <Path d="M22 31H98M22 71H98" strokeWidth="1.8" strokeDasharray="3 4" />
        <Path d="M27 92V101M31 92V101M41 92V101M52 92V101M61 92V101M65 92V101M71 92V101M87 92V101M93 92V101" strokeWidth="1.6" />
        <Path d="M36 93V100M47 93V100M56 93V100M78 93V100" strokeWidth="3.8" />
      </>;
    case 'clock':
      return <>
        <Path d="M59 14C127 14 128 114 60 114C-7 114 -7 14 59 14Z" strokeWidth="4.5" />
        <Path d="M18 28L11 19Q12 5 32 6L39 15Q26 19 18 28ZM81 15L90 6Q108 5 109 19L102 28Q93 19 81 15Z" strokeWidth="3.3" />
        <Path d="M30 106L26 113M90 106L94 113M60 6V13M54 6H66" strokeWidth="4.3" />
        <Path d="M60 21V25M39 27L41 30M81 27L79 30M23 42L27 44M97 42L93 44M17 64H20M100 64H103M23 85L27 83M97 85L93 83M39 101L41 98M81 101L79 98M60 102V107" strokeWidth="2.8" />
        <Path d="M46 29L60 36L75 24M49 96H71" strokeWidth="2.5" />
        <Circle cx="60" cy="36" r="2.3" fill={color} />
      </>;
    case 'vault':
      return <>
        <Path d="M14 32L34 31V25C35 -4 85 -3 86 25V31H105Q112 31 112 39V101Q112 109 105 109H15Q8 109 8 101V39Q8 32 14 32Z" strokeWidth="4.7" />
        <Path d="M44 31V26C44 7 76 7 76 26V31ZM18 39H102M17 101H102M17 48V76M103 48V76" strokeWidth="2.4" />
        <Path d="M5 48H12V60H5ZM5 72H12V84H5ZM108 48H115V60H108ZM108 72H115V84H108Z" fill={color} />
        <Path d="M19 91H28M92 91H101M56 33L58 28C52 21 67 20 62 28L64 33Z" strokeWidth="2.5" fill={color} />
      </>;
    case 'cat':
      return <>
        <Path d="M10 60Q2 32 12 8Q27 12 38 24Q60 18 82 24Q97 11 109 9Q117 29 110 60C123 127 -3 127 10 60Z" strokeWidth="4.1" />
        <Path d="M17 19L29 28L17 35ZM103 19L92 28L103 35ZM49 39Q60 20 71 39Q70 44 60 41Q50 44 49 39Z" fill={color} strokeWidth="1.8" />
        <Path d="M44 33L43 31M54 28L54 26M66 28L66 26M76 33L77 31" strokeWidth="5" />
        <Path d="M2 65L18 68M3 81L18 77M102 68L118 65M102 77L117 81M48 100Q55 106 60 100Q66 105 72 100" strokeWidth="2.6" />
      </>;
    case 'dog':
      return <>
        <Path d="M12 45Q9 25 20 7Q31 9 44 21Q60 17 76 21Q91 8 101 7Q111 24 108 45C130 88 97 113 60 113C18 113 -7 85 12 45Z" strokeWidth="4.3" />
        <Path d="M19 31Q20 21 24 17L33 25ZM101 31Q100 21 96 17L87 25ZM54 36Q59 32 66 36Q66 42 60 42Q54 41 54 36Z" strokeWidth="2" fill={color} />
        <Path d="M31 37Q36 31 41 37M79 37Q84 31 89 37M60 40Q56 52 48 43M60 40Q64 52 72 43" strokeWidth="3" />
        <Path d="M34 29L39 27M81 27L86 29M14 50L23 44M13 57L19 53M106 50L97 44M107 57L101 53M19 85L28 91M101 85L92 91" strokeWidth="2.4" />
      </>;
    case 'ticket':
      return <>
        <Path d="M6 26Q15 25 15 17L105 16Q105 26 114 26V51C103 52 103 68 114 69L113 94Q103 95 104 104L15 103Q14 94 6 94V69C17 67 17 53 6 51Z" strokeWidth="4.2" />
        <Path d="M19 28V94M101 27V94" strokeWidth="1.9" strokeDasharray="4 4" />
        <Path d="M24 37H96M24 79H96M29 26H38M32 31H43M76 26H91M82 31H91M24 88H30M90 88H96" strokeWidth="2.1" />
        <Path d="M48 32V24H64L73 32ZM54 25V31M61 25V31M52 33V35M66 33V35" strokeWidth="2.5" />
      </>;
    case 'lantern':
      return <>
        <Path d="M40 18C-5 23 -5 88 41 93L79 93C124 88 125 23 80 18Z" strokeWidth="4.2" />
        <Path d="M40 18V11H80V18ZM40 93V100H80V93ZM49 10Q60 -4 71 10M60 101V113M54 103L52 112M66 103L68 112" strokeWidth="3.6" />
        <Path d="M37 21Q4 51 36 90M83 21Q116 51 84 90M43 23Q39 25 37 30M77 23Q81 25 83 30M31 86Q60 91 89 86" strokeWidth="2.1" />
        <Path d="M49 29Q60 16 71 29M44 30H76M46 67H74" strokeWidth="2.4" />
      </>;
    case 'coffee':
      return <>
        <Path d="M39 8C61 -2 92 7 108 33Q116 47 115 67C112 102 75 124 42 112C19 104 5 84 5 60Q4 29 30 13" strokeWidth="4.3" />
        <Path d="M47 13Q69 7 88 22M99 31Q121 66 94 94M88 99Q65 116 36 101M23 90Q-4 46 35 19" strokeWidth="1.7" strokeDasharray="4 3" />
        <Path d="M48 24H67Q66 37 58 36Q49 37 48 24ZM67 26Q77 24 72 30L66 32M43 36H77M53 20Q51 18 54 16M60 20Q58 18 61 15" strokeWidth="2.1" />
        <Path d="M51 99C46 94 66 90 69 96C73 102 55 107 51 99Z" strokeWidth="2.4" />
        <Path d="M52 100Q59 100 60 98T68 95M22 34L28 31M90 31L97 34" strokeWidth="1.7" />
        <Path d="M8 36L9 35M15 27L16 27M27 8L28 8M93 107L94 107" strokeWidth="3" />
      </>;
    case 'ribbon':
      return <>
        <Path d="M12 43L11 106Q11 110 16 110L103 109Q109 109 108 104V43M7 43V29L113 28V43Z" strokeWidth="4.2" />
        <Path d="M54 28C9 26 32 -15 55 22M65 28C111 26 91 -15 65 22M54 27V22Q60 17 66 22V27" strokeWidth="3.6" />
        <Path d="M51 26L39 18M69 26L80 17M51 30L34 39L28 35L19 39L24 31M69 30L86 39L92 35L101 39L96 30M56 30V42M64 30V42M20 90V102H30M100 90V102H90" strokeWidth="2.3" />
        <Path d="M38 36L49 31M82 36L71 31M18 51V77M102 51V77" strokeWidth="1.5" strokeDasharray="2 3" />
      </>;
  }
}

type SealProps = {
  decision: Decision;
  angle?: number;
  seal?: string;
  size?: number;
  proxy?: boolean;
  thumbnail?: boolean;
};

export const Seal = memo(function Seal({
  decision, angle = 0, seal = 'standard', size = 118, proxy = false, thumbnail = false,
}: SealProps) {
  const c = usePaper();
  const key = isSeal(seal) ? seal : 'standard';
  const { top, width, baseline, caption } = settings[key];
  const rejected = decision === 'vetoed';
  const color = rejected ? c.vermilionSeal : c.green;
  const title = rejected ? '驳回' : '准奏';
  const subtitle = proxy ? '远程代批章' : typeof caption === 'string' ? caption : caption[rejected ? 0 : 1];
  const long = subtitle.length > 4;
  return (
    <View accessible accessibilityLabel={title + '，' + subtitle}
      style={{ width: size, height: size, transform: [{ rotate: angle + 'deg' }] }}>
      <Svg width={size} height={size} viewBox="0 0 120 120" accessible={false}>
        <G stroke={color} strokeWidth={3} fill="none" strokeLinejoin="round" strokeLinecap="round">
          <Die seal={key} color={color} />
        </G>
        <Path fill={color} d={rejected ? veto : approve}
          transform={`translate(${60 - width / 2} ${top}) scale(${width / 78})`} />
        <Text x="60" y={baseline} fill={color} textAnchor="middle" fontFamily="serif"
          fontWeight="bold" fontSize={long ? 9.8 : 10.7} letterSpacing={long ? 0.9 : 1.3}>
          {subtitle}
        </Text>
        <G fill="none" stroke={c.paper} strokeLinecap="round">
          <Path d={thumbnail ? thumbnailGrain : grain} strokeOpacity={0.64} strokeWidth="0.88" />
          <Path d={scuffs} strokeOpacity={0.55} strokeWidth="1.25" />
        </G>
      </Svg>
    </View>
  );
});
