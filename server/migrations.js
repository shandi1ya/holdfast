'use strict';
// Append only. Existing deployments already record schema 1.
const steps=[
  'CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0, json TEXT NOT NULL, PRIMARY KEY (col, id))',
  'CREATE INDEX IF NOT EXISTS docs_collection_order ON docs(col,ord)',
  `CREATE TABLE IF NOT EXISTS mail_failures (
    id TEXT PRIMARY KEY, failed_at INTEGER NOT NULL, attempts INTEGER NOT NULL,
    reason TEXT NOT NULL CHECK(reason IN ('exhausted','overload','shutdown'))
  )`
];
function migrate(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS schema_info (key TEXT PRIMARY KEY, value TEXT)');
    const row=db.prepare("SELECT value FROM schema_info WHERE key='schema'").get();
    const version=row?Number(row.value):0;
    if (!Number.isInteger(version) || version<0 || version>steps.length || (row && version===0))
      throw Error('Unsupported Holdfast database version');
    for (let i=version;i<steps.length;i++) {
      db.exec(steps[i]);
      db.prepare("INSERT OR REPLACE INTO schema_info(key,value) VALUES ('schema',?)").run(String(i+1));
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
module.exports={migrate};
