const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const identity = require('../../comparison-identity.js');
const file = path.join(__dirname, '../../futures-listing-aliases.json');
const aliases = identity.listingNameAliases();
if (process.argv.includes('--write')) fs.writeFileSync(file, JSON.stringify(aliases, null, 2) + '\n');
else assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), aliases, 'futures listing names must use the shared verified identity aliases');
