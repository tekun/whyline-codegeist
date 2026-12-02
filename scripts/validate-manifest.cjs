// Offline manifest validation with the official @forge/manifest validator bundled
// in the Forge CLI (forge lint needs a login; this does not).
// Usage: node scripts/validate-manifest.cjs [path-to-@forge/manifest]
const path = require('path');
const lib = process.argv[2] || process.env.FORGE_MANIFEST_LIB ||
  'C:/Users/Administrator/tools/node22/node_modules/@forge/cli/node_modules/@forge/manifest';
process.chdir(path.join(__dirname, '..'));
require(lib).validate(false, 'manifest.yml').then((r) => {
  console.log('manifest valid:', r.success);
  for (const e of r.errors || []) console.log(`- [${e.level}] ${e.message} line ${e.line ?? '?'}`);
  process.exit(r.success ? 0 : 1);
});
