import { useState } from 'react';
import { View } from 'react-native';
import { convert, hourlyFen, parseFen } from '@/domain/conversion';
import { useSummary } from '@/db/context';
import type { Settings, Vault } from '@/db/types';
import { space, type } from '@/theme/tokens';
import { CapsuleButton, NumberText, Squiggle } from './paper';
import { Action, Choices, Copy, Field, Notice, useJob } from './paper/Controls';
import { money } from './paper/Journal';

export type Salary = Pick<
  Settings,
  'salary_mode' | 'hourly_fen' | 'monthly_fen' | 'month_minutes' | 'tea_fen'
>;

export function SalaryEditor({ save, intro }: { save: (values: Salary) => Promise<void>; intro?: boolean }) {
  const s = useSummary();
  const [mode, setMode] = useState(s.salary_mode);
  const [hour, setHour] = useState(String(s.hourly_fen / 100));
  const [month, setMonth] = useState(s.monthly_fen ? String(s.monthly_fen / 100) : '');
  const [duration, setDuration] = useState(String(s.month_minutes / 60));
  const [tea, setTea] = useState(String(s.tea_fen / 100));
  const { run, busy, message } = useJob();
  const monthly = mode === 'monthly';
  const price = parseFen(tea);
  const salary = parseFen(month);
  const minutes = Math.round(Number(duration) * 60);
  let rate = parseFen(hour);
  if (monthly) {
    try {
      rate = hourlyFen(salary ?? 0, minutes);
    } catch {
      rate = null;
    }
  }
  const valid = rate && price;
  return (
    <>
      <Choices value={mode} options={{ hourly: '按时薪', monthly: '按月薪' }} onChange={setMode} />
      {monthly ? (
        <>
          <Field
            amount
            label="月薪（元）"
            placeholder="如 8700"
            value={month}
            onChangeText={setMonth}
            selectTextOnFocus
          />
          <Field
            amount
            label="月工时（小时）"
            value={duration}
            onChangeText={setDuration}
            selectTextOnFocus
          />
        </>
      ) : (
        <Field amount label="时薪（元）" value={hour} onChangeText={setHour} selectTextOnFocus />
      )}
      {!intro && <Field amount label="奶茶单价（元）" value={tea} onChangeText={setTea} selectTextOnFocus />}
      {rate && price ? (
        <View accessibilityLiveRegion="polite" style={{ gap: space.xs }}>
          <Copy role="aside" muted>
            奶茶一杯 · {money(price)}
          </Copy>
          <NumberText style={type.detail}>{convert(price, rate).minutes} 分钟工时</NumberText>
          <Squiggle width={104} />
          {monthly && <Copy role="caption">折合时薪 {money(rate)}</Copy>}
        </View>
      ) : (
        <Copy muted>
          {monthly && minutes > 744 * 60 ? '月工时上限 744 小时' : monthly && !(minutes > 0) ? '工时有误' : '金额有误'}
        </Copy>
      )}
      <Notice message={message} />
      <CapsuleButton
        label={intro ? '下一步' : '保存换算'}
        disabled={!valid || busy}
        onPress={() =>
          run(() =>
            save({
              salary_mode: mode,
              hourly_fen: rate!,
              tea_fen: price!,
              month_minutes: monthly ? minutes : s.month_minutes,
              monthly_fen: monthly ? salary : s.monthly_fen,
            }),
          )
        }
      />
      {intro && (
        <Action
          label="跳过"
          onPress={() =>
            run(() =>
              save({
                salary_mode: 'hourly',
                hourly_fen: 5000,
                monthly_fen: null,
                month_minutes: 10440,
                tea_fen: 1800,
              }),
            )
          }
          disabled={busy}
        />
      )}
    </>
  );
}

const ideas: Record<string, string> = { 去海边吹风: '1800', 第一台相机: '6000', 心愿小金库: '3000' };
export function VaultEditor({
  save,
  intro,
  initial,
  submitLabel,
}: {
  save: (name: string, fen: number) => Promise<void>;
  intro?: boolean;
  initial?: Pick<Vault, 'name' | 'target_fen'>;
  submitLabel?: string;
}) {
  const [name, setName] = useState(initial?.name ?? '心愿小金库');
  const [target, setTarget] = useState(initial ? String(initial.target_fen / 100) : '3000');
  const { run, busy, message } = useJob();
  const goal = parseFen(target);
  return (
    <>
      {!initial && (
        <Choices
          value={name}
          options={Object.fromEntries(Object.keys(ideas).map((key) => [key, key]))}
          onChange={(key) => {
            setName(key);
            setTarget(ideas[key] ?? '');
          }}
          compact
        />
      )}
      <Field label="心愿名" value={name} maxLength={40} onChangeText={setName} selectTextOnFocus />
      <Field label="目标金额（元）" amount value={target} onChangeText={setTarget} selectTextOnFocus />
      <Notice message={message} />
      <CapsuleButton
        label={submitLabel ?? (initial ? '保存修改' : '保存心愿')}
        disabled={!name.trim() || !goal || busy}
        onPress={() => run(() => save(name, goal!))}
      />
      {intro && (
        <Action
          label="跳过"
          disabled={busy}
          onPress={() => run(() => save('心愿小金库', 300000))}
        />
      )}
    </>
  );
}
