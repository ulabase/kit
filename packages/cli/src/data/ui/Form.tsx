import { useEffect, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { accept, braces, suggest } from './assist.js';
import type { Subject, Suggestion } from './assist.js';
import { open } from './buffer.js';
import { mistakeOf } from './check.js';
import { Line, Suggestions } from './Code.js';
import { EMPTY, edit, visible } from './edit.js';
import { colored, cut } from './json.js';
import type { Typed } from './edit.js';
import { theme } from './theme.js';

export interface Field {
  name: string;
  label: string;
  /** What it is for, beside the label. */
  hint?: string;
  /** An example, shown while the field is empty. */
  example?: string;
  /** What the field holds at first. */
  initial?: string;
  /** The field holds a JSON object: in colors, with the names that fit suggested. */
  json?: Subject;
}

/** A field as the suggestions read it: a text of one line. */
const bufferOf = ({ value, cursor }: Typed) => ({ ...open(value), col: cursor, aim: cursor });

/** The text of a field with its cursor. A longer one scrolls. */
function Input({ typed, width, focused, example = '', json }: {
  typed: Typed;
  width: number;
  focused: boolean;
  example?: string;
  json: boolean;
}) {
  const empty = typed.value === '';
  if (json && !empty) {
    const left = focused ? Math.max(0, typed.cursor - width + 1) : 0;
    return <Text wrap="truncate"><Line pieces={cut([...colored(typed.value), { text: ' ' }], left, width)} cursor={focused ? typed.cursor - left : -1} /></Text>;
  }
  const { text, cursor } = visible(empty ? { value: example.slice(0, width - 1), cursor: 0 } : typed, width);
  if (!focused) return <Text dimColor={empty}>{text}</Text>;
  return (
    <Text dimColor={empty}>
      {text.slice(0, cursor)}
      <Text inverse>{text[cursor]}</Text>
      {text.slice(cursor + 1)}
    </Text>
  );
}

interface FormProps<Name extends string> {
  fields: (Field & { name: Name })[];
  width: number;
  /** The lines there are for the form: the suggestions stay inside them. */
  height: number;
  busy: boolean;
  /** Tells the screen how to close the suggestions while they are open, for Esc, and `null` after. */
  onSuggesting?: (close: (() => void) | null) => void;
  /** Enter, from any field. */
  onSubmit: (values: Record<Name, string>) => void;
}

/** Fields one under the other, four lines each. Tab and the arrows move between them, Enter sends them all. */
/** The lines of a field: its label, and the box around its text. */
const FIELD_LINES = 4;

export function Form<Name extends string>({ fields, width, height, busy, onSuggesting, onSubmit }: FormProps<Name>) {
  const [typed, setTyped] = useState<Record<string, Typed>>(() =>
    Object.fromEntries(fields.map(({ name, initial = '' }) => [name, { value: initial, cursor: initial.length }]))
  );
  const [focus, setFocus] = useState(0);
  // the place in the list of the suggestions, or null when it is closed
  const [choice, setChoice] = useState<number | null>(null);

  const field = fields[focus]!;
  const current = typed[field.name] ?? EMPTY;
  const suggestions: Suggestion[] = field.json && choice !== null && !busy ? suggest(bufferOf(current), field.json) : [];
  const suggesting = suggestions.length > 0;
  const picked = suggestions[Math.min(choice ?? 0, suggestions.length - 1)];
  useEffect(() => onSuggesting?.(suggesting ? () => setChoice(null) : null), [suggesting]);

  const write = (next: Typed) => setTyped(all => ({ ...all, [field.name]: next }));
  const go = (by: number) => {
    setChoice(null);
    setFocus(i => (i + by + fields.length) % fields.length);
  };

  useInput((input, key) => {
    if (busy) return;
    if (picked && (key.upArrow || key.downArrow)) {
      setChoice(((choice ?? 0) + (key.upArrow ? -1 : 1) + suggestions.length) % suggestions.length);
      return;
    }
    if (picked && (key.tab || key.return)) {
      const next = accept(bufferOf(current), picked);
      write({ value: next.lines[0]!, cursor: next.col });
      // the next name, inside what was taken
      setChoice(/\{\|\}/.test(picked.value) ? 0 : null);
      return;
    }
    if (key.return) {
      onSubmit(Object.fromEntries(fields.map(f => [f.name, typed[f.name]?.value ?? ''])) as Record<Name, string>);
    } else if (key.upArrow || (key.tab && key.shift)) {
      go(-1);
    } else if (key.downArrow || key.tab) {
      go(1);
    } else {
      const special = key.ctrl || key.meta || key.escape || key.backspace || key.delete;
      const next = (field.json && !special && braces(current.value, current.cursor, input)) || null;
      if (next) write(next);
      else setTyped(all => ({ ...all, [field.name]: edit(all[field.name] ?? EMPTY, input, key) }));
      // they open while a name is written, also at the start of an object and after a comma
      setChoice(field.json && !key.ctrl && (key.backspace || /^[\w$".{, ]+$/.test(input)) ? 0 : null);
    }
  });

  return (
    <Box flexDirection="column">
      {fields.map((f, i) => {
        const focused = i === focus;
        const { value } = typed[f.name] ?? EMPTY;
        const mistake = f.json && value.trim() !== '' ? mistakeOf(value) : null;
        return (
          <Box key={f.name} flexDirection="column">
            <Text wrap="truncate">
              <Text color={focused ? theme.accent : undefined} bold>{` ${f.label}`}</Text>
              {mistake ? <Text color={theme.danger}>{`  ✗ ${mistake.message}`}</Text> : f.hint && <Text dimColor>{`  ${f.hint}`}</Text>}
            </Text>
            <Box borderStyle="round" borderColor={focused ? theme.accent : theme.border} paddingX={1} width={width}>
              <Input typed={typed[f.name] ?? EMPTY} width={Math.max(4, width - 4)} focused={focused} example={f.example} json={f.json !== undefined} />
            </Box>
          </Box>
        );
      })}
      {suggesting && (
        <Suggestions
          all={suggestions}
          choice={choice ?? 0}
          from={focus * FIELD_LINES + 1}
          to={focus * FIELD_LINES + FIELD_LINES - 1}
          col={Math.min(current.cursor, width - 4) + 2}
          width={width}
          height={height}
        />
      )}
    </Box>
  );
}
