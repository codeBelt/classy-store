import {afterAll, describe, expect, it} from 'bun:test';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createContext, runInContext} from 'node:vm';
import {bundle} from './runSize';

/**
 * The form of a development-only check, as `CONSTRAINTS.md` states it: an
 * inline read of `process.env.NODE_ENV` at the call site, after a cheap test
 * that is almost always false, inside `try` with the check inside the `if`,
 * and a report written with `console.warn`. Bundled for production, nothing
 * of the check may be left; bundled for development, all of it is there and
 * runs where there is no `process`; unbundled where there is no `process`,
 * it neither runs nor throws (decision 36, finding C6.1).
 */
const marker = 'development-only marker text';
const fixture = `const checked = new WeakSet();

export function look(store) {
  if (!checked.has(store)) {
    checked.add(store);
    try {
      if (process.env.NODE_ENV !== 'production') {
        console.warn('@codebelt/classy-store [fixture]: ${marker}');
      }
    } catch {
      // No \`process\`, and nothing replaced the read: production.
    }
  }
  return store;
}
`;

const scratch = mkdtempSync(join(tmpdir(), 'production-bundle-'));
const file = join(scratch, 'fixture.mjs');
writeFileSync(file, fixture);
// An application that calls the check, so that a bundle of it runs it.
const application = join(scratch, 'application.mjs');
writeFileSync(application, "import {look} from './fixture.mjs';\nlook({});\n");
afterAll(() => rmSync(scratch, {recursive: true, force: true}));

const text = async (entry: string, nodeEnv: string) =>
  new TextDecoder().decode(await bundle(entry, nodeEnv));

/**
 * Run a script in a context that has no `process`, as a page has none, and
 * return what it wrote with `console.warn`.
 */
function runWithoutProcess(script: string): unknown[][] {
  const warnings: unknown[][] = [];
  const context = createContext({
    console: {warn: (...args: unknown[]) => warnings.push(args)},
  });
  expect(runInContext('typeof process', context)).toBe('undefined');
  runInContext(script, context);
  return warnings;
}

describe('the form of a development-only check', () => {
  it('leaves nothing of the check in a production bundle', async () => {
    const production = await text(file, 'production');
    expect(production).not.toContain(marker);
    expect(production).not.toContain('console.warn');
    expect(production).toContain('export');
  });

  it('keeps the whole check in a development bundle', async () => {
    const development = await text(file, 'development');
    expect(development).toContain(marker);
    expect(development).toContain('console.warn');
  });

  it('runs the check from a development bundle where there is no process', async () => {
    const development = await text(application, 'development');
    expect(development).not.toContain('process');
    const warnings = runWithoutProcess(development);
    expect(warnings).toEqual([[`@codebelt/classy-store [fixture]: ${marker}`]]);
  });

  it('runs nothing from a production bundle where there is no process', async () => {
    const production = await text(application, 'production');
    expect(runWithoutProcess(production)).toEqual([]);
  });

  it('neither runs the check nor throws, unbundled, where there is no process', () => {
    const unbundled = `${fixture.replace('export function', 'function')}look({});\n`;
    expect(unbundled).toContain('process.env.NODE_ENV');
    expect(runWithoutProcess(unbundled)).toEqual([]);
  });
});
