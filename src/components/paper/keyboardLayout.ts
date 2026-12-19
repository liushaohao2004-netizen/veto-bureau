type Viewport = { windowHeight: number; layoutHeight: number; top: number; bottom: number };
type KeyboardFrame = { height: number; screenY: number };

export function keyboardLayout(
  { windowHeight, layoutHeight, top, bottom }: Viewport,
  keyboard: KeyboardFrame | undefined,
) {
  // Measure the full host, not its padded child. A native Modal can resize independently.
  const height = layoutHeight || windowHeight;
  const room = Math.max(0, height - top);
  let inset = 0;
  if (keyboard && keyboard.height > 0) {
    // Android reports IME height without the navigation bar. Prefer the visible edge
    // and cap the overlap if the ROM reports coordinates from a different window.
    const edge = keyboard.screenY > 0 ? keyboard.screenY : windowHeight - keyboard.height;
    inset = Math.max(0, Math.min(height - edge, keyboard.height + bottom, room - 220));
  }
  return { inset, availableHeight: Math.max(220, room - inset) };
}
