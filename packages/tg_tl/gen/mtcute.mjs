// TL serialization by mtcute's packages, over the same schema file as tg_tl. It is the independent
// implementation that the vectors come from: parser, constructor ids and writer are all mtcute's.

import { readFileSync } from 'node:fs'
import { TlBinaryWriter, TlSerializationCounter } from '@mtcute/tl-runtime'
import {
  computeConstructorIdFromEntry,
  generateWriterCodeForTlEntries,
  parseFullTlSchema,
  parseTlToEntries,
} from '@mtcute/tl-utils'
import Long from 'long'

export { Long }

const source = readFileSync(new URL('./telegram_api.tl', import.meta.url), 'utf8')

export const entries = parseTlToEntries(source, { panicOnError: true }).filter((e) => e.name !== 'vector')
export const schema = parseFullTlSchema(entries)

// Declarations whose id in the file is not the CRC32 of their text: TDLib keeps the ids of the
// real protocol where its spelling differs. tg_tl uses the ids of the file.
export const idMismatches = entries
  .filter((e) => computeConstructorIdFromEntry(e) !== e.id)
  .map((e) => e.name)

const code = generateWriterCodeForTlEntries(entries, { variableName: 'w', includeFlags: false })
const writers = new Function(`${code};return w;`)()
writers._staticSize = {}

// mtcute sizes a bare vector as if it had its id, so its buffer can end in four unused bytes. Only
// the written part is a value.
function written(size, write) {
  const writer = TlBinaryWriter.manual(size)
  writer.objectMap = writers
  write(writer)
  return writer.uint8View.subarray(0, writer.pos)
}

export function serialize(object) {
  const size = TlSerializationCounter.countNeededBytes(writers, object)
  return written(size, (writer) => writer.object(object))
}

export function serializeVector(objects) {
  const count = new TlSerializationCounter(writers)
  count.vector(count.object, objects)
  return written(count.count, (writer) => writer.vector(writer.object, objects))
}

export const hex = (bytes) => Buffer.from(bytes).toString('hex')

export const camel = (name) => name.replace(/_([a-zA-Z])/g, (_, c) => c.toUpperCase())
