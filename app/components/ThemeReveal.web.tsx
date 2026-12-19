// Web theme reveal with the browser's View Transitions: the page in its new
// colors is uncovered in a growing circle over the old one. Browsers without
// View Transitions simply switch.
import { ReactNode, useCallback } from 'react';
import { flushSync } from 'react-dom';

type Origin = { x: number; y: number };
let styled = false;

export function useThemeReveal(apply: () => void, done: () => void) {
  const start = useCallback(async ({ x, y }: Origin) => {
    const doc = document as any;
    if (!doc.startViewTransition || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      apply();
      done();
      return;
    }
    if (!styled) {
      styled = true;
      const st = document.createElement('style');
      st.textContent = '::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}';
      document.head.appendChild(st);
    }
    const R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 24;
    const vt = doc.startViewTransition(() => { flushSync(apply); });
    try {
      await vt.ready;
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${R}px at ${x}px ${y}px)`] },
        { duration: 720, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' } as any,
      );
      await vt.finished;
    } catch {}
    done();
  }, [apply, done]);

  const overlay: ReactNode = null;
  return { start, overlay };
}
