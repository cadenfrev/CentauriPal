import { createContext } from 'react';

export type Appearance = 'system' | 'light' | 'dark';
export const AppearanceContext = createContext<Appearance>('system');
