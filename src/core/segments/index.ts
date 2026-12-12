/**
 * Public entry of the segment model: the scene vocabulary, its operations and the two analyses.
 *
 * Everything here is pure and DOM-free, so a surface may paint a scene, a file may store one and a
 * probe may exercise one without a store or a canvas existing.
 *
 * The scene is what the 片段 view edits: lanes of clips that own their notes. `Segment` remains the
 * lighter window a project file stores and the roll paints, and needs no scene behind it.
 */

export * from './types';
export * from './segments';
export * from './split';
export * from './repeat';
