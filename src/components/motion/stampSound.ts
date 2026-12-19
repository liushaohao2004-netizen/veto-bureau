import type { AudioPlayer } from 'expo-audio';

const graceMs = 200;
type Slot = {
  player: AudioPlayer;
  phase: 'loading' | 'rewound' | 'started' | 'seeking';
};

// Bind freshly created players. One pending cue is shared by both thud slots,
// so a late load or seek can never duplicate the hit on the other player.
export function bindStampSound(first: AudioPlayer, spare?: AudioPlayer) {
  const slots: Slot[] = (spare ? [first, spare] : [first]).map(player => ({ player, phase: 'loading' }));
  let disposed = false;
  let next = 0;
  let playBy: number | null = null;

  function playIfReady() {
    if (disposed || playBy === null) return;
    const deadline = playBy;
    if (performance.now() > deadline) {
      playBy = null;
      return;
    }
    for (let offset = 0; offset < slots.length; offset++) {
      const i = (next + offset) % slots.length;
      const slot = slots[i]!;
      if (slot.phase === 'seeking' || slot.phase === 'started') continue;
      try {
        // Loading may finish before our listener is attached. Recheck on impact.
        if (!slot.player.isLoaded) continue;
        slot.phase = 'started';
        playBy = null;
        slot.player.play();
        next = (i + 1) % slots.length;
        return;
      } catch {
        // A failing native player must not block the other preloaded slot.
        slot.phase = 'started';
        playBy = deadline;
      }
    }
  }

  function rewind(slot: Slot) {
    if (disposed || slot.phase !== 'started') return;
    slot.phase = 'seeking';
    // ExoPlayer may still have playWhenReady at STATE_ENDED. Pause first.
    try {
      slot.player.pause();
      void slot.player.seekTo(0).then(() => {
        if (disposed) return;
        // A resolved seek is authoritative. Android's position can lag by a full cue.
        slot.phase = 'rewound';
        playIfReady();
      }, () => { slot.phase = 'started'; });
    } catch {
      slot.phase = 'started';
    }
  }

  const listeners = slots.map(slot =>
    slot.player.addListener('playbackStatusUpdate', status => {
      if (disposed) return;
      if (status.error) {
        if (slot.phase === 'rewound') slot.phase = 'loading';
      } else if (status.didJustFinish) {
        if (slot.phase === 'seeking') return;
        slot.phase = 'started';
        rewind(slot);
      } else if (status.isLoaded) {
        if (slot.phase === 'loading') slot.phase = 'rewound';
        playIfReady();
      }
    }),
  );

  function cancel() {
    playBy = null;
    if (disposed) return;
    for (const { player } of slots) {
      try { player.pause(); } catch { /* native player already released */ }
    }
  }

  return {
    prepare() {
      playBy = null;
      slots.forEach(rewind);
    },
    play() {
      if (disposed) return;
      playBy = performance.now() + graceMs;
      playIfReady();
      if (playBy !== null) slots.forEach(rewind);
    },
    cancel,
    dispose() {
      if (disposed) return;
      cancel();
      disposed = true;
      listeners.forEach(listener => listener.remove());
    },
  };
}
