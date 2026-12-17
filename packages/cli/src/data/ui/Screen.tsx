/**
 * The frame of every screen: where you are, the panels, the message and what the keys do. A letter
 * acts at once, with no Enter.
 *
 * On every screen Ctrl+X leaves the app, and Esc or Backspace goes back. Where there is something to
 * type the letters belong to the text, and only Esc goes back.
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Box, Text, useAnimation, useApp, useInput, useWindowSize } from 'ink';
import { COMMAND } from '../app.js';
import { plain } from '../output.js';
import { fit } from '../table.js';
import { Line } from './Code.js';
import type { Piece } from './json.js';
import { theme } from './theme.js';
import { wrapWords } from './wrap.js';

/** What the line above the keys says: something done, unless it is an error or only a note. */
export interface Message {
  text: string;
  error?: boolean;
  note?: boolean;
}

/** What a key does on a screen. */
export interface Action {
  /** A letter, `Enter`, or `^s` for Ctrl+S, which works also where there is something to type. */
  key: string;
  label: string;
  run: () => void;
  /** The first to leave the line of the keys when the window is narrow. It works all the same. */
  minor?: boolean;
}

/** Asks before doing something: `y` does it, any other key does not. */
export interface Question {
  title: string;
  text: string;
  /** What `y` does, in a word. */
  yesLabel: string;
  yes: () => void;
  no: () => void;
}

/** The lines the frame takes: where you are, the message, the keys. */
const FRAME_LINES = 3;

/** The room for the panels. The last column stays free, some terminals wrap on it. */
export function useArea(): { width: number; height: number } {
  const { columns, rows } = useWindowSize();
  return { width: columns - 1, height: Math.max(4, rows - FRAME_LINES) };
}

interface ScreenProps {
  /** Where you are, from the service down. */
  path: string[];
  actions?: Action[];
  /** Goes back. The first screen has none. */
  onBack?: () => void;
  /** Something open over the screen, that Esc closes before it goes back. */
  onDismiss?: () => void;
  /** There are fields on the screen, and what is typed goes there. */
  typing?: boolean;
  /** There is a text that leaving the screen would lose: asks first. */
  unsaved?: boolean;
  question?: Question | null;
  message?: Message | null;
  busy?: boolean;
  children: ReactNode;
}

export function Screen(props: ScreenProps) {
  const { path, actions = [], onBack, onDismiss, typing = false, unsaved = false, message, busy = false, children } = props;
  const { exit } = useApp();
  const { width, height } = useArea();
  // a key that does nothing here: said once, until the next one
  const [unknown, setUnknown] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);

  /** Leaves at once, or asks first when something would be lost. */
  const leave = (by: () => void) => (unsaved ? setLeaving(() => by) : by());
  const question: Question | null = leaving
    ? {
        title: 'Leave without saving?',
        text: 'What you wrote will be lost.',
        yesLabel: 'leave',
        yes: () => {
          setLeaving(null);
          leaving();
        },
        no: () => setLeaving(null),
      }
    : (props.question ?? null);

  useInput((input, key) => {
    setUnknown(null);
    if (question) {
      if (input.toLowerCase() === 'y' && !key.ctrl) question.yes();
      else question.no();
      return;
    }
    if (key.ctrl && input === 'x') {
      leave(exit);
      return;
    }
    if (key.escape && onDismiss) {
      onDismiss();
      return;
    }
    if (key.escape || (key.backspace && !typing)) {
      if (onBack) leave(onBack);
      return;
    }
    if (key.ctrl && !busy) {
      actions.find(a => a.key === `^${input}`)?.run();
      return;
    }
    if (typing || busy || key.ctrl || key.meta) return;

    const pressed = key.return ? 'Enter' : input.toLowerCase();
    const action = actions.find(a => a.key === pressed);
    if (action) action.run();
    else if (/^[a-z0-9]$/.test(pressed)) setUnknown(pressed);
  });

  const long = message?.error ? detailsOf(message.text, width - 4, Math.max(2, Math.floor(height / 2))) : [];

  return (
    <Box flexDirection="column" width={width}>
      <Box paddingX={1} justifyContent="space-between">
        <Text wrap="truncate">
          <Text color={theme.accent} bold>{`◆ ${COMMAND}`}</Text>
          {path.map((name, i) => (
            <Text key={i} bold={i === path.length - 1} dimColor={i < path.length - 1}>{`  ›  ${plain(name)}`}</Text>
          ))}
        </Text>
        {busy && <Spinner />}
      </Box>
      <Box width={width} height={height} overflow="hidden">
        {question ? <Dialog question={question} /> : children}
        {!question && long.length > 0 && <Details lines={long} width={width} top={height - long.length} />}
      </Box>
      <Box paddingX={1}>
        <Status message={unknown ? { text: `${unknown} does nothing here`, note: true } : long.length > 0 ? null : (message ?? null)} />
      </Box>
      <Box paddingX={1}>
        <Keys hints={question ? [] : hintsOf(actions, onBack !== undefined)} width={width - 2} />
      </Box>
    </Box>
  );
}

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

function Spinner() {
  const { frame } = useAnimation({ interval: 80 });
  return <Text color={theme.accent}>{`${FRAMES[frame % FRAMES.length]} `}</Text>;
}

