import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';

Deno.serve(bookingActionHandler('mark-arrived', (name) => Deno.env.get(name)));
