import type { Key } from 'ink';

/** What is typed in a field, and where the cursor is in it. */
export interface Typed {
  value: string;
  cursor: number;
}

export const EMPTY: Typed = { value: '', cursor: 0 };

/** The field after a key. A key that does not edit leaves it as it is. */
export function edit(typed: Typed, input: string, key: Partial<Key>): Typed {
  const { value, cursor } = typed;
  if (key.leftArrow) return { value, cursor: Math.max(0, cursor - 1) };
  if (key.rightArrow) return { value, cursor: Math.min(value.length, cursor + 1) };
  if (key.home) return { value, cursor: 0 };
  if (key.end) return { value, cursor: value.length };
  if (key.backspace) {
    return cursor === 0 ? typed : { value: value.slice(0, cursor - 1) + value.slice(cursor), cursor: cursor - 1 };
  }
  if (key.delete) return { value: value.slice(0, cursor) + value.slice(cursor + 1), cursor };
  // clears the field, as in a shell
  if (key.ctrl && input === 'u') return EMPTY;
  if (key.ctrl || key.meta || key.escape || key.return || key.tab) return typed;

  // a pasted text comes whole, with the line break it may end with
  const text = input.replace(/\p{Cc}/gu, '');
  return { value: value.slice(0, cursor) + text + value.slice(cursor), cursor: cursor + text.length };
}

/** The part of a field that fits in its width, with the cursor always in it. */
export function visible({ value, cursor }: Typed, width: number): { text: string; cursor: number } {
  const start = Math.max(0, cursor - width + 1);
  return { text: value.slice(start, start + width).padEnd(width), cursor: cursor - start };
}
