import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { Key } from 'ink';
import { open, press, textOf } from '../../../data/ui/buffer.js';
import type { Buffer } from '../../../data/ui/buffer.js';
import { mistakeOf } from '../../../data/ui/check.js';
import { colored, cut } from '../../../data/ui/json.js';

/** The buffer after these keys: a text is typed a letter at a time. */
function after(buffer: Buffer, ...keys: (string | Partial<Key>)[]): Buffer {
  return keys.reduce<Buffer>(
    (b, key) => (typeof key === 'string' ? [...key].reduce((c, letter) => press(c, letter, {}, 5), b) : press(b, '', key, 5)),
    buffer
  );
}
const z = (buffer: Buffer) => press(buffer, 'z', { ctrl: true }, 5);
const y = (buffer: Buffer) => press(buffer, 'y', { ctrl: true }, 5);

test('a bracket that opens indents the next line', () => {
  const buffer = after(open('{}'), { rightArrow: true }, { return: true }, '"a": [', { return: true }, '1');
  assert.equal(textOf(buffer), '{\n  "a": [\n    1\n}');
});

test('a text is pasted whole, with its lines', () => {
  const buffer = press(open('{\n  \n}', 1), '"a": 1,\r\n\t"b": 2', {}, 5);
  assert.equal(textOf(buffer), '{\n  "a": 1,\n  "b": 2\n}');
  assert.deepEqual([buffer.row, buffer.col], [2, 8]);
});

test('lines are joined, and an indentation goes a step at a time', () => {
  const buffer = after(open('a\n    b'), { downArrow: true }, { home: true });
  assert.equal(textOf(after(buffer, { backspace: true })), 'a\n  b');
  assert.equal(textOf(after(buffer, { backspace: true }, { backspace: true }, { backspace: true })), 'ab');
  assert.equal(textOf(after(open('a\nb'), { end: true }, { delete: true })), 'ab');
});

test('the cursor keeps its column through a shorter line', () => {
  const buffer = after(open('long line\nab\nlong line'), { end: true }, { downArrow: true }, { downArrow: true });
  assert.deepEqual([buffer.row, buffer.col], [2, 9]);
});

test('undo takes away a word at a time, and redo gives it back', () => {
  const start = open('');
  const typed = after(start, 'one two');
  assert.equal(textOf(z(typed)), 'one ');
  assert.equal(textOf(z(z(typed))), 'one');
  assert.equal(textOf(z(z(z(typed)))), '');
  assert.equal(z(start), start);
  assert.equal(textOf(y(y(y(z(z(z(typed))))))), 'one two');
});

test('a mistake is found where it is', () => {
  const where = (text: string) => {
    const mistake = mistakeOf(text);
    return mistake && [mistake.row + 1, mistake.col + 1, mistake.message];
  };
  assert.deepEqual(where('{\n  "a": 1\n  "b": 2\n}'), [3, 3, 'a comma or } is missing before this']);
  assert.deepEqual(where('{\n  "a": 1,\n}'), [2, 9, 'a comma too many']);
  assert.deepEqual(where('{"a": }'), [1, 7, 'a value is missing']);
  assert.deepEqual(where('{"a": yes}'), [1, 7, 'this is not a value: a text goes in double quotes']);
  assert.deepEqual(where('{a: 1}'), [1, 2, 'the name of a field goes in double quotes']);
  assert.deepEqual(where('{"a": 1, : 2}'), [1, 10, 'the name of a field is missing']);
  assert.deepEqual(where('{"a" 1}'), [1, 6, 'a colon is missing after the name']);
  assert.deepEqual(where('{"a": [1, 2'), [1, 7, 'this [ is not closed']);
  assert.deepEqual(where('{"a": "b}'), [1, 7, 'these quotes are not closed, or a \\ in them is wrong']);
  assert.deepEqual(where(''), [1, 1, 'a value is missing']);
});

test('what it says is right or wrong is what JSON.parse says', () => {
  const texts = [
    '{}', '[]', ' {"a":[1,-2.5e3,{"b":null}],"c":"\\u00e9\\n"} ', '1.0', '"x"', 'true',
    '{} x', '01', '1.', '-', 'truex', '[1,]', '{,}', '"\t"', '"\\x"', '[1 2]', '{"a":1,,}', 'nul', '{"a"}', "{'a':1}", '+1', '.5',
  ];
  for (const text of texts) {
    let valid = true;
    try {
      JSON.parse(text);
    } catch {
      valid = false;
    }
    assert.equal(mistakeOf(text) === null, valid, text);
  }
});

test('a line is colored while it is written, and nothing of it is lost', () => {
  const kinds = colored('  "a": ["x", 1.5, true, oops, "open').filter(p => p.color).map(p => p.text);
  assert.deepEqual(kinds, ['"a"', '"x"', '1.5', 'true', 'oops', '"open']);
  for (const line of ['', '  {', '"a\\"b": "c"', 'x"']) assert.equal(colored(line).map(p => p.text).join(''), line);
});

test('a window on a line keeps the colors', () => {
  const pieces = [{ text: 'abc', color: 'red' }, { text: 'def' }];
  assert.deepEqual(cut(pieces, 2, 3), [{ text: 'c', color: 'red' }, { text: 'de' }]);
  assert.deepEqual(cut(pieces, 9, 3), []);
});
