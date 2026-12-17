import assert from 'node:assert/strict';
import { test } from 'vitest';
import { accept, mistakeInPredicate, suggest } from '../../../data/ui/assist.js';
import type { Subject } from '../../../data/ui/assist.js';
import { open, textOf } from '../../../data/ui/buffer.js';
import type { Buffer } from '../../../data/ui/buffer.js';
import { predicateMistake } from '../../../data/ui/predicate.js';

const ACL: Subject = { kind: 'document', fields: ['roles', 'predicate'], permission: true, userFields: ['email', 'profile.name'] };

/** A text with the cursor where `|` is. */
function at(text: string): Buffer {
  const before = text.slice(0, text.indexOf('|')).split('\n');
  const buffer = open(text.replace('|', ''));
  return { ...buffer, row: before.length - 1, col: before.at(-1)!.length };
}
const names = (text: string, subject = ACL) => suggest(at(text), subject).map(s => s.name);
const inIt = (predicate: string) => names(`{"predicate": "${predicate}"}`);
/** The text after the suggestion with a name is taken, with the cursor in it. */
function take(text: string, name: string): string {
  const buffer = at(text);
  const { lines, row, col } = accept(buffer, suggest(buffer, ACL).find(s => s.name === name)!);
  return lines.map((line, i) => (i === row ? `${line.slice(0, col)}|${line.slice(col)}` : line)).join('\n');
}

test('in a predicate it suggests what can be written there', () => {
  assert.equal(inIt('|')[0], 'path-prefix');
  assert.deepEqual(inIt('path-t|'), ['path-template']);
  assert.deepEqual(inIt("path('/a') |"), ['and', 'or']);
  assert.deepEqual(inIt("path('/a') a|"), ['and']);
  assert.equal(inIt("path('/a') and |")[0], 'path-prefix');
  assert.equal(inIt("path('/a') and (method(GET) or |")[0], 'path-prefix');
  assert.deepEqual(inIt('method(P|)'), ['POST', 'PUT', 'PATCH']);
  assert.deepEqual(inIt("path('/pa|')"), []);
  assert.equal(inIt("path-template('/users/{userId}') and equals(@user._id, |)")[0], '${userId}');
  assert.deepEqual(inIt('equals(@user.e|'), ['@user.email']);
  assert.ok(inIt('equals(@sub|').includes('@subscription.plan'));
});

test('a suggestion goes in place of what was typed, with the cursor inside its brackets', () => {
  assert.equal(take('{"predicate": "path-p|"}', 'path-prefix'), `{"predicate": "path-prefix('/|')"}`);
  assert.equal(take('{"predicate": "method(P|)"}', 'PATCH'), '{"predicate": "method(PATCH|)"}');
  // an escaped quote before it does not move the place
  assert.equal(take('{"predicate": "path(\\"/a\\") and m|"}', 'method'), '{"predicate": "path(\\"/a\\") and method(|)"}');
  assert.equal(take('{"$set": {"predicate": "|"}}', 'path'), `{"$set": {"predicate": "path('/|')"}}`);
});

test('in the mongo block it suggests the options, and the variables in their values', () => {
  assert.ok(names('{"mongo": {|}}').includes('readFilter'));
  assert.ok(names('{"mongo": {"readFilter": {|}}}').includes('$or'));
  assert.ok(names('{"mongo": {"readFilter": {"owner": {|}}}}').includes('$ne'));
  assert.deepEqual(names('{"mongo": {"readFilter": {"owner": "@user.p|"}}}'), ['@user.profile.name']);
  assert.ok(names('{"mongo": {"readFilter": {"team": {"$in": "@teams|"}}}}').includes('@teams._id'));
  assert.ok(names('{"mongo": {"mergeRequest": {"at": "|"}}}').includes('@now'));
  assert.equal(
    take('{"mongo": {"mergeRequest": {"plan": "@sub|"}}}', '@subscription.plan'),
    '{"mongo": {"mergeRequest": {"plan": "@subscription.plan|"}}}'
  );
  // any other value is left alone, and so are the other collections
  assert.deepEqual(names('{"mongo": {"mergeRequest": {"status": "a|"}}}'), []);
  assert.deepEqual(names('{"predicate": "|"}', { kind: 'document', fields: [] }), []);
});

test('reads the predicates the docs show', () => {
  for (const right of [
    "path-prefix('/orders') and method('GET')",
    "path-prefix('/reports') and (method('GET') or method('POST'))",
    "not method('DELETE')",
    "path-template('/users/{userId}') and method(PATCH) and equals(@user._id, ${userId}) and bson-request-whitelist(consents)",
    "regex(pattern: '^/data/[0-9]+$', value: %R)",
    "in(value=@request.body.team, array=@teams._id) or in(value='admin', array=@user.roles)",
    "path('/orders') and not bson-request-is-array() and qparams-whitelist() and equals(@qparams['a'], 'b')",
    'path[/status] and secure',
  ]) {
    assert.equal(predicateMistake(right), null, right);
  }
});

test('points at the mistake of a predicate', () => {
  const said = (text: string) => {
    const { message, at } = predicateMistake(text)!;
    return `${at}: ${message}`;
  };
  assert.equal(said("path-prefx('/a')"), '0: there is no predicate path-prefx: did you mean path-prefix?');
  assert.equal(said("path('/a') method(GET)"), '11: and, or is missing here');
  assert.equal(said("path('/a') and"), '13: a condition is missing here');
  assert.equal(said("path('/a"), '5: these quotes are not closed');
  assert.equal(said("(path('/a')"), '0: this bracket is not closed');
  assert.equal(said("path('/a'))"), '10: this bracket closes nothing');
  assert.equal(said('method(GTE)'), '7: GTE is not a method');
  assert.equal(said('path'), '0: path needs its value in brackets');

  const buffer = open('{\n  "predicate": "path(\\"/a\\") && x"\n}');
  const { row, col } = mistakeInPredicate(buffer)!;
  assert.equal(textOf(buffer).split('\n')[row]!.slice(col), '&& x"');
});
