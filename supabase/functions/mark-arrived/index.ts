import { bookingTravelHandler } from '../_shared/bookings/travel-handler.ts';

Deno.serve(bookingTravelHandler('mark-arrived', (name) => Deno.env.get(name)));
