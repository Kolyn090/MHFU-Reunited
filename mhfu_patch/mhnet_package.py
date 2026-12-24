"""Versioned binary-package contract; contains no MHnet protocol implementation."""
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import struct
import tempfile
import zipfile

FORMAT = 'mhnet-binary-package'
ABI = 'mhnet-native-r8-v1'
OFFICIAL_SERVERS_SHA256 = '7c12f2ec3c4451693d385453f531fa9986e8689067c81a5530ba08a4c1e81512'
MAX_BYTES = 32 << 20
# Fixed image size for the pinned r8 ABI/ordinary manifest.
EXECUTABLE_SIZE = 8593744
PAYLOADS = frozenset({
    'runtime/libmhnet_native.dylib', 'patches/overlay.json',
    'config/mhnet.json', 'config/servers.json', 'config/mhnet-official-servers.json',
    'licenses/NOTICE.txt', 'licenses/ppsspp.txt', 'licenses/aemu.txt',
})
ASSETS = {
    'runtime/libmhnet_native.dylib': 'Frameworks/libmhnet_native.dylib',
    'config/mhnet.json': 'MHNetConfig/mhnet.json',
    'config/servers.json': 'MHNetConfig/servers.json',
    'config/mhnet-official-servers.json': 'mhnet-official-servers.json',
}
EMPTY_INDEX = {'schema': 1, 'package_sha256': None, 'profiles': [], 'version': None}
HEX = re.compile(r'^[0-9a-f]{64}$')
VERSION = re.compile(r'^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?$')

class PackageError(ValueError):
    pass

def sha(data):
    return hashlib.sha256(data).hexdigest()

def canonical(value):
    return (json.dumps(value, sort_keys=True, indent=2, ensure_ascii=True) + '\n').encode()

def parse(data):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise PackageError('duplicate JSON key: ' + key)
            result[key] = value
        return result
    try:
        return json.loads(data, object_pairs_hook=pairs,
                          parse_constant=lambda _: (_ for _ in ()).throw(PackageError('nonfinite JSON')))
    except (ValueError, UnicodeError) as exc:
        raise PackageError('invalid JSON: ' + str(exc)) from exc

def require(condition, message):
    if not condition:
        raise PackageError(message)

