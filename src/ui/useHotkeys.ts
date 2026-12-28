/**
 * Tiny keyboard binding for the machines. Keys are matched case-insensitively
 * against `event.key`; use "space" for the space bar, plus "enter" and
 * "escape". The map is read through a ref, so handlers always see fresh state.
 *
 * Guard rails:
 *  - modifier combos (Ctrl/Cmd/Alt) and keystrokes aimed at inputs are ignored
 *  - while a <button> has focus, Space/Enter are left alone so the focused
 *    control still activates normally (no double-fires)
 */
import { useEffect, useRef } from 'react';

export type HotkeyMap = Record<string, (e: KeyboardEvent) => void>;

export default function useHotkeys(map: HotkeyMap, enabled = true) {
  const mapRef = useRef(map);
  mapRef.current = map;

  useEffect(() => {
    if (!enabled) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      ) {
        return;
      }
      const key = e.key === ' ' ? 'space' : e.key.toLowerCase();
      const fn = mapRef.current[key];
      if (!fn) return;
      if ((key === 'space' || key === 'enter') && t?.tagName === 'BUTTON') return;
      e.preventDefault();
      fn(e);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}