'use client';

// Client interactivity requests a fresh server response on retry.
import { useRouter } from 'next/navigation';
import { startTransition } from 'react';

import { ErrorState } from '@/components/admin/states';
import { Button } from '@/components/ui/button';

export default function ErrorBoundary({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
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
