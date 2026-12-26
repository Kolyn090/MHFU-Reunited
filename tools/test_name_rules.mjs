// The rules for hunter names in the Save Editor, and the form of its word files. No other file is needed.   node --test tools/test_name_rules.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const folder = new URL('../ui/src/cheat-territory/save/', import.meta.url)
const { SIGNS, fingerprint, nameError, nameWords, simplify } = await import(new URL('nameRules.ts', folder).href)
const read = async (name) => JSON.parse(await readFile(new URL(name, folder), 'utf8'))
const [lists, prints] = await Promise.all([read('nameWords.json'), read('nameFingerprints.json')])
const words = nameWords(lists, prints)

test('every entry can match: simplified form, at most 8 characters, only once', () => {
  const entries = [...lists.always, ...lists.words]
  for (const entry of [...entries, ...lists.exceptions]) assert.ok(entry && entry.length <= 8 && simplify(entry, SIGNS) === entry, JSON.stringify(entry))
  assert.equal(new Set(entries).size, entries.length)
  const numbers = [...prints.always, ...prints.words]
  assert.equal(new Set(numbers).size, numbers.length)
  for (const entry of entries) assert.ok(!numbers.includes(fingerprint(entry)), entry)
})

test('every entry is refused, and every exception is permitted', () => {
  for (const entry of [...lists.always, ...lists.words]) assert.notEqual(nameError(entry, words), '', entry)
  for (const name of lists.exceptions) assert.equal(nameError(name, words), '', name)
})

test('characters and length', () => {
  for (const name of ['A', 'Hunter 1', 'キンブレ', 'ひらがな漢字', 'ﾊﾝﾀｰ', '猎人小龙', '獵人小龍', '一二三四五六七八']) assert.equal(nameError(name, words), '', name)
  for (const [name, message] of [['', /Enter/], ['123456789', /at most 8/], [' \u3000', /spaces/], ['é', /not supported/], ['한국', /not supported/], ['😀', /not supported/], ['a\u200bb', /not supported/]]) {
    assert.match(nameError(name, words), message, JSON.stringify(name))
  }
  assert.match(nameError('Hunter', null), /not available/)
})

test('other spellings of a word, with made-up words', () => {
  const own = nameWords({ always: ['龙虾'], words: ['bad', 'b$d', 'ばか'], exceptions: ['badge'] }, { always: [fingerprint('worse')], words: [fingerprint('odd')] })
  for (const name of ['xBADx', 'b a.d', 'ｂａｄ', 'b$d', 'バカ', 'ﾊﾞｶ', '龙 虾', 'badbadge', 'W.orse', 'xodd']) assert.match(nameError(name, own), /not allowed/, name)
  for (const name of ['badge', 'BADGE 1', 'はか', 'b d', 'wors']) assert.equal(nameError(name, own), '', name)
})
