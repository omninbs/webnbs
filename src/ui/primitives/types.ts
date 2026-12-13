/**
 * The sizing vocabulary shared by every primitive control.
 *
 * A control is either full height or compact; naming that choice once keeps a dense toolbar and a
 * roomy dialog on the same two sizes instead of each surface inventing its own variant.
 *
 * The size maps to the control-height token, never to a number chosen by a caller.
 */

export type ControlSize = 'sm' | 'default';
