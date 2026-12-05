'use server';

import { readBookingDirectory } from './read-bookings';

export async function searchBookings(input: unknown) {
  return readBookingDirectory(input);
}
