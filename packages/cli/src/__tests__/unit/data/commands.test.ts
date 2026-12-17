import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'vitest';
import { help, serviceOf } from '../../../data/commands.js';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'ulabase-data-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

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
  for (const action of ['ls [collection]', 'new <collection>', 'edit <collection> <id>', 'patch <collection> <id>', 'rm <collection> <id>']) {
    assert.ok(help().includes(`ulabase data ${action}`), action);
  }
});
