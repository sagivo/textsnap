// electron-builder afterSign hook: notarizes and staples the signed .app.
// Credentials are read from the environment, in priority order:
//   1. APPLE_KEYCHAIN_PROFILE              (a `xcrun notarytool store-credentials` profile)
//   2. APPLE_API_KEY / APPLE_API_KEY_ID / APPLE_API_ISSUER  (App Store Connect API key)
//   3. APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID
// If none are present, notarization is skipped (the build is still signed).

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function resolveCredentialArgs() {
  const env = process.env;
  if (env.APPLE_KEYCHAIN_PROFILE) {
    return { label: `keychain profile "${env.APPLE_KEYCHAIN_PROFILE}"`, args: ['--keychain-profile', env.APPLE_KEYCHAIN_PROFILE] };
  }
  if (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) {
    return {
      label: 'App Store Connect API key',
      args: ['--key', env.APPLE_API_KEY, '--key-id', env.APPLE_API_KEY_ID, '--issuer', env.APPLE_API_ISSUER],
    };
  }
  if (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) {
    return {
      label: `Apple ID ${env.APPLE_ID}`,
      args: ['--apple-id', env.APPLE_ID, '--password', env.APPLE_APP_SPECIFIC_PASSWORD, '--team-id', env.APPLE_TEAM_ID],
    };
  }
  return null;
}

exports.default = async function notarizing(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  if (electronPlatformName !== 'darwin') return;

  const creds = resolveCredentialArgs();
  if (!creds) {
    console.log('  • skipped notarization  reason=no Apple credentials in environment');
    return;
  }

  const appName = packager.appInfo.productFilename;
  const appPath = path.join(appOutDir, `${appName}.app`);
  if (!fs.existsSync(appPath)) {
    throw new Error(`notarize: app not found at ${appPath}`);
  }

  const zipPath = path.join(os.tmpdir(), `${appName.replace(/\s+/g, '-')}-notarize-${Date.now()}.zip`);
  console.log(`  • notarizing ${appName}.app using ${creds.label} ...`);
  execFileSync('ditto', ['-c', '-k', '--keepParent', appPath, zipPath], { stdio: 'inherit' });
  try {
    execFileSync('xcrun', ['notarytool', 'submit', zipPath, ...creds.args, '--wait'], { stdio: 'inherit' });
    execFileSync('xcrun', ['stapler', 'staple', appPath], { stdio: 'inherit' });
  } finally {
    fs.rmSync(zipPath, { force: true });
  }
  console.log('  • notarization complete and stapled');
};
