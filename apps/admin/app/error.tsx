'use client';

// Client interactivity requests a fresh server response on retry.
import * as Sentry from '@sentry/nextjs';
import { useRouter } from 'next/navigation';
import { startTransition, useEffect } from 'react';

import { ErrorState } from '@/components/admin/states';
import { Button } from '@/components/ui/button';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  useEffect(() => {
    // Next's server hook captures the original behind a server-side digest.
    if (!error.digest && Sentry.getClient()) Sentry.captureException(error);
  }, [error]);
  function retry() {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <ErrorState
        title="The workspace could not load"
        action={
          <Button variant="outline" onClick={retry}>
            Try again
          </Button>
        }
      />
    </main>
  );
}
