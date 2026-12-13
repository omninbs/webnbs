# 01 — MiauNoteBlock 数据/文档层事实清单

范围：`src/static/js/nbs_client.js` + `modules/00-core,02-history,03-segment-model,04-segment-split,05-segments,06-notes-index,23-json-io,26-piano-keyboard(加载入口),32-storage,34-autosave,33-export,37-mgsong-export,22-segment-ui,15-tracks,07-tabs`。
所有结论均来自代码；`file:line` 为关键依据。

## 1. 内存歌曲模型

### 1.1 全局（歌曲级）
| 字段 | 位置 | 类型/范围 | 默认 | 说明 |
|---|---|---|---|---|
| `state.song` | 00-core.js:37 | object \| null | null | NBS 语义的歌曲容器 |
| `song.name` / `song_name` | nbs_client.js:1077-1078 | string | `''` | 读取时两者写同一值 |
| `song.author` / `original_author` | nbs_client.js:1079-1080 | string | `''` | |
| `song.description` | nbs_client.js:1081 | string | `''` | 加载时剥离 `[NoteBlockWeb:solo=v1:...]` 标记（nbs_client.js:1086-1090） |
| `song.solo_layers` | nbs_client.js:1082 | int[] | `[]` | 无 NBS 字段，靠 description 内嵌标记往返 |
| `song.tempo` / `state.tempo` | 00-core.js:13；nbs_client.js:1083 | float（T/s），UI 限 5–655（26-piano-keyboard.js:376-378） | 20 | NBS 存 `tempo*100`（ushort，写入钳到 655） |
| `song.time_signature` | nbs_client.js:1085 | byte | 4 | 仅存储 |
| `song.length` | nbs_client.js:1071 | int | `maxTick+1` | 读入时重算，不信任文件字段 |
| `song.loop` / `max_loop_count` / `loop_start` | nbs_client.js:1094-1096 | int | 0 | v≥4 |
| `song.auto_save` / `auto_save_minutes` | nbs_client.js:1084 | bool / byte | false/0 | 仅往返 |
| `song.notes` | 07-tabs.js:91 | Note[] | `state.notes` 同引用 | 必须与 `state.notes` 恒等（32-storage.js:537） |
| `song.layers` | 见 1.2 | Layer[] | 8 条（07-tabs.js:42-49） | |
| `song.layer_channel_map` / `layer_voice_map` / `channel_names` / `_midi_meta` | nbs_client.js:3349-3383 | object | `{}` / null | 仅 MIDI 导入产生；片段归位依赖 |
| `song.customInstruments` | nbs_client.js:1041-1057 | `[{instrument,name,file,sound,pitch,pressKey}]` | `[]` | v6，`instrument = 20+i` |
| `song.lyrics` / `lyricLanes` | 00-core.js:44-47；23-json-io.js:292-293 | 数组 | `[]` | 非 NBS 字段，仅工程元数据 |
| `song.audioLanes` / `audioClips` | 00-core.js:59-66 | 数组 | `[]` | 同上；音频缓冲只在内存 |

`state.maxTick`、`state.noteIndex`（`Map<tick, Note[]>`）是派生值，由 `buildNoteIndex` 重建（06-notes-index.js:16-31）。

### 1.2 层（`state.song.layers[i]` / `state.tracks[i]`）
| 层字段 | 依据 | 范围/默认 |
|---|---|---|
| `name` | nbs_client.js:1020-1030 | string，默认 `Layer N` |
| `volume` | nbs_client.js:1024 | 0–100，默认 100 |
| `stereo` | nbs_client.js:1026-1028 | NBS raw 0–200（100=中心），默认 100 |
| `lock` | nbs_client.js:1021-1023 | 0/1（读取时归一为 0/1）；`lock===1` ⇒ 轨道静音 |
| `uid` | 03-segment-model.js:30-55 | 内部字符串，仅内存，用于片段轨道绑定层 |

`state.tracks` 是“播放/UI 视图”缓存，字段 `{name, layer, muted, solo, volume, instrument, noteCount}`（15-tracks.js:76-86），由 `rebuildTracks` 从音符 + `song.layers.lock` 重建。