def runtime_info(data):
    """Check device architecture/platform and identity without loading native code."""
    require(len(data) >= 32, 'truncated runtime')
    magic, cpu, subtype, kind, count, size = struct.unpack_from('<6I', data)
    require((magic, cpu, subtype & 0xff, kind) == (0xfeedfacf, 0x100000c, 0, 6),
            'runtime must be thin arm64 iOS-device MH_DYLIB')
    end = 32 + size
    require(end <= len(data) and count <= size // 8, 'invalid runtime command bounds')
    at, names, platforms, minimums = 32, [], [], []
    for _ in range(count):
        require(at + 8 <= end, 'truncated runtime command')
        cmd, length = struct.unpack_from('<2I', data, at)
        require(length >= 8 and length % 8 == 0 and at + length <= end,
                'invalid runtime command length')
        if cmd == 0xd:
            require(length >= 24, 'invalid install name')
            offset = struct.unpack_from('<I', data, at + 8)[0]
            require(24 <= offset < length, 'invalid install-name offset')
            raw = data[at + offset:at + length]
            require(b'\0' in raw, 'unterminated install name')
            try:
                names.append(raw.split(b'\0')[0].decode('ascii'))
            except UnicodeError as exc:
                raise PackageError('invalid install name encoding') from exc
        elif cmd == 0x32:
            require(length >= 24, 'invalid platform command')
            platforms.append(struct.unpack_from('<I', data, at + 8)[0])
            minimums.append(struct.unpack_from('<I', data, at + 12)[0])
        elif cmd == 0x25:
            require(length >= 16, 'invalid minimum OS command')
            platforms.append(2)
            minimums.append(struct.unpack_from('<I', data, at + 8)[0])
        elif cmd in (0x21, 0x2c):
            require(length >= 20 and struct.unpack_from('<I', data, at + 16)[0] == 0,
                    'encrypted runtime rejected')
        at += length
    require(at == end, 'runtime command count mismatch')
    require(names == ['@executable_path/Frameworks/libmhnet_native.dylib'], 'runtime install name mismatch')
    require(platforms == [2], 'runtime is not exclusively an iOS-device build')
    require(all(m <= 12 << 16 for m in minimums), 'runtime requires a newer OS than the supported iOS 12 ABI')
    return {'arch': 'arm64', 'platform': 'ios-device', 'install_name': names[0]}

def validate_overlay(overlay, ordinary, raw_manifest):
    require(isinstance(overlay, dict), 'overlay must be an object')
    require(isinstance(overlay.get('profiles'), dict), 'invalid overlay profiles')
    require(overlay.get('schema') == 1, 'unsupported overlay schema')
    require(overlay.get('base_manifest_sha256') == sha(raw_manifest), 'ordinary manifest compatibility mismatch')
    profiles = {p['id']: p for p in ordinary['profiles']}
    known = overlay.get('known_mhnet_input_sha256', [])
    require(isinstance(known, list) and all(isinstance(x, str) and HEX.fullmatch(x) for x in known), 'invalid known input hashes')
    require(set(overlay.get('profiles', {})) == {'ipad-air-m2', 'iphone12-14'}, 'unsupported overlay profile set')
    for name, target in overlay['profiles'].items():
        require(isinstance(target, dict), 'invalid profile overlay')
        require(target.get('base_sha256') == profiles[name]['result_sha256'], 'ordinary profile compatibility mismatch')
        require(isinstance(target.get('result_sha256'), str) and HEX.fullmatch(target['result_sha256']), 'invalid overlay result hash')
        ranges, ids = [], set()
        require(isinstance(target.get('steps'), list) and target['steps'], 'missing overlay steps')
        for step in target['steps']:
            require(isinstance(step, dict), 'invalid overlay step')
            require(set(step) == {'id', 'feature', 'vaddr', 'expect', 'replace'}, 'invalid overlay step fields')
            require(isinstance(step['id'], str) and step['id'].startswith('mhnet.') and step['id'] not in ids and step['feature'] == 'mhnet', 'invalid overlay step identity')
            ids.add(step['id'])
            require(isinstance(step['vaddr'], str) and re.fullmatch(r'0x[0-9a-fA-F]+', step['vaddr']), 'invalid overlay address')
            address = int(step['vaddr'], 16)
            for key in ('expect', 'replace'):
                require(isinstance(step[key], str) and re.fullmatch(r'(?:[0-9a-f]{2})+', step[key]), 'invalid overlay bytes')
            require(len(step['expect']) == len(step['replace']), 'overlay length mismatch')
            length = len(step['expect']) // 2
            require(0x100000000 <= address and address + length <= 0x100000000 + EXECUTABLE_SIZE, 'overlay outside executable')
            ranges.append((address, address + length))
        ranges.sort()
        require(all(a[1] <= b[0] for a, b in zip(ranges, ranges[1:])), 'overlapping overlay ranges')

def read_package(data, expected_sha256, raw_manifest):
    require(isinstance(expected_sha256, str) and HEX.fullmatch(expected_sha256), 'explicit package SHA-256 required')
    require(len(data) <= MAX_BYTES and sha(data) == expected_sha256, 'package SHA-256 mismatch')
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            require(len(entries) == len(PAYLOADS) + 1, 'unexpected package entry count')
            names = [e.filename for e in entries]
            require(len(set(names)) == len(names) and set(names) == PAYLOADS | {'package.json'}, 'package allowlist violation')
            require(sum(e.file_size for e in entries) <= MAX_BYTES, 'package expansion too large')
            for e in entries:
                mode = e.external_attr >> 16
                require(not e.flag_bits & 1 and (not mode or stat.S_IFMT(mode) in (0, stat.S_IFREG)), 'nonregular/encrypted package member')
                require(e.file_size <= 16 << 20, 'oversized package member')
            payload = {e.filename: archive.read(e) for e in entries}
    except (zipfile.BadZipFile, RuntimeError, OSError) as exc:
        raise PackageError('invalid binary package: ' + str(exc)) from exc
    meta = parse(payload.pop('package.json'))
    require(isinstance(meta, dict), 'metadata must be an object')
    require(set(meta) == {'format', 'schema', 'package_version', 'runtime_abi', 'patcher_api', 'base_manifest_sha256', 'ordinary_profiles', 'runtime_target', 'files', 'release'}, 'invalid package metadata fields')
    require(meta['format'] == FORMAT and meta['schema'] == 1 and meta['patcher_api'] == 1 and meta['runtime_abi'] == ABI, 'unsupported package/API/runtime ABI')
    require(isinstance(meta['package_version'], str) and VERSION.fullmatch(meta['package_version']), 'invalid package version')
    require(isinstance(meta['files'], dict), 'invalid files metadata')
    require(set(meta['files']) == PAYLOADS, 'metadata allowlist mismatch')
    for name, contents in payload.items():
        record = meta['files'][name]
        require(record == {'sha256': sha(contents), 'size': len(contents)}, 'member integrity mismatch: ' + name)
    ordinary = parse(raw_manifest)
    require(meta['base_manifest_sha256'] == sha(raw_manifest), 'package manifest compatibility mismatch')
    require(meta['ordinary_profiles'] == {p['id']: p['result_sha256'] for p in ordinary['profiles']}, 'package profile compatibility mismatch')
    require(meta['runtime_target'] == runtime_info(payload['runtime/libmhnet_native.dylib']), 'runtime target metadata mismatch')
    for name in ['config/mhnet.json', 'config/servers.json', 'config/mhnet-official-servers.json']:
        require(isinstance(parse(payload[name]), dict), 'configuration must be an object')
    require(parse(payload['config/mhnet.json']).get('schema') == 2 and parse(payload['config/servers.json']).get('schema') == 1, 'unsupported configuration schema')
    config = parse(payload['config/mhnet.json'])
    servers = parse(payload['config/servers.json'])
    require(set(config) == {'schema', 'halls', 'lobby_udp', 'questnet'}, 'runtime config allowlist violation')
    require(config['halls'] == {'24000': 'MHP2Q000'} and config['lobby_udp'] in ('receive-only', 'bidirectional') and isinstance(config['questnet'], bool), 'unsupported runtime configuration')
    require(servers == {'schema': 1, 'selected': 'official:socom.cc', 'custom': []}, 'export requires default public server selection, no custom endpoints/credentials')
    require(sha(payload['config/mhnet-official-servers.json']) == OFFICIAL_SERVERS_SHA256, 'official server provenance snapshot mismatch')
    require(meta['release'] == {'public_distribution_approved': False, 'license_review': 'required'}, 'unsupported release status; separate release review required')
    overlay = parse(payload['patches/overlay.json'])
    validate_overlay(overlay, ordinary, raw_manifest)
    require(overlay.get('assets') == {Path(name).name: sha(payload[name]) for name in ASSETS}, 'overlay asset hash mismatch')
    for name in ['licenses/NOTICE.txt', 'licenses/ppsspp.txt', 'licenses/aemu.txt']:
        require(bool(payload[name].strip()), 'empty license notice')
    return {'metadata': meta, 'payload': payload, 'overlay': overlay, 'sha256': expected_sha256}

def compose(package, ordinary, profile):
    overlay = package['overlay']
    require(profile in overlay['profiles'], 'MHnet is unavailable for this device profile')
    m = copy.deepcopy(ordinary)
    m['id'] += '-mhnet'
    m.setdefault('features', []).append({'id': 'mhnet', 'title': 'Optional MHnet runtime'})
    known = overlay.get('known_mhnet_input_sha256', [])
    require(isinstance(known, list), 'invalid known input hashes')
    require(all(isinstance(x, str) and HEX.fullmatch(x) for x in known), 'invalid known input hash')
    m['slice'].setdefault('intermediate_sha256', []).extend(known + [p['result_sha256'] for p in ordinary['profiles']])
    for p in m['profiles']:
        if p['id'] in overlay['profiles']:
            o = overlay['profiles'][p['id']]
            p['steps'] += copy.deepcopy(o['steps'])
            p['result_sha256'] = o['result_sha256']
    m['info_changes']['set']['NSLocalNetworkUsageDescription'] = 'MHnet connects to other hunters and multiplayer servers.'
    return m

def installed(root):
    root = Path(root)
    index = parse((root/'patches/mhnet-package-index.json').read_bytes())
    require(index.get('schema') == 1 and index.get('package_sha256'), 'no MHnet binary package installed')
    result = read_package((root/'patches/mhnet-package/package.zip').read_bytes(), index['package_sha256'], (root/'patches/mhfu-ios.json').read_bytes())
    require(index['version'] == result['metadata']['package_version'] and index['profiles'] == sorted(result['overlay']['profiles']), 'installed metadata mismatch')
    return result

def import_package(root, archive, expected_sha256):
    """Validate first; replace only the fixed managed asset/index, never extract paths."""
    root = Path(root)
    require(Path(archive).stat().st_size <= MAX_BYTES, 'oversized package archive')
    data = Path(archive).read_bytes()
    p = read_package(data, expected_sha256, (root/'patches/mhfu-ios.json').read_bytes())
    index = canonical({'schema': 1, 'package_sha256': expected_sha256,
                       'profiles': sorted(p['overlay']['profiles']), 'version': p['metadata']['package_version']})
    folder = root/'patches/mhnet-package'
    require(not folder.is_symlink(), 'managed package directory is a symlink')
    if folder.exists():
        require(all(x.name == 'package.zip' and x.is_file() and not x.is_symlink() for x in folder.iterdir()), 'unexpected files in managed package directory')
    folder.mkdir(exist_ok=True)
    target, idx = folder/'package.zip', root/'patches/mhnet-package-index.json'
    if target.is_file() and target.read_bytes() == data and idx.is_file() and idx.read_bytes() == index:
        return 'unchanged'
    # An interrupted two-file update fails digest verification until reimported.
    for path, contents in [(target, data), (idx, index)]:
        fd, name = tempfile.mkstemp(prefix='.mhnet-import-', dir=path.parent)
        try:
            with os.fdopen(fd, 'wb') as f:
                f.write(contents); f.flush(); os.fsync(f.fileno())
            os.replace(name, path)
        finally:
            if os.path.exists(name): os.unlink(name)
    return 'installed'
