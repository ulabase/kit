import assert from 'node:assert/strict';
import { test } from 'vitest';
import { accept, braces, fieldsOf, format, layOut, suggest } from '../../../data/ui/assist.js';
import type { Subject } from '../../../data/ui/assist.js';
import { open, textOf } from '../../../data/ui/buffer.js';
import type { Buffer } from '../../../data/ui/buffer.js';

const FIELDS = ['title', 'price', 'customer', 'customer.name', 'customer.city', 'tags', 'lines', 'lines.sku'];
const update: Subject = { kind: 'update', fields: FIELDS };
const document: Subject = { kind: 'document', fields: FIELDS };

/** A buffer with the cursor where `|` is. */
function cursor(text: string): Buffer {
  const before = text.slice(0, text.indexOf('|')).split('\n');
  const col = before.at(-1)!.length;
  return { ...open(text.replace('|', '')), row: before.length - 1, col, aim: col };
}
const names = (text: string, subject = update) => suggest(cursor(text), subject).map(s => s.name);
/** The text after taking the first suggestion, with `|` where the cursor is. */
function taking(text: string, subject = update): string {
  const buffer = cursor(text);
  const next = accept(buffer, suggest(buffer, subject)[0]!);
  const lines = [...next.lines];
  lines[next.row] = `${lines[next.row]!.slice(0, next.col)}|${lines[next.row]!.slice(next.col)}`;
  return lines.join('\n');
}

test('a text is laid out again, its values as they were', () => {
  const text = '{"b":1.0,"2":{},"1":[ ],"s":"a, {b}: \\"c\\"","l":[1,{"x":12345678901234567890}]}';
  assert.equal(
    layOut(text),
    '{\n  "b": 1.0,\n  "2": {},\n  "1": [],\n  "s": "a, {b}: \\"c\\"",\n  "l": [\n    1,\n    {\n      "x": 12345678901234567890\n    }\n  ]\n}'
  );
  assert.equal(layOut(layOut(text)), layOut(text));
});

test('the cursor stays on its character, and a wrong text is left alone', () => {
  const buffer = format(cursor('{"a":1,"city":"Ro|me"}'))!;
  assert.equal(buffer.lines[buffer.row]!.slice(0, buffer.col), '  "city": "Ro');
  assert.equal(format(cursor('{"a":|}')), null);
  const neat = cursor('{\n  "a": |1\n}');
  assert.equal(format(neat), neat);
});

test('an update takes fields and operators', () => {
  assert.deepEqual(names('{\n  "$pu|\n}'), ['$push', '$pull', '$pullAll']);
  assert.deepEqual(names('{ $cur| }'), ['$currentDate']);
  assert.deepEqual(names('{"pri|"}'), ['price']);
  // a part of the name is enough, after those that begin so
  assert.deepEqual(names('{"city|'), ['customer.city']);
  assert.ok(names('{|}').includes('$inc') && names('{|}').includes('title'));
});

test('inside an operator go its fields, and what it takes', () => {
  assert.deepEqual(names('{"$inc": {"p|"}}'), ['price']);
  assert.deepEqual(names('{"$push": {"tags": {"$|"}}}'), ['$each', '$position', '$slice', '$sort']);
  assert.deepEqual(names('{"$addToSet": {"tags": {"$|"}}}'), ['$each']);
  assert.deepEqual(names('{"$pull": {"lines": {"s|"}}}').slice(0, 1), ['sku']);
  assert.deepEqual(names('[{"$u|"}]'), ['$unset']);
});

test('a document takes the fields of where the cursor is', () => {
  assert.deepEqual(names('{"customer": {"|"}}', document).slice(0, 2), ['name', 'city']);
  assert.deepEqual(names('{"lines": [{"|"}]}', document).slice(0, 1), ['sku']);
  assert.deepEqual(names('{"$|"}', document), []);
  assert.deepEqual(names('{"createdAt": {"$d|"}}', document), ['$date']);
  // a type is alone in its object
  assert.deepEqual(names('{"customer": {"name": "Ada", "a|"}}', document), []);
});

