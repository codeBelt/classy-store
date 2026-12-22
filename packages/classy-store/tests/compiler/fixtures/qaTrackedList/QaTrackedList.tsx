import {useClassyStore} from '@codebelt/classy-store/react';
import type {QaListStore} from '../../qa.types';
import {QaExpandableRow} from '../qaExpandableRow/QaExpandableRow';

type Props = {store: QaListStore};

export function QaTrackedList({store}: Props) {
  const state = useClassyStore(store);
  return (
    <div>
      <p>
        {state.hits}:{state.rows.length}:
      </p>
      {state.rows.map((row) => (
        <QaExpandableRow key={row.id} row={row} />
      ))}
    </div>
  );
}
