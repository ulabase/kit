import assert from 'node:assert/strict';
import { test } from 'vitest';
import { fitting, topLine } from '../../../data/ui/Screen.js';
import { EMPTY, edit, visible } from '../../../data/ui/edit.js';

test('a field is edited where the cursor is', () => {
  let typed = edit(EMPTY, 'helo', {});
  typed = edit(typed, '', { leftArrow: true });
  typed = edit(typed, 'l', {});
  assert.deepEqual(typed, { value: 'hello', cursor: 4 });
  assert.deepEqual(edit(typed, '', { backspace: true }), { value: 'helo', cursor: 3 });
  assert.deepEqual(edit(typed, '', { delete: true }), { value: 'hell', cursor: 4 });
  assert.equal(edit(typed, '6', { meta: true }), typed);
  assert.equal(edit(typed, 'u', { ctrl: true }), EMPTY);
});

test('a pasted text loses its line breaks', () => {
  assert.equal(edit(EMPTY, 'https://example.com/a\r\n', {}).value, 'https://example.com/a');
});

test('a long text scrolls with the cursor', () => {
  assert.deepEqual(visible({ value: 'abcdef', cursor: 6 }, 4), { text: 'def ', cursor: 3 });
  assert.deepEqual(visible({ value: 'ab', cursor: 0 }, 4), { text: 'ab  ', cursor: 0 });
});

test('the top of a panel is as wide as the panel', () => {
  for (const [title, info] of [['books', '1-9 of 38'], ['a very long title for such a panel', '1-9 of 38'], ['x', '']] as const) {
    const top = topLine(title, info, 30);
    const line = `╭─ ${top.title} ${top.line}${top.info ? ` ${top.info} ` : ''}─╮`;
    assert.equal(line.length, 30, line);
  }
});

test('a narrow window loses the minor keys first', () => {
  const hints = [{ key: 'c', label: 'create' }, { key: 'r', label: 'refresh', minor: true }, { key: '^x', label: 'quit' }];
  const keys = (width: number) => fitting(hints, width).shown.map(h => h.key);
  assert.deepEqual(keys(40), ['c', 'r', '^x']);
  assert.deepEqual(keys(20), ['c', '^x']);
  assert.equal(fitting(hints, 17).gap, '  ');
});
