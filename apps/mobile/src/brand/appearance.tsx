import { ThemeProvider } from '@quicktrimr/ui';
import * as SecureStore from 'expo-secure-store';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from 'react';
import { Appearance } from 'react-native';

export type AppearancePreference = 'dark' | 'light' | 'system';
export const appearanceLabels = {
  dark: 'Dark',
  light: 'Light',
  system: 'System',
} as const;
const key = 'quicktrimr-appearance';
const Context = createContext<{
  preference: AppearancePreference;
  setPreference: (value: AppearancePreference) => Promise<void>;
} | null>(null);

export function AppAppearanceProvider({ children }: PropsWithChildren) {
  const [preference, setPreference] = useState<AppearancePreference>('dark');
  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(key)
      .then((value) => {
        if (
          active &&
          (value === 'light' || value === 'dark' || value === 'system')
        )
          setPreference(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    Appearance.setColorScheme(
      preference === 'system' ? 'unspecified' : preference,
    );
    return () => Appearance.setColorScheme('unspecified');
  }, [preference]);

  return (
    <Context.Provider
      value={{
        preference,
        async setPreference(value) {
          await SecureStore.setItemAsync(key, value);
          setPreference(value);
        },
      }}
    >
      <ThemeProvider appearance={preference === 'system' ? null : preference}>
        {children}
      </ThemeProvider>
    </Context.Provider>
  );
}

export function useAppAppearance() {
  const value = useContext(Context);
  if (!value) throw new Error('Appearance settings must be inside the app.');
  return value;
}
