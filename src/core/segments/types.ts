/**
 * The segment vocabulary: the 片段 editor's working copy and the named windows over the timeline.
 *
 * A scene is what the 片段 view edits — lanes stacked top to bottom, each holding clips that own the
 * notes they show. A clip covers a tick window on its lane and keeps its notes at offsets from its
 * own start, so moving, trimming or copying a clip never touches the song.
 *
 * The window types at the end are the lighter shape a project file stores and the roll paints: a
 * name and a tick range, with no notes behind it.
 */

/** The 片段 editor's working copy: its lanes, its clips and the identity behind them. */
export interface SegmentScene {
	/** Lanes top to bottom; a clip's `lane` is an index into this list. */
	lanes: SegmentLane[];
	/** Every clip of every lane, in no particular order. */
	clips: SegmentClip[];
	/** Next clip id; an id a removed clip used is never handed out again in this scene. */
	nextId: number;
	/** The user has reshaped a clip, so the lone default clip stops following the song end. */
	edited: boolean;
}

/** One row of the timeline: a track that holds clips and names the song layers behind them. */
export interface SegmentLane {
	/** Identity inside its scene; a lane's position is its index in `SegmentScene.lanes`. */
	id: number;
	name: string;
	/** Every song layer the lane owns is silenced. */
	muted: boolean;
	/** Some of the lane's song layers are silenced, as read back from the song. */
	partialMute?: boolean;
	/** The lane is one of the lanes that sound. */
	solo: boolean;
	/** Some of the lane's song layers are in the solo set. */
	partialSolo?: boolean;
	/** `0`–`100`; compose writes it to every song layer the lane owns. */
	volume: number;
	/** The lane's song layers carry different volumes, so compose keeps each of them. */
	partialVolume?: boolean;
	/** Row height in pixels. */
	height: number;
	/** CSS colour of the row; the preset cycle fills it when a lane has none. */
	color?: string;
	/** Ids of the song layers the lane owns, so a reordered layer list keeps the ownership. */
	layerIds?: number[];
	/** Layers the lane's material uses, as `SegmentNote.layer` numbers; compose rewrites them. */
	layerKeys?: number[];
	/** A lane whose material lives on one layer, until it gains a second. */
	layerKey?: number;
	/** MIDI channel the lane's material came from, if it came from one. */
	channel?: number;
	/** Voice of a shared channel: `1` is the high voice, `0` the low one. */
	voice?: number;
	/** The lane carries percussion, so the repeat analysis reads it by drum cycles. */
	isDrum?: boolean;
	/** A lyric or audio row, which mirrors another lane and never holds clips. */
	special?: SegmentLaneSpecial;
}

/** The lane a special row mirrors; the row itself only draws what that lane holds. */
export interface SegmentLaneSpecial {
	kind: 'lyric' | 'audio';
	/** Id of the lyric or audio lane this row stands for. */
	laneId: number;
}

/** One clip: a window on a lane that owns a copy of the notes it shows. */
export interface SegmentClip {
	id: number;
	/** Index into `SegmentScene.lanes`. */
	lane: number;
	name: string;
	/** First tick of the window on the timeline, never negative. */
	start: number;
	/** Ticks the window covers, at least one; it is `[start, start + length)`. */
	length: number;
	/** The material the clip shows, at offsets from its own start. */
	notes: SegmentNote[];
}

/** One note a clip holds; its tick in the song is `clip.start + offset`. */
export interface SegmentNote {
	/** Ticks from the clip start; a note outside `[0, length)` is clipped out on compose. */
	offset: number;
	/** Layer inside the clip's material: a song layer when captured, a lane-relative one after compose. */
	layer: number;
	instrument: number;
	key: number;
	/** `0`–`100`. */
	velocity: number;
	/** `0`–`200`, `100` is centre. */
	pan: number;
	/** Detune in cents; `0` plays the sample untuned. */
	detune: number;
}

/** A copied clip, ready to paste on another lane at the tick it was taken from. */
export interface SegmentClipboard {
	name: string;
	/** Ticks the copied material covers. */
	length: number;
	/** Lane it was copied from, so a paste lands one row below it. */
	lane: number;
	/** Tick it was copied from; a paste keeps it. */
	start: number;
	notes: SegmentNote[];
}

/** One named window over the timeline. */
export interface Segment {
	id: number;
	name: string;
	/** First tick of the window, included. */
	startTick: number;
	/** Tick just past the window, excluded, and always greater than `startTick`. */
	endTick: number;
	/** CSS colour for the row and the roll band; an absent colour uses the palette tint. */
	color?: string;
}

/** A window in ticks, the one shape every range operation speaks. */
export interface SegmentRange {
	startTick: number;
	endTick: number;
}

/** What a caller supplies to make a window; the id and the clamping are the module's decision. */
export interface SegmentDraft extends SegmentRange {
	name?: string;
	color?: string;
}
