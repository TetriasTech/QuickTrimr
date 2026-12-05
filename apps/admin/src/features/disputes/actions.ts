'use server';

import { readDisputeQueue } from './read-disputes';

export async function listDisputes(input: unknown) {
  return readDisputeQueue(input);
}
