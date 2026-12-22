import {ClassyStore} from '../../index';

/**
 * The subclass of `spike-classes-2.md`, V1, read as text by
 * `classyStore.test.ts` and compiled there several ways: two fields with
 * initialisers, a field the constructor sets, a parameter property, two
 * callback fields, an arrow-function field that pushes twice, a prototype
 * method, a getter, and a constructor that starts a timer.
 */
export class Clock extends ClassyStore {
  ticks = 0;
  items: string[] = [];
  label: string;
  timer: ReturnType<typeof setTimeout> | undefined;
  onSave: (() => void) | null = null;
  onCancel?: () => void;
  constructor(
    label: string,
    public delay: number,
  ) {
    super();
    this.label = label;
    this.timer = setTimeout(() => {
      this.ticks++;
    }, delay);
  }
  addTwo = (a: string, b: string) => {
    this.items.push(a);
    this.items.push(b);
  };
  addOne(a: string) {
    this.items.push(a);
  }
  get count() {
    return this.items.length;
  }
}
