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

# The page parts that are loaded later, the sources of Cheat Territory, and its one reviewed library.
CHUNKS = 'SaveEditor', 'cheats', 'restored'
CATALOGS = {code + '.ts' for code in ('en', 'de', 'fr', 'es', 'it', 'ja', 'zh-Hans', 'zh-Hant')}
SOURCES = {'CheatTerritory.tsx', 'cheats.ts', 'options.ts', *('save/texts/' + name for name in CATALOGS | {'index.ts'}),
           *('save/' + name for name in ('Editor.tsx', 'SaveEditor.tsx', 'carryLimits.ts', 'codec.ts', 'constants.ts', 'edit.ts', 'fieldMap.ts', 'gameLayer.ts', 'gameNames.ts', 'index.ts',
                                         'model.ts', 'monsters.ts', 'nameFingerprints.json', 'nameRules.ts', 'names.en.json', 'names.ts', 'nameWords.json', 'read.ts', 'rename.ts', 'useGameNames.ts', 'write.ts'))}
# The languages of the website: the sources, the reviewed names of all texts, and the longest text.
I18N = CATALOGS | {'errors.ts', 'language.ts', 'progress.ts', 'site.tsx', 'text.ts'}
TEXT_KEYS = {'ui/src/i18n': 'c871189ddb3c586699d02ba4b134e7f0f4c7986ce8c66f833d2f4b72c78ac57d', 'ui/src/cheat-territory/save/texts': '7abc0dd03937aee9288bba6815b9ea02ee6f0ce882fc3f9010a12039d7e8ae3a'}
TEXT_LIMIT = 480
PATCHES = {'cheat-library.zip', 'cheats.json', 'chinese-programs.json', 'chinese-resources.json', 'ja-r14-corrections.zip', 'japanese-text.zip', 'japanese.json',
           'language-pictures.zip', 'index.json', 'mhfu-ios.json', 'mhnet-package-index.json', 'restored.json', 'tw-text.zip', 'zh-text.zip'}
# Restored Content: its sources, and the form of its data. The quest package and every quest file stay with the player.
RESTORED = {'questPackage.ts', 'restored.ts'}
QUESTS = {'60001', '60002', '60003', '60004', '60005', '60006', '60007', '60008', '60009', '60036'}
QUEST_LANGUAGES = {'en', 'fr', 'de', 'it', 'es', 'zh', 'tw'}
CHEATS = {'damage-multiplier', 'damage-display'}
# Nothing of multiplayer, of another tool or of a private folder may be in Cheat Territory.
PRIVATE = re.compile(rb'mhnet|hall.?chat|lobi|ppsspp|aemu|ad.?hoc|packet|(?<!ob)server|(?<!un)relay|probe|multiplayer/|/Users/|/private/|\.\./\.\./\.\./\.\./|game_words|name_words|build_moderation|hunter_name|virtual:', re.I)
# The same in the languages of the website.
FOREIGN = re.compile(r'mhnet|hall.?chat|hallen.?chat|chat (?:de la|della) sala|tchat|versammlungshalle|(?:オンライン|在线|線上)集[会會]所|チャット|聊天|サーバ|中継|服务器|伺服器|中继|中繼|serveur|servidor|ppsspp|https?:|/Users/', re.I)
# Research notes name places of the game program. The reviewed list of changes in cheats.json has to, and so has the one in restored.json.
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
    found = PRIVATE.search(data) or not re.search('cheats|restored', name) and ADDRESS.search(data)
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


def website_languages(root):
    """Exactly the reviewed texts by name, the same in every language, short, and without anything about multiplayer. Names of the game exist in English only."""
    folder = root / 'ui/src/i18n'
    if {p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.name != '.DS_Store'} != I18N or any(p.is_symlink() for p in folder.rglob('*')):
        raise ValueError('unapproved or missing website language source')
    if [p.name for p in (root / 'ui/src').rglob('names*.json')] != ['names.en.json']:
        raise ValueError('a list of game names in another language')
    for path, digest in TEXT_KEYS.items():
        if not CATALOGS <= {p.name for p in (root / path).iterdir()}:
            raise ValueError('unapproved or missing texts: ' + path)
        for name in sorted(CATALOGS):
            source = (root / path / name).read_text()
            rows = re.findall(r"^  '([\w.]+)': (\".*\"),$", source, re.M)
            if len(rows) != source.count('\n  ') or hashlib.sha256('\n'.join(key for key, _ in rows).encode()).hexdigest() != digest:
                raise ValueError('unapproved or missing texts: %s/%s' % (path, name))
            for key, text in rows:
                text = json.loads(text)
                if not text.strip() or len(text) > TEXT_LIMIT or FOREIGN.search(text):
                    raise ValueError('unapproved text: %s/%s, %s' % (path, name, key))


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