### 1.3 音符（`Note`）
| 字段 | 依据 | 范围 / 默认 / 备注 |
|---|---|---|
| `tick` | nbs_client.js:997 | 整数 ≥0（写入前 `Math.floor`，负值丢弃：nbs_client.js:1192） |
| `layer` | nbs_client.js:998 | 整数 ≥0，索引 `song.layers`；`(tick,layer)` 必须唯一（写入侧自动改号：nbs_client.js:1194-1200） |
| `instrument` | nbs_client.js:999 | 0–19 vanilla（V6 才允许 16–19），≥20 为自定义音色槽位；写入钳制依版本（nbs_client.js:1263-1266） |
| `key` | nbs_client.js:994 | 0–87（`_clamp(key,0,87)`）；key39 = MIDI C4 |
| `velocity` | nbs_client.js:995 | 0–100（解析钳制；无原型 0 力度音符语义） |
| `pan` | nbs_client.js:996-1001 | 前端 0–100（50=中心）= NBS raw/2；写回 `pan*2`（nbs_client.js:1270） |
| `pitch` | nbs_client.js:1000 | signed short，仅 v≥4 |
| `id` | nbs_client.js:1002 | 解析时 `'note_<tick>_<layer>'`；片段缝合时 `'sg<segId>_<i>_<seq>'`（05-segments.js:381）——纯内部定位用 |

无 per-note 时长字段：延音 = 同轨连续同音高重复音符（04-segment-split.js：`trimSustainNotes`）。层/音符之外的一切（tempo、time_signature、loop）都是全局。

## 2. `NBSClient` 公开 API（nbs_client.js:3391-3505）

| 分组 | 成员 | 签名 | 作用 |
|---|---|---|---|
| 文件 | `loadNBS` | `(File) => Promise<{success,song}>` | FileReader→`_parseNBS`（仅 .nbs 原始字节，无解压） |
| 文件 | `saveNBS` | `(songData) => Promise<Blob>` | `_writeNBS`→Blob（application/octet-stream，无压缩） |
| MIDI | `getMidiInfo` | `(File) => Promise<{success,info}>` | `_parseMidiInfo`：通道/轨道/打击乐/tempo 概览 |
| MIDI | `importMidi` | `(File, settings) => Promise<{success,song,suggested_tempo}>` | `_convertMidiToNBS`，返回带 `layer_channel_map`/`layer_voice_map`/`_midi_meta` 的 song |
| 底层 | `_parseNBS` / `_writeNBS` | `(ArrayBuffer)` / `(songData)` | 唯一真实读写实现（被 api_client、33-export、41-embed 直接调用） |
| 底层 | `_parseMidi` / `_parseMidiInfo` / `_parseMidiWithToneJS` / `_convertMidiToNBS` | — | MIDI 解析（ToneJS 优先，失败回退自研解析器） |
| 常量 | `GM_PROGRAM_TABLE`(128), `GM_FITTING_SLOTS`, `GM_SUSTAIN_PROGRAMS`, `GM_POSSIBLE_SUSTAIN_PROGRAMS`, `GM_LEGACY_SUSTAIN_PROGRAMS`, `GM_LONG_TAIL_PROGRAMS`, `GM_SUSTAIN_PROGRAM_FOR_INSTRUMENT`, `GM_FITTING_WEIGHTS_MODERATE/MANY`, `GM_FITTING_COMBOS`, `SF2_DEFAULT_PROFILE`, `DRUM_NOTE_TABLE`, `INSTRUMENT_NAMES` | — | 音色拟合/打击乐映射用的静态表 |
| SF2 | `preloadSf2Profiles`, `getSf2Profile`, `sf2EnvAt`, `sf2EnvAtMs`, `sf2SustainGainAt`, `getSustainProfileForInstrument` | — | 包络曲线查询（`static/data/gm_sf2_profile.json`） |
| 全局函数 | `window.dedupeReorderNotes(notes, removed) -> int` | 3520 | 去重后层位重排填洞 |
| 全局函数 | `window.compressSongCore(notes, quality, opts) -> {kept,removed,moved,audit}` | 3602 | 有损压缩（heuristic / perceptual 两模型） |
| 全局函数 | `window.compressSongEstimate(notes, quality, opts)` | 4313 | 同上，干跑预估 |
| 全局常量 | `window.NBS_EXPORT_VERSION`（默认 5，含 ≥16 号乐器强制 6）、`window.NBS_VERSION=5` | 18-23 | 导出格式开关 |

