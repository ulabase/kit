import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENVIRONMENTS_FILE, readEnvironments, resolveService, writeEnvironment } from '../../environments.js';

describe('the environments file', () => {
  it('reads none from a missing or unreadable file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ulabase-envs-'));
    expect(readEnvironments(dir)).toEqual({});
    writeFileSync(join(dir, ENVIRONMENTS_FILE), 'not json');
    expect(readEnvironments(dir)).toEqual({});
  });

  it('writes an environment and keeps the rest of the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ulabase-envs-'));
    writeFileSync(join(dir, ENVIRONMENTS_FILE), JSON.stringify({ note: 'kept', environments: { development: 'c0ffee' } }));
    writeEnvironment(dir, 'production', '2000c9');
    expect(readEnvironments(dir)).toEqual({ development: 'c0ffee', production: '2000c9' });
    expect(JSON.parse(readFileSync(join(dir, ENVIRONMENTS_FILE), 'utf8')).note).toBe('kept');
  });
});

describe('resolveService', () => {
  const envs = { development: 'c0ffee', production: '2000c9' };

  it('with no --srv, takes the environment from the file, or stops', () => {
    expect(resolveService(undefined, 'production', true, envs)).toEqual({ kind: 'run', srvId: '2000c9', write: false });
    expect(resolveService(undefined, 'staging', true, envs).kind).toBe('stop');
    expect(resolveService(undefined, 'development', false, {}).kind).toBe('stop');
  });

  it('with --srv and --env, points the environment at it and says so when it moves', () => {
    expect(resolveService('51a7e0', 'staging', true, envs)).toEqual({ kind: 'run', srvId: '51a7e0', write: true });
    expect(resolveService('3f00ba', 'production', true, envs)).toEqual({
      kind: 'run',
      srvId: '3f00ba',
      write: true,
      note: 'production now points at 3f00ba, was 2000c9.',
    });
  });

  it('--srv without --env: 1, development has no service yet, it is recorded', () => {
    expect(resolveService('c0ffee', 'development', false, {})).toEqual({ kind: 'run', srvId: 'c0ffee', write: true });
  });

  it('--srv without --env: 2, development is that service already', () => {
    expect(resolveService('c0ffee', 'development', false, envs)).toEqual({ kind: 'run', srvId: 'c0ffee', write: false });
  });

  it('--srv without --env: 3, the service is another environment, the command stops', () => {
    const r = resolveService('2000c9', 'development', false, envs);
    expect(r.kind).toBe('stop');
    expect(r.kind === 'stop' && r.message).toContain('2000c9 is production in ulabase.json');
  });

  it('--srv without --env: 4, development is another service, the command asks', () => {
    const r = resolveService('beef00', 'development', false, envs);
    expect(r.kind).toBe('ask');
    expect(r.kind === 'ask' && r.question).toBe('development is c0ffee. Point it at beef00? (y/N) ');
  });
});
