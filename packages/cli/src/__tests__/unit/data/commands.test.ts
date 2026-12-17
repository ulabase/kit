import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { cmdData, help, serviceOf } from '../../../data/commands.js';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'ulabase-data-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('the service is the one named, else the one of the folder', () => {
  assert.equal(serviceOf(undefined, undefined, folder), undefined);
  assert.throws(() => serviceOf(undefined, 'production', folder), /no environment production/);

  writeFileSync(join(folder, 'ulabase.json'), JSON.stringify({ environments: { development: 'aaa111', production: 'bbb222' } }));
  assert.equal(serviceOf(undefined, undefined, folder), 'aaa111');
  // production only when it is asked for
  assert.equal(serviceOf(undefined, 'production', folder), 'bbb222');
  assert.equal(serviceOf('ccc333', 'production', folder), 'ccc333');
});

test('the help names every action', () => {
  for (const action of ['ls [collection]', 'get <collection> <id>', 'new <collection>', 'edit <collection> <id>', 'patch <collection> <id>', 'rm <collection> <id>']) {
    assert.ok(help().includes(`ulabase data ${action}`), action);
  }
});

/** Runs `ulabase data` on a service with one order, `42`. Returns the exit code and what was printed. */
async function dataOn(...argv: string[]) {
  const stored = '{"_id":42,"total":1.0,"code":12345678901234567890,"note":"a long one"}';
  vi.stubEnv('ULABASE_TOKEN', 'ulak_test');
  vi.stubGlobal('fetch', async (url: string | URL) => {
    const { pathname, search } = new URL(url);
    if (pathname === '/srvs-mgmt') return Response.json([{ _id: 'c0ffee', name: 'shop', plan: 'free', org: { _id: 'o1' } }]);
    if (pathname === '/srvs-mgmt/c0ffee/jwt') return Response.json({ token: 'a.b.c', url: 'https://c0ffee.ulabase.app', node: 'n' });
    // the id is a number: as a text there is no such document
    if (`${pathname}${search}` === '/orders/42?id_type=NUMBER') return new Response(stored);
    return Response.json({ message: 'not found' }, { status: 404 });
  });
  let out = '';
  let err = '';
  vi.spyOn(process.stdout, 'write').mockImplementation(chunk => ((out += String(chunk)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation(chunk => ((err += String(chunk)), true));
  const code = await cmdData([...argv, '--srv', 'c0ffee'], 'https://api.example.com');
  vi.restoreAllMocks();
  return { code, out, err };
}

test('get prints a document whole, its numbers as they are stored', async () => {
  const { code, out } = await dataOn('get', 'orders', '42');
  assert.equal(code, 0);
  assert.equal(out, '{\n  "_id": 42,\n  "total": 1.0,\n  "code": 12345678901234567890,\n  "note": "a long one"\n}\n');
});

test('get says which document is not there, and prints nothing to the pipe', async () => {
  const { code, out, err } = await dataOn('get', 'orders', 'nope');
  assert.deepEqual({ code, out, err }, { code: 1, out: '', err: 'No document nope in orders.\n' });
  const wrong = await dataOn('get', 'orders');
  assert.deepEqual({ code: wrong.code, err: wrong.err }, { code: 2, err: 'Usage: ulabase data get <collection> <id>\n' });
});
