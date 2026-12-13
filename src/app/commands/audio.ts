/**
 * Audio commands: import a sound, manage its lane and place or drop a clip at the playhead.
 *
 * Import decodes the picked file into the session's buffer table and opens the placement dialog;
 * the dialog's confirmation creates the lane and the clip as one document revision, so an import
 * undoes with the lane's clip list intact. Lane commands are session layout and clip commands are
 * document edits, which is why only the latter enter the undo history.
 *
 * The module registers on import, matching the other command modules: a menu, the palette and the
 * roll's context menu all name the same ids, and wiring lives in one place.
 */

import { pickFile } from '@/engine/io/files';
import { t } from '../i18n';
import {
	addAudioClipAt,
	addAudioLane,
	audioBuffers,
	audioClipAtPlayhead,
	audioLanes,
	deleteAudioClipById,
	importAudioBytes,
	removeAudioLane,
	selectedAudioClip,
	selectedAudioLane,
	setAudioLaneMuted,
} from '../store/audio';
import { position } from '../store/transport';
import { openDialog, toast } from '../store/ui';
import { defineCommands } from './index';

/** Picker filter: the formats every browser that runs the editor can decode. */
const AUDIO_ACCEPT = 'audio/*,.wav,.mp3,.ogg,.m4a,.aac,.flac,.opus,.weba';

/** What `openDialog('audio-import', request)` carries into the placement dialog. */
export interface AudioImportRequest {
	/** Buffer id the decoded file was registered under. */
	bufferId: string;
	/** Original file name, shown in the dialog and used as the lane name's stem. */
	fileName: string;
	/** Length in seconds, so the dialog can show it without re-reading the buffer. */
	duration: number;
}

/** Decodes one picked file, then lets the placement dialog choose the lane, gain and mute. */
async function importAudio(): Promise<void> {
	const picked = await pickFile(AUDIO_ACCEPT);
	if (!picked) return;
	try {
		const bufferId = await importAudioBytes(picked.name, picked.bytes);
		const entry = audioBuffers.value[bufferId];
		const request: AudioImportRequest = {
			bufferId,
			fileName: picked.name,
			duration: entry?.duration ?? 0,
		};
		openDialog('audio-import', request);
	} catch (error) {
		console.error(error);
		toast(t('音频导入失败'), 'error');
	}
}

/** Adds an empty audio lane and leaves it picked. */
function addLane(): void {
	if (addAudioLane() < 0) toast(t('音频轨道数量已达上限'));
}

/** Places the last imported sound at the playhead on the picked lane. */
function addClipAtPlayhead(): void {
	if (!addAudioClipAt(position.value)) toast(t('请先导入音频文件'));
}

/** Toggles the picked lane's mute; the clip list and the history do not change. */
function muteLane(): void {
	if (!audioLanes.value[selectedAudioLane.value]) {
		toast(t('请先添加音频轨道'));
		return;
	}
	setAudioLaneMuted(selectedAudioLane.value);
}

/** Drops the picked lane and every clip on it as one revision. */
function deleteLane(): void {
	if (!removeAudioLane(selectedAudioLane.value)) toast(t('请先添加音频轨道'));
}

/** Drops the picked clip, or the one under the playhead when nothing is picked. */
function deleteClip(): void {
	const id = selectedAudioClip.value ?? audioClipAtPlayhead.value?.id ?? null;
	if (id === null) {
		toast(t('请先选中一个音频块'));
		return;
	}
	deleteAudioClipById(id);
}

function hasLane(): boolean {
	return audioLanes.value.length > 0;
}

function hasBuffer(): boolean {
	return Object.keys(audioBuffers.value).length > 0;
}

function hasClip(): boolean {
	return selectedAudioClip.value !== null || audioClipAtPlayhead.value !== null;
}

/** The command ids and labels the menus, the palette and the keymap may name. */
export function registerAudioCommands(): void {
	defineCommands([
		{ id: 'audio.import', labelKey: '导入音频', run: importAudio },
		{ id: 'audio.addLane', labelKey: '添加音频轨道', run: addLane },
		{
			id: 'audio.addClip',
			labelKey: '在播放头位置新建音频块',
			run: addClipAtPlayhead,
			enabled: hasBuffer,
		},
		{ id: 'audio.muteLane', labelKey: '静音', run: muteLane, enabled: hasLane },
		{ id: 'audio.deleteLane', labelKey: '删除音频轨道', run: deleteLane, enabled: hasLane },
		{ id: 'audio.deleteClip', labelKey: '删除音频块', run: deleteClip, enabled: hasClip },
	]);
}

