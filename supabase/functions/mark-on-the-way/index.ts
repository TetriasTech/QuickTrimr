import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';

Deno.serve(
  bookingActionHandler('mark-on-the-way', (name) => Deno.env.get(name)),
);
