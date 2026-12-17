import assert from 'node:assert/strict';
import { test } from 'vitest';
import { cellOf, fit, lineOf, tableOf } from '../../../data/table.js';
import { documentLines } from '../../../data/ui/document.js';

const docs = [
  { _id: 'a', _etag: { $oid: 'x' }, title: 'Mat', customer: { city: 'Rome' }, total: 35, tags: ['new', 'blue'] },
  { _id: 'b', title: 'Block', total: 7.5, lines: [{ sku: 1 }, { sku: 2 }] },
];

test('the fields of the documents are the columns', () => {
  const { columns, rows, fields } = tableOf(docs, 100);
  assert.deepEqual(columns.map(c => c.title), ['_id', 'title', 'customer.city', 'total', 'tags', 'lines']);
  assert.equal(fields, 5);
  assert.deepEqual(rows, [
    ['a', 'Mat', 'Rome', '35', 'new, blue', ''],
    ['b', 'Block', '', '7.5', '', '[2 items]'],
  ]);
  assert.equal(lineOf(rows[1]!.slice(0, 4), columns.slice(0, 4)), `b    Block${' '.repeat(2 + 13 + 2)}  7.5`);
});

test('a narrow table shows some of the fields, from the one asked', () => {
  const first = tableOf(docs, 30);
  assert.deepEqual([first.from, first.to], [0, 2]);
  const next = tableOf(docs, 30, first.to);
  assert.deepEqual(next.columns.map(c => c.title), ['_id', 'total', 'tags']);
  for (const { columns } of [first, next]) {
    assert.ok(columns.reduce((sum, c) => sum + c.width + 2, -2) <= 30);
  }
  assert.equal(tableOf([], 30).columns.length, 1);
});

test('the values of MongoDB read as values', () => {
  assert.equal(cellOf({ $oid: '6941a7c25f1e4b0c9d3a7e10' }), '6941a7c25f1e4b0c9d3a7e10');
  assert.equal(cellOf({ $date: 1_765_900_000_000 }), '2025-12-16 15:46:40');
  assert.equal(cellOf({ $numberDecimal: '9.90' }), '9.90');
  assert.equal(cellOf(null), 'null');
});

test('a short id is the end of an ObjectId, and any other id whole', () => {
  const ids = [{ _id: { $oid: '6941a7c25f1e4b0c9d3a7e10' } }, { _id: 'mon-07' }];
  assert.deepEqual(tableOf(ids, 80, 0, true).rows, [['…9d3a7e10'], ['mon-07']]);
  assert.deepEqual(tableOf(ids, 80).rows[0], ['6941a7c25f1e4b0c9d3a7e10']);
});

test('a long text ends with an ellipsis', () => {
  assert.equal(fit('abcdef', 4), 'abc…');
  assert.equal(fit('7', 3, true), '  7');
});

test('a document is indented, and a long line goes on in the next', () => {
  const text = (width: number) =>
    documentLines({ _id: { $oid: 'x' }, tags: ['a', 'b'], c: { d: 'long text' } }, { width }).map(line =>
      line.map(piece => piece.text).join('')
    );
  assert.deepEqual(text(40), [
    '{',
    '  "_id": ObjectId("x"),',
    '  "tags": ["a", "b"],',
    '  "c": {',
    '    "d": "long text"',
    '  }',
    '}',
  ]);
  assert.ok(text(12).every(line => line.length <= 12));
  // between the words
  assert.ok(text(12).map(line => line.trim()).join(' ').includes('"d": "long text"'));
});
