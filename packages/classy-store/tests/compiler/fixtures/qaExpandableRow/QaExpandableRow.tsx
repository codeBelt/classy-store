import type {Snapshot} from '@codebelt/classy-store';
import {useState} from 'react';
import type {QaRow} from '../../qa.types';

type Props = {row: Snapshot<QaRow>};

export function QaExpandableRow({row}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <button type="button" onClick={() => setIsOpen(true)}>
      {row.label}
      {isOpen ? `=${row.detail}` : ''},
    </button>
  );
}
