import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, ScrollView, TextInput, useWindowDimensions, type FocusEvent, type LayoutChangeEvent } from 'react-native';
import { keyboardLayout } from './keyboardLayout';

export function useKeyboardHeight(top: number, bottom: number) {
  const { height: windowHeight } = useWindowDimensions();
  const [layoutHeight, setLayoutHeight] = useState(0);
  const [viewport, setViewport] = useState(0);
  const [keyboard, setKeyboard] = useState(() => Keyboard.metrics() ?? undefined);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const focused = useRef<ReturnType<typeof TextInput.State.currentlyFocusedInput>>(undefined);

  // Modal content is still a descendant of Paper in the React tree.
  // Only its nearest scroll view should move when this input gets focus.
  function onFocus(event: FocusEvent) {
    event.stopPropagation();
    focused.current = TextInput.State.currentlyFocusedInput();
  }

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event => setKeyboard(event.endCoordinates));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(undefined));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Native resize may precede keyboardDidShow. Recheck after both are known,
  // then leave the lower half for the preview and actions without tracking drags.
  useEffect(() => {
    const input = focused.current;
    const content = scroll.current?.getInnerViewRef();
    if (!keyboard?.height || !viewport || !input || !content) return;
    const frame = requestAnimationFrame(() => {
      if (input !== TextInput.State.currentlyFocusedInput()) return;
      input.measureLayout(content, (_, top, _width, height) => {
        if (input !== TextInput.State.currentlyFocusedInput()) return;
        const y = Math.min(top, top + height - viewport / 2);
        if (y > 0) scroll.current?.scrollTo({ y, animated: false });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [keyboard, viewport]);

  return {
    ...keyboardLayout({ windowHeight, layoutHeight, top, bottom }, keyboard),
    keyboardHeight: keyboard?.height ?? 0,
    scrollProps: {
      ref: scroll,
      onFocus,
      onLayout: (event: LayoutChangeEvent) => setViewport(event.nativeEvent.layout.height),
    },
    onLayout: (event: LayoutChangeEvent) => setLayoutHeight(event.nativeEvent.layout.height),
  };
}
