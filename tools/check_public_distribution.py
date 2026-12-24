#!/usr/bin/env python3
"""Reject runtime packages and incomplete assets in the source-only Pages build."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

EMPTY_INDEX = {'schema': 1, 'package_sha256': None, 'profiles': [], 'version': None}


def verify(root):
    root = Path(root).resolve()
    index = json.loads((root / 'patches/mhnet-package-index.json').read_text())
    if index != EMPTY_INDEX or type(index.get('schema')) is not int:
        raise ValueError('publication requires an empty MHnet package index')
    package_dir = root / 'patches/mhnet-package'
    if package_dir.is_symlink() or (package_dir.exists() and any(package_dir.rglob('*'))):
        raise ValueError('runtime package directory must be absent or empty')
    web = root / 'mhfu_patch/web'
    paths = [path for path in web.rglob('*') if path.is_file() or path.is_symlink()]
    digest = json.loads((root / 'patches/japanese.json').read_text())['text_sha256']
    texts = [path for path in paths if re.fullmatch(r'assets/japanese-text-[A-Za-z0-9_-]+\.zip', path.relative_to(web).as_posix())]
    if len(texts) != 1 or any(path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != digest
                              for path in (*texts, root / 'patches/japanese-text.zip')):
        raise ValueError('expected exactly the reviewed Japanese text package')
    paths.remove(texts[0])
    used = False
    for path in paths:
        relative = path.relative_to(web).as_posix()
        if path.is_symlink() or not (relative == 'index.html' or
                re.fullmatch(r'assets/index-[A-Za-z0-9_-]+\.(?:js|css)', relative)):
            raise ValueError('unapproved generated distribution path: ' + relative)
        text = path.read_text()
        used = used or texts[0].name in text
        if re.search(r'package-[A-Za-z0-9_-]+\.zip', text):
            raise ValueError('generated asset references a runtime package')
    html = (web / 'index.html').read_text()
    references = re.findall(r'(?:src|href)=["\']([^"\']+)["\']', html)
    if not references:
        raise ValueError('distribution contains no asset references')
    targets = set()
    for reference in references:
        parsed = urlsplit(reference)
        target = (web / parsed.path).resolve()
        if parsed.scheme or parsed.netloc or parsed.query or parsed.fragment or \
                not target.is_relative_to(web.resolve()) or not target.is_file():
            raise ValueError('unresolved or external distribution asset: ' + reference)
        targets.add(target)
    if targets != {path.resolve() for path in paths if path != web / 'index.html'}:
        raise ValueError('unreferenced or missing generated assets')
    if not used:
        raise ValueError('Japanese text package is not referenced')
    return {'package_index': 'empty', 'runtime_files': 0, 'resolved_assets': len(targets)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.root), sort_keys=True))
    except (OSError, ValueError) as exc:
        parser.exit(1, str(exc) + '\n')


if __name__ == '__main__':
    main()
