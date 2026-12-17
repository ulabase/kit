/** The command, as the help and the messages write it. */
export const COMMAND = 'ulabase data';

/** A failure to tell the user about in one sentence, with the exit code to leave with. */
export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}
