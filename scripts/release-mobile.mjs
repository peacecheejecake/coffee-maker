#!/usr/bin/env node
/**
 * Builds signed release packages of the native apps into dist-mobile/ (gitignored). Uploads nothing unless told to.
 *
 *   node scripts/release-mobile.mjs android   # APK (hand out directly) + AAB (Google Play)
 *   node scripts/release-mobile.mjs ios       # .ipa for App Store Connect / TestFlight
 *   node scripts/release-mobile.mjs ios --upload   # sends it there (the app must be registered first)
 *
 * Android signs with the key in ~/.coffee-maker/android-release.jks, whose password is in the macOS keychain
 * (service "coffee-maker-android-release"). Losing the key means nobody can update an installed APK: back it up.
 * iOS signs through the Apple account in Xcode.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const platform = process.argv[2];
if (platform !== 'android' && platform !== 'ios') {
  console.error('usage: release-mobile.mjs android|ios');
  process.exit(1);
}
const upload = process.argv.includes('--upload');
const TEAM = process.env.APPLE_TEAM_ID ?? 'XVT9A9T7RP';
const capture = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...options });

if (!existsSync('apps/web/.env.production.local')) throw new Error('apps/web/.env.production.local is missing: the app would be local-only');
// Grows with every commit on main, so each release gets a higher number.
const build = capture('git', ['rev-list', '--count', 'HEAD']);
const out = resolve('dist-mobile');
mkdirSync(out, { recursive: true });

const push = existsSync('apps/mobile/android/app/google-services.json');
run('pnpm', ['--filter', '@coffee/web', 'build'], { env: { ...process.env, VITE_ANDROID_PUSH: push ? '1' : '' } });
run('pnpm', ['--filter', '@coffee/mobile', 'exec', 'cap', 'sync', platform]);

if (platform === 'android') {
  const keystore = join(homedir(), '.coffee-maker', 'android-release.jks');
  const password = capture('security', ['find-generic-password', '-s', 'coffee-maker-android-release', '-w']);
  run('./gradlew', ['assembleRelease', 'bundleRelease', `-PcoffeeBuild=${build}`], {
    cwd: 'apps/mobile/android',
    env: { ...process.env, COFFEE_KEYSTORE: keystore, COFFEE_KEYSTORE_PASSWORD: password },
  });
  const outputs = 'apps/mobile/android/app/build/outputs';
  copyFileSync(`${outputs}/apk/release/app-release.apk`, `${out}/coffee-maker-${build}.apk`);
  copyFileSync(`${outputs}/bundle/release/app-release.aab`, `${out}/coffee-maker-${build}.aab`);
} else {
  const archive = `${out}/coffee-maker-${build}.xcarchive`;
  const options = `${out}/ExportOptions.plist`;
  writeFileSync(
    options,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>${upload ? 'upload' : 'export'}</string>
  <key>teamID</key><string>${TEAM}</string>
  <key>signingStyle</key><string>automatic</string>
</dict></plist>
`,
  );
  run('xcodebuild', [
    '-project', 'apps/mobile/ios/App/App.xcodeproj',
    '-scheme', 'App',
    '-configuration', 'Release',
    '-destination', 'generic/platform=iOS',
    '-archivePath', archive,
    '-allowProvisioningUpdates',
    `DEVELOPMENT_TEAM=${TEAM}`,
    `CURRENT_PROJECT_VERSION=${build}`,
    'archive',
  ]);
  run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportPath', `${out}/ios-${build}`, '-exportOptionsPlist', options, '-allowProvisioningUpdates']);
}
console.log(`\nBuild ${build} ${upload && platform === 'ios' ? 'was uploaded to App Store Connect' : `is in ${out}`}`);
