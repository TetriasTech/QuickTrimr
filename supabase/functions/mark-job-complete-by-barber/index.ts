import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';

serveLogged(
  Deno,
  'mark-job-complete-by-barber',
  bookingActionHandler('mark-job-complete-by-barber', (name) =>
    Deno.env.get(name),
  ),
);