test('nothing is suggested where a name does not go, nor a name that is there', () => {
  for (const text of ['{"title": "pr|"}', '{"title": |}', '[|]', '|', '{"title"| : 1}', '{"a": 1 |}']) {
    assert.deepEqual(names(text), [], text);
  }
  assert.ok(!names('{"title": 1, "|", "price": 2}').some(n => n === 'title' || n === 'price'));
});

test('a suggestion is written with what goes after it', () => {
  assert.equal(taking('{\n  $in|\n}'), '{\n  "$inc": {|}\n}');
  assert.equal(taking('{\n  "pri|\n}'), '{\n  "price": |\n}');
  assert.equal(taking('{"$unset": {"ti|"}}'), '{"$unset": {"title": ""|}}');
  assert.equal(taking('{"$push": {"tags": {"$ea|"}}}'), '{"$push": {"tags": {"$each": [|]}}}');
  // only the name changes when it has a value
  assert.equal(taking('{"pri|": 3}'), '{"price"|: 3}');
});

test('the fields come from the documents', () => {
  const docs = [
    { _id: 1, _etag: { $oid: 'x' }, title: 'a', lines: [{ sku: 1 }, { qty: 2 }], at: { $date: 1 } },
    { _id: 2, title: 'b', customer: { city: 'Rome' } },
  ];
  assert.deepEqual(fieldsOf(docs), ['title', 'lines', 'lines.sku', 'lines.qty', 'at', 'customer', 'customer.city']);
  assert.equal(textOf(open('x')), 'x');
});

test('a filter takes fields, conditions and what to ask of a field', () => {
  const filter: Subject = { kind: 'filter', fields: FIELDS };
  assert.deepEqual(names('{"ci|}', filter), ['customer.city']);
  assert.deepEqual(names('{"$o|}', filter), ['$or']);
  assert.deepEqual(names('{"$or": [{"pri|"}]}', filter), ['price']);
  assert.deepEqual(names('{"price": {"$gt|"}}', filter), ['$gt', '$gte']);
  assert.deepEqual(names('{"lines": {"$elemMatch": {"s|"}}}', filter).slice(0, 1), ['sku']);
  assert.deepEqual(names('{"price": {"$not": {"$l|"}}}', filter).slice(0, 2), ['$lt', '$lte']);
  assert.equal(taking('{"$or|}', filter), '{"$or": [{|}]}');
});

test('a sort and the keys take fields, with a number to change', () => {
  assert.equal(taking('{"pri|}', { kind: 'sort', fields: FIELDS }), '{"price": |1}');
  assert.equal(taking('{"pri|}', { kind: 'keys', fields: FIELDS }), '{"price": 1|}');
  assert.ok(names('{|}', { kind: 'sort', fields: FIELDS }).includes('_id'));
  // the keys cannot leave the _id out, and it comes anyway
  assert.ok(!names('{|}', { kind: 'keys', fields: FIELDS }).includes('_id'));
});

test('the braces of a field come by themselves', () => {
  assert.deepEqual(braces('', 0, '{'), { value: '{}', cursor: 1 });
  assert.deepEqual(braces('', 0, '"'), { value: '{"}', cursor: 2 });
  assert.deepEqual(braces('{"a": }', 6, '{"'), { value: '{"a": {"}}', cursor: 8 });
  assert.deepEqual(braces('{"a": }', 6, '['), { value: '{"a": []}', cursor: 7 });
  // before a value the bracket is written alone
  assert.equal(braces('{"a": 1}', 6, '['), null);
  assert.deepEqual(braces('{"a": 1}', 7, '}'), { value: '{"a": 1}', cursor: 8 });
  // this one closes the inner object, and is written
  assert.equal(braces('{"a": {"b": 1}', 13, '}'), null);
  assert.equal(braces('{"a"}', 4, ':'), null);
});
