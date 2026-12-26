"""Executable storage format v1. Only manifest-pinned, pre-sign MHFU slices are eligible.

Adds one dedicated read/execute segment (__FUPATCH,__text, 64 KiB) before __LINKEDIT and
installs the manifest's allocation ledger into it. Native patch steps run on the recovered
original layout before expansion; every input and output is pinned by SHA-256.
"""
import hashlib
import re
import struct

CAP = 0x10000
VM = 0x106284000
FILE = 0x738000
INSERT = 0xAF8
HEADER_LIMIT = 0x1800
COMMAND_SIZE = 152
ALLOWED = {0x19, 0x80000022, 2, 11, 14, 27, 0x25, 0x2a, 0x80000028, 0x2c, 0x80000018, 12, 0x26, 0x29, 0x2b, 0x1d}


class StorageError(ValueError):
    pass


def sha(data):
    return hashlib.sha256(data).hexdigest()


def validate_layout(ledger):
    """Validate deterministic payload ownership; dependencies must precede their users."""
    if not isinstance(ledger, dict) or any(ledger.get(k) != v for k, v in {
        'version': 1, 'capacity': CAP, 'vmaddr': hex(VM), 'fileoff': hex(FILE),
        'alignment': 4, 'header_limit': HEADER_LIMIT,
    }.items()):
        raise StorageError('unsupported executable storage ledger')
    entries = ledger.get('allocations')
    if not isinstance(entries, list):
        raise StorageError('invalid allocations')
    seen = set()
    spans = []
    for a in entries:
        if not isinstance(a, dict):
            raise StorageError('invalid allocation')
        ident, owner = a.get('id'), a.get('feature')
        start, size, align = (a.get(k) for k in ('offset', 'size', 'alignment'))
        deps, payload = a.get('dependencies'), a.get('payload')
        if (not isinstance(ident, str) or not ident or ident in seen or
                not isinstance(owner, str) or not owner or
                any(type(v) is not int for v in (start, size, align)) or
                align < 4 or align > CAP or align & (align-1) or
                start < 0 or start % align or size <= 0 or size % 4 or size > CAP-start or
                not isinstance(deps, list) or any(not isinstance(d, str) or d not in seen for d in deps) or
                len(set(deps)) != len(deps) or not isinstance(payload, str) or
                len(payload) != size*2 or re.fullmatch('[0-9a-f]+', payload) is None):
            raise StorageError('invalid allocation fields or dependency')
        earlier = a.get('earlier_payload', '')
        if 'earlier_payload' in a and (not isinstance(earlier, str) or earlier == payload or
                                       len(earlier) != size*2 or re.fullmatch('[0-9a-f]+', earlier) is None):
            raise StorageError('invalid earlier payload')
        if any(start < hi and lo < start+size for lo, hi in spans):
            raise StorageError('overlapping executable allocations')
        spans.append((start, start+size)); seen.add(ident)
    if ledger.get('remaining_capacity') != CAP-sum(hi-lo for lo, hi in spans):
        raise StorageError('incorrect remaining capacity')


def validate_ledger(ledger):
    validate_layout(ledger)
    pairs = ledger.get('qualified')
    if not isinstance(pairs, list) or not pairs:
        raise StorageError('missing qualified executable pairs')
    native, expanded = set(), set()
    for pair in pairs:
        if not isinstance(pair, dict):
            raise StorageError('invalid executable pair')
        n, e = pair.get('native_sha256'), pair.get('expanded_sha256')
        if (any(not isinstance(h, str) or re.fullmatch('[0-9a-f]{64}', h) is None for h in (n, e)) or
                (n, 'earlier' in pair) in native or e in expanded or pair.get('header_end') not in (0x1410, 0x1460)):
            raise StorageError('invalid or duplicate executable pair')
        earlier_allocations(ledger, pair)
        native.add((n, 'earlier' in pair)); expanded.add(e)
    if {n for n, _ in native} & expanded:
        raise StorageError('ambiguous executable pair')


