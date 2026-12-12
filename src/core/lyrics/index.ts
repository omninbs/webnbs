/**
 * Timed lyrics: the line list, its operations and the plain-text form it travels in.
 *
 * The domain module of the lyrics feature, so the editor and the project file share one definition
 * of a lyric and one text format instead of each keeping its own.
 *
 * Nothing here reaches a store, a DOM or a file: every entry point takes values and returns values.
 */

export * from './lines';
export * from './text';
