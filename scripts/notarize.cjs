// Conditional Apple Developer Notarization Hook for electron-builder afterSign
// Automatically skips during local unsigned development builds.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function notarizeApp(context) {
  const { electronPlatformName, appOutDir } = context;
  if (electronPlatformName !== 'darwin') return;

  const appleId = process.env.APPLE_ID;
  const applePassword = process.env.APPLE_APP_SPECIFIC_PASSWORD;
  const teamId = process.env.APPLE_TEAM_ID;

  if (!appleId || !applePassword || !teamId) {
    console.log(
      '[PROJECT C.U.R.E.] Skipping Apple notarization (set APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID to enable).'
    );
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(appOutDir, `${appName}.app`);
  const zipPath = path.join(appOutDir, `${appName}-notarize.zip`);

  console.log(`[PROJECT C.U.R.E.] Submitting ${appPath} to Apple Notary Service...`);
  execFileSync('ditto', ['-c', '-k', '--keepParent', appPath, zipPath], { stdio: 'inherit' });
  execFileSync(
    'xcrun',
    [
      'notarytool',
      'submit',
      zipPath,
      '--apple-id',
      appleId,
      '--password',
      applePassword,
      '--team-id',
      teamId,
      '--wait',
    ],
    { stdio: 'inherit' }
  );
  execFileSync('xcrun', ['stapler', 'staple', appPath], { stdio: 'inherit' });
  console.log('[PROJECT C.U.R.E.] Apple notarization and ticket stapling succeeded.');
};
