/**
 * What the commands print. The result goes to standard output and everything else to standard
 * error, so `--json` and a pipe get the result alone.
 */

export function info(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Text that comes from the service, safe to print: a team's name is chosen by somebody else, and
 * control characters in it could move the cursor or rewrite the screen.
 */
export function plain(text: string): string {
  return text.replace(/\p{Cc}+/gu, ' ');
}

/** Rows in columns, under a header. */
export function printTable(header: string[], rows: string[][]): void {
  const lines = [header, ...rows.map(row => row.map(plain))];
  const widths = header.map((_, i) => Math.max(...lines.map(line => (line[i] ?? '').length)));
  for (const line of lines) {
    process.stdout.write(`${line.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ').trimEnd()}\n`);
  }
}
