import type { ReactNode } from 'react';

export function TableSurface({
  caption,
  children,
}: {
  caption: string;
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-white">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export function ReadOnlyTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <TableSurface caption={caption}>
      <thead className="bg-muted/50">
        <tr>
          {columns.map((column) => (
            <th
              key={column}
              scope="col"
              className="whitespace-nowrap px-4 py-3 font-semibold"
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, cells }) => (
          <tr key={key} className="border-t">
            {cells.map((cell, index) => (
              <td key={columns[index]} className="px-4 py-3">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </TableSurface>
  );
}
