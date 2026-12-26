"""Executable storage format v1 and the iPad Air M2 inventory and right-side controller allocations.

Uses the original decrypted arm64 executable from MHFU_GOLDEN (skipped when absent).
"""
import copy
import hashlib
import os
import unittest

from tests.common import ORIG_BIN, have
from mhfu_patch import engine, manifest
from mhfu_patch import executable_storage as storage

INVENTORY = 'ipad.inventory-layout'
CONTROLLER = 'ipad.right-controller'
OPERATIONS = 'ipad.inventory-operations'
# id, feature, offset, size, alignment, dependencies, payload SHA-256
ALLOCATIONS = [
    (INVENTORY, 'ipad-inventory', 0, 3996, 16, [],
     'ad34f4b0e6153da8c04a0ecf42c18ddf6932013ff94479ddd04be6acd5d8bdab'),
    (CONTROLLER, 'ipad-right-controller', 4000, 4820, 16, [], '4e3ce951beba1fb3dc0feb7868b3cda9dafb63988c2bd89401a5529d9336cbf5'),
    (OPERATIONS, 'ipad-inventory', 8832, 1540, 16, [INVENTORY], '37d2db51b635a8a41e6b11cf521be7d8d74e0fd2bf1ac373be29b7dd0be1e0b9'),
]
# Item Box helper of the releases before the Combine correction, which kept its place and size.
EARLIER_OPERATIONS = '9a0f7556c9eb63eaeb2c112c581b06a91f055fec809bc2bc0efc971b186591a5'
USED = 3996 + 4820 + 1540
# iPad Air M2 executable with the Gallery, Guild Card and Combine corrections.
IPAD_RESULT = 'ba0de4ef73a58a29aadbb43546bc222ca0c6dd3005a916c4881a7a7a972e074a'
IPAD_NATIVE = 'e384d86447850c0b011ca8b16f64a13d86b9f8e11a4d5a35071b51b97ba4c927'
# Results of the release with the Gallery corrections and with the Guild Card correction on the iPad only.
PUBLISHED = {
    'iphone11-xr': ('d30773ce036b1436c4b866c02c5f66e014c08953dfb2d949371babf26cfba5f0',
        '4061b97d581acabd89a94e93688865e716699f6724e04c4cd6bc58bf509d1376'),
    'iphone11-pro': ('52e391c799f221c7a25cc57baec6b995cce3f4769f8bb3cde165f2dfdde3d2bf',
        '97687e98aa5f6f5f895c69e3fbf6a540c2249c0853cad161d312310c01e527f3'),
    'iphone12-14': ('57b35131e02e5b4e36d24e5a3a619ba9342000134dfde1142f59d9a20a6841bb',
        '6f5f3b998f2052bd2bd5138a702c815b7641b286bf7ebc155a39078e7bb44798'),
    'iphone14pro-15': ('b424f0aeb65734cf36593564c5f1471d797a874eeee9b8af64f465b641702e08',
        '325bea923ee4c01dd07b1c39374455054ea75183d0bf50e4d89153805ac4f083'),
    'iphone14-15-promax': ('2f19529a05164ce58cb3ae052b23dd1fdb58c421d042f65cbd1f0be975b70621',
        '09948a630a8348ce6186233260071cf04d136ba0ba43b19b1ec995c96c1967fa'),
    'iphone16-17': ('b424f0aeb65734cf36593564c5f1471d797a874eeee9b8af64f465b641702e08',
        '325bea923ee4c01dd07b1c39374455054ea75183d0bf50e4d89153805ac4f083'),
    'ipad-air-m2': ('e384d86447850c0b011ca8b16f64a13d86b9f8e11a4d5a35071b51b97ba4c927',
        '898775c9a3394505205ea4f6f0ee30a942053292fbd779a38d96bb18a67f14f9'),
}
# Results of the release before the Gallery and Guild Card corrections (native, with storage), still accepted as upgrade inputs.
RELEASED = {
    'iphone11-xr': ('97a805b87e21d3fd12cfb1220181a6314bb7dcd310f13db7a3c08c497420f67b',
        'de0b24a9564926c0e9b21dcdf9e54ccd80fe002e92247a45a0efaccc414cd891'),
    'iphone11-pro': ('c3443f81c0d578e8aa68dfe8323c9f376ac27c737d344b1c4b70a1cc3b940870',
        'e1960b2745b45c57ce8df4ee0c2552ff98843f2ec55810aea1961309a4faa006'),
    'iphone12-14': ('35889672ad22f980d39db24f956cbac237f194ffae60fc90d35b5965230efe7d',
        '23570e8723a4ec6152a72f3653c0c73413d229b8da80b65d04e1968dfd400e3a'),
    'iphone14pro-15': ('a9f37731bbe59df9f4a7e30c1fffb1a45bf20213656ceb4cf70b7e8f9ac34252',
        '0678898cc06b74a9c7bfe02e284c7a7709d5a3c3605c2ec6fb32662324e56c90'),
    'iphone14-15-promax': ('88b70c8bcc999586842d790bc5fcb2bb49882e255aa33812cd31439a82760910',
        'b4f009fb8b799548a525e014e1d80148de145b29232036feb1e72becd838e4b7'),
    'iphone16-17': ('a9f37731bbe59df9f4a7e30c1fffb1a45bf20213656ceb4cf70b7e8f9ac34252',
        '0678898cc06b74a9c7bfe02e284c7a7709d5a3c3605c2ec6fb32662324e56c90'),
    'ipad-air-m2': ('4559e428082d026484d367f3f92b5afbfdc8a9fddfa3a70b6e192236f01bd54e',
        'e2974bef01d23e76f8161fd0c679cdf121aa2299f577ea92823a032509d57d4d'),
}
CORRECTIONS = ('gallery', 'guild-card')
# Results of the release before that one, also accepted.
PREVIOUS = {
    'iphone11-xr': ('66cf265f25434b525eaf59c6792bd1326b5462de3644bec5faba9373f5122332',
                    'e358c36e7025118317a9355ddaa88dfc0f5037f1ffa4a89e90d32d2471f59ca9'),
    'iphone11-pro': ('e1be94e0a296cac834b67877176edf9f18cf9e54aa57bc63fd927c0f06975529',
                     'd00cc6ed725c7fcbefeea83cbeb0693931a016b31c8d0c8fb4db3a69a8c74201'),
    'iphone12-14': ('764b6619fef870640d41af16f6fa46eadc27e3443f14760f6eaacb0edf5e4493',
                    '3874244d7093c06fc6f2c9fba2fefe8132c27ce11a4992083d4b123bfeddb356'),
    'iphone14pro-15': ('b4f4ae413830bf84645cea13dbf94bb7400eb428b126bce2f442ffecc2fed560',
                       '8260082ab5dc05f4f1447815af5caf0e6d4e11ab708c631d87ba6830f4002340'),
    'iphone14-15-promax': ('98f18641a1f203ac240a1febcf30b94938e7e700b45a297a35599b922091cd48',
                           '3cc86905f8f7d94ce59094c0da52878c9b5ec311c7a727cd5b0682a4cc491628'),
    'iphone16-17': ('b4f4ae413830bf84645cea13dbf94bb7400eb428b126bce2f442ffecc2fed560',
                    '8260082ab5dc05f4f1447815af5caf0e6d4e11ab708c631d87ba6830f4002340'),
    'ipad-air-m2': ('5b772ca46dfa27b387cc7b62e0a73910ed8c2b43f6917f51d62af0e89cfdb1f8',
                    '43d6ec9c66cf6e3f644924d9c7126915f3e4cb2d77ab45a787420224973bb1c6'),
}
# iPad results of the release before the inventory layout.
LEGACY_IPAD_NATIVE = 'd1b7ac193effccff6611da208479be188c109909a3cb8acd7257f7a021b19b30'
LEGACY_IPAD_EXPANDED = 'ea3d5ecc59d63edd526eb8b0cada20e8ed35b2b3f0e29bcce738d42a2468bd3f'
COLON = 0x3acb2c
BRK = bytes.fromhex('000020d4')


