'use client';

// Client interactivity for form feedback and the shared confirmation dialog.
import { updateServiceCategoryRequestSchema } from '@quicktrimr/validation';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';

import { ConfirmDialog } from '@/components/admin/confirm-dialog';
import { DetailPanel } from '@/components/admin/layout';
import { Button } from '@/components/ui/button';

import { previewCategory, writeCategory } from './actions';

import type { CategoryActionError } from './actions';
import type {
  CreateServiceCategoryResponse,
  UpdateServiceCategoryRequest,
} from '@quicktrimr/validation';
import type { FormEvent } from 'react';

type Confirmation =
  | { kind: 'archive'; count: number }
  | { kind: 'update'; input: UpdateServiceCategoryRequest };

const fieldClass =
  'min-h-10 w-full rounded-md border bg-background px-3 py-2 text-sm';
const fields = [
  { key: 'slug', label: 'Slug' },
  { key: 'displayName', label: 'Display name' },
  { key: 'displayOrder', label: 'Display order' },
  { key: 'minPriceCents', label: 'Minimum price (AUD cents)' },
  { key: 'maxPriceCents', label: 'Maximum price (AUD cents)' },
] as const;
const errorCopy: Record<string, string> = {
  category_price_conflict:
    'Some active prices fall outside this range. Review the impact and try again.',
  slug_exists: 'A category already uses this slug.',
  slug_immutable: 'The slug is fixed after creation.',
  validation_failed: 'Check the highlighted values and try again.',
  preview_unavailable:
    'Could not load the impact. Try again before confirming.',
  save_unavailable:
    'Could not verify the save. Check the category before retrying.',
};

export function CategoryEditor({
  category,
}: {
  category?: CreateServiceCategoryResponse;
}) {
  const router = useRouter();
  const formId = useId();
  const [busy, startTransition] = useTransition();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [error, setError] = useState<CategoryActionError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function save(mode: 'create' | 'update' | 'archive', input: unknown) {
    setError(null);
    const result = await writeCategory(mode, input);
    if ('error' in result) {
      setConfirmation(null);
      setError(result);
      return;
    }
    setConfirmation(null);
    if (mode === 'create') {
      router.push(`/service-categories/${result.id}`);
      return;
    }
    setNotice(mode === 'archive' ? 'Category archived.' : 'Changes saved.');
    router.refresh();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '');
    const integer = (key: string) =>
      text(key) === '' ? NaN : Number(text(key));
    const values = {
      displayName: text('displayName'),
      description: text('description'),
      displayOrder: integer('displayOrder'),
      minPriceCents: integer('minPriceCents'),
      maxPriceCents: integer('maxPriceCents'),
    };

    setNotice(null);
    setError(null);
    startTransition(async () => {
      try {
        if (!category) {
          await save('create', { ...values, slug: text('slug') });
          return;
        }
        const parsed = updateServiceCategoryRequestSchema.safeParse({
          ...values,
          id: category.id,
        });
        // Use the same field validation and error model as the write endpoint.
        if (!parsed.success) {
          await save('update', { ...values, id: category.id });
          return;
        }
        const proposed = parsed.data;
        if (
          proposed.minPriceCents > category.minPriceCents ||
          proposed.maxPriceCents < category.maxPriceCents
        ) {
          const impact = await previewCategory(category.id, proposed);
          if ('error' in impact) {
            setError(impact);
            return;
          }
          if (impact.affectedCount > 0) {
            setError({ error: 'category_price_conflict' });
            setNotice(
              `${impact.affectedCount} active barber ${impact.affectedCount === 1 ? 'price falls' : 'prices fall'} outside this range. Those prices must fit before you can save. Existing bookings keep their prices.`,
            );
            return;
          }
          setConfirmation({ kind: 'update', input: proposed });
          return;
        }
        await save('update', proposed);
      } catch {
        setError({ error: 'save_unavailable' });
      }
    });
  }

  function reviewArchive() {
    if (!category || busy) return;
    setNotice(null);
    setError(null);
    startTransition(async () => {
      try {
        const impact = await previewCategory(category.id);
        if ('error' in impact) setError(impact);
        else setConfirmation({ kind: 'archive', count: impact.affectedCount });
      } catch {
        setError({ error: 'preview_unavailable' });
      }
    });
  }

  const archived = Boolean(category?.archivedAt);
  return (
    <DetailPanel
      title={
        category
          ? archived
            ? 'Archived category'
            : 'Edit category'
          : 'Category details'
      }
    >
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-4">
        <fieldset
          disabled={busy || archived}
          className="grid gap-4 sm:grid-cols-2"
        >
          {fields.map(({ key, label }) => {
            const id = `${formId}-${key}`;
            const message = error?.fields?.[key];
            const text = key === 'displayName' || key === 'slug';
            return (
              <div key={key} className="grid gap-1 text-sm font-medium">
                <label htmlFor={id}>{label}</label>
                <input
                  id={id}
                  className={fieldClass}
                  type={text ? 'text' : 'number'}
                  min={text ? undefined : 0}
                  step={text ? undefined : 1}
                  name={key}
                  defaultValue={category?.[key]}
                  readOnly={key === 'slug' && Boolean(category)}
                  aria-invalid={Boolean(message)}
                  aria-describedby={message ? `${id}-error` : undefined}
                />
                {message && <span id={`${id}-error`}>{message}</span>}
              </div>
            );
          })}
          <label className="grid gap-1 text-sm font-medium sm:col-span-2">
            Description
            <textarea
              className={fieldClass}
              name="description"
              defaultValue={category?.description}
              rows={3}
            />
          </label>
        </fieldset>
        {error && !notice && (
          <p role="alert" className="text-sm font-medium">
            {Object.hasOwn(errorCopy, error.error)
              ? errorCopy[error.error]
              : 'The category could not be saved. Refresh and try again.'}
          </p>
        )}
        {notice && (
          <p
            role={error ? 'alert' : 'status'}
            className="rounded-md bg-muted px-3 py-2 text-sm"
          >
            {notice}
          </p>
        )}
        {!archived && (
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={busy}>
              {busy
                ? 'Working…'
                : category
                  ? 'Save changes'
                  : 'Create category'}
            </Button>
            {category && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={reviewArchive}
              >
                Review archive
              </Button>
            )}
          </div>
        )}
      </form>
      {confirmation && category && (
        <ConfirmDialog
          open
          title={
            confirmation.kind === 'archive'
              ? 'Archive category?'
              : 'Narrow price range?'
          }
          consequence={
            confirmation.kind === 'archive'
              ? 'This category will disappear from new selections. Previous bookings remain available.'
              : 'The proposed range excludes no active prices at this check. Existing bookings keep their prices.'
          }
          financialImpact={
            confirmation.kind === 'archive'
              ? `${confirmation.count} ${confirmation.count === 1 ? 'barber currently offers' : 'barbers currently offer'} this category.`
              : '0 active barber prices fall outside the proposed range.'
          }
          requireReason={false}
          showReason={false}
          confirmLabel={
            confirmation.kind === 'archive'
              ? 'Archive category'
              : 'Save price bounds'
          }
          onCancel={() => setConfirmation(null)}
          onConfirm={() =>
            confirmation.kind === 'archive'
              ? save('archive', { id: category.id })
              : save('update', confirmation.input)
          }
        />
      )}
    </DetailPanel>
  );
}
