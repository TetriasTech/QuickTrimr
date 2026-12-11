'use client';

// Client interactivity lets the user retry even after the root layout fails.
import ErrorBoundary from './error';

import './globals.css';

export default function GlobalErrorBoundary(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en-AU">
      <body>
        <ErrorBoundary {...props} />
      </body>
    </html>
  );
}
