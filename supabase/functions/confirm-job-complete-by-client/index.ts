import { bookingActionHandler } from '../_shared/bookings/action-handler.ts';

Deno.serve(
  bookingActionHandler('confirm-job-complete-by-client', (name) =>
    Deno.env.get(name),
  ),
);
