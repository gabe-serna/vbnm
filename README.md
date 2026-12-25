# Word Bomb

A bare LAN multiplayer word game on Expo SDK 58 (`expo@58.1.5` in the lockfile), React Native and strict TypeScript. One iPhone hosts and plays. The other iPhones join over Wi-Fi. No server. LAN play requires an iOS development build. For free UI and gameplay testing on iPhone, run `npx expo start --go`, scan the QR code in Expo Go, and tap **Offline demo** to play against three fake clients. Expo Go does not contain the Swift LAN module, so the app hides hosting and discovery there.

## Windows checks

From PowerShell in the project root (`$HOME\orca\projects\vbnm`), use a supported Node version such as Node 24 LTS (24.3 or newer on that line):

```powershell
Set-Location "$HOME\orca\projects\vbnm"
npm ci
npm run check
npm run words:stats
npx expo-doctor@latest
npx expo export --platform ios --output-dir dist
npx expo-modules-autolinking resolve --platform apple
npx expo config --type introspect
```

`npm test` runs only the Vitest suite; `npm run test:watch` runs it in watch mode. The tests cover the dictionary and prompt pool, turn rotation, late submissions, host timeouts, scores/lives, disconnects, typing loss/reordering, TCP RTT, and a complete in-memory match with fake players. No Mac, device or Expo account is needed for these checks.

## Build and install on physical iPhones (EAS)

You need an Expo account, a paid Apple Developer Program team with permission to manage signing/devices, and two iPhones for the first LAN test. No local Xcode or CocoaPods is needed. The `development` profile in `eas.json` is an internal, ad hoc, **physical-device** development build.

1. In `app.json`, replace `com.example.wordbomb` with a unique `expo.ios.bundleIdentifier` you control (for example, `com.yourcompany.wordbomb`). Keep the generated EAS project ID when the next step links the app.
2. From the project root, sign in and link/create the EAS project. Select your Expo account or organization when prompted.

   ```powershell
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```

3. Register **each** test iPhone before building. Run the command below and choose the website registration option. Open the registration URL in Safari on each phone and follow the prompts to install the temporary registration profile under **Settings → General → VPN & Device Management** if requested. Make sure both devices appear in the list for the correct Apple team.

   ```powershell
   npx eas-cli@latest device:create
   npx eas-cli@latest device:list
   ```

4. Build interactively so EAS can update the provisioning profile. Sign in to Apple when asked, choose the correct team, and let EAS manage signing unless you already have your own credentials. Confirm the profile includes both registered phones.

   ```powershell
   npx eas-cli@latest build --platform ios --profile development
   ```

5. Open the finished build URL and use its **Install** link or QR code on each registered iPhone. If iOS requests Developer Mode, turn it on under **Settings → Privacy & Security → Developer Mode**, restart, and confirm. If you register another phone later, rebuild or re-sign with a profile that includes its UDID; the old IPA won't install there.
6. Put the Windows PC and both phones on the same non-guest Wi-Fi. Start Metro in the project root and scan its QR code with each phone's Camera to open the installed **Word Bomb** development client.

   ```powershell
   npm start
   ```

   If the phones cannot reach Metro, allow Node/Metro through Windows Firewall on the private network, or try `npm start -- --tunnel`. A Metro tunnel only helps load JavaScript; phone-to-phone discovery and gameplay still require a LAN without client isolation.
7. Allow Local Network access on both phones. On phone A, enter a name and tap **Host a game**; on phone B, select A under **Nearby games**. Start on A. Try a valid word, an invalid word, an off-turn keystroke, and a timeout. Check that typed text appears on the other phone, the submit key does not dismiss the keyboard, the host awards score or removes a life, and the client RTT pill updates. Use three phones to verify the client → host → second-client UDP relay. If discovery is empty, verify Local Network access in Settings and avoid guest Wi-Fi, AP isolation, and VPNs.