def restored_content(root):
    """Checks the sources and the data of Restored Content: facts, our own translations and checksums, but no quest file, and nothing to get one."""
    folder, path = root / 'ui/src/restored-content', root / 'patches/restored.json'
    if {p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.name != '.DS_Store'} != RESTORED or any(p.is_symlink() for p in (path, *folder.rglob('*'))):
        raise ValueError('unapproved or missing Restored Content source')
    raw = path.read_bytes()
    for name, data in (('restored.json', raw), *((name, (folder / name).read_bytes()) for name in sorted(RESTORED))):
        without_private_content(name, data)
        if re.search(rb'https?:|\bfetch\b', data):
            raise ValueError('Restored Content names a network address: ' + name)
    data = json.loads(raw)
    if set(data) != {'schema', 'note', 'package', 'texts', 'rewards', 'quests', 'files', 'steps', 'edits', 'programs', 'cheats'} or set(data['package']) != {'size', 'sha256'}:
        raise ValueError('unapproved part in restored.json')
    if set(data['quests']) != QUESTS:
        raise ValueError('expected exactly the ten quests')
    for quest in data['quests'].values():
        if set(quest) != {'sha256', 'size', 'pointers', 'texts'} or set(quest['texts']) != QUEST_LANGUAGES or \
                any(len(texts) != 6 or any(type(t) is not str or len(t) > 400 for t in texts) for texts in quest['texts'].values()) or \
                not 0 < len(quest['pointers']) < 100 or any(type(p) is not int or not 0 <= p < 1 << 16 for p in quest['pointers']):
            raise ValueError('quest data in restored.json')
    code = sum(len(row['replace']) // 2 for state in data['steps'].values() for row in state)
    if code > 4096 or any(len(row['replace']) > 2048 for state in data['steps'].values() for row in state) or \
            any(len(row['replace']) > 128 for state in data['edits'].values() for rows in state.values() for row in rows):
        raise ValueError('unexpected amount of program changes in restored.json')
    # A copy of the package or of one of its quests under any other name.
    sizes, digests = {data['package']['size'], *(q['size'] for q in data['quests'].values())}, {data['package']['sha256'], *(q['sha256'] for q in data['quests'].values())}
    for path in (*(root / 'patches').rglob('*'), *(root / 'ui/src').rglob('*'), *(root / 'mhfu_patch').rglob('*')):
        if path.is_file() and path.stat().st_size in sizes and hashlib.sha256(path.read_bytes()).hexdigest() in digests:
            raise ValueError('a file of the quest package: ' + path.relative_to(root).as_posix())


def verify(root):
    root = Path(root).resolve()
    index = json.loads((root / 'patches/mhnet-package-index.json').read_text())
    if index != EMPTY_INDEX or type(index.get('schema')) is not int:
        raise ValueError('publication requires an empty MHnet package index')
    package_dir = root / 'patches/mhnet-package'
    if package_dir.is_symlink() or (package_dir.exists() and any(package_dir.rglob('*'))):
        raise ValueError('runtime package directory must be absent or empty')
    # Reviewed ordinary UIRESP native data only. This is not a private recipe.
    ordinary = root / 'ui/src/lib/ordinaryUiData.json'
    if ordinary.is_symlink() or hashlib.sha256(ordinary.read_bytes()).hexdigest() != '7a91aaba96f18eaace585a8c11fec40abe1b3ac63e07a4128439007671474eb4':
        raise ValueError('ordinary UI layout manifest integrity mismatch')
    joystick = root / 'ui/src/lib/joystickRunData.json'
    if joystick.is_symlink() or hashlib.sha256(joystick.read_bytes()).hexdigest() != 'dfaa8ad7522d86ec278ac6b7e9d122651c45d95c46d4ce402b27d083370ab0a8':
        raise ValueError('ordinary joystick manifest integrity mismatch')
    historical = root / 'ui/src/lib/historicalJoystickData.json'
    if historical.is_symlink() or hashlib.sha256(historical.read_bytes()).hexdigest() != '3cd0e4521d26bc59cf9dfb31e96aa96b8862677e5367cdcaab5974024ff86415':
        raise ValueError('historical joystick repatching manifest integrity mismatch')
    public_log = root / 'ui/src/lib/publicLocalizationLogData.json'
    if public_log.is_symlink() or hashlib.sha256(public_log.read_bytes()).hexdigest() != '701d17b5dfa6a407532498a1070249e02db2183832238be2dd316fb42d5fe9fd':
        raise ValueError('public localization diagnostics manifest integrity mismatch')
    restored_content(root)
    website_languages(root)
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
        raise ValueError('expected exactly the later parts of the page')
    later = {found[0] for found in chunks.values()}
    # They are loaded only after the player asked for them.
    if targets & {path.resolve() for path in later} or any(path.name not in code for path in later):
        raise ValueError('a later part of the page is not loaded on demand')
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