def ipad(m):
    return next(p for p in m['profiles'] if p['id'] == 'ipad-air-m2')


def inventory_steps(m):
    return [s for s in ipad(m)['steps'] if s['feature'] == 'ipad-inventory']


def hall_on_ipad_only(m):
    """Before the corrective release only the iPad profile had the Online Guild step."""
    hall = [s for s in m['binary_steps'] if s['feature'] == 'online-guild']
    assert len(hall) == 1
    m['binary_steps'] = [s for s in m['binary_steps'] if s not in hall]
    ipad(m)['steps'] += hall


def published_manifest(m):
    """The manifest steps and pins of the release before the Combine correction and the iPhone Guild Card and Online Guild corrections."""
    m = copy.deepcopy(m)
    hall_on_ipad_only(m)
    card = [s for s in m['binary_steps'] if s['feature'] == 'guild-card']
    m['binary_steps'] = [s for s in m['binary_steps'] if s not in card]
    ipad(m)['steps'] += card
    for p in m['profiles']:
        p['native_result_sha256'], p['result_sha256'] = PUBLISHED[p['id']]
    return m


def released_manifest(m):
    """The manifest steps and pins of the release before the Gallery and Guild Card corrections."""
    m = copy.deepcopy(m)
    hall_on_ipad_only(m)
    m['binary_steps'] = [s for s in m['binary_steps'] if s['feature'] not in CORRECTIONS]
    for p in m['profiles']:
        p['steps'] = [s for s in p['steps'] if s['feature'] not in CORRECTIONS]
        p['native_result_sha256'], p['result_sha256'] = RELEASED[p['id']]
    return m


