import { useState } from 'react';
import { View } from 'react-native';
import Stamp from 'lucide-react-native/icons/stamp';
import { useSQLiteContext } from 'expo-sqlite';
import { useLedger } from '@/db/context';
import { saveSettings, setupVault } from '@/db/slips';
import { SalaryEditor, VaultEditor } from '@/components/Editors';
import { Paper } from '@/components/paper';
import { Copy, Notice, styles, useJob, userError } from '@/components/paper/Controls';
import { StampSketch, CoinSketch } from '@/components/paper/Sketch';
import { Heading } from '@/components/paper/Journal';
import { DrumBalance, StampControls } from '@/components/motion';
import { ProductPlate } from '@/components/Product';
import { space } from '@/theme/tokens';

export default function Introduction() {
  const db = useSQLiteContext();
  const { summary, refresh } = useLedger();
  const step = summary.intro_step;
  const [attempt, setAttempt] = useState(0);
  const [credit, setCredit] = useState(0);
  const { run, message, setMessage } = useJob();
  return (
    <Paper modal>
      <Heading title="剁手审批局" icon={Stamp} context={'新官上任  ·  ' + step + ' / 3'} />
      {step === 1 && (
        <View style={styles.form}>
          <View style={[styles.line, { justifyContent: 'space-between' }]}>
            <Copy role="detail" style={{ flex: 1 }}>
              你的时间{'\n'}值多少钱？
            </Copy>
            <StampSketch width={118} />
          </View>
          <Copy muted>工资只留在这台手机。填个大概，就能看出每笔心动要花多少工时。</Copy>
          <SalaryEditor
            intro
            save={async (values) => {
              await saveSettings(db, { ...values, intro_step: 2 });
              await refresh();
            }}
          />
        </View>
      )}
      {step === 2 && (
        <View style={styles.form}>
          <View style={styles.line}>
            <Copy role="detail" style={{ flex: 1 }}>
              省下的钱，{'\n'}想留给什么？
            </Copy>
            <CoinSketch />
          </View>
          <VaultEditor
            intro
            save={async (name, target) => {
              await setupVault(db, name, target);
              await refresh();
            }}
          />
        </View>
      )}
      {step === 3 && (
        <>
          <Copy role="detail" style={styles.inset}>
            先盖一枚驳回章
          </Copy>
          <Copy muted style={[styles.inset, { marginVertical: space.pad }]}>
            练习一次，松手就能取消。这笔不记入账本。
          </Copy>
          <View>
            <StampControls
              petition={
                <>
                  <View style={[styles.line, { gap: space.side }]}>
                    <ProductPlate slip={{ title: '华夫饼机', category: 'home', image_path: null }} />
                    <View style={{ flex: 1, gap: space.xs }}>
                      <Copy role="caption" muted>
                        凌晨 1 点 · 体验折
                      </Copy>
                      <Copy role="title">华夫饼机</Copy>
                      <Copy role="detail">¥299</Copy>
                    </View>
                  </View>
                  <Copy>「买了它，我明天就会早起做早餐。」</Copy>
                </>
              }
              key={attempt}
              vetoOnly
              muted={!!summary.muted}
              onCommit={async (decision) => {
                if (decision !== 'vetoed') throw new Error('练习折只能盖驳回章。');
                setMessage('');
              }}
              onCredit={() => setCredit(29900)}
              onError={(e) => setMessage(userError(e))}
              onPreview={() =>
                run(async () => {
                  try {
                    await saveSettings(db, { intro_step: 4 });
                    await refresh();
                  } catch (error) {
                    setCredit(0);
                    setAttempt((n) => n + 1);
                    throw error;
                  }
                })
              }
            >
              <Copy role="label" muted>
                毒舌闺蜜批注
              </Copy>
              <Copy role="note">你缺的是早起，家里那台破壁机也这么说。</Copy>
            </StampControls>
            <View style={{ alignItems: 'center', marginTop: space.pad }}>
              <Copy muted>{summary.vault_name} · 试存</Copy>
              <View style={{ width: 170 }}>
                <DrumBalance fen={credit} size={32} />
              </View>
            </View>
            <Notice message={message} />
          </View>
        </>
      )}
    </Paper>
  );
}
