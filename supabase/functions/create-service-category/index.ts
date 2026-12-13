import {
  categoryRuntimeConfig,
  createCategoryMutationHandler,
} from '../_shared/catalogue/handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';

serveLogged(
  Deno,
  'create-service-category',
  createCategoryMutationHandler({
    ...categoryRuntimeConfig((name) => Deno.env.get(name)),
    operation: 'create',
  }),
);