def previous_manifest(m):
    """The manifest steps and pins of the release before the released one."""
    m = released_manifest(m)
    m['binary_steps'] = [s for s in m['binary_steps'] if s['feature'] != 'status-resistance-colons']
    target = ipad(m)
    target['steps'] = [s for s in target['steps'] if s['feature'] != 'ipad-right-controller'
                       and not s['id'].startswith(('ipad.inventory.dialog-touch.', 'ipad.inventory.quantity-touch.'))]
    for step in target['steps']:
        if step['id'] == 'ipad.hamburger.hook' or step['feature'] == 'ipad-inventory':
            step['replace'] = step.get('expect_alternatives', [step['replace']])[-1]
    for p in m['profiles']:
        p['native_result_sha256'], p['result_sha256'] = PREVIOUS[p['id']]
    return m


def legacy_manifest(m):
    """The iPad steps and pins of the release before the inventory layout."""
    m = previous_manifest(m)
    ipad(m)['steps'] = [s for s in ipad(m)['steps'] if s['feature'] != 'ipad-inventory']
    ipad(m)['native_result_sha256'], ipad(m)['result_sha256'] = LEGACY_IPAD_NATIVE, LEGACY_IPAD_EXPANDED
    return m


class LedgerTest(unittest.TestCase):
    def setUp(self):
        self.m = manifest.load_set()
        self.l = self.m['executable_storage']

    def test_allocation(self):
        self.assertEqual([(a['id'], a['feature'], a['offset'], a['size'], a['alignment'], a['dependencies'],
                           hashlib.sha256(bytes.fromhex(a['payload'])).hexdigest())
                          for a in self.l['allocations']], ALLOCATIONS)
        earlier = {a['id']: hashlib.sha256(bytes.fromhex(a['earlier_payload'])).hexdigest() for a in self.l['allocations'] if 'earlier_payload' in a}
        self.assertEqual(earlier, {OPERATIONS: EARLIER_OPERATIONS})
        self.assertEqual(self.l['remaining_capacity'], storage.CAP - USED)
        self.assertEqual(len(inventory_steps(self.m)), 19)

    def test_scope_only_ipad(self):
        results = {p['result_sha256']: p['id'] for p in self.m['profiles']}
        for pair in self.l['qualified']:
            if results.get(pair['expanded_sha256']) == 'ipad-air-m2':
                self.assertEqual(pair['allocations'], [INVENTORY, CONTROLLER, OPERATIONS])
            elif pair['expanded_sha256'] in results or pair['expanded_sha256'] == LEGACY_IPAD_EXPANDED:
                self.assertEqual(pair['allocations'], [])
        scopes = {pair['expanded_sha256']: pair['allocations'] for pair in self.l['qualified']}
        for name, (_, expanded) in PREVIOUS.items():
            self.assertEqual(scopes[expanded], [INVENTORY] if name == 'ipad-air-m2' else [])

    def test_invalid_scope_rejected(self):
        for bad in (['missing'], [INVENTORY, INVENTORY], 'x', [1]):
            ledger = copy.deepcopy(self.l)
            ledger['qualified'][0]['allocations'] = bad
            with self.subTest(bad=bad), self.assertRaises(storage.StorageError):
                storage.validate_ledger(ledger)
        ledger = copy.deepcopy(self.l)
        ledger['allocations'].append(dict(id='dep', feature='fixture', offset=storage.CAP - 4, size=4, alignment=4,
                                          dependencies=[INVENTORY], payload='1f2003d5'))
        ledger['remaining_capacity'] -= 4
        ledger['qualified'][0]['allocations'] = ['dep']
        with self.assertRaises(storage.StorageError):
            storage.validate_ledger(ledger)

    def test_earlier_payload(self):
        """Only the images of the releases before the Combine correction hold the earlier Item Box helper."""
        listed = {q['expanded_sha256']: q['earlier'] for q in self.l['qualified'] if 'earlier' in q}
        self.assertEqual(listed, {pins['ipad-air-m2'][1]: [OPERATIONS] for pins in (PUBLISHED, RELEASED)})
        pair = next(i for i, q in enumerate(self.l['qualified']) if 'earlier' in q)
        for bad in ([], 'x', [1], ['missing'], [INVENTORY], [OPERATIONS, OPERATIONS]):
            ledger = copy.deepcopy(self.l)
            ledger['qualified'][pair]['earlier'] = bad
            with self.subTest(bad=bad), self.assertRaises(storage.StorageError):
                storage.validate_ledger(ledger)
        for bad in ('', 'zz', 5, None, self.l['allocations'][2]['payload']):
            ledger = copy.deepcopy(self.l)
            ledger['allocations'][2]['earlier_payload'] = bad
            with self.subTest(payload=str(bad)[:8]), self.assertRaises(storage.StorageError):
                storage.validate_ledger(ledger)
        ledger = copy.deepcopy(self.l)                                   # a second current image of the same native program
        ledger['qualified'].append({**ledger['qualified'][-1], 'expanded_sha256': '1' * 64})
        with self.assertRaises(storage.StorageError):
            storage.validate_ledger(ledger)

    def test_overlapping_allocation_rejected(self):
        ledger = copy.deepcopy(self.l)
        ledger['allocations'].append(dict(id='overlap', feature='fixture', offset=16, size=4, alignment=4,
                                          dependencies=[], payload='1f2003d5'))
        ledger['remaining_capacity'] -= 4
        with self.assertRaises(storage.StorageError):
            storage.validate_ledger(ledger)

    def test_unqualified_manifest_result_rejected(self):
        m = copy.deepcopy(self.m)
        ipad(m)['result_sha256'] = '0' * 64
        with self.assertRaises(manifest.ManifestError):
            manifest.validate(m)


