---
title: "Angular 22"
description: "Read snapshots as signals and release subscriptions with the component."
---

The `/angular` adapter supports **all stable Angular 22 releases**, with the
optional `@angular/core` peer set to `^22.0.0`. Angular 21 and earlier, Angular 23,
and prereleases are outside this support range. Keep your application's Angular
runtime and compiler packages aligned to the same release.

The library and example pin the Angular framework and compiler to `22.2.6`.
The example uses Angular CLI and build tools `22.2.7` with TypeScript `6.0.3`.
Compatibility checks install the packed library into isolated consumers using
Angular `22.0.0` and `22.2.3`, compile the shared fixture with each version's
compiler, and test timing, inputs, computed values, keyed lists, zoneless
rendering, and cleanup. CI runs these six scenarios in Chromium for both versions;
the normal source suite also runs in Firefox and WebKit.

## Signals, inputs, and lists

Call `injectClassyStore(store)` in an Angular injection context, such as a component
field initializer, constructor, or provider factory. It returns a readonly
`Signal<Snapshot<T>>`. Read `state()` in templates and Angular `computed()`
functions; write through the original store or its methods.

Outside an injection context, for example in `ngOnInit` or an event handler,
pass an injector: `injectClassyStore(store, {injector: this.injector})`, with
`private injector = inject(Injector)` on the component. The subscription then
belongs to that injector's `DestroyRef`.

```ts
import {ChangeDetectionStrategy, Component, computed} from '@angular/core';
import {createClassyStore} from '@codebelt/classy-store';
import {injectClassyStore} from '@codebelt/classy-store/angular';

class FormStore {
  text = 'Hello';
  enabled = true;
  items = [{id: 1, label: 'First item'}];

  get characterCount() {
    return this.text.length;
  }

  setText(text: string) {
    this.text = text;
  }
}

// Shared by components in this client-rendered example.
const formStore = createClassyStore(new FormStore());

@Component({
  selector: 'app-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label>
      Text
      <input [value]="state().text" (input)="setText($event)" />
    </label>
    <label>
      <input type="checkbox" [checked]="state().enabled"
        (change)="setEnabled($event)" />
      Enabled
    </label>
    <p>{{ uppercase() }} ({{ state().characterCount }} characters)</p>
    <ul>
      @for (item of state().items; track item.id) {
        <li>{{ item.label }}</li>
      }
    </ul>
  `,
})
export class FormComponent {
  readonly state = injectClassyStore(formStore);
  readonly uppercase = computed(() => this.state().text.toUpperCase());

  setText(event: Event) {
    formStore.setText((event.target as HTMLInputElement).value);
  }

  setEnabled(event: Event) {
    formStore.enabled = (event.target as HTMLInputElement).checked;
  }
}
```

For SSR, create the store in a request-scoped provider. A module-level instance
would share edits between requests.

Snapshots are immutable. Do not bind `[(ngModel)]` to a snapshot field or try to
call `.set()` on the returned signal. Using stable, unique IDs in `@for` preserves
retained rows when arrays are reordered or replaced. Nested edits, insertions,
and removals through the store also update the snapshot.

## Timing and zoneless rendering

A store write marks the Angular signal as changed synchronously, and the
snapshot is taken at the signal's next read. Immediately after an action,
reading `state()` or a dependent `computed()` returns current values. Angular
still schedules and coalesces effects and DOM rendering. Multiple direct writes
outside a store method are not a transaction: imperative reads between writes
can see intermediate state, and each write notifies Angular. A loop of them
still takes one snapshot at the next read; wrap it in `batch()` to notify
Angular once. Ordinary `subscribe(store, listener)` callbacks still batch in a
microtask.

A store method called while an Angular `computed()` or a template expression
runs may write the store: the adapter updates its signal outside Angular's
tracking, so the write is not lost and Angular reports no error.

Angular 22 uses zoneless rendering by default. Bootstrap the standalone component
with `bootstrapApplication(FormComponent)` from `@angular/platform-browser`;
Zone.js is unnecessary. Signals read by a template notify Angular even when a
store changes from an external timer. The adapter does not force change detection.
When testing scheduled rendering, wait for `ApplicationRef.whenStable()` or
`ComponentFixture.whenStable()` instead of masking scheduling with manual
`detectChanges()` calls.

## Cleanup

The subscription belongs to the injected `DestroyRef`. A component-scoped call
unsubscribes when that component is destroyed; a service or provider factory
uses its injector's lifetime. A root-provided service therefore keeps its
subscription until the application is destroyed. Separate calls subscribe
independently. Remounting reads the store's current state.

A call outside an injection context without `injector`, or in a context or
with an injector that is already destroyed, throws
[`angular-no-context`](./ERRORS.md#angular-no-context) without registering a
listener, in development and production builds alike. Destroyed consumers
ignore pending notifications, including destruction during an in-progress store
notification; a signal read after destruction holds the last value it was told
of.

See the [Angular example](https://github.com/codeBelt/classy-store/tree/main/examples/angular)
for a zoneless application with inputs, a class getter, Angular computed state,
and keyed lists. Angular documents the
[zoneless scheduler](https://angular.dev/guide/zoneless) and
[DestroyRef lifecycle](https://angular.dev/api/core/DestroyRef).
