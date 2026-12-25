const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The word list ships as a plain .txt asset (loaded once at startup, not bundled as JS).
config.resolver.assetExts.push('txt');

module.exports = config;
