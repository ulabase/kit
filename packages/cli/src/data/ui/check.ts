/**
 * Where a JSON text is wrong. `JSON.parse` says it for some errors and not for others, and the editor
 * points at the place while the user types.
 */
export interface Mistake {
  message: string;
  /** From 0. */
  row: number;
  col: number;
}

const STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /true|false|null/y;
const SPACE = /[ \t\r\n]*/y;

class Found extends Error {
  readonly offset: number;

  constructor(message: string, offset: number) {
    super(message);
    this.offset = offset;
  }
}

/** The first mistake of a JSON text, or `null`. */
export function mistakeOf(text: string): Mistake | null {
  let i = 0;
  const read = (what: RegExp): boolean => {
    what.lastIndex = i;
    const match = what.exec(text);
    if (match) i = what.lastIndex;
    return match !== null;
  };
  const skip = () => void read(SPACE);
  const fail = (message: string, offset = i): never => {
    throw new Found(message, offset);
  };

  function string(what: string): void {
    const start = i;
    if (text[i] !== '"') fail(/['\w$]/.test(text[i] ?? '') ? `${what} goes in double quotes` : `${what} is missing`);
    if (!read(STRING)) fail('these quotes are not closed, or a \\ in them is wrong', start);
  }

  function value(): void {
    const start = i;
    const c = text[i];
    if (c === '{') list('}', () => {
      string('the name of a field');
      skip();
      if (text[i] !== ':') fail('a colon is missing after the name');
      i++;
      skip();
      value();
    });
    else if (c === '[') list(']', value);
    else if (c === '"') string('a text');
    else if (read(WORD) || read(NUMBER)) {
      // `truex` and `01` begin well and go on badly
      if (/[\w.+-]/.test(text[i] ?? '')) fail('this is not a value', start);
    } else fail(c === undefined || /[,}\]]/.test(c) ? 'a value is missing' : 'this is not a value: a text goes in double quotes');
  }

  function list(close: string, item: () => void): void {
    const start = i++;
    skip();
    if (text[i] === close) {
      i++;
      return;
    }
    for (;;) {
      item();
      skip();
      if (text[i] === close) {
        i++;
        return;
      }
      if (i >= text.length) fail(`this ${text[start]} is not closed`, start);
      if (text[i] !== ',') fail(`a comma or ${close} is missing before this`);
      const comma = i++;
      skip();
      if (text[i] === close) fail('a comma too many', comma);
    }
  }

  try {
    skip();
    value();
    skip();
    if (i < text.length) fail('there is something after the end');
    return null;
  } catch (err) {
    if (!(err instanceof Found)) throw err;
    const before = text.slice(0, err.offset).split('\n');
    return { message: err.message, row: before.length - 1, col: before.at(-1)!.length };
  }
}
