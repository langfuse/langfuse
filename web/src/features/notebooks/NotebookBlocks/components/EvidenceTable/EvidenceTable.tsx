export function EvidenceTable({
  columns,
  rows,
}: {
  columns: string[];
  rows: { id: string; cells: (string | number)[] }[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th className="p-2" key={index}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, cells }) => (
            <tr className="border-t" key={id}>
              {cells.map((cell, index) => (
                <td className="p-2" key={index}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p>No observations found.</p>}
    </div>
  );
}
