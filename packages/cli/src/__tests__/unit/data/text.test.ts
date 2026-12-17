import assert from 'node:assert/strict';
import { test } from 'vitest';
import { moveRows, newLine, open, screenRows } from '../../../data/ui/buffer.js';
import { documentLines } from '../../../data/ui/document.js';
import { coloredText, formatOf, isLong, textFields, textLines } from '../../../data/ui/text.js';
import type { Format } from '../../../data/ui/text.js';
import { segments, wrapWords } from '../../../data/ui/wrap.js';

const BODY = 'Asked on 2026-12-04.\n\n## What\n\nThe page (`milestones.ts`) shows **all** of them.\n\n- **Issues** has them\n- Clients\n';
const read = (text: string, format: Format, width = 60) =>
  textLines(text, format, width).map(line => line.map(piece => piece.text).join(''));

test('the format is recognized from the text, and only with enough signs', () => {
  const formats: [string, Format][] = [
    [BODY, 'markdown'],
    ['- one\n- two\n\nsee [this](https://x.y)', 'markdown'],
    ['<?xml version="1.0"?><a><b>1</b></a>', 'xml'],
    ['<note id="1"><to>Ada</to></note>', 'xml'],
    ['<!DOCTYPE html><html><body>x</body></html>', 'html'],
    ['<p>Hello <b>you</b></p>', 'html'],
    ['{"a": 1}', 'json'],
    ['[1, 2]', 'json'],
    ['[a note in brackets]', 'text'],
    ['Two lines,\nand # no more', 'text'],
    ['a < b and c > d', 'text'],
    ['call me - tomorrow', 'text'],
    ['', 'text'],
  ];
  for (const [text, format] of formats) assert.equal(formatOf(text), format, text);
});

test('a line is broken between the words, and all of it is kept', () => {
  const line = 'the quick brown fox  jumps';
  const parts = segments(line, 10).map(({ start, end }) => line.slice(start, end));
  assert.deepEqual(parts, ['the quick ', 'brown fox  ', 'jumps']);
  assert.deepEqual(segments('abcdefghij', 4).map(s => s.end), [4, 8, 10]);
  assert.deepEqual(segments('', 4), [{ start: 0, end: 0 }]);
  for (const width of [1, 3, 7, 50]) {
    assert.equal(segments(`  ${line}`, width).map(({ start, end }) => `  ${line}`.slice(start, end)).join(''), `  ${line}`);
    assert.ok(wrapWords([{ text: line }], width, 2).every(l => l.map(p => p.text).join('').length <= Math.max(width, 1)));
  }
});

test('Markdown is read without its marks', () => {
  assert.deepEqual(read(BODY, 'markdown', 30), [
    'Asked on 2026-12-04.',
    '',
    'What',
    '',
    'The page (milestones.ts) shows',
    'all of them.',
    '',
    '• Issues has them',
    '• Clients',
  ]);
  assert.deepEqual(read('1. a long item of a list\n- [x] done\n> said\n```\nlet a = 1;\n```\n[it](u) 2 * 3 * 4', 'markdown', 16), [
    '1. a long item',
    '   of a list',
    '☑ done',
    '▏ said',
    '  let a = 1;',
    'it (u) 2 * 3 * 4',
  ]);
  const bold = textLines('a **b**', 'markdown', 20)[0]!.find(p => p.bold);
  assert.equal(bold?.text, 'b');
});

test('XML is laid out again, an element on a line', () => {
  assert.deepEqual(read('<?xml version="1.0"?><a x="1 > 0"><b>one\n two</b><c/><d></d><e><f>3</f></e></a>', 'xml'), [
    '<?xml version="1.0"?>',
    '<a x="1 > 0">',
    '  <b>one two</b>',
    '  <c/>',
    '  <d></d>',
    '  <e>',
    '    <f>3</f>',
    '  </e>',
    '</a>',
  ]);
  assert.deepEqual(read('<p>a<br>b</p>', 'html'), ['<p>', '  a', '  <br>', '  b', '</p>']);
});

test('a long text comes out of the JSON, and goes back in it when asked', () => {
  const draw = (how: { raw?: boolean; most?: number }) =>
    documentLines({ n: 1, body: BODY, state: 'open' }, { width: 40, ...how }).map(l => l.map(p => p.text).join(''));
  const lines = draw({});
  assert.deepEqual(lines.slice(0, 5), ['{', '  "n": 1,', '  "body": markdown', '  │ Asked on 2026-12-04.', '  │ ']);
  assert.equal(lines.at(-2), '  "state": "open"');
  assert.ok(lines.every(line => line.length <= 40));

  assert.ok(draw({ raw: true }).join(' ').includes('2026-12-04.\\n\\n##'));
  assert.deepEqual(draw({ most: 2 }).slice(3, 6), ['  │ Asked on 2026-12-04.', '  │ ', '  │ … 7 more lines']);
  assert.equal(isLong('A title that takes a line, and not more than that'), false);
});

test('the texts of a document are named as an update names them, the long ones first', () => {
  const document = { _id: 'x', title: 'T', at: { $date: 'now' }, a: { b: BODY }, lines: [{ t: 'one' }], 'x.y': 'z', n: 1 };
  assert.deepEqual(textFields(document).map(f => [f.path, f.format]), [['a.b', 'markdown'], ['title', 'text'], ['lines.0.t', 'text']]);
});

test('a text being written keeps all its characters', () => {
  const lines = ['# A `title`', '- **x** and [a](b) `c`', '<a b="c">d</a> <', '  > q', ''];
  for (const format of ['markdown', 'xml', 'html', 'json', 'text'] as const) {
    for (const line of lines) assert.equal(coloredText(line, format).map(p => p.text).join(''), line, `${format}: ${line}`);
  }
});

test('the cursor goes through a broken line as through more lines', () => {
  const buffer = { ...open('the quick brown fox jumps\nab'), col: 4 };
  assert.equal(screenRows(buffer.lines, 10).length, 4);
  const down = moveRows(buffer, 10, 1);
  assert.deepEqual([down.row, down.col], [0, 14]);
  // a short row does not make it forget the column
  const last = moveRows(moveRows(down, 10, 1), 10, 1);
  assert.deepEqual([last.row, last.col], [1, 2]);
  assert.equal(moveRows(last, 10, -1).col, 24);
  assert.deepEqual([moveRows(buffer, 10, -1).col, moveRows(last, 10, 1).col], [0, 2]);
  assert.deepEqual(newLine({ ...open('  a b'), col: 4 }).lines, ['  a ', '  b']);
});
