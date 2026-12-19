// react-dom ships without types here; the web theme reveal only needs flushSync.
declare module 'react-dom' {
  export function flushSync<R>(fn: () => R): R;
}