/** The lines of a failure that does not fit in the message line: none when it does. */
export function detailsOf(text: string, width: number, most: number): string[] {
  const lines = text.split('\n').flatMap(line =>
    wrapWords([{ text: plain(line) }], width, line.startsWith('• ') ? 2 : 0).map(pieces => pieces.map(p => p.text).join(''))
  );
  if (lines.length <= 1) return [];
  return lines.length <= most ? lines : [...lines.slice(0, most - 1), `… ${lines.length - most + 1} more lines`];
}

/** A long failure, over the foot of the panels. After the panels, or they would cover it. */
function Details({ lines, width, top }: { lines: string[]; width: number; top: number }) {
  return (
    <Box position="absolute" marginTop={top} flexDirection="column">
      {lines.map((line, i) => (
        <Text key={i} color={theme.danger} backgroundColor={theme.popup}>{` ${i === 0 ? '✗' : ' '} ${line}`.padEnd(width)}</Text>
      ))}
    </Box>
  );
}

function Status({ message }: { message: Message | null }) {
  if (!message) return <Text> </Text>;
  if (message.note) return <Text dimColor wrap="truncate">{plain(message.text)}</Text>;
  const color = message.error ? theme.danger : theme.accent;
  return (
    <Text wrap="truncate">
      <Text color={color} bold>{message.error ? '✗ ' : '✓ '}</Text>
      <Text color={message.error ? color : undefined}>{plain(message.text)}</Text>
    </Text>
  );
}

interface Hint {
  key: string;
  label: string;
  minor?: boolean;
}

function hintsOf(actions: Action[], back: boolean): Hint[] {
  return [
    ...actions.map(({ key, label, minor }) => ({ key: key === 'Enter' ? '↵' : key, label, minor })),
    ...(back ? [{ key: 'esc', label: 'back' }] : []),
    { key: '^x', label: 'quit' },
  ];
}

const GAP = '   ';

/** The keys for a width: when they do not all fit, without the minor ones, then closer together. */
export function fitting(hints: Hint[], width: number): { shown: Hint[]; gap: string } {
  const fits = (all: Hint[], gap: string) =>
    all.reduce((sum, h) => sum + h.key.length + 1 + h.label.length, gap.length * (all.length - 1)) <= width;
  if (fits(hints, GAP)) return { shown: hints, gap: GAP };
  const shown = hints.filter(h => !h.minor);
  return { shown, gap: fits(shown, GAP) ? GAP : '  ' };
}

function Keys({ hints, width }: { hints: Hint[]; width: number }) {
  const { shown, gap } = fitting(hints, width);
  return (
    <Text wrap="truncate">
      {shown.map(({ key, label }, i) => (
        <Text key={key}>
          {i > 0 && gap}
          <Text color={theme.accent} bold>{key}</Text>
          <Text dimColor>{` ${label}`}</Text>
        </Text>
      ))}
      {hints.length === 0 && ' '}
    </Text>
  );
}

/** A question in the middle of the screen. */
function Dialog({ question }: { question: Question }) {
  return (
    <Box flexGrow={1} alignItems="center" justifyContent="center">
      <Box flexDirection="column" borderStyle="round" borderColor={theme.danger} paddingX={3} paddingY={1}>
        <Text bold>{question.title}</Text>
        <Text>{plain(question.text)}</Text>
        <Box marginTop={1}>
          <Text>
            <Text color={theme.danger} bold>y</Text>
            <Text>{` ${question.yesLabel}`}</Text>
            <Text dimColor>{`${GAP}any other key cancels`}</Text>
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

/** The top of a panel: its title, and on the right what there is to know of it. */
export function topLine(title: string, info: string, width: number): { title: string; line: string; info: string } {
  const room = Math.max(1, width - 6);
  const right = info.length + 8 < room ? info : '';
  const shown = title.length > room - right.length - 2 ? fit(title, Math.max(1, room - right.length - 2)) : title;
  const line = '─'.repeat(Math.max(0, width - shown.length - (right ? right.length + 2 : 0) - 6));
  return { title: shown, line, info: right };
}

/** A box with its title on the border. Two lines and four columns of it are the border. */
export function Panel({ title, info = '', infoColor, width, height, children }: {
  title: string;
  info?: string;
  infoColor?: string;
  width: number;
  height: number;
  children: ReactNode;
}) {
  const top = topLine(plain(title), info, width);
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Text color={theme.border} wrap="truncate">
        {'╭─ '}
        <Text color={theme.accent} bold>{top.title}</Text>
        {` ${top.line}`}
        {top.info && <Text color={infoColor}>{` ${top.info} `}</Text>}
        {'─╮'}
      </Text>
      <Box
        flexDirection="column"
        flexGrow={1}
        overflow="hidden"
        borderStyle="round"
        borderTop={false}
        borderColor={theme.border}
        paddingX={1}
      >
        {children}
      </Box>
    </Box>
  );
}

/** What a panel says when there is nothing in it. */
export function Empty({ children }: { children: ReactNode }) {
  return (
    <Box flexGrow={1} alignItems="center" justifyContent="center">
      <Text dimColor>{children}</Text>
    </Box>
  );
}

/** Lines of a document, from one of them on. */
export function Lines({ lines, height, top = 0 }: { lines: Piece[][]; height: number; top?: number }) {
  return (
    <Box flexDirection="column">
      {lines.slice(top, top + height).map((line, i) => (
        // a line with nothing in it takes its place all the same
        <Text key={i} wrap="truncate">{line.length === 0 ? ' ' : <Line pieces={line} />}</Text>
      ))}
    </Box>
  );
}
