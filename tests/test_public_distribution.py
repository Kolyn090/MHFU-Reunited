import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from tools.check_public_distribution import verify, EMPTY_INDEX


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
        (self.root / 'patches/japanese.json').write_text(json.dumps({'text_sha256': hashlib.sha256(b'text').hexdigest()}))
        (self.root / 'patches/japanese-text.zip').write_bytes(b'text')
        self.text = self.web / 'assets/japanese-text-test.zip'
        self.text.write_bytes(b'text')
        (self.web / 'assets/index-test.js').write_text('"./japanese-text-test.zip"')
        (self.web / 'index.html').write_text('<script src="./assets/index-test.js"></script>')

    def test_empty_package_and_resolved_distribution(self):
        self.assertEqual(verify(self.root)['resolved_assets'], 1)

    def test_nonempty_index_rejected(self):
        self.index.write_text(json.dumps({**EMPTY_INDEX, 'package_sha256': '0' * 64}))
        with self.assertRaisesRegex(ValueError, 'empty MHNet'):
            verify(self.root)

    def test_source_package_rejected(self):
        folder = self.root / 'patches/mhnet-package'
        folder.mkdir()
        (folder / 'package.zip').write_bytes(b'test-only')
        with self.assertRaisesRegex(ValueError, 'package directory'):
            verify(self.root)

    def test_other_japanese_text_rejected(self):
        self.text.write_bytes(b'other')
        with self.assertRaisesRegex(ValueError, 'Japanese text'):
            verify(self.root)
        self.text.unlink()
        with self.assertRaisesRegex(ValueError, 'Japanese text'):
            verify(self.root)

    def test_unreferenced_japanese_text_rejected(self):
        (self.web / 'assets/index-test.js').write_text('console.log("ordinary")')
        with self.assertRaisesRegex(ValueError, 'not referenced'):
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
