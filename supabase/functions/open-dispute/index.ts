import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';
import { serveLogged } from '../_shared/logging/context.ts';

serveLogged(
  Deno,
  'open-dispute',
  bookingActionHandler('open-dispute', (name) => Deno.env.get(name)),
);