JavaScript-only edits use Metro; rebuild via EAS after native Swift, dependency or iOS config changes. Do not commit generated root `ios/` or `android/` directories. Commit the local module under `modules/lan-transport/`, `package-lock.json`, and the wordlist.

## Project layout

```text
app.json, eas.json, metro.config.js   Expo, EAS and .txt asset config
assets/words/wordlist.txt           Original downloaded word list
modules/lan-transport/              Local iOS Expo module (Swift + JS bridge)
src/game/                           Host rules, word parsing, prompts, typing ordering
src/session/                        Host/client protocol and RTT tracking
src/transport/                      Transport contract, LAN/in-memory adapters, JSON codec
src/screens/                        Host/join, waiting room, match and debug overlay
src/testing/                        Fake clients, clock and offline demo
scripts/                            Dictionary statistics
tests/                              Windows-runnable Vitest tests
```

The host TypeScript session owns the game engine. Swift only discovers, connects and moves payloads. Bonjour advertises `_bombparty._tcp` and `_bombparty._udp`; both are in `NSBonjourServices` in `app.json`, along with `NSLocalNetworkUsageDescription`. TCP uses `noDelay` and a four-byte big-endian payload length, then UTF-8. Joins, snapshots, results and debug ping/pong use TCP. UDP carries full typing strings (`turnId`, `playerId`, `seq`, `text`) and a native flow-registration handshake. Clients send typing to the host, which checks the sender and turn, drops stale sequence numbers, and relays to the other clients. Only the host can expire a turn; the client countdown is display-only.

The match keeps one editable `TextInput` mounted through turn changes; `submitBehavior="submit"` keeps return from blurring it. Off-turn input is ignored. Autocorrect, spellcheck, autocomplete and autofill are disabled in the input config; predictive UI is ultimately controlled by the installed iOS keyboard. Tap the RTT pill to see client-to-host TCP RTT and typing counters. The host pill shows peer/typing counts, not a self-RTT.

Default rules are three lives, ten seconds per turn, and one point per letter in an accepted word. Words cannot be reused during a match. Change gameplay defaults in `src/game/types.ts`, and the minimum words per prompt in `src/game/prompts.ts` (`DEFAULT_PROMPT_OPTIONS.minWords`). This is a trusted-LAN prototype: no accounts, transport encryption, host migration, reconnect, or background-play support. Keep the host app foregrounded.

## Wordlist

Downloaded from [DO-Ui/bombparty-bot](https://raw.githubusercontent.com/DO-Ui/bombparty-bot/master/wordlist.txt). The HTTP response was `text/plain; charset=utf-8`; the file is ASCII (valid UTF-8), **542,696 bytes**, **58,110 CRLF-terminated lines**, one entry per line. The loader reads it once into a Set, deduplicates and drops non-`a`–`z` entries (such as `cross-bun`), leaving **58,108 playable words**. With the default threshold of 150 distinct matching words, **288 two-letter** and **622 three-letter** prompts qualify. The threshold is measured against the full dictionary, not remaining unused words. Check upstream wordlist licensing and suitability before public distribution.

## Verification status

Verified on Windows: strict typecheck, 77 tests, Expo Doctor (20/20), iOS Metro export including `wordlist.txt`, Expo autolinking resolving `LanTransportModule`, and Expo config introspection showing the iOS privacy keys. These checks do **not** compile Swift or execute an iOS app. The first EAS build and two-/three-phone smoke tests still need to verify native compilation/signing, permission behavior and discovery, TCP/UDP traffic, keyboard behavior and UI layout.

References: [Expo local modules](https://docs.expo.dev/modules/get-started/), [internal distribution](https://docs.expo.dev/build/internal-distribution/), [development builds](https://docs.expo.dev/develop/development-builds/use-development-builds/), [Apple local network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy), [Apple Network framework](https://developer.apple.com/documentation/network), and [React Native TextInput](https://reactnative.dev/docs/textinput).
