// Lucerna – Ad-hoc-Signatur für den Mac (ohne Apple-Entwicklerkonto).
// Ohne Signatur verweigern Apple-Silicon-Macs den Start. Läuft nach dem Packen, vor dem DMG.
const { execFileSync } = require('child_process');
const path = require('path');
exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app');
  console.log('  Ad-hoc-Signatur:', app);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
