#!/usr/bin/env python3
"""Reject runtime packages and incomplete assets in the source-only Pages build."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

EMPTY_INDEX = {'schema': 1, 'package_sha256': None, 'profiles': [], 'version': None}


def language_packages(root):
    """Name and reviewed SHA-256 of each language package. There is no other package."""
    read = lambda name: json.loads((root / 'patches' / name).read_text())
    programs, catalogs = read('chinese-programs.json'), read('chinese-resources.json')['catalogs']
    return {'japanese-text': read('japanese.json')['text_sha256'], 'zh-text': catalogs['zh']['text_sha256'],
            'tw-text': catalogs['tw']['text_sha256'], 'ja-r14-corrections': programs['ja_corrections']['sha256'],
            'language-pictures': programs['pictures']['sha256']}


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
    packages = []
    for name, digest in language_packages(root).items():
        found = [path for path in paths if re.fullmatch('assets/' + name + r'-[A-Za-z0-9_-]{4,}\.zip', path.relative_to(web).as_posix())]
        if len(found) != 1 or any(path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != digest
                                  for path in (*found, root / 'patches' / (name + '.zip'))):
            raise ValueError('expected exactly the reviewed language package: ' + name)
        packages.append(found[0])
        paths.remove(found[0])
    code = ''
    for path in paths:
        relative = path.relative_to(web).as_posix()
        if path.is_symlink() or not (relative == 'index.html' or
                re.fullmatch(r'assets/index-[A-Za-z0-9_-]+\.(?:js|css)', relative)):
            raise ValueError('unapproved generated distribution path: ' + relative)
        text = path.read_text()
        code += text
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
    for package in packages:
        if package.name not in code:
            raise ValueError('language package is not referenced: ' + package.name)
    return {'package_index': 'empty', 'runtime_files': 0, 'resolved_assets': len(targets), 'language_packages': len(packages)}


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
