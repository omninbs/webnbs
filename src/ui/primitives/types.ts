/**
 * The shared vocabulary of the primitive library.
 *
 * Every control has two heights — regular `md` and compact `sm` — and accepts an optional bag of
 * data/aria attributes so surfaces never need a one-off prop to keep a test hook or describe a
 * state. Component-specific options stay on the component; only the common contract lives here.
 */

export type ControlSize = 'sm' | 'md';

/** Data and aria hooks passed through to the native element without widening component APIs. */
export type HtmlAttrs = Record<string, string | number | boolean | undefined>;