顶层“客户端 API”包装层 `src/static/js/api_client.js:31-160` 只是 `_parseNBS`/`_writeNBS`/`_convertMidiToNBS` 的 Promise + 进度回调外壳；后端 `/api/song/*` 已不再参与（server 只保留静态托管与 gzip 中间件，server/app.py:16）。

## 3. 撤销/重做（02-history.js）

- 粒度：**整文档快照**，`pushUndo()` 在每个用户操作前手动调用（全仓 91 处调用点，覆盖音符、轨道、片段、歌词、音频、批量处理、导入）。
- 快照内容（02-history.js:44-64）：`notes`（逐字段克隆 id/tick/layer/instrument/key/velocity/pan/pitch）、`tracks`、`song.layers`、`tempo`、`maxTick`、`lyricLanes`、`lyrics`、`audioLanes`、`audioClips`、`segments`、`segmentLanes`、`layerChannelMap`、`layerVoiceMap`。音频 `AudioBuffer` 不入快照。
- **不**入快照：歌曲元数据（name/author/description/time_signature/loop）、`song.customInstruments`、`state.currentInstrument`、视口/缩放、`segmentClipboard`、`tabs`。
- 步数：`state.maxUndo = 50`（00-core.js:29），超出 shift 最旧（02-history.js:113-115）；`redoStack` 在任何 `pushUndo` 时清空。
- 恢复：整体替换对象引用后重建索引/轨道/歌词/音频/片段（`restoreSnapshot` 02-history.js:67-99），随后 `markDirty()`。深度克隆走 `structuredClone`，失败退 JSON（02-history.js:33-41）。
- 打开文件/加载工程会清空两个栈（34-autosave.js:249；26-piano-keyboard.js:388）。

## 4. 持久化

| 位置 | 键 | 负载 |
|---|---|---|
| localStorage | `noteblockweb_data`（33-export.js:1146） | 自动保存快照：`{notes, tempo, currentInstrument, zoom, scrollX, scrollY, trackInfo, follow*, selectedPianoKey, song{meta,layers,solo_layers,lyrics,lyricLanes,audioLanes,audioClips,layer_channel_map,layer_voice_map,channel_names,_midi_meta}, lyrics, lyricLanes, audioLanes, audioClips, segments, segmentLanes, segmentsEdited, currentFileId, savedAt}`（34-autosave.js:104-141）；15 s 定时 + 播放前写（32-storage.js:248-266） |
| localStorage | `nbs_history` | `[{id,name,date,ts,size(音符数),tempo}]`，上限 12 条（32-storage.js:184-197） |
| localStorage | `nbs_file_<id>` | 旧版整份工程 JSON，仅作回退（32-storage.js:585-596） |
| localStorage | `webnbs_projects_migrated_v1` | 迁移标记（32-storage.js:284） |
| IndexedDB | db `webnbs_projects` / store `files`（version 1） | key = 工程 id，value = 与 `noteblockweb_data` 同形状的工程对象（+可选 `audioAssets` 内联 WAV）（32-storage.js:282-350, 124-172） |
| IndexedDB | 同库 `files` | key = `audio_asset__<bufferId>`，value = `{name,duration,bytes}`（22-audio.js:887-898） |
| IndexedDB | db `webnbs_custom_instruments` / store `audio` | key `instrument_<id>`，value Blob；元数据列表在 localStorage `webnbs_custom_list`（custom_instruments.js:14-17） |
| IndexedDB | db `webnbs_soundfont` | SoundFont 缓存（soundfont_loader.js:11） |
| 偏好 | `noteblock.*` / `segment_*` / `render_fps_limit` / `webnbs_language` 等 | 视图与设置，非文档数据 |

