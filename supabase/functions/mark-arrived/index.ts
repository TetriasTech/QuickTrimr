import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';

serveLogged(
  Deno,
  'mark-arrived',
  bookingActionHandler('mark-arrived', (name) => Deno.env.get(name)),
);
