import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';

Deno.serve(
  bookingActionHandler('mark-job-complete-by-barber', (name) =>
    Deno.env.get(name),
  ),
);