配额策略：`safeSetItem` 超限时按“最旧历史 → 自动保存快照”顺序清理（32-storage.js:84-122）；`cleanupOrphanedFiles` 清理无历史记录的 IndexedDB 键，但豁免 `audio_asset__*`（32-storage.js:41-80）。

## 5. 片段（segment）模型

- `state.segmentLanes[]`：`{id, name?, muted, solo, volume(默认100), height(默认52), color(#rrggbb), channel?, voice?, isDrum?, layerKey?, layerKeys?[], layerUids?[], layerChannels?, partialMute?, partialVolume?, special?{kind:'lyric'|'audio', laneId}}`（03-segment-model.js:160-170, 1358-1440）。
- `state.segments[]`：`{id, lane, start, end, name, notes:[{rel, layer, instrument, key, velocity, pan, pitch}]}`；`rel` = 相对 `start` 的 tick，`end` 独占；`notes[].layer` 语义是“**片段内相对层号**”，只在缝合时映射成全局层（02-history.js:170-177 注释 vs 05-segments.js:340-370 实现）。
- 音符→片段映射（`segmentCaptureFromSong` 05-segments.js:146-283）：候选片段必须满足 `start ≤ tick < end`，再依次按 `layerKeys` 包含 → `layerKey` 相等 → `channel`(+`voice`) 相等命中；都不命中时先落通道兜底片段，再落声部兼容片段，仍不命中则记为 orphan；orphan 在“单片段且用户未裁剪”时扩张片段 `end`，否则按 32 tick 聚类新建片段。
- 反向缝合（`segmentCompose` 05-segments.js:284-502）：按 lane 顺序为每条 lane 收集其音符实际用到的相对层号，**重新连续编号**为全局层（`base += rels.length`），静音/独奏不写力度而写 `song.layers[].lock`，lane 音量写 `song.layers[].volume`，同步 `layer_channel_map`/`layer_voice_map`/`layerUids`/`solo_layers`。同 `(tick,layer)` 后写覆盖先写（注释 05-segments.js:292-294）。
- 分割/合并规则：`segmentSplit`/`segmentTrimLeft`/`segmentTrimRight`/`segmentCommitDrag`/`segmentMergeSelected`/`segmentMergeAll`（05-segments.js:784-1028）；区间切分 `splitSegmentByRanges` 丢弃区间之间的空白、音符 `rel` 重算、无音符的区间不生成片段（04-segment-split.js:106-146）。自动分割入口 `runSegSplit` → `segmentBuildNbsSplit`（有 channel 映射按通道、否则按 layer）+ 可选 `mergeIdenticalSegmentTracks`（签名 = 相对时间+key+velocity+pan+pitch+片段长度，instrument 可不同，03-segment-model.js:404-470）。
- `state._segmentsEdited` 关闭“单片段自动跟随全曲”（05-segments.js:44-56, 57-78）。

## 6. `.nbs` 读写路径与往返损耗

写入：`33-export.js:595 _performExport` → `buildExportSongData`(431-517) → `API.saveSong` → `NBSClient._writeNBS`（api_client.js:56-115）。读取：`26-piano-keyboard.js:228 handleFileOpen` → `API.loadSong` → `_parseNBS` → `resolveMissingCustomInstruments` → `applyLoadedSongData`（26-piano-keyboard.js:286-412）。
压缩：**无**。解析器直接从第 0 字节读 ushort 长度，无 gzip/inflate/魔数分支（nbs_client.js:905-913）；仓库内 `gzip` 仅出现在后端 HTTP `GZipMiddleware`（server/app.py:16）。

