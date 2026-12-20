import { Platform } from 'react-native';

// Safari on iPhone treats pressing and holding as "select this text" and
// shows the copy menu, which cancels hold buttons like "Hold to stop print".
// Buttons never need selecting, so turn that off for them on the web.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const css = document.createElement('style');
  css.textContent = `
[role="button"], [role="button"] *, [role="switch"], [role="switch"] * {
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}`;
  document.head.appendChild(css);
  const inButton = (t: EventTarget | null) => {
    const n = t && (t as Node).nodeType === 3 ? (t as Node).parentElement : (t as Element | null);
    return !!n?.closest?.('[role="button"],[role="switch"]');
  };
  document.addEventListener('contextmenu', (e) => { if (inButton(e.target)) e.preventDefault(); }, { capture: true });
  document.addEventListener('selectstart', (e) => { if (inButton(e.target)) e.preventDefault(); }, { capture: true });
}
