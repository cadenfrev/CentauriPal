import { useContext } from 'react';
import { useColorScheme as useSystemScheme } from 'react-native';

import { AppearanceContext } from '@/lib/appearance';

// The user's Light / Dark choice wins; "System" follows the phone.
export const useColorScheme = (): 'light' | 'dark' => {
  const system = useSystemScheme();
  const choice = useContext(AppearanceContext);
  if (choice === 'light' || choice === 'dark') return choice;
  return system === 'dark' ? 'dark' : 'light';
};