往返时被合成/丢失/钳制的内容：
| 项 | 行为 | 依据 |
|---|---|---|
| `song.length` | 读入时丢弃文件值，重算为 `maxTick+1`；导出重算 `maxTick+1` | nbs_client.js:1066-1071, 1111-1118 |
| 统计字段 `minutes_spent`/`left_clicks`/`right_clicks`/`blocks_added`/`blocks_removed` | 读取时丢弃，导出写 0 | nbs_client.js:943-949, 1157-1161 |
| `song_origin` | 丢弃 / 写空串 | nbs_client.js:951, 1162 |
| `solo_layers` | 无 NBS 字段；写进 `description` 的 `[NoteBlockWeb:solo=v1:...]`，读回解析并剥离 | nbs_client.js:1086-1096；33-export.js:462-465 |
| `pan` | 前端 0–100 ↔ NBS 0–200，`Math.round(panning/2)`，奇数 raw 不可逆 | nbs_client.js:996-1001, 1270 |
| `velocity` | 读入钳 0–100；导出钳 0–100 | nbs_client.js:995, 1268 |
| `key` | 读入/导出钳 0–87（超界信息丢失） | nbs_client.js:994, 1267 |
| `tempo` | `*100` 往返 + floor，钳 655 | nbs_client.js:1169-1171 |
| `(tick,layer)` 冲突 | 导出时自动给冲突音符重新分配 layer，并 `console.warn` 计数 | nbs_client.js:1187-1217 |
| 负 tick / 非数字 tick/layer | 直接丢弃 | nbs_client.js:1191-1192 |
| `>65535` 的 tick 间隔 | 用“65535 跳 + 空和弦”桥接 | nbs_client.js:1247-1256 |
| `layers` 不足 | 导出前按音符最大 layer 自动补空层 | nbs_client.js:1124-1142 |
| `instrument` | V5 钳 0–15，V6 钳 0–255；含 ≥16 号自动升级为 V6 | nbs_client.js:1113-1120, 1263-1266 |
| `customInstruments` | 只写 name/file/pitch/pressKey，音频资产不在 .nbs 内 | nbs_client.js:1295-1314 |
| 歌词 / 音频块 / 片段划分 / 声道 / 声部 | `.nbs` 完全没有；只在 `.mnb`(zip) 或本地工程里 | 33-export.js:637-735 |
| 音符 `id` | 每次解析重新生成，不保证跨会话稳定 | nbs_client.js:1002 |
| `stereo` | v<2 文件无此字段，读为 100 | nbs_client.js:1024-1028 |
| `auto_save`/`time_signature`/`loop*` | 原样读写（默认 4 / 0） | nbs_client.js:1171-1176 |
| 读取时缺失自定义音色 | 弹窗要求替换/静音/取消，音符 `instrument` 会被重映射 | 33-export.js:1003-1050, 960-968 |

## 7. JSON 工程格式（导出/导入的其它载体）

| 文件 | `type` | 形状 | 依据 |
|---|---|---|---|
| `metadata.json`（作品包 `.zip`/`.mnb`） | `noteblock-web-song-pack`, formatVersion 2 | `{type,formatVersion,song:'song.nbs',instruments:[{name,file,hash,pitch,color,slot}],nbsHash?,lyrics?,segments?,audio?}` | 33-export.js:706-716；读取 33-export.js:908-1000 |
| `segments.json` | `noteblock-web-segments`, formatVersion 2 | `{type,formatVersion,lanes:[{name,muted,solo,volume,height,color,channel,voice,isDrum,layerKey,layerKeys,layers}],segments:[{lane,start,end,name}],totalLength}` | 23-json-io.js:53-105；导入 107-200（严格按层归位，全空则退化为按时间窗） |
| `lyrics.json` | `noteblock-web-lyrics`, formatVersion 2 | `{type,formatVersion,laneCount,tempo,lyricLanes?,lyrics:[{tick,lane,text,duration,lineStart?,noteLayer?,noteTick?,charIndex?}]}`；导入兼容“无 lane 数组”“tick→text 对象”三种旧形状 | 22-segment-ui.js:433-470；23-json-io.js:206-292 |
| `audio.json`（MNB） | 音频包元数据 + 同名 wav 文件 | 由 `buildAudioExportPayload` 产出 | 33-export.js:655-680 |
| `manifest.json`（批量导出） | `noteblock-web-batch`, formatVersion 1 | `{type,formatVersion,files:[{name,hash}]}` | 33-export.js:347-357 |
| `metadata.json`（音色备份） | `noteblock-web-instrument-backup`, formatVersion 1 | `{type,formatVersion,instruments:[{name,file,hash,pitch,color,instrument}]}` | 33-export.js:768-775 |
| 本地工程（IndexedDB / `noteblockweb_data`） | 无 `type` 字段 | 见 §4；`segments`/`segmentLanes` 在顶层与 `song.*` 各存一份，含允许同轨重叠的原始片段 | 32-storage.js:124-172, 490-570 |

