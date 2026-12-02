import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';

Deno.serve(bookingActionHandler('open-dispute', (name) => Deno.env.get(name)));
