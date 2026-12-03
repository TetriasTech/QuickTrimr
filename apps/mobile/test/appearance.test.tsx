import { useTheme } from '@quicktrimr/ui';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Appearance, Pressable, Text } from 'react-native';

import {
  AppAppearanceProvider,
  useAppAppearance,
} from '../src/brand/appearance';

const mockRead = jest.fn();
const mockWrite = jest.fn();
jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockRead(...args),
  setItemAsync: (...args: unknown[]) => mockWrite(...args),
}));

function Preview() {
  const { colors } = useTheme();
  const { preference, setPreference } = useAppAppearance();
  return (
    <>
      <Text>
        {preference} {colors.background}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => setPreference('light')}
      >
        <Text>Light</Text>
      </Pressable>
    </>
  );
}

test('uses the reference dark palette by default and restores a saved light preference', async () => {
  jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  mockRead.mockResolvedValueOnce(null).mockResolvedValueOnce('light');
  mockWrite.mockResolvedValue(undefined);
  const preview = (
    <AppAppearanceProvider>
      <Preview />
    </AppAppearanceProvider>
  );
  const first = await render(preview);
  expect(screen.getByText('dark #080808')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Light' }));
  expect(await screen.findByText('light #F5F5F5')).toBeOnTheScreen();
  expect(mockWrite).toHaveBeenCalledWith('quicktrimr-appearance', 'light');
  await first.unmount();
  await render(preview);
  expect(await screen.findByText('light #F5F5F5')).toBeOnTheScreen();
  jest.restoreAllMocks();
});