@unittest.skipUnless(have(ORIG_BIN), 'golden binary not available')
class StorageBinaryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(ORIG_BIN, 'rb') as fh:
            cls.orig = fh.read()
        cls.m = manifest.load_set()
        cls.out = {p['id']: engine.apply_steps(cls.orig, cls.m, profile=p['id'])[0] for p in cls.m['profiles']}

    def test_results_segment_and_scope(self):
        for p in self.m['profiles']:
            out = self.out[p['id']]
            with self.subTest(profile=p['id']):
                self.assertEqual(storage.sha(out), p['result_sha256'])
                self.assertEqual(len(out), len(self.orig) + storage.CAP)
                self.assertEqual([s[0] for s in storage.segments(out)],
                                 ['__PAGEZERO', '__TEXT', '__DATA', '__FUPATCH', '__LINKEDIT'])
                segment = out[storage.FILE:storage.FILE + storage.CAP]
                if p['id'] == 'ipad-air-m2':
                    expected = bytearray(BRK * (storage.CAP // 4))
                    for a in self.m['executable_storage']['allocations']:
                        expected[a['offset']:a['offset'] + a['size']] = bytes.fromhex(a['payload'])
                    self.assertEqual(segment, bytes(expected))
                else:
                    self.assertEqual(segment, BRK * (storage.CAP // 4))
        self.assertEqual(storage.sha(self.out['ipad-air-m2']), IPAD_RESULT)
        self.assertEqual(ipad(self.m)['native_result_sha256'], IPAD_NATIVE)

    def test_corrections_change_only_their_words(self):
        """Every profile gains the Gallery and Guild Card words, and the iPhones the Online Guild word. The iPad also gets the corrected Item Box helper, in the same place."""
        released = released_manifest(self.m)
        for p in self.m['profiles']:
            with self.subTest(profile=p['id']):
                changed = bytearray(engine.apply_steps(self.orig, released, profile=p['id'])[0])
                self.assertEqual(storage.sha(bytes(changed)), RELEASED[p['id']][1])
                steps = [s for s in self.m['binary_steps'] + p['steps'] if s['feature'] in CORRECTIONS]
                self.assertEqual(sum(len(s['replace']) // 2 for s in steps), 80)
                if p['id'] != 'ipad-air-m2':
                    steps += [s for s in self.m['binary_steps'] if s['feature'] == 'online-guild']
                for s in steps:
                    off = int(s['vaddr'], 16) - 0x100000000
                    self.assertEqual(changed[off:off + len(s['expect']) // 2].hex(), s['expect'])
                    changed[off:off + len(s['replace']) // 2] = bytes.fromhex(s['replace'])
                if p['id'] == 'ipad-air-m2':
                    a = next(a for a in self.m['executable_storage']['allocations'] if a['id'] == OPERATIONS)
                    off = storage.FILE + a['offset']
                    self.assertEqual(changed[off:off + a['size']].hex(), a['earlier_payload'])
                    changed[off:off + a['size']] = bytes.fromhex(a['payload'])
                self.assertEqual(bytes(changed), self.out[p['id']])

    def test_only_listed_steps_change_the_previous_release(self):
        """iPhone results gain only the colon words; iPad also gains its hook words."""
        before, released = previous_manifest(self.m), released_manifest(self.m)
        for p in released['profiles']:
            with self.subTest(profile=p['id']):
                old = engine.apply_steps(self.orig, before, profile=p['id'])[0]
                self.assertEqual(storage.sha(old), PREVIOUS[p['id']][1])
                old = storage.normalize(old, self.m['executable_storage'])
                new = storage.normalize(engine.apply_steps(self.orig, released, profile=p['id'])[0], self.m['executable_storage'])
                self.assertEqual(storage.sha(new), p['native_result_sha256'])
                changed = bytearray(old)
                changed[COLON:COLON + 8] = bytes.fromhex('a80900f008d946bd')
                if p['id'] == 'ipad-air-m2':
                    previous = {s['id']: s['replace'] for s in ipad(before)['steps']}
                    for step in p['steps']:
                        if previous.get(step['id']) != step['replace']:
                            self.assertEqual(len(step['replace']), 8)
                            off = int(step['vaddr'], 16) - 0x100000000
                            changed[off:off + 4] = bytes.fromhex(step['replace'])
                self.assertEqual(bytes(changed), new)

    def test_hooks_reach_their_allocation(self):
        scope = {a['id']: (storage.VM + a['offset'], storage.VM + a['offset'] + a['size'])
                 for a in self.m['executable_storage']['allocations']}
        steps = [s for s in ipad(self.m)['steps'] if s['feature'] in ('ipad-inventory', 'ipad-right-controller')
                 or s['id'] == 'ipad.hamburger.hook']
        self.assertEqual(len(steps), 23)
        reached = {name: 0 for name in scope}
        for step in steps:
            word = int.from_bytes(bytes.fromhex(step['replace']), 'little')
            self.assertIn(word >> 26, (0b100101, 0b000101), step['id'])  # BL or B
            imm = word & 0x3ffffff
            imm = imm - (1 << 26) if imm >> 25 else imm
            target = int(step['vaddr'], 16) + imm * 4
            names = [name for name, (start, end) in scope.items() if start <= target < end]
            self.assertEqual(len(names), 1, step['id'])
            reached[names[0]] += 1
        self.assertEqual(reached, {INVENTORY: 9, CONTROLLER: 4, OPERATIONS: 10})

    def test_idempotent_and_upgrades(self):
        ledger = self.m['executable_storage']
        previous, legacy = previous_manifest(self.m), legacy_manifest(self.m)
        for p in self.m['profiles']:
            target = self.out[p['id']]
            old = engine.apply_steps(self.orig, previous, profile=p['id'])[0]
            published = engine.apply_steps(self.orig, released_manifest(self.m), profile=p['id'])[0]
            latest = engine.apply_steps(self.orig, published_manifest(self.m), profile=p['id'])[0]
            self.assertEqual(storage.sha(latest), PUBLISHED[p['id']][1])
            sources = {'result': target, 'published': latest, 'published native': storage.normalize(latest, ledger), 'released': published, 'released native': storage.normalize(published, ledger), 'native': storage.normalize(target, ledger),
                       'previous': old, 'previous native': storage.normalize(old, ledger)}
            if p['id'] == 'ipad-air-m2':
                sources['before inventory'] = engine.apply_steps(self.orig, legacy, profile=p['id'])[0]
                self.assertEqual(storage.sha(sources['before inventory']), LEGACY_IPAD_EXPANDED)
            for name, source in sources.items():
                with self.subTest(profile=p['id'], input=name):
                    self.assertEqual(manifest.classify(self.m, storage.sha(source)),
                                     'result' if name == 'result' else 'intermediate')
                    self.assertEqual(engine.apply_steps(source, self.m, profile=p['id'])[0], target)

    def test_damaged_or_unknown_inputs_rejected(self):
        good = self.out['ipad-air-m2']
        hooks = [int(s['vaddr'], 16) - 0x100000000 for s in ipad(self.m)['steps'][14:]]
        payloads = [storage.FILE + a['offset'] + x for a in self.m['executable_storage']['allocations']
                    for x in (0, a['size'] - 1)]
        for at in (COLON, *hooks, *payloads, storage.FILE + storage.CAP - 1):
            bad = bytearray(good)
            bad[at] ^= 1
            bad = bytes(bad)
            m = copy.deepcopy(self.m)
            m['slice']['intermediate_sha256'].append(storage.sha(bad))
            with self.subTest(offset=hex(at)), self.assertRaises((engine.PatchError, engine.StepMismatch)):
                engine.apply_steps(bad, m, profile='ipad-air-m2')
            with self.subTest(offset=hex(at), manifest='unchanged'), self.assertRaises(engine.PatchError):
                engine.apply_steps(bad, self.m, profile='ipad-air-m2')
        with self.assertRaises(engine.PatchError):
            engine.apply_steps(self.orig[:-1] + b'\1', self.m, profile='ipad-air-m2')

    def test_iphone_profiles_have_no_ipad_steps(self):
        for p in self.m['profiles']:
            if p['id'] != 'ipad-air-m2':
                self.assertFalse([s for s in p['steps'] if s['feature'].startswith('ipad-')])


if __name__ == '__main__':
    unittest.main()
