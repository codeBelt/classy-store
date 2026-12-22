import {expect, type Page} from '@playwright/test';
import {test} from './browser.test';

async function expectDraft(page: Page, text: string) {
  await expect(page.getByLabel('Draft', {exact: true})).toHaveValue(text);
  await expect(page.getByTestId('tracked')).toHaveText(text);
  await expect(page.getByTestId('selected')).toHaveText(text);
}

test('two tabs synchronize real inputs without echo writes, restore on reload, and unsubscribe', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await page.goto('/persistence');
  await other.goto('/persistence');
  await expectDraft(page, 'Initial');
  await expectDraft(other, 'Initial');

  await page.getByLabel('Draft', {exact: true}).fill('From first tab');
  await expectDraft(other, 'From first tab');
  expect(await other.evaluate(() => window.persistenceProbe.writes)).toBe(0);
  await other.getByLabel('Draft', {exact: true}).fill('From second tab');
  await expectDraft(page, 'From second tab');
  expect(await page.evaluate(() => window.persistenceProbe.writes)).toBe(1);
  expect(await other.evaluate(() => window.persistenceProbe.writes)).toBe(1);
  expect(
    await other.evaluate(() => window.persistenceProbe.trustedEvents),
  ).toBe(1);

  await page.reload();
  await expectDraft(page, 'From second tab');
  await other.getByRole('button', {name: 'Stop persistence'}).click();
  await expect(other.getByTestId('status')).toHaveText('Disconnected');
  await page.getByLabel('Draft', {exact: true}).fill('After cleanup');
  // Wait for actual delivery before asserting that the retired handle ignored it.
  await expect
    .poll(() => other.evaluate(() => window.persistenceProbe.events))
    .toBe(2);
  await expectDraft(other, 'From second tab');
  await other.getByLabel('Draft', {exact: true}).fill('Local only');
  await expectDraft(other, 'Local only');
  expect(await other.evaluate(() => window.persistenceProbe.writes)).toBe(1);
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('two-tab-draft') ?? '').state.text,
    ),
  ).toBe('After cleanup');
});

test('a remote update cancels the other tab’s pending debounce and local editing can resume', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await page.goto('/persistence?debounce=500');
  await other.goto('/persistence');
  await expectDraft(page, 'Initial');
  await expectDraft(other, 'Initial');
  await page.getByLabel('Draft', {exact: true}).fill('Pending local edit');
  await other.getByLabel('Draft', {exact: true}).fill('Remote winner');
  await expectDraft(page, 'Remote winner');
  // A negative timer assertion must observe the original debounce deadline.
  await page.waitForTimeout(650);
  expect(await page.evaluate(() => window.persistenceProbe.writes)).toBe(0);
  expect(await other.evaluate(() => window.persistenceProbe.writes)).toBe(1);
  await page.getByLabel('Draft', {exact: true}).fill('Editing resumed');
  await expectDraft(other, 'Editing resumed');
  expect(await page.evaluate(() => window.persistenceProbe.writes)).toBe(1);
});

test('an older storage event cannot overwrite a newer local save', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await page.goto('/persistence');
  await other.goto('/persistence');
  await expectDraft(other, 'Initial');
  await other.evaluate(() =>
    window.persistenceProbe.writeOnNextEvent('Newer local save'),
  );
  await page.getByLabel('Draft', {exact: true}).fill('Older remote save');
  await expectDraft(page, 'Newer local save');
  await expectDraft(other, 'Newer local save');
  expect(
    await other.evaluate(() => window.persistenceProbe.trustedEvents),
  ).toBe(1);
  expect(
    await other.evaluate(
      () => JSON.parse(localStorage.getItem('two-tab-draft') ?? '').state.text,
    ),
  ).toBe('Newer local save');
});

test('a debounced save still waiting is written when the page is hidden, and restored on reload', async ({
  page,
}) => {
  await page.goto('/persistence?debounce=60000&key=pagehide-draft');
  await expectDraft(page, 'Initial');
  await page.getByLabel('Draft', {exact: true}).fill('Written on pagehide');
  await expectDraft(page, 'Written on pagehide');
  expect(await page.evaluate(() => window.persistenceProbe.writes)).toBe(0);

  // Reloading fires a real pagehide; the debounce would wait a minute.
  await page.reload();

  await expectDraft(page, 'Written on pagehide');
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('pagehide-draft') ?? '').state.text,
    ),
  ).toBe('Written on pagehide');
});

test('a tab of an older version does not write over the record a newer tab wrote', async ({
  page,
  context,
}) => {
  const newer = await context.newPage();
  await page.goto('/persistence?version=1&key=versioned-draft');
  await newer.goto('/persistence?version=2&key=versioned-draft');
  await expectDraft(page, 'Initial');

  await newer.getByLabel('Draft', {exact: true}).fill('From the newer build');
  // The older tab receives the newer record, reports it, and stops writing.
  await expect
    .poll(() => page.evaluate(() => window.persistenceProbe.reports))
    .toEqual([
      'parse: @codebelt/classy-store [persist-newer]: versioned-draft',
    ]);
  await page.getByLabel('Draft', {exact: true}).fill('From the older build');
  await expectDraft(page, 'From the older build');

  expect(await page.evaluate(() => window.persistenceProbe.writes)).toBe(0);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('versioned-draft') ?? ''),
    ),
  ).toEqual({version: 2, state: {text: 'From the newer build'}});
});

test('an event from another storage area is ignored when the storage is localStorage itself', async ({
  page,
}) => {
  await page.goto('/persistence?raw&key=area-draft');
  await expectDraft(page, 'Initial');
  const record = (text: string) => JSON.stringify({version: 0, state: {text}});
  // A same-origin frame shares this tab's sessionStorage and localStorage,
  // so its writes reach this page as real storage events of either area.
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'writer';
    document.body.append(frame);
  });
  const write = (area: 'sessionStorage' | 'localStorage', value: string) =>
    page.evaluate(
      ([area, value]) => {
        const frame = document.getElementById('writer') as HTMLIFrameElement;
        (frame.contentWindow as Window)[area].setItem('area-draft', value);
      },
      [area, value] as const,
    );

  await write('sessionStorage', record('From session storage'));
  await expect
    .poll(() => page.evaluate(() => window.persistenceProbe.events))
    .toBe(1);
  await expectDraft(page, 'Initial');

  await write('localStorage', record('From local storage'));
  await expectDraft(page, 'From local storage');
});
