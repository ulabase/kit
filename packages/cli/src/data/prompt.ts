import { createInterface } from 'node:readline/promises';

/** Asks for a yes on the terminal. The question goes to standard error, as all that is not a result. */
export async function confirm(question: string): Promise<boolean> {
  const input = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(es)?$/i.test((await input.question(`${question} (yes/no) `)).trim());
  } finally {
    input.close();
  }
}
