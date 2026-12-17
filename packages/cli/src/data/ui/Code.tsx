/** What the screens, the editor and the fields of a form draw with. */
import { Box, Text } from 'ink';
import { fit } from '../table.js';
import type { Suggestion } from './assist.js';
import type { Piece } from './json.js';
import { theme } from './theme.js';

/** The pieces of a line, with the cursor on one of its characters when it is there. */
export function Line({ pieces, cursor = -1 }: { pieces: Piece[]; cursor?: number }) {
  let start = 0;
  return (
    <>
      {pieces.map(({ text, color, dim, bold, italic }, i) => {
        const on = cursor - start;
        start += text.length;
        const look = { color, dimColor: dim === true, bold: bold === true, italic: italic === true };
        if (on < 0 || on >= text.length) return <Text key={i} {...look}>{text}</Text>;
        return (
          <Text key={i} {...look}>
            {text.slice(0, on)}
            <Text inverse>{text[on]}</Text>
            {text.slice(on + 1)}
          </Text>
        );
      })}
    </>
  );
}

const SHOWN = 8;

/** The suggestions, under what is being written, or over it when there is no room under. */
export function Suggestions({ all, choice, from, to = from, col, width, height }: {
  all: Suggestion[];
  choice: number;
  /** The lines of what is being written, the first and the last: the list does not cover them. */
  from: number;
  to?: number;
  col: number;
  width: number;
  height: number;
}) {
  const under = height - to - 1;
  const room = Math.max(under, from);
  const count = Math.min(all.length, SHOWN, Math.max(1, room));
  const picked = Math.min(choice, all.length - 1);
  const first = Math.max(0, Math.min(picked - count + 1, all.length - count));
  const names = Math.max(...all.map(s => s.name.length));
  const wide = Math.min(width, names + Math.max(...all.map(s => s.about.length)) + 4);
  const top = count <= under ? to + 1 : from - count;
  return (
    <Box position="absolute" flexDirection="column" top={top} left={Math.max(0, Math.min(col, width - wide))}>
      {all.slice(first, first + count).map((s, i) => {
        const on = first + i === picked;
        const line = fit(` ${s.name.padEnd(names)}  ${s.about}`, wide);
        return (
          <Text key={s.name} backgroundColor={on ? theme.accent : theme.popup} color={on ? theme.onAccent : theme.onPopup} bold={on}>
            {line}
          </Text>
        );
      })}
    </Box>
  );
}
