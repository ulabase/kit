import { Box, Text, useInput } from 'ink';
import { plain } from '../output.js';
import { fit } from '../table.js';
import { theme } from './theme.js';

export interface Column<Row> {
  /** The title over the column. A list whose columns have none has no header. */
  title?: string;
  width: number;
  /** Lines up on the right, for numbers. */
  right?: boolean;
  value: (row: Row) => string;
}

interface ListProps<Row> {
  rows: Row[];
  rowId: (row: Row) => string;
  columns: Column<Row>[];
  /** The lines of the list, its header included. */
  height: number;
  /** The row the cursor is on. The screen keeps it, because its keys act on that row. */
  cursor: number;
  onCursor: (cursor: number) => void;
  /** Whether the keys move the cursor: not while the screen works or asks something. */
  active: boolean;
  /** For rows that come from the service a page at a time: whether there are others before and after. */
  pages?: { before: boolean; after: boolean; onPage: (by: 1 | -1) => void };
  /** The left and right arrows: shows the columns before, -1, or after, 1. */
  onSide?: (by: 1 | -1) => void;
}

/**
 * Rows with a cursor. The up and down arrows move by row, Page Up and Page Down by page, Home and End
 * to the first and the last. The keys of the screen act on the row under the cursor.
 */
export function List<Row>({ rows, rowId, columns, height, cursor, onCursor, active, pages, onSide }: ListProps<Row>) {
  const header = columns.some(c => c.title !== undefined);
  const shown = Math.max(1, height - (header ? 1 : 0));
  const last = Math.max(0, rows.length - 1);
  // the list may be shorter than it was
  const index = Math.min(cursor, last);
  const top = index - (index % shown);

  const move = (to: number) => {
    if (to < 0 && pages?.before) pages.onPage(-1);
    else if (to > last && pages?.after) pages.onPage(1);
    else onCursor(Math.max(0, Math.min(to, last)));
  };

  useInput(
    (_, key) => {
      if (key.upArrow) move(index - 1);
      else if (key.downArrow) move(index + 1);
      else if (key.pageUp) move(top - shown);
      else if (key.pageDown) move(top + shown);
      else if (key.home) onCursor(0);
      else if (key.end) onCursor(last);
      else if (key.leftArrow) onSide?.(-1);
      else if (key.rightArrow) onSide?.(1);
    },
    { isActive: active }
  );

  return (
    <Box flexDirection="column">
      {header && (
        <Text dimColor bold wrap="truncate">{`  ${columns.map(c => fit(c.title ?? '', c.width, c.right)).join('  ')}`}</Text>
      )}
      {rows.slice(top, top + shown).map((row, i) => {
        const line = columns.map(c => fit(plain(c.value(row)), c.width, c.right)).join('  ');
        return top + i === index ? (
          <Text key={rowId(row)} color={theme.onAccent} backgroundColor={theme.accent} bold wrap="truncate">{`❯ ${line}`}</Text>
        ) : (
          <Text key={rowId(row)} wrap="truncate">{`  ${line}`}</Text>
        );
      })}
    </Box>
  );
}

/** The columns a list adds to those of its table: the mark of the cursor. */
export const CURSOR_WIDTH = 2;
