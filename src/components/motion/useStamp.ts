import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createAudioPlayer, useAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import {
  Easing, ReduceMotion, useAnimatedReaction, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { motion } from '@/theme/tokens';
import { springs, timings } from './physics';
import type { Decision } from './Seal';
import { bindStampSound } from './stampSound';

export interface StampOptions {
  muted?: boolean;
  disabled?: boolean;
  credit?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onCommit: (decision: Decision, angle: number) => Promise<void>;
  onCredit?: () => void;
  onPreview?: () => void;
  onError?: (error: unknown) => void;
}

function useStampSound(player: AudioPlayer, spare?: AudioPlayer) {
  const sound = useRef<ReturnType<typeof bindStampSound> | null>(null);
  useLayoutEffect(() => {
    const cue = bindStampSound(player, spare);
    sound.current = cue;
    return () => {
      sound.current = null;
      cue.dispose();
    };
  }, [player, spare]);
  return sound;
}

function vibrate(style: Haptics.ImpactFeedbackStyle) {
  void Haptics.impactAsync(style).catch(() => {});
}

function useFeedback(options: StampOptions) {
  const wood = require('../../../assets/audio/stamp_thud.wav');
  const primary = useAudioPlayer(wood);
  const spare = useAudioPlayer(wood);
  const tick = useAudioPlayer(require('../../../assets/audio/coin_tick.wav'));
  const thud = useStampSound(primary, spare);
  const coin = useStampSound(tick);
  const quiet = useCallback(() => {
    thud.current?.cancel();
    coin.current?.cancel();
  }, [thud, coin]);
  useLayoutEffect(() => {
    if (options.muted) quiet();
  }, [options.muted, quiet]);
  // The preview replaces the controls immediately. Its player has to outlive
  // this component until the 275 ms page turn has finished.
  const flip = useRef<AudioPlayer | null>(null);
  useEffect(() => {
    flip.current = createAudioPlayer(require('../../../assets/audio/paper_flip.wav'));
    return () => { flip.current?.remove(); flip.current = null; };
  }, []);
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const visible = useRef(false);
  const focused = useRef(false);
  const holding = useRef(false);
  const committed = useRef(false);
  const interrupted = useRef(false);
  const resume = useRef<(() => void) | null>(null);
  const saved = useSharedValue(false);

  const begin = useCallback(() => {
    // A native overlay may dismiss without a second Android window-focus event.
    // Only a fresh touch on the foreground route can start a new press.
    if (focused.current && AppState.currentState === 'active') visible.current = true;
    if (!visible.current || committed.current) return;
    holding.current = true;
    if (!latest.current.muted) {
      thud.current?.prepare();
      coin.current?.prepare();
    }
    latest.current.onBusyChange?.(true);
    vibrate(Haptics.ImpactFeedbackStyle.Light);
  }, [thud, coin]);
  const pulse = useCallback((index: number, scheduled: number) => {
    if (!visible.current || !holding.current || committed.current || performance.now() - scheduled > 80) return;
    vibrate(index < 3 ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Medium);
  }, []);
  const release = useCallback(() => {
    holding.current = false;
    quiet();
    latest.current.onBusyChange?.(false);
  }, [quiet]);
  const credit = useCallback(() => {
    if (!visible.current || interrupted.current || latest.current.credit === false) return;
    if (!latest.current.muted) coin.current?.play();
    latest.current.onCredit?.();
  }, [coin]);
  const preview = useCallback(() => {
    function reveal() {
      release();
      latest.current.onPreview?.();
    }
    if (!visible.current) {
      resume.current = reveal;
      return;
    }
    if (!latest.current.muted && !interrupted.current && flip.current) {
      const page = flip.current;
      flip.current = null;
      // Single-use player, always at its original position.
      try { if (page.isLoaded) page.play(); } catch { /* preview still opens */ }
      setTimeout(() => page.remove(), 400);
    }
    reveal();
  }, [release]);
  const suspend = useCallback(() => {
    visible.current = false;
    if (committed.current) interrupted.current = true;
    quiet();
  }, [quiet]);
  const activate = useCallback(() => {
    visible.current = true;
    const reveal = resume.current;
    resume.current = null;
    reveal?.();
  }, []);
  return { thud, latest, focused, visible, committed, interrupted, saved, begin, pulse, release, credit, preview, suspend, activate };
}

export function useStamp(options: StampOptions) {
  const charge = useSharedValue(0);
  const pressing = useSharedValue(false);
  const side = useSharedValue<Decision>('vetoed');
  const angle = useSharedValue(0);
  const pressure = useSharedValue(1);
  // Negative while idle or holding. The counter starts at impact, including on reduced motion.
  const elapsed = useSharedValue(-1);
  const reveal = useSharedValue(0);
  const { thud, latest, focused, visible, committed, interrupted, saved, begin, pulse, release,
    credit, preview, suspend, activate } = useFeedback(options);

  const retreat = useCallback(() => {
    'worklet';
    pressing.value = false;
    elapsed.value = -1;
    saved.value = false;
    charge.value = withTiming(0, { duration: timings.cancel, easing: Easing.out(Easing.cubic) });
    pressure.value = withSpring(1, springs.paper);
    scheduleOnRN(release);
  }, [charge, elapsed, pressure, pressing, release, saved]);

  const cancel = useCallback(() => {
    'worklet';
    if (pressing.value) retreat();
  }, [pressing, retreat]);

  const submit = useCallback(async (decision: Decision, degrees: number) => {
    if (committed.current) return;
    if (!visible.current || latest.current.disabled) {
      scheduleOnUI(retreat);
      return;
    }
    committed.current = true;
    interrupted.current = false;
    vibrate(Haptics.ImpactFeedbackStyle.Heavy);
    if (!latest.current.muted) thud.current?.play();
    try {
      await latest.current.onCommit(decision, degrees);
      saved.value = true;
    } catch (error) {
      committed.current = false;
      scheduleOnUI(retreat);
      if (visible.current) latest.current.onError?.(error);
    }
  }, [committed, interrupted, latest, retreat, saved, thud, visible]);

  const start = useCallback((decision: Decision) => {
    'worklet';
    if (elapsed.value >= 0) return;
    if (pressing.value) {
      retreat();
      return;
    }
    side.value = decision;
    angle.value = motion.minAngle + Math.floor(Math.random() * (motion.maxAngle - motion.minAngle + 1));
    pressing.value = true;
    charge.value = 0;
    charge.value = withTiming(1, {
      duration: motion.holdMs, easing: Easing.linear, reduceMotion: ReduceMotion.Never,
    });
    pressure.value = withTiming(0.965, { duration: motion.holdMs, easing: Easing.linear });
    scheduleOnRN(begin);
  }, [angle, begin, charge, elapsed, pressing, pressure, retreat, side]);

  const impact = useCallback((decision: Decision) => {
    'worklet';
    if (!pressing.value || side.value !== decision || elapsed.value >= 0) return;
    pressing.value = false;
    charge.value = 1;
    pressure.value = 1;
    elapsed.value = 0;
    const duration = timings.droplets;
    elapsed.value = withTiming(duration, { duration, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    scheduleOnRN(submit, decision, angle.value);
  }, [angle, charge, elapsed, pressing, pressure, side, submit]);

  useAnimatedReaction(
    () => pressing.value ? Math.floor(charge.value * motion.holdMs / timings.gradient) : 0,
    (beat, last) => {
      if (beat > (last ?? 0)) scheduleOnRN(pulse, beat, performance.now());
    },
  );

  // A slow transaction shifts both milestones, keeping the full 300 ms between sounds.
  useAnimatedReaction(
    () => saved.value && elapsed.value >= motion.creditMs - motion.holdMs,
    (ready, previous) => {
      if (!ready || previous) return;
      if (side.value === 'vetoed') scheduleOnRN(credit);
      reveal.value = withTiming(1, {
        duration: motion.previewMs - motion.creditMs, easing: Easing.linear, reduceMotion: ReduceMotion.Never,
      }, finished => {
        if (finished) scheduleOnRN(preview);
      });
    },
  );

  useFocusEffect(useCallback(() => {
    focused.current = true;
    function pause() {
      suspend();
      scheduleOnUI(cancel);
    }
    if (AppState.currentState === 'active') activate();
    const state = AppState.addEventListener('change', s => s === 'active' ? activate() : pause());
    const blur = AppState.addEventListener('blur', pause);
    const focus = AppState.addEventListener('focus', activate);
    return () => {
      focused.current = false;
      state.remove();
      blur.remove();
      focus.remove();
      pause();
    };
  }, [activate, cancel, suspend, focused]));
  useEffect(() => {
    if (options.disabled) scheduleOnUI(cancel);
  }, [options.disabled, cancel]);
  return useMemo(() => ({ charge, pressing, side, angle, pressure, elapsed, start, cancel, impact }),
    [charge, pressing, side, angle, pressure, elapsed, start, cancel, impact]);
}

export type StampState = ReturnType<typeof useStamp>;
