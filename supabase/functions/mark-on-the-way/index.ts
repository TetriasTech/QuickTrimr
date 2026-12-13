import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';

serveLogged(
  Deno,
  'mark-on-the-way',
  bookingActionHandler('mark-on-the-way', (name) => Deno.env.get(name)),
);
