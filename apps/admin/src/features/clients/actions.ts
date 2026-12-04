'use server';

import { readClientDirectory } from './read-clients';

export async function searchClients(input: unknown) {
  return readClientDirectory(input);
}
