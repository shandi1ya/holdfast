const path = require('node:path');
const { restore } = require('../server/snapshots');
process.umask(0o077);
if (process.argv.length !== 4) throw new Error('Usage: node scripts/restore.js SNAPSHOT.db NEW_DIRECTORY');
const count = restore(path.resolve(process.argv[2]), path.resolve(process.argv[3]));
console.log('Restored verified database and ' + count + ' files to a new directory. Check before switching DATA_DIR.');