def pair_allocations(ledger, pair=None):
    """Allocations installed in one qualified image.

    A pair may list the allocation IDs its expanded image contains (profile eligibility).
    Without that list every ledger allocation is installed. Listed IDs must exist, be unique
    and include their dependencies.
    """
    entries = ledger['allocations']
    if pair is None or 'allocations' not in pair:
        return entries
    ids = pair['allocations']
    known = {a['id']: a for a in entries}
    if (not isinstance(ids, list) or len(set(map(repr, ids))) != len(ids) or
            any(not isinstance(i, str) or i not in known for i in ids)):
        raise StorageError('invalid allocation scope')
    chosen = set(ids)
    if any(d not in chosen for i in ids for d in known[i]['dependencies']):
        raise StorageError('allocation scope misses a dependency')
    return [a for a in entries if a['id'] in chosen]


def earlier_allocations(ledger, pair):
    """IDs of the allocations that hold their earlier payload in this image.

    An allocation that was corrected in place keeps the bytes of the release before it. A pair of that
    release lists it, so that its executable is still recognized and brought up to date.
    """
    if pair is None or 'earlier' not in pair:
        pair_allocations(ledger, pair)
        return set()
    ids, able = pair['earlier'], {a['id'] for a in pair_allocations(ledger, pair) if 'earlier_payload' in a}
    if not isinstance(ids, list) or not ids or any(not isinstance(i, str) or i not in able for i in ids) or len(set(ids)) != len(ids):
        raise StorageError('invalid earlier allocation')
    return set(ids)


def commands(data):
    """Strict load-command enumeration, independent of slice-relative address arithmetic."""
    try:
        if len(data)<32 or struct.unpack_from('<4I',data)!=(0xfeedfacf,0x100000c,0,2):
            raise StorageError('unsupported thin ARM64 executable')
        count, size = struct.unpack_from('<II', data, 16)
        end = 32+size
        if end>len(data) or count>size//8 or not count:
            raise StorageError('invalid command table')
        off=32; result=[]
        for _ in range(count):
            c,z=struct.unpack_from('<II',data,off)
            if c not in ALLOWED or z<8 or z%8 or off+z>end:
                raise StorageError('unsupported or malformed load command')
            result.append((c,off,z)); off+=z
        if off!=end:
            raise StorageError('invalid command table size')
        return result
    except struct.error as e:
        raise StorageError('truncated Mach-O') from e


def segments(data):
    result=[]
    for c,o,z in commands(data):
        if c!=0x19: continue
        if z<72 or z!=72+80*struct.unpack_from('<I',data,o+64)[0]:
            raise StorageError('invalid section table')
        name=bytes(data[o+8:o+24]).rstrip(b'\0').decode('ascii')
        v,vs,f,fs,mp,ip=struct.unpack_from('<QQQQii',data,o+24)
        if v%0x4000 or vs%0x4000 or (fs and f%0x4000) or fs>vs or f+fs>len(data) or (mp&6)==6 or (ip&6)==6:
            raise StorageError('invalid segment bounds or protections')
        for _,av,avs,af,afs,_,_ in result:
            if (v<av+avs and av<v+vs) or (fs and afs and f<af+afs and af<f+fs):
                raise StorageError('overlapping segments')
        result.append((name,v,vs,f,fs,mp,ip))
    if [s[0] for s in result] not in (['__PAGEZERO','__TEXT','__DATA','__LINKEDIT'], ['__PAGEZERO','__TEXT','__DATA','__FUPATCH','__LINKEDIT']):
        raise StorageError('unsupported segment inventory')
    if [s[1] for s in result]!=sorted(s[1] for s in result):
        raise StorageError('invalid segment order')
    return result


def file_offset(mapping, address, size, *, native_only=False):
    if type(address) is not int or type(size) is not int or size<=0:
        raise StorageError('invalid address range')
    hits=[f+address-v for name,v,vs,f,fs,mp,ip in mapping
          if fs and address>=v and size<=fs-(address-v)
          and (not native_only or name in ('__TEXT','__DATA'))]
    if len(hits)!=1:
        raise StorageError('address range is not in one file-backed segment')
    return hits[0]


def offset_fields(c):
    if c==0x80000022:return [8,16,24,32,40]
    if c==2:return [8,16]
    if c==11:return [32,40,48,56,64,72]
    if c in {0x26,0x29,0x2b,0x1d}:return [8]
    return []


