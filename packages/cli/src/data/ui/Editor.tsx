/**
 * The editor: colors, line numbers, and in JSON the first mistake pointed at while the user types. It
 * writes documents, and the texts inside them one at a time.
 *
 * The names that fit are suggested while one is typed: Tab or Enter takes one. Tab also asks for them.
 *
 * Ctrl+S sends the text. One the service refuses stays here, with the reason under it. Ctrl+E opens it
 * in the editor of the user, and what they write there comes back.
 */
import { useEffect, useReducer, useState } from 'react';
import { Box, Text, useApp, useInput, usePaste } from 'ink';
import { editText } from '../editor.js';
import { accept, format as tidied, mistakeInPredicate, predicateOf, suggest } from './assist.js';
import type { Subject, Suggestion } from './assist.js';
import { insert, moveRows, newLine, open, press, rowOfCursor, screenRows, textOf } from './buffer.js';
import type { Buffer, ScreenRow } from './buffer.js';
import { ChangedMeanwhile } from '../documents.js';
import { mistakeOf } from './check.js';
import type { Mistake } from './check.js';
import { Line, Suggestions } from './Code.js';
import { documentLines } from './document.js';
import { cut } from './json.js';
import { Lines, Panel, Screen, useArea } from './Screen.js';
import type { Question } from './Screen.js';
import { useTask } from './task.js';
import { coloredText, visibleLine } from './text.js';
import type { Format } from './text.js';
import { WIDE, theme } from './theme.js';

export interface EditorProps {
  path: string[];
  title: string;
  /** One line above the text: what is being written. */
  hint: string;
  /** The text to start from. */
  initial: string;
  /** The line to start on, at its end. Without it, the start of the text. */
  row?: number;
  /** For JSON, what is being written: the names to suggest depend on it. */
  subject?: Subject;
  /** For a permission: what is wrong with its predicate, `null` for nothing, `undefined` when it cannot be known. */
  check?: (predicate: string) => Promise<string | null | undefined>;
  /** For a text that is not a document, its format. Its long lines are broken to be read. */
  format?: Format;
  /** Something to look at while writing, beside the text in a wide window. */
  beside?: { title: string; document: unknown };
  /** Sends the text. What it throws is shown, and the text stays. */
  onSend: (text: string, over?: boolean) => Promise<void>;
  onBack: () => void;
}