## 8. 导出目标与数据需求

| 目标 | 入口 | 依赖的数据 | 会做的规范化 |
|---|---|---|---|
| `.nbs`（V5/V6） | `exportNBS('nbs')`→`_performExport` 33-export.js:595 | `state.notes`(缝合后) + `song.layers` + `state.tempo` + used customInstruments + solo tracks | 先 `segmentEnsureComposedForExport`，重算 length、补层、写 `lock`（仅静音）|
| `.mnb` / `.zip` 作品包 | `exportNBS('mnb')`→`_performZipExport` 637-735 | 上述 + `lyrics` + `segments`/`segmentLanes` + 自定义音色 Blob +（MNB）音频 wav + audio.json + `nbsHash` | 只在 `segments.length>1` 或 `segmentLanes.length>1` 时写 segments.json |
| `lyrics.json` | `exportNBS('lyrics')` 94-106 | `state.lyrics` | 排序、缺省 duration、可选逐字字段 |
| MP3 / WAV | `renderSongToBlob` 33-export.js:554-593 | 导出用 song（notes/layers/tempo）+ 轨道 solo 状态 + 自定义音色解码缓冲 | 走 `AudioRender.renderSong`（`useJsMix`, style），MP3 需 lamejs |
| `.mgsong`（MusicGroove） | `mgsongExport` / `showMgsongExportDialog` 37-mgsong-export.js:1518 | 外部传入 `notes:[{tick,inst,note}]`（inst = 0–15 名称表，note 限 33–57）+ tps ≤1000 + 可选 BGM | zip = `mgsong.json` + `bgm.ogg`（WASM Ogg 编码，未裁剪则直传原字节） |
| 批量导出 zip / 多文件 | `showBatchExportDialog`/`runBatchExport` 225-360 | 各标签页快照（`tabCapture` 07-tabs.js:155-200） | 每页一个 `.nbs` + 可选 `.lyrics.json`/`.segments.json` + `manifest.json` |
| 音色备份 zip | `exportInstrumentBackup` 736-777 | `CustomInstruments` 全量 | metadata + 音频文件 |
| MIDI（仅剪贴板） | 13-clipboard.js:240 | 选中音符 | 生成 `clipboard.mid` 供 FL Studio 粘贴，**没有**“导出 .mid 文件”功能 |

## 9. 风险与待决问题（事实层面）

- 双份真相：`state.notes` 与 `state.pianoRoll.notes` 必须同一引用，靠 `setDocumentNotes`/`syncNotesFromRoll` 保持（00-core.js:118-152）；任何绕过入口的写入都会让索引与播放读到旧数组。
- 片段层号语义在注释与实现间不一致（注释称“片段内相对轨道号”，缝合实现按“音符实际层的连续重编号”处理），跨片段移动时靠 `segmentRetargetNotesToLane` 补救。
- `pan` 在播放路径用 `n.pan || 50`（14-playback.js:548, 969），`pan===0` 会被当作 50 —— 硬左声道丢失。
- 撤销快照不含歌曲元数据与自定义音色，撤销不会回滚改名/换音色库。
- `song.solo_layers` 只能通过 `description` 内嵌字符串往返，任何外部编辑器重写 description 都会丢失独奏信息。
- 撤销栈 50 步、每次全量快照，长曲（数十万音符）下内存/耗时为已知成本项（结构化克隆仅为常数优化，02-history.js:33-41）。
- 无任何 `.nbs` 压缩/魔数校验：损坏或 gzip 过的文件只会抛“意外的文件结束”类错误（nbs_client.js:736-763）。
