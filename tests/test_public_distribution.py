import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from tools.check_public_distribution import verify, EMPTY_INDEX


PACKAGES = 'japanese-text', 'zh-text', 'tw-text', 'ja-r14-corrections', 'language-pictures'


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
        self.code = ' '.join(f'"./{name}-test.zip"' for name in PACKAGES)
        (self.web / 'assets/index-test.js').write_text(self.code)
        (self.web / 'index.html').write_text('<script src="./assets/index-test.js"></script>')

    def test_empty_package_and_resolved_distribution(self):
        self.assertEqual(verify(self.root), {'package_index': 'empty', 'runtime_files': 0, 'resolved_assets': 1, 'language_packages': 5})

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
                with self.assertRaisesRegex(ValueError, 'language package: ' + name):
                    verify(self.root)
                path.write_bytes(usual)
            path = self.web / f'assets/{name}-test.zip'
            path.unlink()
            with self.assertRaisesRegex(ValueError, 'language package: ' + name):
                verify(self.root)
            path.write_bytes(usual)
            second = self.web / f'assets/{name}-older.zip'
            second.write_bytes(usual)
            with self.assertRaisesRegex(ValueError, 'language package: ' + name):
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
