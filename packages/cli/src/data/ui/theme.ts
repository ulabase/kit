/**
 * The look of the app: change it here. Text with no color of its own keeps the one of the terminal, so
 * the app reads well on a dark and on a light one.
 */
export const theme = {
  /** What is selected, focused or can be pressed. */
  accent: '#10b981',
  /** The text on the accent color. */
  onAccent: '#000000',
  danger: '#ef4444',
  /** The list of the suggestions, over the text. */
  popup: '#334155',
  onPopup: '#f1f5f9',
  border: 'gray',
  json: { key: 'cyan', string: 'green', number: 'yellow', other: 'magenta' },
} as const;

/** From this width on, a list shows the selected row in full beside it. */
export const WIDE = 100;
