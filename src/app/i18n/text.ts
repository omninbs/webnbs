/**
 * Chrome labels that name interface concepts rather than display source text.
 *
 * Every locale carries the same ids, so callers can select a label without depending on the
 * active language. Values are verbatim from the legacy `TEXT` table.
 */

import type { LocaleId } from './index';

/** The stable ids shared by every locale's chrome label table. */
export type TextId =
	| 'page_title'
	| 'language'
	| 'settings'
	| 'about'
	| 'functions'
	| 'privacy_title'
	| 'privacy_message'
	| 'agree'
	| 'feedback'
	| 'open_source'
	| 'update_notes'
	| 'close'
	| 'file'
	| 'keyboard_piano'
	| 'midi_import';

/** Chrome labels for each supported locale, keyed by the stable id. */
export const TEXT: Record<LocaleId, Record<TextId, string>> = {
	'zh-CN': {
		page_title: 'webnbs - Minecraft 音符盒编辑器',
		language: '语言',
		settings: '设置',
		about: '关于',
		functions: '功能',
		privacy_title: '隐私声明',
		privacy_message: '本服务仅在当前会话中临时处理您选择的 MIDI 或 NBS 文件。文件内容不会被永久保存，也不会收集个人隐私信息。',
		agree: '同意',
		feedback: '反馈邮箱',
		open_source: '开源库',
		update_notes: '更新日志',
		close: '关闭',
		file: '文件',
		keyboard_piano: '钢琴键盘',
		midi_import: 'MIDI 导入',
	},
	'en-US': {
		page_title: 'webnbs - Minecraft Note Block Editor',
		language: 'Language',
		settings: 'Settings',
		about: 'About',
		functions: 'Tools',
		privacy_title: 'Privacy Notice',
		privacy_message: 'This service processes the MIDI or NBS file you choose only for the current session. File contents are not stored permanently and no personal data is collected.',
		agree: 'Agree',
		feedback: 'Feedback',
		open_source: 'Open-source libraries',
		update_notes: 'What\'s new',
		close: 'Close',
		file: 'File',
		keyboard_piano: 'Piano keyboard',
		midi_import: 'Import MIDI',
	},
	'es-ES': {
		page_title: 'webnbs - Editor de bloques de notas de Minecraft',
		language: 'Idioma',
		settings: 'Configuración',
		about: 'Acerca de',
		functions: 'Herramientas',
		privacy_title: 'Aviso de privacidad',
		privacy_message: 'Este servicio procesa el archivo MIDI o NBS que selecciones solo durante la sesión actual. El contenido no se guarda de forma permanente y no se recopilan datos personales.',
		agree: 'Aceptar',
		feedback: 'Comentarios',
		open_source: 'Bibliotecas de código abierto',
		update_notes: 'Novedades',
		close: 'Cerrar',
		file: 'Archivo',
		keyboard_piano: 'Teclado de piano',
		midi_import: 'Importar MIDI',
	},
	'pt-BR': {
		page_title: 'webnbs - Editor de Blocos de Nota do Minecraft',
		language: 'Idioma',
		settings: 'Configurações',
		about: 'Sobre',
		functions: 'Ferramentas',
		privacy_title: 'Aviso de privacidade',
		privacy_message: 'Este serviço processa o arquivo MIDI ou NBS escolhido apenas durante a sessão atual. O conteúdo não é armazenado permanentemente e nenhum dado pessoal é coletado.',
		agree: 'Concordo',
		feedback: 'Contato',
		open_source: 'Bibliotecas de código aberto',
		update_notes: 'Novidades',
		close: 'Fechar',
		file: 'Arquivo',
		keyboard_piano: 'Teclado de piano',
		midi_import: 'Importar MIDI',
	},
	'ru-RU': {
		page_title: 'webnbs - Редактор нотных блоков Minecraft',
		language: 'Язык',
		settings: 'Настройки',
		about: 'О программе',
		functions: 'Инструменты',
		privacy_title: 'Уведомление о конфиденциальности',
		privacy_message: 'Сервис обрабатывает выбранный MIDI- или NBS-файл только в текущем сеансе. Содержимое файла не хранится постоянно, персональные данные не собираются.',
		agree: 'Принять',
		feedback: 'Обратная связь',
		open_source: 'Библиотеки с открытым исходным кодом',
		update_notes: 'Что нового',
		close: 'Закрыть',
		file: 'Файл',
		keyboard_piano: 'Клавиатура пианино',
		midi_import: 'Импорт MIDI',
	},
	'de-DE': {
		page_title: 'webnbs - Minecraft-Notenblock-Editor',
		language: 'Sprache',
		settings: 'Einstellungen',
		about: 'Info',
		functions: 'Werkzeuge',
		privacy_title: 'Datenschutzhinweis',
		privacy_message: 'Dieser Dienst verarbeitet die ausgewählte MIDI- oder NBS-Datei nur während der aktuellen Sitzung. Der Dateiinhalt wird nicht dauerhaft gespeichert und es werden keine personenbezogenen Daten erfasst.',
		agree: 'Zustimmen',
		feedback: 'Feedback',
		open_source: 'Open-Source-Bibliotheken',
		update_notes: 'Neuigkeiten',
		close: 'Schließen',
		file: 'Datei',
		keyboard_piano: 'Klaviatur',
		midi_import: 'MIDI importieren',
	},
	'fr-FR': {
		page_title: 'webnbs - Éditeur de blocs musicaux Minecraft',
		language: 'Langue',
		settings: 'Paramètres',
		about: 'À propos',
		functions: 'Outils',
		privacy_title: 'Avis de confidentialité',
		privacy_message: 'Ce service traite le fichier MIDI ou NBS choisi uniquement pendant la session en cours. Le contenu du fichier n’est pas conservé et aucune donnée personnelle n’est collectée.',
		agree: 'Accepter',
		feedback: 'Commentaires',
		open_source: 'Bibliothèques open source',
		update_notes: 'Nouveautés',
		close: 'Fermer',
		file: 'Fichier',
		keyboard_piano: 'Clavier de piano',
		midi_import: 'Importer un MIDI',
	},
	'ja-JP': {
		page_title: 'webnbs - Minecraft 音符ブロックエディター',
		language: '言語',
		settings: '設定',
		about: '情報',
		functions: 'ツール',
		privacy_title: 'プライバシーに関するお知らせ',
		privacy_message: 'このサービスは、選択した MIDI または NBS ファイルを現在のセッション中にのみ処理します。ファイル内容を恒久的に保存したり、個人情報を収集したりすることはありません。',
		agree: '同意する',
		feedback: 'フィードバック',
		open_source: 'オープンソースライブラリ',
		update_notes: '更新情報',
		close: '閉じる',
		file: 'ファイル',
		keyboard_piano: 'ピアノ鍵盤',
		midi_import: 'MIDI をインポート',
	},
	'ko-KR': {
		page_title: 'webnbs - Minecraft 노트 블록 편집기',
		language: '언어',
		settings: '설정',
		about: '정보',
		functions: '도구',
		privacy_title: '개인정보 보호 안내',
		privacy_message: '이 서비스는 선택한 MIDI 또는 NBS 파일을 현재 세션에서만 처리합니다. 파일 내용은 영구적으로 저장되지 않으며 개인 정보도 수집하지 않습니다.',
		agree: '동의',
		feedback: '피드백',
		open_source: '오픈 소스 라이브러리',
		update_notes: '새로운 기능',
		close: '닫기',
		file: '파일',
		keyboard_piano: '피아노 건반',
		midi_import: 'MIDI 가져오기',
	},
	'id-ID': {
		page_title: 'webnbs - Editor Blok Nada Minecraft',
		language: 'Bahasa',
		settings: 'Pengaturan',
		about: 'Tentang',
		functions: 'Alat',
		privacy_title: 'Pemberitahuan privasi',
		privacy_message: 'Layanan ini memproses berkas MIDI atau NBS yang Anda pilih hanya selama sesi saat ini. Isi berkas tidak disimpan secara permanen dan data pribadi tidak dikumpulkan.',
		agree: 'Setuju',
		feedback: 'Umpan balik',
		open_source: 'Pustaka sumber terbuka',
		update_notes: 'Catatan pembaruan',
		close: 'Tutup',
		file: 'Berkas',
		keyboard_piano: 'Keyboard piano',
		midi_import: 'Impor MIDI',
	},
};
