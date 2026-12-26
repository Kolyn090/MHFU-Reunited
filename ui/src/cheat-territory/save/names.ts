/** English names. An entry is null if the game has no name for the id. */
export interface NameTables {
  items: (string | null)[]
  equipment: Record<string, (string | null)[]>
  monsters: (string | null)[]
  weaponClasses: (string | null)[]
  awards: (string | null)[]
}

export interface Name { text: string; id: number; known: boolean }

const make = (found: string | null | undefined, kind: string, id: number): Name =>
  found ? { text: found, id, known: true } : { text: `Unknown ${kind}`, id, known: false }

/** Looks names up. An id without a name is reported as unknown and never replaced by a guess. */
export class Names {
  private readonly tables: NameTables | undefined
  constructor(tables: NameTables | undefined) { this.tables = tables }
  item(id: number): Name { return make(this.tables?.items[id], 'item', id) }
  monster(id: number): Name { return make(this.tables?.monsters[id], 'monster', id) }
  weaponClass(id: number): Name { return make(this.tables?.weaponClasses[id], 'weapon class', id) }
  award(id: number): Name { return make(this.tables?.awards[id], 'award', id) }
  equipment(type: number, id: number): Name {
    const table = this.tables?.equipment[String(type)]
    return make(table?.[id], table || type <= 6 ? 'equipment' : `equipment of type ${type}`, id)
  }
}
