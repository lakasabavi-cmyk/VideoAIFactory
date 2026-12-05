// Khai báo kiểu tối thiểu cho sql.js (bản wasm-inline, một file JS duy
// nhất để esbuild gói vào main.cjs không cần file .wasm rời).
declare module 'sql.js/dist/sql-wasm-inline.js' {
  export interface SqlJsStatement {
    bind(values?: unknown[]): boolean
    step(): boolean
    getAsObject(): Record<string, unknown>
    free(): boolean
  }
  export interface SqlJsDatabase {
    run(sql: string, params?: unknown[]): void
    prepare(sql: string): SqlJsStatement
    exec(sql: string): { columns: string[]; values: unknown[][] }[]
    export(): Uint8Array
    close(): void
  }
  export interface SqlJsStatic {
    Database: new (data?: Uint8Array) => SqlJsDatabase
  }
  const initSqlJs: () => Promise<SqlJsStatic>
  export default initSqlJs
}
