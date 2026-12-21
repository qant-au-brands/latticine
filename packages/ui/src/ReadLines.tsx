import type {StudyRead} from './api.ts';
import {readLine} from './study.ts';

/** What a study read of each of its files, so that a result states the span it is of. */
export function ReadLines({reads}: {reads: StudyRead[]}) {
  return (
    <ul className="reads">
      {reads.map(read => (
        <li key={read.dataset} className={read.cut ? 'cut' : undefined}>
          {readLine(read)}
        </li>
      ))}
    </ul>
  );
}
