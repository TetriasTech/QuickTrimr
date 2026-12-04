import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { PhotoTiles } from '../src/features/profile-media/photo-tiles';

test('opens the tapped gallery photo and tracks the viewed photo across swipes', async () => {
  const onRemove = jest.fn();
  await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 44, right: 0, bottom: 34, left: 0 },
      }}
    >
      <PhotoTiles
        photos={['fade', 'beard', 'crop'].map((id) => ({
          id,
          uri: `https://example.invalid/${id}.jpg`,
        }))}
        label="gallery photo"
        onRemove={onRemove}
      />
    </SafeAreaProvider>,
  );
  await fireEvent.press(
    screen.getByRole('button', { name: 'Open gallery photo 2' }),
  );
  expect(screen.getByText('2 of 3')).toBeOnTheScreen();
  await fireEvent(screen.getByTestId('photo-preview-viewport'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 480 } },
  });
  await fireEvent(
    screen.getByTestId('photo-preview-pager'),
    'momentumScrollEnd',
    {
      nativeEvent: {
        contentOffset: { x: 640, y: 0 },
        contentSize: { width: 960, height: 480 },
        layoutMeasurement: { width: 320, height: 480 },
      },
    },
  );
  expect(screen.getByText('3 of 3')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next photo' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Remove photo' }));
  expect(onRemove).toHaveBeenCalledWith('crop');
  expect(screen.queryByText('3 of 3')).toBeNull();
});
