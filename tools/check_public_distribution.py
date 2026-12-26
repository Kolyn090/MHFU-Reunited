#!/usr/bin/env python3
"""Reject runtime packages, private content and incomplete assets in the source-only Pages build."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
from urllib.parse import urlsplit
import zipfile

EMPTY_INDEX = {'schema': 1, 'package_sha256': None, 'profiles': [], 'version': None}

# Cheat Territory: the page parts that are loaded later, its sources, and the one reviewed library.
CHUNKS = 'SaveEditor', 'cheats'
SOURCES = {'CheatTerritory.tsx', 'cheats.ts', 'options.ts',
           *('save/' + name for name in ('SaveEditor.tsx', 'carryLimits.ts', 'codec.ts', 'constants.ts', 'edit.ts', 'fieldMap.ts', 'gameLayer.ts', 'index.ts',
                                         'model.ts', 'nameFingerprints.json', 'nameRules.ts', 'names.en.json', 'names.ts', 'nameWords.json', 'read.ts', 'rename.ts', 'write.ts'))}
PATCHES = {'cheat-library.zip', 'cheats.json', 'chinese-programs.json', 'chinese-resources.json', 'ja-r14-corrections.zip', 'japanese-text.zip', 'japanese.json',
           'language-pictures.zip', 'index.json', 'mhfu-ios.json', 'mhnet-package-index.json', 'tw-text.zip', 'zh-text.zip'}
CHEATS = {'damage-multiplier', 'damage-display'}
# Nothing of multiplayer, of another tool or of a private folder may be in Cheat Territory.
PRIVATE = re.compile(rb'mhnet|hall.?chat|lobi|ppsspp|aemu|ad.?hoc|packet|(?<!ob)server|(?<!un)relay|probe|multiplayer/|/Users/|/private/|\.\./\.\./\.\./\.\./|game_words|name_words|build_moderation|hunter_name|virtual:', re.I)
# Research notes name places of the game program. The reviewed list of changes in cheats.json has to.
ADDRESS = re.compile(rb'0x100[0-9a-f]{6}\b', re.I)
NETWORK = re.compile(rb'\0_(?:socket|connect|bind|listen|accept|send(?:to|msg)?|recv(?:from|msg)?|getaddrinfo|gethostby\w+|nw_\w+|CFSocket\w*|CFStream\w*|CFHTTP\w*|CFURL\w*|'
                     rb'OBJC_CLASS_\$_NSURL\w*|OBJC_CLASS_\$_NSStream|OBJC_CLASS_\$_NSHost)(?=\0)')
SYSTEM = re.compile(r'/usr/lib/lib(?:System\.B|c\+\+\.1|objc\.A)\.dylib|/System/Library/Frameworks/(?:Foundation|UIKit|CoreFoundation|CoreGraphics|QuartzCore|OpenGLES|CoreText)\.framework/\w+')


def language_packages(root):
    """Name and reviewed SHA-256 of each language package. There is no other package."""
    read = lambda name: json.loads((root / 'patches' / name).read_text())
    programs, catalogs = read('chinese-programs.json'), read('chinese-resources.json')['catalogs']
    return {'japanese-text': read('japanese.json')['text_sha256'], 'zh-text': catalogs['zh']['text_sha256'],
            'tw-text': catalogs['tw']['text_sha256'], 'ja-r14-corrections': programs['ja_corrections']['sha256'],
            'language-pictures': programs['pictures']['sha256']}


def without_private_content(name, data):
    found = PRIVATE.search(data) or 'cheats' not in name and ADDRESS.search(data)
    if found:
        raise ValueError('private content in %s: %s' % (name, found.group().decode('ascii', 'replace')))


def name_rules(folder):
    """The words for hunter names belong to this repository alone: plain text and numbers in the two files, no import from anywhere else."""
    words, prints = (json.loads((folder / 'save' / name).read_text()) for name in ('nameWords.json', 'nameFingerprints.json'))
    if set(words) != {'always', 'words', 'exceptions'} or set(prints) != {'always', 'words'} or not words['always'] or not words['words'] or \
            any(type(w) is not str or not 0 < len(w) <= 8 for part in words.values() for w in part) or \
            any(type(n) is not int or not 0 <= n < 1 << 53 for part in prints.values() for n in part):
        raise ValueError('the words for hunter names are incomplete')
    if re.search(r'\bimport\b|\bfetch\b|https?:', (folder / 'save/nameRules.ts').read_text()):
        raise ValueError('the rules for hunter names depend on something else')


def linked_libraries(data):
    """Own name and linked libraries of a 64-bit ARM library."""
    magic, cpu, _, kind, count = struct.unpack_from('<5I', data)
    if (magic, cpu, kind) != (0xFEEDFACF, 0x100000C, 6):
        raise ValueError('the cheat library is not an iOS library')
    at, names = 32, []
    for _ in range(count):
        command, size = struct.unpack_from('<II', data, at)
        if command in (0xC, 0xD, 0x80000018, 0x8000001F):
            start = at + struct.unpack_from('<I', data, at + 8)[0]
            names.append((command, data[start:data.index(b'\0', start)].decode()))
        at += size
    return [n for c, n in names if c == 0xD], [n for c, n in names if c != 0xD]


def cheat_package(root):
    """Checks the sources of Cheat Territory and the library inside its package. Returns the SHA-256 of the package."""
    if {p.name for p in (root / 'patches').iterdir() if p.is_file() and p.name != '.DS_Store'} - PATCHES:
        raise ValueError('unapproved file in patches')
    folder = root / 'ui/src/cheat-territory'
    if {p.relative_to(folder).as_posix() for p in folder.rglob('*') if (p.is_file() or p.is_symlink()) and p.name != '.DS_Store'} != SOURCES or \
            any(p.is_symlink() for p in folder.rglob('*')):
        raise ValueError('unapproved or missing Cheat Territory source')
    for name in SOURCES:
        without_private_content(name, (folder / name).read_bytes())
    name_rules(folder)
    raw = (root / 'patches/cheats.json').read_bytes()
    without_private_content('cheats.json', raw)
    overlay = json.loads(raw)
    library, path = overlay['library'], root / 'patches/cheat-library.zip'
    if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != library['package_sha256']:
        raise ValueError('expected exactly the reviewed cheat library')
    with zipfile.ZipFile(path) as package:
        if package.namelist() != [library['name']] or package.comment:
            raise ValueError('the cheat package holds something else')
        data = package.read(library['name'])
    if (len(data), hashlib.sha256(data).hexdigest()) != (library['size'], library['sha256']):
        raise ValueError('expected exactly the reviewed cheat library')
    without_private_content('the cheat library', data)
    if NETWORK.search(data):
        raise ValueError('the cheat library uses the network: ' + NETWORK.search(data).group()[1:].decode())
    own, linked = linked_libraries(data)
    if own != ['@rpath/' + library['name']] and own != ['@executable_path/Frameworks/' + library['name']] or not all(SYSTEM.fullmatch(name) for name in linked):
        raise ValueError('the cheat library links something else')
    return library['package_sha256']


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
    for name, digest in {**language_packages(root), 'cheat-library': cheat_package(root)}.items():
        found = [path for path in paths if re.fullmatch('assets/' + name + r'-[A-Za-z0-9_-]{4,}\.zip', path.relative_to(web).as_posix())]
        if len(found) != 1 or any(path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != digest
                                  for path in (*found, root / 'patches' / (name + '.zip'))):
            raise ValueError('expected exactly the reviewed package: ' + name)
        packages.append(found[0])
        paths.remove(found[0])
    code, chunks = '', {}
    for path in paths:
        relative = path.relative_to(web).as_posix()
        if path.is_symlink() or not (relative == 'index.html' or
                re.fullmatch(r'assets/(?:index-[A-Za-z0-9_-]+\.(?:js|css)|(?:%s)-[A-Za-z0-9_-]+\.js)' % '|'.join(CHUNKS), relative)):
            raise ValueError('unapproved generated distribution path: ' + relative)
        text = path.read_text()
        code += text
        if not path.name.startswith('index'):
            chunks.setdefault(path.name.split('-')[0], []).append(path)
            without_private_content(relative, text.encode())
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
    if sorted(chunks) != sorted(CHUNKS) or any(len(found) != 1 for found in chunks.values()):
        raise ValueError('expected exactly the parts of Cheat Territory')
    later = {found[0] for found in chunks.values()}
    # They are loaded only after the player asked for them.
    if targets & {path.resolve() for path in later} or any(path.name not in code for path in later):
        raise ValueError('a part of Cheat Territory is not loaded on demand')
    if targets != {path.resolve() for path in paths if path != web / 'index.html' and path not in later}:
        raise ValueError('unreferenced or missing generated assets')
    for package in packages:
        if package.name not in code:
            raise ValueError('package is not referenced: ' + package.name)
    return {'package_index': 'empty', 'runtime_files': 0, 'resolved_assets': len(targets), 'language_packages': len(packages) - 1, 'cheat_library': 'reviewed', 'later_parts': len(later)}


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
