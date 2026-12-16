/**
 * The one place an icon name becomes a drawing.
 *
 * Every icon in the shell resolves here, so a surface names an icon and never carries markup of its
 * own; the table is total, so a name that has no drawing fails the type check instead of rendering
 * nothing.
 *
 * A glyph is drawn at one em by default, which lets the font size of its container decide the size
 * at the sizes the shared sheets expect, and it inherits the current colour so a control's
 * state needs no second rule.
 */

import {
	Archive,
	ArrowDown,
	ArrowLeft,
	ArrowLeftRight,
	ArrowRight,
	ArrowUp,
	ArrowUpDown,
	ArrowUpRight,
	ArrowUpRightFromSquare,
	AudioWaveform,
	Ban,
	Captions,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronUp,
	Circle,
	CircleHelp,
	ClipboardPaste,
	Clock,
	Copy,
	CopyX,
	Database,
	Drum,
	Eraser,
	Eye,
	FileAudio,
	FileCode,
	FileInput,
	FilePlus2,
	FileText,
	Filter,
	Folder,
	FolderOpen,
	Gauge,
	Guitar,
	History,
	Info,
	Keyboard,
	Layers,
	List,
	Magnet,
	Mic,
	Minimize2,
	Minus,
	MousePointer2,
	Move,
	Music,
	PackageOpen,
	PaintBucket,
	Paintbrush,
	Palette,
	Pause,
	Pen,
	Pencil,
	Piano,
	Play,
	Plus,
	Repeat,
	RotateCcw,
	RotateCw,
	Save,
	Scaling,
	Scissors,
	Search,
	Settings,
	SkipBack,
	SkipForward,
	Sliders,
	SlidersVertical,
	Sparkles,
	Square,
	SquareDashed,
	SquarePen,
	Table2,
	TextCursor,
	Trash,
	Trash2,
	TriangleAlert,
	VectorSquare,
	Volume1,
	Volume2,
	VolumeX,
	X,
} from 'lucide-preact';
import type { LucideIcon } from 'lucide-preact';
import type { IconName } from '@/app/icons';

const GLYPHS: Record<IconName, LucideIcon> = {
	Archive,
	ArrowDown,
	ArrowLeft,
	ArrowLeftRight,
	ArrowRight,
	ArrowUp,
	ArrowUpDown,
	ArrowUpRight,
	ArrowUpRightFromSquare,
	AudioWaveform,
	Ban,
	Captions,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronUp,
	Circle,
	CircleHelp,
	ClipboardPaste,
	Clock,
	Copy,
	CopyX,
	Database,
	Drum,
	Eraser,
	Eye,
	FileAudio,
	FileCode,
	FileInput,
	FilePlus2,
	FileText,
	Filter,
	Folder,
	FolderOpen,
	Gauge,
	Guitar,
	History,
	Info,
	Keyboard,
	Layers,
	List,
	Magnet,
	Mic,
	Minimize2,
	Minus,
	MousePointer2,
	Move,
	Music,
	PackageOpen,
	PaintBucket,
	Paintbrush,
	Palette,
	Pause,
	Pen,
	Pencil,
	Piano,
	Play,
	Plus,
	Repeat,
	RotateCcw,
	RotateCw,
	Save,
	Scaling,
	Scissors,
	Search,
	Settings,
	SkipBack,
	SkipForward,
	Sliders,
	SlidersVertical,
	Sparkles,
	Square,
	SquareDashed,
	SquarePen,
	Table2,
	TextCursor,
	Trash,
	Trash2,
	TriangleAlert,
	VectorSquare,
	Volume1,
	Volume2,
	VolumeX,
	X,
};

export interface IconProps {
	name: IconName;
	/** Drawn size; one point one ems of the surrounding text by default. */
	size?: number | string;
	/** Fill the drawing instead of stroking it, for transport and other solid marks. */
	solid?: boolean;
	/** Extra class on the drawing, e.g. a surface's own sizing hook. */
	class?: string;
	/** Any remaining declaration the surface needs, e.g. an optical nudge. */
	style?: string;
}

/**
 * Draws the glyph a name stands for; decorative by default, since the label carries the meaning.
 *
 * Size and colour come from the surface: the drawing is sized in ems of the text it sits beside and
 * stroked with the current colour, so a control that colours its icon needs no rule of its own.
 */
export function Icon({ name, size = '1.08em', solid, class: extra, style }: IconProps) {
	const Glyph = GLYPHS[name];
	const length = typeof size === 'number' ? `${size}px` : size;
	return (
		<Glyph
			size={length}
			class={['p-icon', solid ? 'p-icon-solid' : '', extra ?? ''].filter(Boolean).join(' ')}
			style={style}
			aria-hidden="true"
		/>
	);
}
