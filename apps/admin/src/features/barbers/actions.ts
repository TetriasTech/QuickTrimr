'use server';

import { readBarberDirectory } from './read-barbers';

export async function searchBarbers(input: unknown) {
  return readBarberDirectory(input);
}
