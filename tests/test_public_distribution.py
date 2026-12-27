import hashlib
import io
import json
from pathlib import Path
import shutil
import struct
import tempfile
import unittest
import zipfile
from tools.check_public_distribution import CATALOGS, I18N, QUEST_LANGUAGES, QUESTS, RESTORED, SOURCES, TEXT_KEYS, verify, EMPTY_INDEX


PACKAGES = 'japanese-text', 'zh-text', 'tw-text', 'ja-r14-corrections', 'language-pictures'
ROOT = Path(__file__).resolve().parents[1]
OWN, SYSTEM = '@rpath/libmhfu_cheats.dylib', '/usr/lib/libSystem.B.dylib'


def library(own=OWN, linked=SYSTEM, more=b''):
    """A minimal iOS library with its own name and one linked library."""
    commands = b''
    for kind, name in (0xD, own), (0xC, linked):
        text = name.encode() + b'\0'
        text += bytes(-len(text) % 8)
        commands += struct.pack('<6I', kind, 24 + len(text), 24, 0, 0, 0) + text
    return struct.pack('<8I', 0xFEEDFACF, 0x100000C, 0, 6, 2, len(commands), 0, 0) + commands + b'\0' + more + b'\0'


class PublicDistributionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'patches').mkdir()
        self.index = self.root / 'patches/mhnet-package-index.json'
        self.index.write_text(json.dumps(EMPTY_INDEX))
        self.web = self.root / 'mhfu_patch/web'
        (self.web / 'assets').mkdir(parents=True)
        digest = {name: hashlib.sha256(name.encode()).hexdigest() for name in PACKAGES}
        for name, value in {
                'japanese': {'text_sha256': digest['japanese-text']},
                'chinese-resources': {'catalogs': {'zh': {'text_sha256': digest['zh-text']}, 'tw': {'text_sha256': digest['tw-text']}}},
                'chinese-programs': {'ja_corrections': {'sha256': digest['ja-r14-corrections']}, 'pictures': {'sha256': digest['language-pictures']}}}.items():
            (self.root / f'patches/{name}.json').write_text(json.dumps(value))
        for name in PACKAGES:
            (self.root / f'patches/{name}.zip').write_bytes(name.encode())
            (self.web / f'assets/{name}-test.zip').write_bytes(name.encode())
        for name in SOURCES:
            path = self.root / 'ui/src/cheat-territory' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('ordinary')
        self.words = self.root / 'ui/src/cheat-territory/save/nameWords.json'
        self.words.write_text(json.dumps({'always': ['one'], 'words': ['two'], 'exceptions': ['twofold']}))
        (self.words.parent / 'nameFingerprints.json').write_text(json.dumps({'always': [1], 'words': []}))
        for name in I18N:
            path = self.root / 'ui/src/i18n' / name
            path.parent.mkdir(exist_ok=True)
            path.write_text('ordinary')
        # The real texts, because the check knows them by name.
        for folder in TEXT_KEYS:
            for name in CATALOGS:
                shutil.copyfile(ROOT / folder / name, self.root / folder / name)
        (self.root / 'ui/src/cheat-territory/save/names.en.json').write_text('{}')
        self.add_library(library())
        (self.root / 'ui/src/restored-content').mkdir()
        for name in RESTORED:
            (self.root / 'ui/src/restored-content' / name).write_text('ordinary')
        self.package = b'the quest package'
        self.restored(lambda data: None)
        for name in 'SaveEditor', 'cheats', 'restored':
            (self.web / f'assets/{name}-test.js').write_text('ordinary')
        self.code = '"./SaveEditor-test.js" "./cheats-test.js" "./restored-test.js" "./cheat-library-test.zip" ' + ' '.join(f'"./{name}-test.zip"' for name in PACKAGES)
        (self.web / 'assets/index-test.js').write_text(self.code)
        (self.web / 'index.html').write_text('<script src="./assets/index-test.js"></script>')

    def add_library(self, data, **more):
        memory = io.BytesIO()
        with zipfile.ZipFile(memory, 'w') as package:
            for name, value in {'libmhfu_cheats.dylib': data, **more}.items():
                package.writestr(name, value)
        sha = lambda b: hashlib.sha256(b).hexdigest()
        (self.root / 'patches/cheats.json').write_text(json.dumps({'library': {
            'name': 'libmhfu_cheats.dylib', 'size': len(data), 'sha256': sha(data), 'package_sha256': sha(memory.getvalue())}}))
        for path in self.root / 'patches/cheat-library.zip', self.web / 'assets/cheat-library-test.zip':
            path.write_bytes(memory.getvalue())

    def restored(self, change):
        texts = {language: ['text'] * 6 for language in QUEST_LANGUAGES}
        data = dict(schema=1, note='', package=dict(size=len(self.package), sha256=hashlib.sha256(self.package).hexdigest()), texts=[], rewards={}, files={}, programs={}, cheats={},
                    quests={n: dict(sha256=hashlib.sha256(n.encode()).hexdigest(), size=len(n), pointers=[4], texts=texts) for n in QUESTS},
                    steps={'content': [dict(vaddr='0x1000038e8', expect='00', replace='01')]}, edits={'content': {'ja': [dict(id='a', at=0, expect='00', replace='01')]}})
        change(data)
        (self.root / 'patches/restored.json').write_text(json.dumps(data))

    def test_quest_files_rejected(self):
        """Neither the package nor one of its quests, under any name, nor quest data inside the list of changes."""
        for path in self.root / 'ui/src/picture.bin', self.root / 'mhfu_patch/other.bin':
            for data in self.package, b'60001':
                path.write_bytes(data)
                self.refused('a file of the quest package')
                path.unlink()
        for change, message in ((lambda d: d.update(missions={}), 'unapproved part'), (lambda d: d['package'].update(url=''), 'unapproved part'),
                                (lambda d: d['quests'].pop('60001'), 'ten quests'), (lambda d: d['quests']['60001'].update(data='00'), 'quest data'),
                                (lambda d: d['quests']['60001']['texts'].update(ja=['text'] * 6), 'quest data'), (lambda d: d['quests']['60001'].update(pointers=[1 << 20]), 'quest data'),
                                (lambda d: d['steps']['content'][0].update(replace='00' * 1025), 'amount'), (lambda d: d['steps'].update(content=d['steps']['content'] * 4097), 'amount'),
                                (lambda d: d['edits']['content']['ja'][0].update(replace='00' * 65), 'amount'), (lambda d: d.update(note='https://example.invalid'), 'network address'),
                                (lambda d: d.update(note='MHnet'), 'private content')):
            self.restored(change)
            self.refused(message)
        self.restored(lambda d: None)
        verify(self.root)

    def test_other_restored_source_rejected(self):
        folder = self.root / 'ui/src/restored-content'
        (folder / 'other.ts').write_text('ordinary')
        self.refused('Restored Content source')
        (folder / 'other.ts').unlink()
        for text, message in (('import "../lib/mhnet"', 'private content'), ('fetch("x")', 'network address')):
            (folder / 'restored.ts').write_text(text)
            self.refused(message)
        (folder / 'restored.ts').unlink()
        self.refused('Restored Content source')

    def test_other_website_text_rejected(self):
        for folder in TEXT_KEYS:
            for name in 'de.ts', 'ja.ts', 'zh-Hant.ts':
                path = self.root / folder / name
                usual = path.read_text()
                row = next(line for line in usual.splitlines() if line.startswith("  '"))
                start = row[:row.index('"') + 1]
                for text in ('MHnet', 'Hall Chat', 'Hallen-Chat', 'Tchat du hall', 'Chat de la sala', '集会所チャット', '集会所聊天', '集會所聊天', '在线集会所', 'オンライン集会所',
                             '服务器', 'サーバー', 'https://example.invalid', 'x' * 481, ' '):
                    path.write_text(usual.replace(row, start + text + '",'))
                    self.refused('unapproved text: ')
                for changed in usual.replace(row + '\n', ''), usual.replace(row, row + "\n  'hall.title': \"Hall\","), usual.replace(row, row + "\n  other: 'text',"):
                    path.write_text(changed)
                    self.refused('unapproved or missing texts')
                path.write_text(usual)
        verify(self.root)

    def test_other_language_files_rejected(self):
        extra = self.root / 'ui/src/i18n/ko.ts'
        extra.write_text('ordinary')
        self.refused('website language source')
        extra.unlink()
        names = self.root / 'ui/src/names.de.json'
        names.write_text('{}')
        self.refused('game names in another language')
        names.unlink()
        (self.root / 'ui/src/cheat-territory/save/texts/en.ts').rename(self.root / 'ui/src/cheat-territory/save/texts/ko.ts')
        self.refused('unapproved or missing')

    def refused(self, message):
        with self.assertRaisesRegex(ValueError, message):
            verify(self.root)

    def test_other_cheat_library_rejected(self):
        for path in self.root / 'patches/cheat-library.zip', self.web / 'assets/cheat-library-test.zip':
            usual = path.read_bytes()
            path.write_bytes(usual + b'other')
            self.refused('reviewed')
            path.write_bytes(usual)
        self.add_library(library(), notes='more')
        self.refused('something else')
        self.add_library(library(linked='@rpath/libmhnet.dylib'))
        self.refused('private content')
        self.add_library(library(linked='@rpath/libother.dylib'))
        self.refused('links something else')
        self.add_library(b'\0' * 64)
        self.refused('not an iOS library')
        for name in b'_socket', b'_connect', b'_getaddrinfo', b'_nw_connection_create', b'_OBJC_CLASS_$_NSURLSession':
            self.add_library(library(more=name))
            self.refused('uses the network')
        self.add_library(library(more=b'_reconnected'))
        verify(self.root)

    def test_private_content_rejected(self):
        for text in b'MHnet', b'hall chat', b'PPSSPP', b'/Users/someone', b'packet', b'multiplayer/local':
            self.add_library(library(more=text))
            self.refused('private content')
        self.add_library(library())
        for path in self.web / 'assets/SaveEditor-test.js', self.web / 'assets/cheats-test.js', self.root / 'ui/src/cheat-territory/save/fieldMap.ts':
            for text in ('virtual:name-words',) if path.name == 'cheats-test.js' else ('virtual:name-words', 'game_words.tsv', '// 0x1003EAF00'):
                path.write_text(text)
                self.refused('private content')
                path.write_text('ordinary')
        verify(self.root)

    def test_unapproved_source_rejected(self):
        for name in 'patches/libmhfu_cheats.dylib', 'patches/notes.json', 'ui/src/cheat-territory/start.mm', 'ui/src/cheat-territory/save/nameWords.ts':
            (self.root / name).write_text('ordinary')
            self.refused('unapproved')
            (self.root / name).unlink()
        verify(self.root)

    def test_name_rules(self):
        rules = self.words.parent / 'nameRules.ts'
        for text in "import words from '../other'", "await fetch('words')", '// http://example.invalid':
            rules.write_text(text)
            self.refused('depend on something else')
        rules.write_text('ordinary')
        for value in {}, {'always': [], 'words': ['two'], 'exceptions': []}, {'always': ['one'], 'words': ['much too long'], 'exceptions': []}:
            self.words.write_text(json.dumps(value))
            self.refused('incomplete')

    def test_later_parts(self):
        path = self.web / 'assets/cheats-test.js'
        (self.web / 'assets/cheats-old.js').write_text('ordinary')
        self.refused('exactly the later parts')
        (self.web / 'assets/cheats-old.js').unlink()
        path.unlink()
        self.refused('exactly the later parts')
        path.write_text('ordinary')
        (self.web / 'index.html').write_text('<script src="./assets/index-test.js"></script><link href="./assets/cheats-test.js">')
        self.refused('on demand')

    def test_empty_package_and_resolved_distribution(self):
        self.assertEqual(verify(self.root), {'package_index': 'empty', 'runtime_files': 0, 'resolved_assets': 1, 'language_packages': 5,
                                             'cheat_library': 'reviewed', 'later_parts': 3})

    def test_nonempty_index_rejected(self):
        self.index.write_text(json.dumps({**EMPTY_INDEX, 'package_sha256': '0' * 64}))
        with self.assertRaisesRegex(ValueError, 'empty MHnet'):
            verify(self.root)

    def test_source_package_rejected(self):
        folder = self.root / 'patches/mhnet-package'
        folder.mkdir()
        (folder / 'package.zip').write_bytes(b'test-only')
        with self.assertRaisesRegex(ValueError, 'package directory'):
            verify(self.root)

    def test_other_language_package_rejected(self):
        """In the build and in the sources: changed, missing or twice."""
        for name in PACKAGES:
            for path in (self.web / f'assets/{name}-test.zip', self.root / f'patches/{name}.zip'):
                usual = path.read_bytes()
                path.write_bytes(b'other')
                with self.assertRaisesRegex(ValueError, 'reviewed package: ' + name):
                    verify(self.root)
                path.write_bytes(usual)
            path = self.web / f'assets/{name}-test.zip'
            path.unlink()
            with self.assertRaisesRegex(ValueError, 'reviewed package: ' + name):
                verify(self.root)
            path.write_bytes(usual)
            second = self.web / f'assets/{name}-older.zip'
            second.write_bytes(usual)
            with self.assertRaisesRegex(ValueError, 'reviewed package: ' + name):
                verify(self.root)
            second.unlink()
        self.assertEqual(verify(self.root)['language_packages'], 5)

    def test_unreferenced_language_package_rejected(self):
        for name in PACKAGES:
            (self.web / 'assets/index-test.js').write_text(self.code.replace(f'{name}-test', 'none'))
            with self.assertRaisesRegex(ValueError, 'not referenced: ' + name):
                verify(self.root)

    def test_unknown_package_rejected(self):
        (self.web / 'assets/ko-text-test.zip').write_bytes(b'test-only')
        with self.assertRaisesRegex(ValueError, 'unapproved'):
            verify(self.root)

    def test_emitted_binary_rejected(self):
        (self.web / 'assets/package-test.zip').write_bytes(b'test-only')
        with self.assertRaisesRegex(ValueError, 'unapproved'):
            verify(self.root)

    def test_missing_asset_rejected(self):
        (self.web / 'assets/index-test.js').unlink()
        with self.assertRaisesRegex(ValueError, 'unresolved'):
            verify(self.root)

    def test_stale_binary_reference_rejected(self):
        (self.web / 'assets/index-test.js').write_text('"./package-test.zip"')
        with self.assertRaisesRegex(ValueError, 'references a runtime'):
            verify(self.root)

    def test_external_asset_rejected(self):
        (self.web / 'index.html').write_text('<script src="https://example.invalid/index.js"></script>')
        with self.assertRaisesRegex(ValueError, 'unresolved or external'):
            verify(self.root)

    def test_unreferenced_asset_rejected(self):
        (self.web / 'assets/index-old.js').write_text('obsolete')
        with self.assertRaisesRegex(ValueError, 'unreferenced'):
            verify(self.root)
