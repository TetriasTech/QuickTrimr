import { bookingTravelHandler } from '../_shared/bookings/travel-handler.ts';

Deno.serve(
  bookingTravelHandler('mark-on-the-way', (name) => Deno.env.get(name)),
);
