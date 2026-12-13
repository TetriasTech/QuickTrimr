import { AsyncLocalStorage } from 'node:async_hooks';

export function createContextStorage() {
  return new AsyncLocalStorage();
}
