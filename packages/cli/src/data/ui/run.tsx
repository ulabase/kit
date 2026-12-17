import { render } from 'ink';
import type { Access } from '../services.js';
import { App } from './App.js';

/** Opens the screens, on a service when one is named, and returns when the user leaves. */
export async function openScreens(tokens: Access[], srvId: string | undefined): Promise<void> {
  // the alternate screen gives back the terminal as it was, like an editor does
  await render(<App tokens={tokens} srvId={srvId} />, { alternateScreen: true }).waitUntilExit();
}
