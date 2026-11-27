declare module 'archiver' {
  import type { Readable, Writable } from 'stream'

  export interface ArchiverOptions {
    store?: boolean
    zlib?: { level?: number }
  }

  export interface Archiver extends Readable {
    pipe<T extends Writable>(destination: T): T
    append(source: Readable | Buffer | string, data: { name: string }): this
    finalize(): Promise<void>
    abort(): this
  }

  function archiver(format: 'zip' | 'tar', options?: ArchiverOptions): Archiver
  namespace archiver {
    export { archiver as default }
  }
  export = archiver
}