/** Asks about a predicate once the user stops typing. `undefined` until there is an answer for this one. */
function useVerdict(predicate: string | null, check: EditorProps['check']): string | null | undefined {
  const [known, setKnown] = useState<{ predicate: string; wrong: string | null | undefined } | null>(null);
  useEffect(() => {
    if (!check || !predicate?.trim()) return;
    let stale = false;
    const timer = setTimeout(() => {
      void check(predicate).then(wrong => {
        if (!stale) setKnown({ predicate, wrong });
      });
    }, 500);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [predicate]);
  return known?.predicate === predicate ? known.wrong : undefined;
}

/** What is wrong in a predicate. Ulabase has the last word; the app knows better where the mistake is. */
function mistakeIn(buffer: Buffer, { row, cols }: { row: number; cols: number[] }, verdict: string | null | undefined): Mistake | null {
  if (verdict === null) return null;
  const seen = mistakeInPredicate(buffer);
  return seen ?? (verdict === undefined ? null : { message: `in the predicate, ${verdict}`, row, col: cols[0]! });
}

const EXTENSIONS: Record<Format, string> = { json: 'json', markdown: 'md', html: 'html', xml: 'xml', text: 'txt' };

export function Editor({ path, title, hint, initial, row, subject, check, format = 'json', beside, onSend, onBack }: EditorProps) {
  const { busy, message, setMessage, run } = useTask();
  const { suspendTerminal } = useApp();
  const { width, height } = useArea();
  const [buffer, change] = useReducer(
    (current: Buffer, next: (buffer: Buffer) => Buffer) => next(current),
    undefined,
    () => open(initial, row)
  );

  // the place in the list of the suggestions, or null when it is closed
  const [choice, setChoice] = useState<number | null>(null);
  const suggestions = choice === null || busy || !subject ? [] : suggest(buffer, subject);

  const text = textOf(buffer);
  const isJson = format === 'json';
  // an embedded JSON may be emptied: it is a text
  const wrong = isJson && (subject || text.trim() !== '') ? mistakeOf(text) : null;
  const predicate = subject?.permission && !wrong ? predicateOf(buffer) : null;
  const verdict = useVerdict(predicate?.text ?? null, check);
  const mistake = wrong ?? (predicate ? mistakeIn(buffer, predicate, verdict) : null);
  const besideWidth = beside && width >= WIDE ? Math.floor(width * 0.4) : 0;
  // the hint takes a line, and the border of the panel two
  const lines = height - 3;

  // somebody else wrote the document while this was open
  const [clash, setClash] = useState(false);

  const send = (over = false) =>
    void run(async () => {
      // a predicate is checked again before it is sent
      if (wrong) return { error: true, text: `Line ${wrong.row + 1}: ${wrong.message}` };
      try {
        await onSend(text, over);
      } catch (err) {
        if (!(err instanceof ChangedMeanwhile)) throw err;
        setClash(true);
      }
      return null;
    });
  const question: Question | null = clash
    ? {
        title: 'Somebody changed this document',
        text: 'It is not the one you opened any more. Save yours over it?',
        yesLabel: 'save mine',
        yes: () => {
          setClash(false);
          send(true);
        },
        no: () => setClash(false),
      }
    : null;

  const tidy = () => {
    setChoice(null);
    if (wrong) setMessage({ error: true, text: `Line ${wrong.row + 1}: ${wrong.message}` });
    else change(b => tidied(b) ?? b);
  };

  const elsewhere = () =>
    void run(async () => {
      const written: string[] = [];
      await suspendTerminal(async () => {
        written.push(await editText(text, EXTENSIONS[format]));
      });
      const [back = text] = written;
      if (back !== text) change(b => ({ ...open(back), past: [...b.past, { lines: b.lines, row: b.row, col: b.col }] }));
      return null;
    });

  const info = mistake ? `✗ line ${mistake.row + 1}: ${mistake.message}` : isJson ? `✓ JSON${predicate && verdict === null ? ' · ✓ predicate' : ''}` : format;
  return (
    <Screen
      path={path}
      typing
      unsaved={text !== initial}
      actions={[
        { key: '^s', label: 'save', run: () => send() },
        ...(isJson ? [{ key: '^f', label: 'format', run: tidy }] : []),
        { key: '^z', label: 'undo', run: () => {} },
        { key: '^y', label: 'redo', run: () => {}, minor: true },
        { key: '^e', label: 'your editor', run: elsewhere, minor: true },
      ]}
      onBack={onBack}
      onDismiss={suggestions.length > 0 ? () => setChoice(null) : undefined}
      question={question}
      message={message}
      busy={busy}
    >
      <Box flexDirection="column" width={width}>
        <Text dimColor wrap="truncate">{` ${hint}`}</Text>
        <Box>
          <Panel
            title={title}
            info={info}
            infoColor={mistake ? theme.danger : theme.accent}
            width={width - besideWidth}
            height={height - 1}
          >
            <Writer
              active={!busy}
              page={lines}
              suggestions={suggestions}
              choice={choice ?? 0}
              onChoice={setChoice}
              canSuggest={() => subject !== undefined && suggest(buffer, subject).length > 0}
              wrapped={subject ? 0 : roomFor(buffer, width - besideWidth - 4)}
              onChange={next => {
                setMessage(null);
                change(next);
              }}
            />
            <View
              buffer={buffer}
              mistake={mistake}
              format={format}
              wrapped={!subject}
              width={width - besideWidth - 4}
              height={lines}
              suggestions={suggestions}
              choice={choice ?? 0}
            />
          </Panel>
          {beside && besideWidth > 0 && (
            <Panel title={beside.title} width={besideWidth} height={height - 1}>
              <Lines lines={documentLines(beside.document, { width: besideWidth - 4, most: 12 })} height={lines} />
            </Panel>
          )}
        </Box>
      </Box>
    </Screen>
  );
}

/**
 * The keys that write. A component inside the screen: while a question takes its place, what is typed
 * answers the question and does not go in the text.
 */
/** The columns for the text, beside the numbers of its lines. */
const roomFor = (buffer: Buffer, width: number) => Math.max(1, width - String(buffer.lines.length).length - 2);

function Writer({ active, page, wrapped, suggestions, choice, onChoice, canSuggest, onChange }: {
  active: boolean;
  page: number;
  /** The columns a line is broken at, for a text that is not a document. 0 for a document. */
  wrapped: number;
  suggestions: Suggestion[];
  choice: number;
  onChoice: (choice: number | null) => void;
  canSuggest: () => boolean;
  onChange: (next: (buffer: Buffer) => Buffer) => void;
}) {
  useInput(
    (input, key) => {
      // the other keys with Ctrl are the screen's
      if (key.escape || (key.ctrl && input !== 'z' && input !== 'y')) return;

      if (wrapped > 0) {
        if (key.upArrow) return onChange(buffer => moveRows(buffer, wrapped, -1));
        if (key.downArrow) return onChange(buffer => moveRows(buffer, wrapped, 1));
        if (key.pageUp) return onChange(buffer => moveRows(buffer, wrapped, -page));
        if (key.pageDown) return onChange(buffer => moveRows(buffer, wrapped, page));
        if (key.return) return onChange(newLine);
      }

      const picked = suggestions[Math.min(choice, suggestions.length - 1)];
      if (picked) {
        const last = suggestions.length - 1;
        if (key.upArrow) return onChoice(choice <= 0 ? last : choice - 1);
        if (key.downArrow) return onChoice(choice >= last ? 0 : choice + 1);
        if (key.tab || key.return) {
          // the next name, inside the operator that was taken
          onChoice(/\{\|\}/.test(picked.value) || /\(\||^@\w+\.\||\w \|/.test(picked.write ?? '') ? 0 : null);
          return onChange(buffer => accept(buffer, picked));
        }
      } else if (key.tab && canSuggest()) return onChoice(0);

      // they open while a name is typed, and not while the cursor moves over one
      // more letters than one may come together, over a slow connection
      const writes = key.backspace || /^[\w$".@{(-]+$/.test(input);
      onChoice(writes && !key.ctrl ? 0 : null);
      onChange(buffer => press(buffer, input, key, page));
    },
    { isActive: active }
  );
  usePaste(
    pasted => {
      onChoice(null);
      onChange(buffer => insert(buffer, pasted));
    },
    { isActive: active }
  );
  return null;
}

/** The part of the text around the cursor, with the numbers of its lines. */
function View({ buffer, mistake, format, wrapped, width, height, suggestions, choice }: {
  buffer: Buffer;
  mistake: Mistake | null;
  format: Format;
  wrapped: boolean;
  width: number;
  height: number;
  suggestions: Suggestion[];
  choice: number;
}) {
  const { lines, col } = buffer;
  const room = roomFor(buffer, width);
  const numbers = width - room - 2;
  // a long line of a document scrolls, and all the others with it: broken, its JSON would not line up
  const left = wrapped ? 0 : Math.max(0, col - room + 1);
  const rows: ScreenRow[] = wrapped
    ? screenRows(lines, room)
    : lines.map((line, row) => ({ row, start: left, end: Math.max(left, line.length), last: true }));
  const here = rowOfCursor(rows, buffer);
  // the cursor stays in the middle of a text longer than the window, except near its ends
  const top = Math.max(0, Math.min(here - Math.floor(height / 2), rows.length - height));

  return (
    <Box flexDirection="column">
      {rows.slice(top, top + height).map(({ row, start, end, last }, i) => {
        const wrong = mistake?.row === row;
        const current = row === buffer.row;
        const first = !wrapped || start === 0;
        // a blank after the end, for the cursor to be on
        const pieces = [...coloredText(visibleLine(lines[row]!), format), { text: ' ' }];
        return (
          <Text key={top + i} wrap="truncate">
            <Text color={wrong ? theme.danger : undefined} dimColor={!wrong && !current} bold={wrong || current}>
              {`${(first ? String(row + 1) : '').padStart(numbers)}  `}
            </Text>
            <Line
              pieces={cut(pieces, start, Math.min(room, end - start + (last ? 1 : 0)))}
              cursor={top + i === here ? Math.min(col - start, room - 1) : -1}
            />
          </Text>
        );
      })}
      {suggestions.length > 0 && (
        <Suggestions all={suggestions} choice={choice} from={here - top} col={numbers + 2 + col - left} width={width} height={height} />
      )}
    </Box>
  );
}
