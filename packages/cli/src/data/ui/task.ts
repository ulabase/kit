import { useEffect, useRef, useState } from 'react';
import { explain, isApiError } from '../api.js';
import type { Message } from './Screen.js';

export function messageOf(err: unknown): Message {
  return { error: true, text: isApiError(err) ? explain(err) : err instanceof Error ? err.message : String(err) };
}

/**
 * Work on the service for a screen: `busy` while it runs, and the failure on the message line. One
 * at a time. After the screen is gone, its work changes nothing.
 */
export function useTask(first: Message | null = null) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(first);
  const running = useRef(false);
  const shown = useRef(false);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function run(work: () => Promise<Message | null | void>): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    let result: Message | null;
    try {
      result = (await work()) ?? null;
    } catch (err) {
      result = messageOf(err);
    }
    running.current = false;
    if (!shown.current) return;
    setMessage(result);
    setBusy(false);
  }

  return { busy, message, setMessage, run };
}
