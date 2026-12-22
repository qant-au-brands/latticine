// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {ImportList} from '../src/ImportList.tsx';
import {render, screen} from './page.ts';

describe('the list of files that cannot be opened yet', () => {
  it('says how far an import has got, and why one failed', () => {
    render(
      <ImportList
        imports={[
          {id: 'a', file: 'A.csv', bytes: 1200, state: 'importing', progress: 0.426},
          {id: 'b', file: 'B.csv', bytes: 800, state: 'failed', reason: 'no bars'},
        ]}
      />,
    );
    const lines = screen.getAllByRole('listitem').map(li => li.textContent);
    expect(lines).toEqual(['A.csv is being imported, 42%. It can be opened when that is done.', 'B.csv could not be imported: no bars']);
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('draws nothing when there is nothing to say', () => {
    const {container} = render(<ImportList imports={[]} />);
    expect(container.innerHTML).toBe('');
  });
});