def translate(command, delta):
    out=bytearray(command); c=struct.unpack_from('<I',out)[0]
    if c==0x19 and out[8:24].rstrip(b'\0')==b'__LINKEDIT':
        for k in (24,40):
            struct.pack_into('<Q',out,k,struct.unpack_from('<Q',out,k)[0]+delta)
    for k in offset_fields(c):
        v=struct.unpack_from('<I',out,k)[0]
        if v:
            if v<FILE+(CAP if delta<0 else 0):raise StorageError('metadata outside LINKEDIT')
            struct.pack_into('<I',out,k,v+delta)
    return out


def segment_command():
    # Full reserved instruction section: every unused word is deterministic BRK.
    return (struct.pack('<II16sQQQQiiII',0x19,152,b'__FUPATCH',VM,CAP,FILE,CAP,5,5,1,0)+
            struct.pack('<16s16sQQIIIIIIII',b'__text',b'__FUPATCH',VM,CAP,FILE,2,0,0,0x80000400,0,0,0))


def allocation_bytes(ledger, pair=None):
    validate_layout(ledger)
    out=bytearray(struct.pack('<I',0xd4200000)*(CAP//4))
    earlier=earlier_allocations(ledger,pair)
    for a in pair_allocations(ledger, pair):
        out[a['offset']:a['offset']+a['size']]=bytes.fromhex(a['earlier_payload' if a['id'] in earlier else 'payload'])
    return out


def expand_layout(data, ledger, header_end, pair=None):
    """Internal layout operation; engine callers must use pinned expand()."""
    cmds=commands(data); mapping=segments(data)
    if len(mapping)!=4 or mapping[-1][1:5]!=(VM,0xfc000,FILE,0xfa150):
        raise StorageError('unqualified LINKEDIT mapping')
    if (32+struct.unpack_from('<I',data,20)[0]!=header_end or header_end+COMMAND_SIZE>HEADER_LIMIT or
        any(data[header_end:header_end+COMMAND_SIZE]) or not any(c==0x19 and o==INSERT and data[o+8:o+18]==b'__LINKEDIT' for c,o,z in cmds)):
        raise StorageError('unqualified load-command capacity')
    out=bytearray(data[:FILE]+allocation_bytes(ledger,pair)+data[FILE:]); table=bytearray()
    for c,o,z in cmds:
        if o==INSERT:table+=segment_command()
        table+=translate(data[o:o+z],CAP)
    out[32:32+len(table)]=table
    struct.pack_into('<II',out,16,len(cmds)+1,len(table))
    segments(out)
    return bytes(out)


def expand(data, ledger, expected):
    validate_ledger(ledger)
    digest=sha(data)
    pair=next((x for x in ledger['qualified'] if x['native_sha256']==digest and x['expanded_sha256']==expected),None)
    if not pair:raise StorageError('unqualified native executable result')
    out=expand_layout(data,ledger,pair['header_end'],pair)
    if sha(out)!=expected:raise StorageError('expanded executable hash mismatch')
    return out


def normalize(data, ledger):
    """Recover only the exact pre-sign expanded result recorded by this manifest."""
    validate_ledger(ledger)
    digest=sha(data); pair=next((x for x in ledger['qualified'] if x['expanded_sha256']==digest),None)
    mapping=segments(data)
    if not pair:
        if len(mapping)!=4:raise StorageError('unqualified expanded executable')
        return data
    if len(mapping)!=5 or data[INSERT:INSERT+COMMAND_SIZE]!=segment_command() or data[FILE:FILE+CAP]!=allocation_bytes(ledger,pair):
        raise StorageError('expanded layout or allocation mismatch')
    cmds=commands(data); out=bytearray(data[:FILE]+data[FILE+CAP:]);table=bytearray()
    for c,o,z in cmds:
        if o==INSERT:continue
        table+=translate(data[o:o+z],-CAP)
    end=32+len(table)
    if end!=pair['header_end']:raise StorageError('recovered header mismatch')
    out[32:end]=table;out[end:end+COMMAND_SIZE]=bytes(COMMAND_SIZE)
    struct.pack_into('<II',out,16,len(cmds)-1,len(table));out=bytes(out)
    if sha(out)!=pair['native_sha256'] or expand(out,ledger,digest)!=data:
        raise StorageError('noncanonical expanded executable')
    return out
