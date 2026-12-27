/** Names of the game. An entry is null if the game has no name for the id. */
export interface NameTables {
  items: (string | null)[]
  equipment: Record<string, (string | null)[]>
  monsters: (string | null)[]
  weaponClasses: (string | null)[]
  awards: (string | null)[]
}

export interface Name { text: string; id: number; known: boolean }

export type UnknownKind = 'item' | 'equipment' | 'type' | 'monster' | 'weapon' | 'award'
/** The text for an id without a name. `number` is the type for `type`, and otherwise the id. */
export type UnknownText = (kind: UnknownKind, number: number) => string

/** Looks names up. An id without a name is reported as unknown and never replaced by a guess. */
export class Names {
  private readonly tables: NameTables | undefined
  private readonly unknown: UnknownText
  constructor(tables: NameTables | undefined, unknown: UnknownText = (kind) => kind) {
    this.tables = tables
    this.unknown = unknown
  }
  private make(found: string | null | undefined, kind: UnknownKind, id: number, number = id): Name {
    return found ? { text: found, id, known: true } : { text: this.unknown(kind, number), id, known: false }
  }
  item(id: number): Name { return this.make(this.tables?.items[id], 'item', id) }
  monster(id: number): Name { return this.make(this.tables?.monsters[id], 'monster', id) }
  weaponClass(id: number): Name { return this.make(this.tables?.weaponClasses[id], 'weapon', id) }
  award(id: number): Name { return this.make(this.tables?.awards[id], 'award', id) }
  equipment(type: number, id: number): Name {
    const table = this.tables?.equipment[String(type)]
    return this.make(table?.[id], table || type <= 6 ? 'equipment' : 'type', id, type)
  }
}
