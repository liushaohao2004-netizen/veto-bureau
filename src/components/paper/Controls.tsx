import { useRef, useState, type ReactNode } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
  type StyleProp,
} from 'react-native';
import X from 'lucide-react-native/icons/x';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePaper } from '@/theme/theme';
import { effect, radius, size, space, switchOn, type } from '@/theme/tokens';
import { Squiggle } from './index';
import { useKeyboardHeight } from './useKeyboardHeight';

export function Copy({
  children,
  role = 'body',
  muted,
  style,
}: {
  children: ReactNode;
  role?: keyof typeof type;
  muted?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const c = usePaper();
  return <Text style={[type[role], { color: muted ? c.secondary : c.ink }, style]}>{children}</Text>;
}

export function Action({
  label,
  onPress,
  disabled,
  style,
  underline,
  icon,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  underline?: boolean;
  icon?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [styles.action, style, pressed && styles.press, disabled && styles.disabled]}
    >
      <View style={styles.line}>
        {icon}
        <Copy role="row">{label}</Copy>
      </View>
      {underline && <Squiggle width={56} />}
    </Pressable>
  );
}

export function Choices<T extends string>({
  options,
  value,
  onChange,
  compact = false,
  stacked = false,
}: {
  options: Record<T, string>;
  value: T;
  onChange: (v: T) => void;
  compact?: boolean;
  stacked?: boolean;
}) {
  const c = usePaper();
  return (
    <View style={stacked ? styles.stack : styles.wrap}>
      {(Object.keys(options) as T[]).map((key) => {
        const current = value === key;
        return (
          <Pressable
            accessibilityRole="radio"
            key={key}
            accessibilityState={{ checked: current }}
            onPress={() => onChange(key)}
            style={({ pressed }) => [styles.choice, pressed && styles.press]}
          >
            <View
              style={[
                styles.chip,
                { backgroundColor: current ? c.ink : c.sheet },
                compact && { paddingHorizontal: space.inset },
              ]}
            >
              <Text style={[type.caption, { color: current ? c.paper : c.ink }]}>{options[key]}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({
  label,
  amount,
  style,
  ...props
}: TextInputProps & { label: string; amount?: boolean }) {
  const c = usePaper();
  return (
    <View style={styles.field}>
      <Copy role="label" muted>
        {label}
      </Copy>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.secondary}
        selectionColor={c.butter}
        cursorColor={c.ink}
        keyboardType={amount ? 'decimal-pad' : 'default'}
        maxLength={amount ? 11 : 120}
        {...props}
        style={[
          styles.input,
          amount && type.figure,
          { color: c.ink, borderBottomColor: props.value ? c.ink : c.hairline },
          style,
        ]}
      />
    </View>
  );
}

export function MenuRow({
  label,
  value,
  onPress,
  disabled,
  toggle,
}: {
  label: string;
  value?: string;
  onPress: () => void;
  disabled?: boolean;
  toggle?: boolean;
}) {
  const c = usePaper();
  return (
    <Pressable
      accessibilityRole={toggle === undefined ? 'button' : 'switch'}
      accessibilityLabel={value ? label + '，' + value : label}
      accessibilityState={{ disabled, checked: toggle }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menu,
        { borderBottomColor: c.hairline },
        pressed && styles.press,
        disabled && styles.disabled,
      ]}
    >
      <Copy role="row" style={{ flex: 1 }}>
        {label}
      </Copy>
      {value && (
        <Copy role="aside" muted style={{ maxWidth: '55%' }}>
          {value}
        </Copy>
      )}
      {toggle === undefined ? (
        <ChevronRight color={c.secondary} size={size.icon} strokeWidth={size.stroke} />
      ) : (
        <View pointerEvents="none">
          <Switch
            accessible={false}
            value={toggle}
            thumbColor={toggle ? switchOn.thumb : c.secondary}
            trackColor={{ true: switchOn.track, false: c.hairline }}
          />
        </View>
      )}
    </Pressable>
  );
}

export function Close({ onClose }: { onClose: () => void }) {
  const c = usePaper();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="关闭"
      onPress={onClose}
      style={({ pressed }) => [styles.action, pressed && styles.press]}
    >
      <X size={size.icon} color={c.ink} strokeWidth={size.stroke} />
    </Pressable>
  );
}

export function Dialog({
  title,
  onClose,
  header,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const c = usePaper();
  const safe = useSafeAreaInsets();
  const paddingTop = safe.top + space.side;
  const { keyboardHeight, inset, availableHeight, onLayout, scrollProps } = useKeyboardHeight(paddingTop, safe.bottom);
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      animationType="fade"
    >
      <View onLayout={onLayout} style={[styles.veil, { backgroundColor: c.veil, paddingTop }]}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={onClose} />
        <View
          accessibilityViewIsModal
          style={[
            styles.dialog,
            {
              backgroundColor: c.sheet,
              borderColor: c.hairline,
              maxHeight: availableHeight,
              marginBottom: inset,
              paddingBottom: keyboardHeight > 0 ? space.pad : safe.bottom + space.side,
            },
          ]}
        >
          <View style={styles.line}>
            <Copy role="title" style={{ flex: 1 }}>
              {title}
            </Copy>
            <Close onClose={onClose} />
          </View>
          {header}
          <ScrollView
            {...scrollProps}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            style={styles.dialogScroll}
            contentContainerStyle={styles.dialogBody}
          >
            {children}
          </ScrollView>
          {footer}
        </View>
      </View>
    </Modal>
  );
}

export function Notice({ message }: { message: string }) {
  const c = usePaper();
  if (!message) return null;
  return (
    <Text
      accessibilityLiveRegion="polite"
      style={[type.aside, { color: c.warmInk, textAlign: 'center', marginVertical: space.sm }]}
    >
      {message}
    </Text>
  );
}

export function userError(error: unknown) {
  return error instanceof Error && /^[\u3400-\u9fff「【]/.test(error.message)
    ? error.message
    : '这次没能完成，请稍后再试。';
}

export function useJob() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      await work();
    } catch (error) {
      setMessage(userError(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { run, message, setMessage, busy };
}

export const styles = StyleSheet.create({
  inset: { marginHorizontal: space.side },
  group: { marginHorizontal: space.side, marginTop: space.section, gap: space.sm },
  form: { paddingHorizontal: space.side, gap: space.pad },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: space.sm },
  stack: { alignItems: 'center' },
  action: {
    minHeight: size.touch,
    minWidth: size.touch,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xxs,
  },
  choice: { minWidth: size.touch, minHeight: size.touch, justifyContent: 'center' },
  chip: {
    borderRadius: radius.pill,
    paddingHorizontal: space.head,
    paddingVertical: space.sm,
    alignItems: 'center',
  },
  field: { gap: space.xxs },
  input: {
    ...type.body,
    paddingHorizontal: 0,
    paddingVertical: space.sm,
    borderBottomWidth: size.line,
    minHeight: size.touch,
  },
  menu: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderBottomWidth: size.line,
    paddingVertical: space.xs,
  },
  veil: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  dialog: {
    width: '100%',
    maxWidth: size.content,
    flexShrink: 1,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingTop: space.inset,
    paddingHorizontal: space.side,
    borderWidth: size.line,
  },
  dialogScroll: { flexShrink: 1, minHeight: size.touch },
  dialogBody: { gap: space.gap, paddingTop: space.xs, paddingBottom: space.inset },
  press: { opacity: effect.pressed, transform: [{ scale: effect.pressScale }] },
  disabled: { opacity: effect.disabled },
});
