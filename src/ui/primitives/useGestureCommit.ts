/**
 * Turns a stream of control changes into one commit per pointer gesture.
 *
 * Dragging a slider or a number field emits a value per pointer move; committing each of them would
 * bury the undo history, so a panel stages the changes of one drag and writes the last one once the
 * pointer lifts. Controls that emit without a drag — a key press, a click on a step button — commit
 * immediately and are unaffected.
 *
 * The gesture opens on the press itself, before the control that receives it, so the first value a
 * drag produces is staged like the rest. It ends on pointer up, pointer cancel or window blur,
 * because a drag can end outside the panel and outside the window.
 */

import { useEffect, useRef, useState } from 'preact/hooks';

/** One field's uncommitted value and the write it becomes when the gesture ends. */
interface StagedChange {
	key: string;
	value: number;
	write: (value: number) => void;
}

export interface GestureCommit {
	/** The value a control shows: the one a drag is producing, or the stored one. */
	live(key: string, value: number): number;
	/** Routes a change through the gesture: staged while dragging, committed on its own otherwise. */
	change(key: string, value: number, write: (value: number) => void): void;
}

export function useGestureCommit(): GestureCommit {
	const [staged, setStaged] = useState<StagedChange | null>(null);
	const pending = useRef<StagedChange | null>(null);
	const dragging = useRef(false);

	useEffect(() => {
		const press = (): void => {
			dragging.current = true;
		};
		const settle = (): void => {
			dragging.current = false;
			const last = pending.current;
			pending.current = null;
			setStaged(null);
			if (last) last.write(last.value);
		};
		window.addEventListener('pointerdown', press, true);
		window.addEventListener('pointerup', settle);
		window.addEventListener('pointercancel', settle);
		window.addEventListener('blur', settle);
		return () => {
			window.removeEventListener('pointerdown', press, true);
			window.removeEventListener('pointerup', settle);
			window.removeEventListener('pointercancel', settle);
			window.removeEventListener('blur', settle);
		};
	}, []);

	function live(key: string, value: number): number {
		return staged !== null && staged.key === key ? staged.value : value;
	}

	function change(key: string, value: number, write: (value: number) => void): void {
		if (!dragging.current) {
			write(value);
			return;
		}
		const next: StagedChange = { key, value, write };
		pending.current = next;
		setStaged(next);
	}

	return { live, change };
}
