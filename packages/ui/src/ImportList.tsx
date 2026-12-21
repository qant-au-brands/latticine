import type {ImportState} from './api.ts';

/** The data files that cannot be opened yet: each one being imported, with how far it has got, and each that could not be imported, with why. */
export function ImportList({imports}: {imports: ImportState[]}) {
  if (imports.length === 0) return null;
  return (
    <ul className="imports" role="status">
      {imports.map(i => (
        <li key={i.id}>
          {i.state === 'importing' ? `${i.file} is being imported, ${Math.floor((i.progress ?? 0) * 100)}%. It can be opened when that is done.` : `${i.file} could not be imported: ${i.reason}`}
        </li>
      ))}
    </ul>
  );
}
