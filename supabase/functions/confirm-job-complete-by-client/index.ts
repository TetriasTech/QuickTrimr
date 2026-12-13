import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';

serveLogged(
  Deno,
  'confirm-job-complete-by-client',
  bookingActionHandler('confirm-job-complete-by-client', (name) =>
    Deno.env.get(name),
  ),
);
