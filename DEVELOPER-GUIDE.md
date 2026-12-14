# Veyra SDK for React Native — Developer Guide

The canonical guide for integrating Veyra contactless payments in a React Native app via
[`veyra-sdk-react-native`](https://www.npmjs.com/package/veyra-sdk-react-native). This
sample app is the reference implementation of everything below.

The React Native SDK wraps the same native SDKs the platform guides document — for
deep-dives into payment semantics, response codes and per-outcome guidance, the
[Android guide](https://github.com/Iventure-Tech/veyra-android-sample-app/blob/main/DEVELOPER-GUIDE.md)
and [iOS guide](https://github.com/Iventure-Tech/veyra-ios-sample-app/blob/main/DEVELOPER-GUIDE.md)
apply in full; this guide covers the React Native surface and what is different in a
React Native app.

---

## 1. Requirements

| | Android | iOS |
|---|---|---|
| OS floor | Android 9 (API 28) — wallet and SoftPOS alike | iOS 15 |
| Screen lock | a PIN, pattern or password, to add a token (§6.1) | a passcode, to add a token (§6.1) |
| React Native | **0.80+** out of the box; 0.79 with a Kotlin override (see below) | same |
| Device | physical, NFC-capable | physical iPhone |
| Extra | — | Apple Developer **Team ID** (App Attest) |

Emulators/simulators cannot run NFC or device attestation.

> **Android Kotlin floor:** the Veyra SDK is compiled with Kotlin 2.2, which your app's
> Kotlin compiler must be able to read: React Native 0.80+ (Kotlin 2.1 by default) works
> unmodified; on 0.79 set `kotlinVersion = "2.1.21"` (and pin the
> `org.jetbrains.kotlin:kotlin-gradle-plugin:$kotlinVersion` classpath) in
> `android/build.gradle`. Earlier React Native versions cannot read the SDK's metadata
> — their Gradle plugin is incompatible with Kotlin 2.1+.

## 2. Install

```sh
npm install veyra-sdk-react-native
```

**Android** resolves the native SDK from the authenticated Veyra Maven repository.
Declare the repository in your app's `android/build.gradle` (this sample's shows the
exact `allprojects` block — the app's own classpath pulls the `co.veyra:*` artifacts
transitively, so the repository must be visible to it), and put your repository
credentials in `~/.gradle/gradle.properties` (or CI env
`VEYRA_REPO_USERNAME` / `VEYRA_REPO_PASSWORD`):

```properties
veyraRepoUsername=…
veyraRepoPassword=…
```

**iOS** downloads the prebuilt framework at `pod install`, using `~/.netrc`:

```
machine repo.veyra.co
  login …
  password …
```

### Manifest / Info.plist

- **Android:** NFC/HCE permissions and the SDK's card-emulation service merge
  automatically from the SDK's own manifests. Add only what your app itself needs —
  this sample adds `CAMERA` (QR scanning) and location (the payment's fraud evidence, see
  [Device evidence for fraud checks](#device-evidence-for-fraud-checks)). See
  `android/app/src/main/AndroidManifest.xml`.
  - The service's configuration comes from the SDK's own `res/xml/apdu_service.xml`. Its
    shipped default is `android:requireDeviceUnlock="false"` — the phone answers a terminal
    while locked. To change that (or the banner/description), ship a file of the **same
    name** in your app's `res/xml/`: Android's resource merge gives the app's copy priority.
    The service class itself is not overridden. Keep the AID set in your copy identical to
    the SDK's (PPSE `325041592E5359532E4444463031` and `A000000891010104`), and re-check it on
    every SDK upgrade — an override does not follow changes to the SDK's default. A
    `settingsActivity` there must be a class reference such as `.MainActivity`: Gradle
    placeholders like `${applicationId}` are not substituted inside `res/xml`.
- **iOS:** add `NFCReaderUsageDescription`, the ISO7816 select-identifier
  `A000000891010104` (see `ios/VeyraBank/Info.plist`), and enable the **Near Field
  Communication Tag Reading** capability on your target — it puts the
  `com.apple.developer.nfc.readersession.formats` entitlement (`TAG`) in your
  entitlements file, and **a reader session will not start without it**, whatever
  Info.plist says. Camera usage description for QR scanning, and
  `NSLocationWhenInUseUsageDescription` for location (it must not be empty: App Review rejects
  an empty usage string).

### Device evidence for fraud checks

From SDK 3.0.9, every call that starts or supports a payment, or adds a token, carries a block of
evidence about the phone. On the merchant's phone that is the tap, the customer-QR charge, the QR
create and registration; on the customer's phone, eligibility, add token, activation, key refresh,
scan-to-pay and show-QR. The native SDK collects and sends it itself: there is nothing to call from
JavaScript, and nothing turns it off. On every call where the phone proves itself (all but
eligibility), its hardware key signs the evidence with the request, so it can't be altered on the way.

The fraud checks trust a phone that sends its evidence more than one that doesn't. A signal the SDK
can't read is sent as unavailable with its reason (`NOT_SUPPORTED_ON_PLATFORM`, `PERMISSION_DENIED`,
`TIMEOUT`, `NO_BASELINE` or `ERROR`), never guessed, and a missing signal counts against the payment.
Granting location is the one thing your app controls.

**What is sent.**

| Group | Signals |
|---|---|
| Phone and app | form factor (phone, tablet, watch or other), OS version and build, model, manufacturer, your app's id, version and build, the SDK version; on token calls, when the app was first installed. Android adds uptime, the security patch level and the signing certificate digest; iOS the team id you configured (`appleTeamId`) |
| Integrity | rooted or jailbroken (and what was found), emulator or simulator, debugger attached, a hooking framework in the process; Android adds developer options and USB debugging |
| Location | position, accuracy, age of the fix, mock location; only with your app's location permission |
| Network | network type, VPN active, the phone's public IP address; Android adds SIM state, country and operator code (mobile country and network code) |
| During the call | a phone or VoIP call in progress, screen mirroring or casting (iOS also recording), a screen lock set; Android adds accessibility services on (with their package names) and another app drawing over your screen |
| React Native | where your JavaScript bundle was loaded from: embedded in the app, a development server, or downloaded (`js_bundle`) |
| Per call | tap: the token exchange's duration and command count; customer-QR charge: time from scan to submit; scan-to-pay: time from scan to confirm, where the amount came from, how the customer confirmed, a screenshot taken while paying; key refresh: biometric enrolment changed, payments since the last refresh |

What one platform adds, the other sends as `NOT_SUPPORTED_ON_PLATFORM`. Android before 14 sends the
screenshot signal that way too. `NO_BASELINE` is normal: it means there was nothing yet to compare
with (no touch seen yet, a first key refresh).

**Location.** The SDK never asks for a permission. It sends the phone's location when your app
already holds it, and `PERMISSION_DENIED` when it doesn't.

- Declare it: on Android, `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` (the SoftPOS SDK's
  manifest merges both; a wallet-only app adds them); on iOS, `NSLocationWhenInUseUsageDescription`.
- Ask before the first payment or token added, with a short explanation first. The use isn't obvious
  to the user, and Google Play asks for an in-app explanation before the prompt in that case. On
  Android ask for both permissions together, so Android 12 and later offer "precise" and
  "approximate". Never block the payment on the answer. React Native has no iOS location prompt of
  its own: the sample uses `react-native-permissions` (with only `LocationWhenInUse` set up in its
  `ios/Podfile`) and asks once, from its home screen, in `src/locationAsk.ts`.
- Precise is better: the fraud checks compare where the merchant's and the customer's phones are,
  within a couple of hundred metres, and approximate location can be off by kilometres.
- When a payment starts, and whenever the merchant's app comes to the foreground, the SDK asks for a
  current position and gives up after 2 seconds; the payment never waits for it.

**Permissions the Android SDKs merge for the evidence:** `ACCESS_NETWORK_STATE` (both SDKs: network
type and VPN state) and `DETECT_SCREEN_CAPTURE` (wallet SDK: a screenshot during scan-to-pay, Android
14 and later). Both are granted at install, with no prompt. iOS needs no other key or entitlement.

**The public IP lookup.** A phone can't read its own public IP, so the SDK asks Cloudflare
(`https://www.cloudflare.com/cdn-cgi/trace`) at start, when the app comes to the foreground and when
the network changes, and keeps the answer for 5 minutes. It is the one request the SDK makes outside
your connection to Veyra, and a payment never waits for it. If your network allow-lists outbound
hosts, add `www.cloudflare.com`; if it is blocked, the IP goes as `TIMEOUT` or `ERROR`.

**Overlay detection (Android).** Android marks a touch when another app's window covers it, the trick
behind tap-jacking. To see that mark, the SDK wraps each activity window's `Window.Callback` with a
pass-through: every event reaches React Native unchanged. Only the time of the last touch and of the
last covered touch are kept.

**Payment evidence on a tap or customer QR.** The customer's phone also proves itself on each
payment. On a tap (Android) and in the customer QR (both), the wallet adds a short sealed record to the
token data: the phone's evidence for this payment, signed by a key the SDK makes for the token in the
phone's secure hardware and sealed so only Veyra can open it. The merchant's phone carries it unread and
forwards it with the payment. There is nothing to call: the key is made when a token is added and renewed
at each key refresh, so a token added with an SDK before 3.0.9 carries no evidence until its next key
refresh. On iOS the key signs only while the phone has a passcode; without one the QR goes without
evidence. The record also says how the customer last authenticated: biometric or screen lock on
Android 11 and later; on iOS only when, since iOS doesn't say which method answered. A merchant app on
an older SDK ignores the record and the payment goes ahead without it.

**Your privacy disclosures.** Declare this in Google Play's Data safety form, your App Store privacy
details and your privacy policy, as data collected for fraud prevention and security and sent to Veyra
with the payment: location (precise or approximate, when granted); device and app information (model,
OS build, app id and version); the phone's public IP address, which Cloudflare also sees when the SDK
looks it up; on Android, the package names of accessibility services that are switched on; and the
device-state facts in the table above. The SDK reads nothing on other apps' screens and nothing about
their content.

**The SDK's privacy manifest (iOS).** From 3.0.11 the iOS SDK ships Apple's privacy manifest,
`PrivacyInfo.xcprivacy`, in the `VeyraSdkReactNative_Privacy` resource bundle, and Xcode adds it to your
app's privacy report; there is nothing to add to your project. It declares no tracking, two "required
reason" APIs (user defaults, `CA92.1`; file timestamps, `C617.1`) and the data the SDK sends to Veyra, all
for app functionality and not used for tracking: precise and approximate location, the device ID, name, email address, phone number, physical address, user ID, payment info (bank account number), other financial info (BVN) and other diagnostic data. It doesn't fill in your App Store privacy details
for you.

The manifest names Apple's data types only. These are the fields behind each, for your App Store privacy details:

| Apple data type | Fields the SDK sends | When |
|---|---|---|
| Precise location | latitude and longitude, accuracy, age of the fix, mock location | fraud evidence on payments and token calls, when your app has precise location permission |
| Coarse location | the same, approximate | as above, when your app has only approximate location permission |
| Device ID | the vendor identifier (`identifierForVendor`) | payments, fraud evidence and support log lines |
| Name | account holder name; merchant name | adding a token; merchant sign-up |
| Email address | email address | adding a token; merchant sign-up |
| Phone number | mobile number | adding a token; merchant sign-up |
| Physical address | account holder address; merchant city and state | adding a token; merchant sign-up |
| User ID | your customer id for the customer | adding a token |
| Payment info | bank account number | adding a token; merchant sign-up |
| Other financial info | BVN | adding a token; merchant sign-up |
| Other diagnostic data | device and app facts (the table above), the phone's public IP address; support log lines | fraud evidence; support logs |

### Expo

Expo Go cannot run this package (it carries a native module and an authenticated native
artifact). Use a development build — a custom dev client or `npx expo prebuild`. The
package ships no Expo config plugin, so the native edits above (repository block,
`~/.netrc`, Info.plist, capability, any `apdu_service.xml` override) must be re-applied
after every `prebuild` unless you wrap them in a local config plugin. For EAS cloud
builds, supply `VEYRA_REPO_USERNAME` / `VEYRA_REPO_PASSWORD` as secrets.

## 3. Run this sample app on your phone

Everything below assumes a **physical** device — NFC and device attestation don't work
on emulators or simulators.

**Once, for both platforms** (from the repository root):

```bash
npm install
cp veyra.config.example.ts veyra.config.ts
# edit veyra.config.ts — your payment app provider id, token requestor id (and your
# Apple Team ID for iOS), and VEYRA_PROVIDER: the values the provider needs (§4.2)
```

`veyra.config.ts` is gitignored — real credentials never get committed. It holds
everything **except** the customer and the provider: the app adds `customerId` when it
initialises (§4.1), and builds the one `provider` for both SDKs in `src/provider.ts` from the values in
`VEYRA_PROVIDER` (§4.2). If you have a `veyra.config.ts` from an earlier checkout, copy the current shape
from `veyra.config.example.ts`.

The sample "logs in" one of two demo customers, `test-user@iventure.tech` and `demo-customer-2`.
Its login session lives in memory only (the sample has no storage dependency), so every
launch starts signed in as `test-user@iventure.tech`; Home's customer bar switches between them
and signs out.

### Android

1. Add your artifact-repository credentials to `~/.gradle/gradle.properties` (Gradle
   resolves the native SDK from the authenticated Veyra Maven repository with them):

   ```properties
   veyraRepoUsername=your-repo-username
   veyraRepoPassword=your-repo-password
   ```

2. Point Gradle at your Android SDK if you have not before — create `android/local.properties`:

   ```properties
   sdk.dir=/Users/you/Library/Android/sdk
   ```

   (Android Studio usually creates this on first project open.)
3. On the phone: enable **Developer options** (Settings → About phone → tap *Build
   number* seven times), then turn on **USB debugging**. Plug the phone in over USB and
   accept the "Allow USB debugging?" prompt. `adb devices` should list it.
4. Run with **two terminals** — Metro (the JS dev server) in one, the build in the other:

   ```bash
   # terminal 1 — leave running
   npm start

   # terminal 2 — build + install on the phone
   npm run android
   ```

   JS-only edits hot-reload through Metro from then on; rebuild only when native
   dependencies change.

   > **If you swap the SDK package while Metro is running** — an `npm install` that
   > upgrades `veyra-sdk-react-native`, or a local link that copies a different copy of
   > it under `node_modules` — restart Metro afterwards with `npm start -- --reset-cache`
   > (and rebuild for the native side). A running Metro keeps serving the package tree it
   > started with, so the app would run the *old* JS bridge against the *new* native
   > module and any newly added SDK method is `undefined` at the call site — a runtime
   > "`… is not a function`" crash, not a build error.

### iOS

1. Add the same repository credentials to `~/.netrc` (the prebuilt framework downloads
   and checksum-verifies at `pod install`):

   ```
   machine repo.veyra.co
     login your-repo-username
     password your-repo-password
   ```

   ```bash
   chmod 600 ~/.netrc
   cd ios && pod install && cd ..
   ```

2. Open `ios/VeyraBank.xcworkspace` in Xcode. On the **VeyraBank** target → *Signing &
   Capabilities*: select your team, and add the **Near Field Communication Tag
   Reading** capability (required for tap acceptance).
3. Start Metro in one terminal (`npm start`, leave it running), then in another select
   your iPhone as the run destination in Xcode and press Run — or:

   ```bash
   npm run ios -- --device
   ```

   On the first install, trust the developer profile on the phone (Settings → General →
   VPN & Device Management).

**First sanity check:** the Home screen's *NFC mode* readout should say `NONE`, and flip
to `WALLET` / `SOFTPOS` only while the Pay / Get-paid screens are focused — that is the
session model (§5) working. Above it, the customer bar should read *Signed in as
test-user@iventure.tech*.

## 4. Initialise

> **Breaking change:** `softpos` now requires a `paymentAppProviderId` — the globally unique
> identifier issued to your organisation at onboarding, the same value the `wallet` block
> carries. The gateway links every merchant you register to it and resolves your acquirer id
> and MCC from it, so `acquirerId` is gone from the SoftPOS surface (config and
> `softpos.register` alike).

```ts
import Veyra from 'veyra-sdk-react-native';

// (customerId, config, provider) — the same order as Android and iOS.
await Veyra.initialize(
  customerId,                              // the customer your app has signed in
  {
    softpos: { environment: 'TEST', paymentAppProviderId },
    wallet: {
      environment: 'TEST',
      paymentAppProviderId, tokenRequestorId,
      recommendationStandardVersion: '1.0',  // Android (fixed on iOS)
      appleTeamId: 'YOURTEAMID',             // iOS
    },
  },
  provider,                                // required, one for both SDKs: §4.2
);
```

Call it at every app start with the customer your app has signed in (this sample does it
in `src/session.tsx`, before rendering navigation). It is idempotent for the same customer
and safe across native Activity recreation — the SDK re-attaches itself. Every call goes through to the native layer and re-applies the
configuration (there is no JS-side memo), so a call that fails is recovered by simply
calling it again; the SDK does not retry on its own. Only setup mistakes reject, with a typed
`VeyraError`; everything that happens while processing a request resolves with an outcome (§9).

### 4.1 Customers: signing in, signing out, switching

The SDK keeps everything — tokens, the merchant, history, receipts — **per customer**, and it
never remembers who is signed in. Who is logged in is your app's to know: it is part of
your own login session, and you tell the SDK on every launch.

| Your app's moment | Call | What the SDK does |
|---|---|---|
| App starts, a customer is signed in | `Veyra.initialize(customerId, config, provider)` | opens that customer's data |
| App starts, nobody is signed in | nothing | stays signed out — every call rejects with `NOT_SIGNED_IN` |
| Customer logs in | `Veyra.initialize(customerId, config, provider)` | opens that customer's data |
| Same customer again (relaunch, Activity recreated) | `Veyra.initialize(customerId, config, provider)` | nothing is stopped — idempotent |
| A different customer logs in (switch) | `Veyra.initialize(otherCustomerId, config, provider)` | stops the previous customer's work, then opens the new customer's data |
| Customer logs out | `Veyra.signOut()` | stops everything for that customer; their data **stays on the device** (keys kept) for when they sign in again |

```ts
import Veyra from 'veyra-sdk-react-native';

// on launch, if your login session has a customer
await Veyra.initialize(session.customerId, { softpos, wallet }, provider);

// log out
await Veyra.signOut();

// switch — just initialise with the other customer
await Veyra.initialize(otherCustomerId, { softpos, wallet }, provider);
```

- **`customerId` is your identifier** for the logged-in customer — any stable string your
  app already has. The wallet sends it to Veyra on its token requests (adding a token, the
  eligibility check, token activation) as `customer_id`, so Veyra support can find a
  customer's requests; SDK logs only ever show it masked. SoftPOS never sends it.
- **After `Veyra.signOut()`** every call rejects with `NOT_SIGNED_IN` until the next
  `Veyra.initialize`. Disable your payment entry points while signed out (this sample
  greys out Pay, Get paid and merchant settings on Home).
- **Event subscriptions survive** sign-in, switch and sign-out: the bridge re-registers its
  native observers on every `initialize`, so `wallet.on…` / `softpos.on…` listeners you
  added once keep firing — now for the newly signed-in customer.
- **Android — tap with the app not running.** If the app process has not initialised
  (killed, or the phone restarted and the app not yet opened), a terminal tap is answered
  "application not found" until your app initialises with the customer.

### 4.2 Connect to Veyra — choosing a provider

You pass **one** `provider` to `Veyra.initialize`, and it says how both SDKs reach the Veyra
backend. There is no default and the SDK never guesses one: which kind you implement is your
payment app provider's decision. The kind is fixed for the life of the app process — there is never
a fallback from one to the other.

| Provider | `providerType` | The SDK… | Choose it when |
|---|---|---|---|
| `VeyraAssertionProvider` | `'AUTHENTICATION'` | calls Veyra itself, with a short-lived **assertion your backend signs** for the signed-in user | your backend can sign a JWT for the user (recommended) |
| `VeyraProxyProvider` | `'PROXY'` | calls **nothing** itself — every backend call goes through your provider to **your backend** | you want all traffic through your own backend, or cannot run a signer |

**`providerType` says which kind it is.** A JavaScript object can't inherit a default, so you write
it out; the SDK checks it against the functions your object has.

- **An unusable provider rejects `Veyra.initialize` with `INVALID_CONFIGURATION`, naming the problem**: no
  provider; an object with both `assertion` and the request functions; a `providerType` that
  contradicts the functions present (e.g. `'AUTHENTICATION'` with `post`/`get`/…); a blank
  `clientId`; a missing function (e.g. `provider.send is required (VeyraProxyProvider)`) — never
  at the first payment. Initialising again with the other kind rejects too.
- **A call is never sent without credentials.** When the SDK cannot obtain a token the call ends
  with reason `NOT_AUTHENTICATED` and nothing is sent — `NOT_SENT` on a payment or a digitisation,
  `FAILED` on any other call (§9.2, Table A).
- Every backend call the SDK makes carries an `X-Veyra-Provider-Type` header (your provider's `providerType`: `AUTHENTICATION` or `PROXY`) and an `X-Veyra-Sdk-Version` header.

**Implementing a provider, then initialising with it:**

```ts
import Veyra, { type VeyraAssertionProvider, type VeyraProxyProvider } from 'veyra-sdk-react-native';

// VeyraAssertionProvider (recommended): your client id, and one function the SDK calls when it needs a token.
const provider: VeyraAssertionProvider = {
  providerType: 'AUTHENTICATION',
  clientId: 'your-client-id',                                       // public, issued at onboarding
  assertion: (audience, jkt) => myBankApi.sdkAssertion(audience, jkt), // Promise<JWT | null>
};

// …or VeyraProxyProvider: one function, send, called for every backend call. The envelope it
// receives names the HTTP method.
const provider: VeyraProxyProvider = { providerType: 'PROXY', send: forward };

// Then, whichever kind:
await Veyra.initialize(
  customerId,
  {
    softpos: { environment: 'TEST', paymentAppProviderId },
    wallet: { environment: 'TEST', paymentAppProviderId, tokenRequestorId,
              recommendationStandardVersion: '1.0', appleTeamId: 'YOURTEAMID' },
  },
  provider,
);
```

`forward` sends the envelope to `POST {your API gateway}/issuertokengateway/v1/proxy` and resolves with
Veyra's body unchanged; on failure it rejects with `VeyraRelayError` (the failure contract is
below).

**Proxy flow.** For the proxy provider, **deploy the Veyra Issuer Token Gateway (ITG): it supports
proxying all SDK requests.** It obtains an access token from the Veyra token endpoint and calls the
Veyra API for you, so you write no proxy code of your own on the server:

```
Your app ── VeyraProxyProvider.send(envelope)
  │
  ├─▶ Your (issuer) API gateway / authorisation server
  │     POST /issuertokengateway/v1/proxy — checks your app's session,
  │     removes the /issuertokengateway/v1 context
  │
  ├─▶ Veyra Issuer Token Gateway (ITG)          POST /proxy
  │     ├─▶ Veyra token endpoint                 client-credentials grant (the ITG's own
  │     │                                        credentials) → access token, cached until expiry
  │     └─▶ Veyra API                            method + service path, query, headers, body,
  │                                              with Authorization
  │
  ◀── Veyra's status and body, unchanged (or 200 PROXY_FAILED from the ITG itself)
```

This sample has no mode setting either: `appProvider()` in `src/provider.ts` returns one
provider, and to switch you return a different one — exactly what your own app does. Its two
backend providers, from `bankBackendAssertionProvider` and `bankBackendRelay`, are short and meant
to be copied; each reads only its own values from `VEYRA_PROVIDER` in `veyra.config.ts` (the
assertion provider: `clientId`, `bankBackendBaseUrl`, `bankClientId` and `bankClientSecret`; the
proxy provider: `bankBackendBaseUrl`, `bankClientId` and `bankClientSecret`; both also log the user
in with `username`/`password`). `bankClientId`/`bankClientSecret` are **your bank's own** OAuth
client at its authorization server, not the Veyra client: the sample uses them only to log the user
in and for the token exchange, and never passes them to the SDK.
The sample ships returning the proxy provider (`bankBackendRelay`), so the app holds no Veyra
secret.

> **Signing the user in to your bank is your app's responsibility, not the SDK's.** The SDK never
> authenticates with your bank or its backend. It doesn't collect credentials, it doesn't obtain,
> refresh or end a bank session, and it doesn't call your login or token endpoints. It only asks your
> provider for what it needs: an assertion (`VeyraAssertionProvider`), or to send a request
> (`VeyraProxyProvider`). Your provider gets those using the session your app already holds. How the
> user signs in (password, biometrics, single sign-on, multi-factor), and how that session is stored,
> refreshed and revoked, is your app's own design. The sample's password-grant login, with credentials
> read from local config, is a demo stand-in only — not a pattern to ship.

**Your bank's side — the two endpoints the sample calls.** `VeyraAssertionProvider` and
`VeyraProxyProvider` each need one endpoint on **your** side. Both carry your app's **own** session
(the sample logs in with `VEYRA_PROVIDER.username`/`password` — a password grant at
`{bankBackendBaseUrl}/oauth2/token` — and uses the returned access token; replace that with your own
login); neither is a Veyra credential. The assertion provider exchanges that session for the
assertion with an OAuth 2.0 token exchange (RFC 8693) at your authorization server:

```
POST {your authorization server}/oauth2/token               (VeyraAssertionProvider)
     Authorization: Basic base64(bankClientId:bankClientSecret)
     Content-Type: application/x-www-form-urlencoded
     grant_type=urn:ietf:params:oauth:grant-type:token-exchange
     &subject_token=<the user's session>
     &subject_token_type=urn:ietf:params:oauth:token-type:access_token
     &requested_token_type=urn:ietf:params:oauth:token-type:jwt
     &audience=<audience>
  →  200 {"access_token": "<compact JWT>", …}     401 when no user is signed in (resolve null)

POST {your API gateway}/issuertokengateway/v1/proxy (VeyraProxyProvider)
     body: the SDK's envelope, unchanged, for every method
  →  your gateway checks the app's session, removes the `/issuertokengateway/v1` context and
     forwards the envelope to the Veyra Issuer Token Gateway (ITG) as `POST /proxy`
  →  the ITG gets an access token from the Veyra token endpoint with its own OAuth
     client credentials (held server-side; an API key is not accepted), calls the
     Veyra API (`service` + `path` with `method`, `query`, `headers` and `body`),
     and answers with Veyra's status and body unchanged
```

**What the assertion must contain** — a compact JWT, with the signing key held in an HSM or KMS:

**Required by Veyra — the minimum.** How you produce the assertion is up to you: your own
endpoint, your authorization server's token exchange (RFC 8693), or any identity provider. Veyra
checks only the following. An assertion that is missing any of them, or fails a check, is refused,
and the SDK reports `NOT_AUTHENTICATED`.

| Part | What to put in it | Why Veyra needs it |
|---|---|---|
| Signature (`alg`) | `ES256`, `ES384`, `PS256` or `RS256` (the ones agreed for your issuer), signed with a private key held in an HSM or KMS. Never `none` or an HMAC (`HS…`) algorithm | Veyra verifies it with your **public** key (your JWKS URI, or keys you registered). That proves the assertion came from you, and Veyra can never create one itself |
| `kid` (header) | The id of the signing key in your JWKS. It can be left out only if you publish exactly one key | Picks the key to verify with, so you can rotate: publish the new key, then start signing with it |
| `iss` | Exactly the issuer identifier registered with Veyra, character for character | Tells Veyra whose keys and rules apply. An unknown or disabled issuer is refused |
| `sub` | A stable, pairwise identifier for the signed-in user: the same value every time for that user. Never an account number, customer id, phone number or email | Veyra derives its own user id from `iss` + `sub`, so the same person is recognised across sessions and devices without you sharing who they are |
| `aud` | The `audience` the SDK passed to `assertion()` (the Veyra API base URL: `https://api.uat.veyra.co` on `TEST`, `https://api.veyra.co` on `LIVE`), or the alias agreed at onboarding | Addresses the assertion to Veyra only, so no other service that trusts your key can accept it |
| `iat` | When you issued it, in seconds since the epoch | Must not be in the future (Veyra allows 60 seconds of clock difference). Together with `exp`, it bounds the assertion's life |
| `exp` | The expiry: at most your agreed maximum after `iat`, which is **5 minutes** unless agreed otherwise | Limits how long a leaked assertion could be used. An expired one is refused |
| `jti` | A new unique id for every assertion, e.g. a UUID | Veyra accepts each `iss` + `jti` only once, so a captured assertion can't be replayed |

**Optional:**

| Claim | What to put in it | Why |
|---|---|---|
| `cnf.jkt` *(recommended)* | Exactly the `jkt` the SDK passed to `assertion()` | Binds the assertion to this device's key. If it's present, Veyra refuses the assertion unless it matches the key the SDK proves it holds, so a leaked assertion is useless on any other device. Veyra can make it mandatory for your issuer if you agree to that |
| `acr` | The authentication level of the user's session, from the values agreed at onboarding | Needed only if Veyra sets a minimum level for your issuer, e.g. to require multi-factor sign-in. Below the minimum, the assertion is refused |
| `nbf` | A not-before time | Honoured if present |

**Only the required claims above are mandatory.** `cnf.jkt`, `acr` and `nbf` are optional: include
`acr` only if Veyra has agreed a minimum sign-in level for your issuer. Any other claim is ignored.

**Device binding between your app and your backend is optional.** You don't have to bind the
assertion to the device, either with `cnf.jkt` or by using DPoP on your own token
endpoint. Veyra accepts an unbound assertion that meets the minimum above. Either way, the SDK
always uses DPoP with Veyra: the access token it gets is bound to a key generated on this device
that cannot be exported. **What binding adds:** without it, an assertion that leaks in its few
minutes of life could be redeemed once by another device. With it, it can't be redeemed anywhere
else.

Issue it only for an authenticated session of the user it names, and rate-limit the endpoint. The
SDK calls `assertion()` only when it holds no valid access token, and never more than once at
a time per SDK. The access token it obtains is bound to a key generated on this device that cannot
be exported, so a token copied off the device is useless elsewhere. Resolving `null` or rejecting
fails the call with `NOT_AUTHENTICATED` and sends nothing.

`audience` is the base URL of the Veyra API the SDK will redeem the assertion at
(`https://api.uat.veyra.co` on `TEST`, `https://api.veyra.co` on `LIVE`). **Check it before you
sign:** copy it into `aud` only when it is a Veyra base URL you expect for that environment, and
refuse anything else, so an assertion your backend signs can never be redeemed anywhere but Veyra.

**`/issuertokengateway/v1/proxy` receives the envelope (version 1, public API).** Each `request` your
proxy provider receives is one JSON string that says everything about the call:

```json
{ "version": 1,
  "service": "SOFTPOS",
  "method": "POST",
  "path": "/payment",
  "query": { "merchant_id": "…" },
  "headers": { "Content-Type": "application/json",
               "X-Veyra-Sdk-Version": "3.0.0",
               "X-Veyra-Provider-Type": "PROXY" },
  "body": "<the request JSON, as a string>" }
```

- `service` is the Veyra API the call is for: `WALLET` or `SOFTPOS`. It names the API, not your
  SDK — a wallet call to the payment API is `SOFTPOS`. Your proxy backend routes on it.
- `method` is the HTTP method the ITG uses towards Veyra. Because the envelope names it, the
  provider has a single `send` and every call goes to one endpoint.
- `path` is relative to that service — never a full URL, and without any API prefix.
- `query` is omitted when there is none (values are decoded). `body` is absent on `GET` and `DELETE`.
- New fields may be added under the same `version`; a breaking change bumps `version`.
- When your proxy backend itself cannot complete a call it answers `200` with
  `{"response_status": "PROXY_FAILED", "response_status_reason": "…", "never_sent": true|false}`.
  Return that body unchanged like any other: the SDK recognises it. `never_sent: true` ends the
  call as a refused connection does (below); `false` or absent, as a timeout does.
- Your proxy backend forwards `query`, every header and `body` to Veyra unmodified; resolve with
  Veyra's response body exactly as received.

**The proxy provider's failure contract — say whether the request was sent.** Reject with a
`VeyraRelayError(kind, neverSent, httpStatus?)` (exported by `veyra-sdk-react-native`):

- `neverSent: true` **only** when the request provably never left the device. A payment or a
  digitisation then ends `NOT_SENT` / `SDK_UNABLE_TO_CONNECT` and may be retried with the same order
  ID; any other call ends `FAILED` / `SDK_UNABLE_TO_CONNECT`. Use kind `'NO_NETWORK'` for "offline" —
  the SDK then reports `NO_NETWORK_CONNECTION`.
- `neverSent: false` whenever it may have been delivered — a timeout, a dropped connection, a
  non-2xx answer, an answer you could not read. A payment then stays pending and the SDK reconciles
  it. **When in doubt, `false`**: it is the safe direction.
- `httpStatus` when your backend answered with a non-2xx status; the SDK handles that status exactly
  as on a direct connection.
- Any other rejection counts as `neverSent: false`, and so does a call that outlives the SDK's
  own timeout for that request.

The sample's proxy provider always reports `neverSent: false`: JavaScript's `fetch` rejects the same way
whether the request never left the phone or the connection dropped after it was written, so it can
never prove "never sent". If your networking layer can tell (for example a connectivity check that
ran before the request), set `neverSent: true` only in that proven case.

**Your proxy provider is called from background work too** — status polling for pending payments, key
refresh, credit confirmations — not only from calls your app makes. Keep it usable without a screen
up (the sample's is a plain module-level function, holding no component state). If the SDK
cannot reach your JavaScript (no running JS runtime) a background cycle simply skips and tries again
later; it never fails a payment because of that.

**What your backend can see.** Request and response bodies pass through your app and backend. Token
key material is encrypted end to end to the device and payment proofs are cryptographically
protected, so your backend can neither read nor forge those. It **can** read account and identity
fields and could alter plain answers such as a transaction status — which is why only the issuing
bank or payment app provider itself, the party already trusted with those fields, may operate a
proxy provider, and why it must forward bytes unmodified.

### 4.3 Request timeout

`softpos` and `wallet` each take an optional `requestTimeoutSeconds`: the longest that SDK waits
for one call to the Veyra backend, start to finish (connecting, sending and waiting for the
answer). Each SDK uses its own value.

```ts
await Veyra.initialize(customerId, {
  softpos: { environment: 'TEST', paymentAppProviderId, requestTimeoutSeconds: 20 },
  wallet: { environment: 'TEST', paymentAppProviderId, tokenRequestorId, requestTimeoutSeconds: 30 },
}, provider);
```

- **Allowed values: whole seconds from 5 to 60.** Anything else makes `initialize` reject with
  `INVALID_CONFIGURATION`, naming the value and the range. The SDK never adjusts the value.
- **Not set:** 60 seconds, for every call, on iOS and Android.
- **It is the limit for the whole call.** Connecting, sending and waiting for the answer all
  count towards the same limit, so a call never takes longer than the value you set.
- **It applies to every backend call the SDK makes,** including the token request and calls
  through your proxy provider (your backend's relay is given the same time limit). It does not
  change the NFC timeouts or the token-activation wait.
- **A payment that runs out of time is pending, not failed.** The request may already have
  reached the server, so the payment ends `PENDING` (`68` / `NO_RESPONSE_RECEIVED`) and the SDK
  checks the result later. A shorter timeout gives the user an answer sooner, but more payments
  will be pending rather than final. A longer one gets more final answers on a slow network,
  but the user waits longer.

### 4.4 Optional wallet settings

| `wallet` key | Required | Description |
|---|---|---|
| `requestTimeoutSeconds` | Optional | The longest the wallet SDK waits for one backend call, whole seconds 5–60. Unset means 60 s (§4.3). |
| `requireAdditionalQrAuthenticationPrompt` | Optional | Default `true`: show the authentication sheet before every QR payment. `false` skips it when the phone's secure hardware confirms a recent unlock — see *Skipping the sheet after a recent unlock* in §6.5. |
| `cdcvmPayTitle` / `cdcvmPaySubtitle` / `cdcvmShowQrTitle` / `cdcvmShowQrSubtitle` / `cdcvmAllowDeviceCredential` | Optional | The authentication sheet's wording and whether it offers the device passcode (§6.5). |


### 4.5 Optional SoftPOS settings

| `softpos` key | Required | Description |
|---|---|---|
| `requestTimeoutSeconds` | Optional | The longest the SoftPOS SDK waits for one backend call, whole seconds 5–60. Unset means 60 s (§4.3). |

```ts
softpos: { environment: 'TEST', paymentAppProviderId, requestTimeoutSeconds: 30 },
```

## 5. Sessions — how payment screens work in React Native

**This is the one genuinely React-Native-specific concept.** The SDK arms the device
(present as a token / read tokens) only for the screen the user is actually on, and
disarms it the moment they leave. Native apps get that from screen lifecycle; a React
Native app's navigation is invisible to the native layer — so your payment screens
declare themselves with a session hook:

```tsx
import { useIsFocused } from '@react-navigation/native';
import { usePaySession, useGetPaidSession } from 'veyra-sdk-react-native';

function PayScreen() {
  usePaySession(useIsFocused());
  // …cards, tap-to-pay, QR rails
}

function GetPaidScreen() {
  useGetPaidSession(useIsFocused());
  // …tap acceptance, QR rails
}
```

Rules of the model:

- **Mount the hook on the payment screen only.** Everywhere else the device is inert —
  it does not present as a payment token and does not read tokens.
- **While the session screen is focused the device stays ready** — a customer queueing
  at a terminal, or re-tapping after a decline, needs no re-arming.
- **The screen stays awake while it can take a tap.** For tap acceptance (Android and
  iOS), that's from `softpos.tap.start` until the payment ends or is cancelled (waiting
  for a token, reading it, and contacting the bank). For tap-to-pay (Android), it's while
  the pay session is open. A phone whose screen has gone off can't read a token or pay by
  tap. Otherwise the screen sleeps as usual. On iOS this uses the app's idle timer: the
  SDK switches it off only if it was on, and turns it back on only if it switched it off.
  If your app manages the idle timer itself, set it before starting a tap.
- **Leaving the screen disarms**: navigation away, back gesture, app background, screen
  lock. Returning to the still-focused screen re-arms automatically.
- **Tap APIs require their session** (`SESSION_REQUIRED` otherwise): `softpos.tap.*`
  needs `useGetPaidSession`; `wallet.setActiveToken` (which arms Android tap-to-pay)
  needs `usePaySession`. QR-only flows work without a session — they never arm NFC.
- **To disarm while the pay screen stays up** (a Cancel button, or your own countdown
  expiring), call `wallet.closePaySession()`. A terminal tapping the phone then gets
  "application not found", and a tap already under way finishes. `wallet.openPaySession()`
  re-arms the same screen, and `wallet.isPaySessionOpen()` tells you which state you're in.
  These are the same three calls, with the same names, as native Android and iOS. While a pay
  session is open, the screen stays awake, because a phone whose screen has gone off cannot pay
  by tap. On iOS, which has no tap-to-pay, `openPaySession()` answers `FAILED` /
  `NFC_UNAVAILABLE` and the other two do nothing.
- **A payment mid-flight is never interrupted** — if the user navigates away during
  online authorisation, the SDK completes the payment first, then disarms.
- The mode is observable (`Veyra.currentMode()` → `'NONE' | 'SOFTPOS' | 'WALLET'`) but
  never settable — there is no mode API, by design.
- Not on React Navigation? Pass any accurate "this screen is visible" boolean, or use
  the imperative `sessions.open/close` — but the hooks are the recommended surface
  because they cannot leak an open session.

## 6. Wallet (Pay) API

All methods return promises. **A promise resolves with the call's outcome** — branch on
`responseStatus`, then `responseStatusReason` (§9.2) — and **rejects only with a setup error**
(`VeyraError`, §9.1). A decline, no network or a dismissed authentication sheet all resolve.

The calls are grouped by job: add a token, activate it, manage tokens, tap to pay, QR pay, history
and receipts, and the observers. Each subsection opens with a table of its calls; every call is on
`wallet` and has the same name as in the Android SDK (the iOS SDK drops the `get` prefix).

### 6.1 Add token

| Call | What it does | Resolves with |
|---|---|---|
| `wallet.getBanks(accountNumber?)` | The issuers a token can be added from, for your bank picker — `banks` on `'APPROVED'`; otherwise `'FAILED'` with the reason and no banks. A read: never `'PENDING'`, and retrying as is is safe | `BankList` |
| `wallet.verifyAccount(params)` | Eligibility pre-check for the account. A read, never `'PENDING'`; a refusal before sending (missing field, offline…) is `'FAILED'` with the reason | `VerifyAccountResponse` |
| `wallet.digitise(params)` | Adds the account as a token. `recommendation` is **your app's** risk decision — required, never defaulted. A missing field is `'NOT_SENT'` / `INVALID_REQUEST`. Pass your own `clientRequestId` (e.g. a fresh UUID per attempt) to be able to cancel it | `DigitiseResult` |
| `wallet.cancelDigitise(clientRequestId)` | Cancels the `digitise` started with that `clientRequestId`, only while it is still on the device (§9.8). A digitise started without one cannot be cancelled | `CancelResult` |
| `wallet.deactivateDigitise(clientRequestId)` | Switches off, on the server, the token a `digitise` created when its answer never reached the phone — see below. Only the phone that sent the `digitise` can do it | `TokenStatusUpdateResponse` |

`digitise` resolves with `responseCode` `'APPROVED'` (ready), `'APPROVE_REQUIRE_AUTH'`
(activation needed — `activationMethods` lists the OTP channels), or `'DECLINED'`. Any other
code — including none at all — means this SDK version cannot interpret the answer: the token is
**discarded** (nothing provisioned, no token added, even if the response carried full token data)
and the call resolves `FAILED` with reason `UNRECOGNISED_RESPONSE_CODE` (§9.2, Table A). Start a
new add-token, and update the SDK if it persists.
**Screen lock and the token's payment keys.** The token's payment keys on the phone are protected by
the phone's secure hardware (the TEE on Android, the Secure Enclave on iOS), which ties them to the
screen lock:

- **No screen lock, no token.** A phone with no PIN/pattern/password (Android) or no passcode (iOS)
  cannot hold payment keys, so adding a token fails there. Ask the customer to set one first.
- **Removing the screen lock deletes the protecting keys.** The OS deletes them, and the SDK then
  discards the tokens' payment keys. Once a screen lock is set again, the SDK downloads new keys
  online — the token must go online before it can pay.
- **Existing installs migrate silently.** On the first launch after updating the SDK, tokens already
  on the phone are moved to the hardware-protected keys — no prompt and no network.

`bankName` is kept on the stored token and not sent. `bvn`: Optional when your payment app provider is registered as the account issuer; otherwise the backend refuses with `BVN_REQUIRED`. A blank
`bvn` is sent as absent. Without one, a provider that is not the issuer gets `'FAILED'` /
`BVN_REQUIRED` (code `'DECLINED'`) and nothing is created: collect the BVN and add the token again.

**After a lost answer: `wallet.deactivateDigitise(clientRequestId)`.** A `digitise` that was sent but
got no usable answer resolves `'FAILED'` with `NO_RESPONSE_RECEIVED` or `UPSTREAM_ERROR`. The Veyra
token service may still have created the token, and its details never reached the phone, so it can never
pay. `DigitiseResult.clientRequestId` holds the id the attempt was sent with (yours, or one the SDK
generated): switch the token off with it, then let the customer add the token again with a new id.

```ts
const result = await wallet.digitise(params);
if (result.responseStatus === 'FAILED' &&
    (result.responseStatusReason === 'NO_RESPONSE_RECEIVED' || result.responseStatusReason === 'UPSTREAM_ERROR') &&
    result.clientRequestId) {
  const cleanup = await wallet.deactivateDigitise(result.clientRequestId);
  // 'APPROVED': switched off. 'FAILED' / NO_TOKEN_CREATED or DIGITISATION_NOT_FOUND: nothing to
  // switch off. 'PENDING': no answer — call again.
}
```

| `responseStatus` / `responseStatusReason` | Meaning | What to do |
|---|---|---|
| `'APPROVED'` | The token was switched off (or already was). `tokenUniqueReference` names it; if it is on this phone it is removed with its data. | Let the customer add the token again. |
| `'FAILED'` / `NO_TOKEN_CREATED` | The add-token ended before a token was created. | Nothing to switch off. |
| `'FAILED'` / `DIGITISATION_NOT_FOUND` | No finished add-token with that ID from this phone. One still running on the server is not found until it ends. | If the add-token had only just failed, call again after a minute. |
| `'FAILED'` / `TOKEN_STATE_CONFLICT` | The token's status does not allow switching it off. | Contact support. |
| `'PENDING'` | Sent, no usable answer. | Call again — a repeat is harmless. |
| `'FAILED'` / `INVALID_REQUEST` | The ID was blank; nothing was sent. | Pass the ID from `DigitiseResult`. |

Every `clientRequestId` is used once: a `digitise` that reuses one this app has already sent resolves
`'FAILED'` / `DUPLICATE_CLIENT_REQUEST_ID`. Leave it unset and the SDK generates a new one each time.

### 6.2 Activation

| Call | What it does | Resolves with |
|---|---|---|
| `wallet.requestActivationCode(ref, medium, reason?)` | Asks the issuer to send an activation code by `medium` — one of the token's `activationMethods[].medium`; the issuer sends it to the contact it holds for that medium. iOS supports the `MASKED_EMAIL` / `MASKED_MOBILE_PHONE` media | `ActivationCodeResponse` |
| `wallet.activate(ref, code)` | Submits the code the customer received | `ActivateResponse` |
| `wallet.observeActivation(ref, onActivated, onTimeout, onError?)` | Polls every 10s for up to 5 minutes and calls back **once** — `onActivated`, `onTimeout` or `onError(message)` — which ends the observation. The same callbacks as the Android and iOS SDKs. Re-observing the token replaces its callbacks; `Veyra.signOut` and an initialise that switches customer drop them (a same-customer `Veyra.initialize` keeps them) | `void` — the answer arrives on the callbacks |
| `wallet.pauseActivationObserver(ref)` / `wallet.resumeActivationObserver(ref)` | Pauses / resumes the polling. The 5-minute clock keeps running while paused, and the callbacks are kept | `void` |
| `wallet.stopActivationObserver(ref)` | Stops the polling and drops the callbacks — they never fire | `void` |
| `wallet.hasActivationObserver(ref)` | Whether an activation observer is running for that token | `boolean` |

`wallet.checkTokenActive(ref)` (a boolean) is **gone** — read `tokenStatus(ref)` and compare
`tokenStatus === 'ACTIVE'` on an `'APPROVED'` result.

Both activation responses carry `responseStatus` / `responseStatusReason` like every other call:
a request that never reached Veyra is `'FAILED'` with the reason (`NO_NETWORK_CONNECTION`,
`NOT_AUTHENTICATED`…) — fix the reason and send it again. On `status: 'FAILURE'` they also carry a typed `failureCode` — branch on it,
never on `message`: `CODE_INVALID` (stay on entry; `attemptsRemaining` says how many are left),
`CODE_EXPIRED` (offer resend), `CODE_REQUEST_RATE_LIMITED` (disable "resend" with a cool-down —
do **not** end the flow), `MAX_ATTEMPTS_EXCEEDED` (cycle closed; honour `recommendDelete` —
`'MUST'`: delete the token and restart add-token, `'MAY'`: advisory), `ACTIVATION_LOCKED`
(terminal — hide retry and resend; direct the user to their bank), `NO_PENDING_ACTIVATION`
(request a code first). Codes newer than this SDK pass through verbatim — show `message` and log
the code.

An observer polls, so tie its life to the screen that shows the token: observe every token with
`requiresActivation`, pause on blur and resume on focus, and stop on unmount. Re-observing a token
replaces its observer rather than adding a second one — but it also restarts the 5-minute clock, so
track what you already observe instead of re-issuing on every render. See `PayScreen.tsx`.

### 6.3 Tokens

| Call | What it does | Resolves with |
|---|---|---|
| `wallet.getTokens()` | Every token (token) in this wallet. On the phone, no network call | `Token[]` |
| `wallet.getActiveToken()` | The token payments use now; `null` when none is selected | `Token \| null` |
| `wallet.setActiveToken(ref)` | Selects the token payments use; on Android it also arms it for tapping (pay session required — §6.4). On the phone, nothing is sent | `TokenSelection` |
| `wallet.getToken(ref)` | One token; `null` when no token on this device has that reference. On the phone | `Token \| null` |
| `wallet.tokenStatus(ref)` | One-shot server check, five-valued: `ACTIVE` / `PENDING_ACTIVATION` / `SUSPENDED` / `DEACTIVATED` / `EXPIRED` (a newer value passed through verbatim) on `'APPROVED'` — say *why* a token is unavailable. A check that could not be made is `'FAILED'` with the reason; never `'PENDING'` | `TokenStatusResult` |
| `wallet.deactivateToken(ref)` | Deactivates the token server-side and removes it from the device — only `'APPROVED'` removed it | `TokenStatusUpdateResponse` |
| `wallet.getPaymentApplicationInstanceId()` | This install's payment application instance ID, generated by the SDK and kept for the life of the install | `string` |

`ref` is always the token's `tokenUniqueReference`.

`wallet.getTokens()` → `Token[]` — every token (token) in this wallet, identified by `tokenUniqueReference`, the reference every wallet call takes. Render states in this precedence order:

1. `requiresActivation` — offer the activation flow.
2. `requiresOnline` — **grey the token out and disable pay affordances**; the SDK
   restores it by itself once the device is online. Nothing to call.
3. `deviceNotBound` — the token was added on a different device (or on this phone before the app
   was reinstalled), so the backend will not issue it payment keys here; **tell the customer to
   remove the token and add it again on this phone** — going online or paying a smaller amount
   does not help. The SDK has stopped requesting keys for it, `requiresOnline` is always `false`
   while this is set, and it clears only when the token is removed.
4. `cardDataMissing` — the token's payment data is no longer on this phone (Android only; always
   `false` on iOS). The token stays in the list but cannot pay or be selected (`setActiveToken`
   answers `CARD_DATA_MISSING`); **tell the customer to remove the token and add it again**.
5. `!isActive` — the token is not activated and able to pay; `status` (a `TokenStatus`, or `null`
   when the SDK has never synced it) says why on both platforms (`SUSPENDED`:
   "contact your bank" · `PENDING_ACTIVATION`: "activate this token" · `EXPIRED`: "re-add the token").
6. Otherwise payable.

`isActive` means **activated and can pay**, on both platforms. Which token payments use is a
separate flag, `isSelected` — `true` on the one token `setActiveToken` chose. `TokenStatus` is
`'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'PENDING_ACTIVATION' | 'DEACTIVATED'`; a newer value is passed
through as a plain string.

`wallet.getActiveToken()` → `Token | null` reads the currently selected token — the counterpart to
`setActiveToken`, and the way a screen answers "which token would pay right now?" without inferring it
from the list. `null` means no token is selected (never chosen, or the chosen one was removed), so
treat it as "prompt the customer to choose" rather than as an error.

The selection is stored on the phone for the signed-in customer. It survives repeated
`Veyra.initialize` calls and an app restart, and a read straight after `setActiveToken` sees it: no
delay is needed. The first token added to an empty wallet is selected for you, and a token is fully
stored before `digitise` resolves (`tokenStored` on the result says so).

With nobody signed in (after `signOut()`, or before `Veyra.initialize`) the call rejects with
`NOT_SIGNED_IN`; it does not resolve `null`. Do not show that rejection as "no token": call
`Veyra.initialize` with the customer and read again.

`wallet.setActiveToken(card.tokenUniqueReference)` selects the token; on Android it also arms tap-to-pay
(pay session required — `SESSION_REQUIRED` otherwise). It resolves a `TokenSelection`
(`{ responseStatus, responseStatusReason, message }`) — the selection happens on the phone and
nothing is sent. `'APPROVED'`: the token is now the one payments use. `'FAILED'`: it is not, and the
reason says why — `CARD_NOT_FOUND` (no token with that reference in this wallet: pass a
`tokenUniqueReference` you read from `getTokens()`) or, on Android only, `CARD_DATA_MISSING` (the token is listed but its payment data is
not on this phone — remove it and add it again). Only a setup mistake (no pay session, SDK not initialised) rejects.

```ts
const selection = await wallet.setActiveToken(card.tokenUniqueReference);
if (selection.responseStatus !== 'APPROVED') {
  showProblem(selection.message ?? selection.responseStatusReason); // CARD_NOT_FOUND / CARD_DATA_MISSING
}
```

`wallet.deactivateToken(ref)` removes it, resolving a `TokenStatusUpdateResponse`
(`{ tokenUniqueReference, status, message, responseStatus, responseStatusReason }`) — the same name
and the same shape as the Android and iOS SDKs, which call the same endpoint. **Only `'APPROVED'`
removed the token.** `'FAILED'` is a refusal (`TOKEN_NOT_FOUND`, `TOKEN_STATE_CONFLICT`…) and the
token stays — the same status, with its reason (`NO_NETWORK_CONNECTION`, `NOT_AUTHENTICATED`…), when
the request never reached Veyra: fix the reason and try again; `'PENDING'` was sent
with no usable answer — read `tokenStatus(ref)` before trying again.

### 6.4 Tap to pay

**Android only** — iOS has no tap-to-pay, so on iOS the wallet pays by QR (§6.5): `openPaySession`
answers `NFC_UNAVAILABLE`, `closePaySession` does nothing, `isPaySessionOpen()` is always `false`, and
`observeTapEvents` throws.

| Call | What it does | Resolves with |
|---|---|---|
| `usePaySession(focused)` | Hook for the pay screen: armed while it is focused, disarmed when it blurs or unmounts (§5) | — |
| `wallet.openPaySession()` | Re-arms tap-to-pay within the pay screen — e.g. a "Try again" after `closePaySession` | `PaySessionResult` |
| `wallet.closePaySession()` | Disarms at once — on Cancel, or when your own countdown expires. A tap already under way finishes | `void` |
| `wallet.isPaySessionOpen()` | Whether tap-to-pay is armed | `boolean` |
| `wallet.observeTapEvents(listener)` / `wallet.stopObservingTapEvents()` | Token-reading events: `transactionStarted` / `transactionCompleted`. Throws `VeyraError` `UNSUPPORTED_ON_PLATFORM` on iOS, so subscribe only where `Platform.OS === 'android'` | a subscription / `void` |

Select the token with `setActiveToken` (§6.3); on Android that arms it for tapping.

**A tap never asks before paying** — there is no moment to show a sheet while the phone is held
against the reader, and `requireAdditionalQrAuthenticationPrompt` does not apply. Instead the tap needs the
phone unlocked now, with a strong biometric or the screen lock used in the last 5 minutes; the
phone's secure hardware (the TEE) checks this. A tap without it is refused (the phone buzzes twice),
and the SDK then shows the device authentication sheet ("Unlock to pay — Then hold your phone to the
reader again"). Once the customer authenticates, they **tap again** to pay; the refused tap is not
completed.

**Disarming and re-arming on the pay screen.** On Cancel, or when your own countdown expires,
call `wallet.closePaySession()`. A "Try again" button calls `wallet.openPaySession()`, which
resolves a `PaySessionResult` (`{ responseStatus, responseStatusReason, message }`):

```ts
await wallet.closePaySession();            // Cancel / countdown expired
const session = await wallet.openPaySession(); // "Try again"
if (session.responseStatus !== 'APPROVED') {
  // NFC_DISABLED · NFC_UNAVAILABLE (always on iOS) · MODE_REFUSED · SCREEN_NOT_ACTIVE
  showProblem(session.message ?? session.responseStatusReason);
}
```

Keep `usePaySession` mounted on the pay screen as before. These two calls disarm and re-arm within
it, and leaving the screen still closes it.

Both tap events name the token by `tokenUniqueReference`; `transactionCompleted` also carries
`amountMinorUnits`, `cardScheme` and `reference`. The tap rail's `transactionCompleted`
(`'APPROVED'` / `'DECLINED'` / `'ERROR'`) is a token-reading
event — what the token told the terminal — not a call's outcome: the payment's outcome arrives on
the history row and on `wallet.observeTransactionResolved` (§6.7).

### 6.5 QR pay

Both platforms. Show a QR for the merchant to scan, or scan the merchant's QR and pay it.

| Call | What it does | Resolves with |
|---|---|---|
| `wallet.showQrToPay(amountMinorUnits, onExpired?)` | Renders a payment QR for the active token; `onExpired` fires once when that QR expires | `PaymentQr` |
| `wallet.cancelQrExpiry()` | Stops the QR's expiry timer and drops its `onExpired` — call it when the QR screen goes | `void` |
| `wallet.inspectScannedQr(payload)` | Verifies a scanned merchant QR: a verified, single-use `handle` (+ `merchantOrderId`), or `verified: false` with the reason | `ScanInspection` |
| `wallet.payScannedContext(handle)` | Pays an inspected merchant QR | `PaymentOutcome` |
| `wallet.cancelPayment(merchantOrderId)` | Cancels a `payScannedContext` while it is still on the device (§9.8) | `CancelResult` |

**`showQrToPay` resolves a `PaymentQr` with a status.** `'APPROVED'` carries `payload` — render it.
`'NOT_SENT'` carries no QR and the reason none was made: `ONLINE_REQUIRED`, `TOKEN_NOT_ACTIVE`,
`AMOUNT_EXCEEDS_CARD_LIMIT`, `DEVICE_NOT_BOUND`, `NO_ACTIVE_CARD`, `CARD_CANNOT_SHOW_QR`,
`AUTH_CANCELLED` / `AUTH_FAILED` / `AUTH_UNAVAILABLE`. Nothing is sent either way — the merchant
submits the payment — so these are the only two statuses it answers.

`onExpired` belongs to the QR it was rendered with: it fires **once**, when that QR expires — blank
the code (an expired QR must never stay scannable) and offer a new one. A later `showQrToPay`
replaces the QR and its callback, a call that makes no QR never fires it, and `cancelQrExpiry()`
clears it — call that when the screen unmounts. The same parameter as the Android and iOS SDKs.

```ts
const qr = await wallet.showQrToPay(amountMinorUnits, () => blankAndOfferNewCode());
if (qr.responseStatus === 'APPROVED' && qr.payload) {
  render(qr.payload);
} else if (qr.responseStatusReason === 'AUTH_CANCELLED') {
  // the customer dismissed the sheet — leave them on the amount screen
} else {
  showProblem(qr.message ?? qr.responseStatusReason);
}
```

**Do not poll while the QR is on screen. The SDK does.** The QR's history row is created
`'PENDING'` as soon as the QR is shown, and the SDK checks that payment with the gateway by itself,
as often as the gateway tells it to. Your screen re-reads the row from
`wallet.getTransactions(tokenUniqueReference, limit)` (a local read: nothing is sent; the sample
reads it once a second), finds it by `transactionHash`, and shows what it says:

| The stored row | What happened | What the screen does |
|---|---|---|
| `authorizationStatus` `'PENDING'`, `isCharged` `null` | No merchant has charged the QR yet | Keep the QR on screen |
| `authorizationStatus` `'PENDING'`, `isCharged` `true` | **A merchant charged the QR and the payment has no outcome yet** | **Take the QR down** and show "payment pending - don't pay again"; keep reading the row |
| `authorizationStatus` `'ACCEPTED'` | Debited, credit queued. Not final | Take the QR down and show "payment accepted"; keep reading the row |
| `authorizationStatus` `'APPROVED'` / `'DECLINED'` / `'FAILED'` | The payment ended | Show the result |

`isCharged` (`boolean | null`) is on `TransactionSummary`: `true` once the gateway has returned a
payment for this QR's hash (a merchant charged it), `null` until then and on rows from other rails.
It is never `false`.

```ts
const hash = qr.transactionHash;
const card = qr.tokenUniqueReference;
if (hash && card) {
  const timer = setInterval(async () => {
    // A local read. The newest rows are enough: this payment was recorded moments ago.
    const rows = await wallet.getTransactions(card, 20).catch(() => null);
    const row = rows?.find((r) => r.transactionHash?.toLowerCase() === hash.toLowerCase());
    if (!row) return;
    const status = row.authorizationStatus;
    if (status === 'APPROVED' || status === 'DECLINED' || status === 'FAILED') {
      clearInterval(timer);
      onSettled(status === 'APPROVED');
    } else if (status === 'ACCEPTED') {
      onAccepted();          // debited, credit queued: the QR is spent. Take it down, keep watching.
    } else if (row.isCharged === true) {
      onChargedPending();    // charged, no outcome yet: the QR is used. Take it down, keep watching.
    }
  }, 1000);
  // clear the timer when the screen unmounts
}
```

Finding the row is not the answer (it exists from the moment the QR is shown): only `isCharged`
or a status says the QR was used. **Don't loop `refreshTransactionStatus()` or
`reconcilePendingTransactions()` here:** they repeat requests the SDK already sends, and on a short
loop they get the wallet throttled (`429`) by the gateway.

**Device authentication (CDCVM) is the SDK's job — there is no method to call.**
`payScannedContext` and `showQrToPay` raise the OS authentication sheet themselves
(fingerprint/face on Android with PIN fallback in the same sheet; Face ID / Touch ID with
passcode fallback on iOS) before building the payment. The SDK writes the prompt from the
payment itself, so the gesture names the merchant and amount, and it asks **once per attempt** —
a retry, or regenerating an expired QR, asks again. It asks only *after* the token checks pass, so
a token that cannot pay is refused without spending the customer's gesture.

Three `NOT_SENT` reasons come back on those same calls: `AUTH_CANCELLED` (dismissed — offer it
again), `AUTH_FAILED` (attempted, rejected — offer a retry) and `AUTH_UNAVAILABLE` (no biometric
*and* no screen lock on this device — send them to system settings, a retry cannot help). Nothing
is sent in any of the three (§9.2, Table A).

The sheet's wording is the SDK's own unless you set it. `VeyraWalletConfig` takes
`cdcvmPayTitle` / `cdcvmPaySubtitle` (scan-to-pay) and `cdcvmShowQrTitle` / `cdcvmShowQrSubtitle`
(show-QR-to-pay); leave them out to keep the SDK's wording. `cdcvmAllowDeviceCredential`
(default `true`) controls whether the sheet offers the device passcode as well as biometrics.

**Skipping the sheet after a recent unlock.** By default the SDK shows the sheet before **every**
QR payment. Set `requireAdditionalQrAuthenticationPrompt: false` to skip it when the customer has just
unlocked the phone:

```ts
await Veyra.initialize(customerId, {
  wallet: {
    environment: 'TEST', paymentAppProviderId, tokenRequestorId,
    requireAdditionalQrAuthenticationPrompt: false,   // default true: always ask
  },
}, provider);
```

| Setting | Phone state | What the customer sees |
|---|---|---|
| `true` (default) | any | one sheet |
| `false` | recently unlocked (below) | no sheet |
| `false` | not recently unlocked, or it cannot be confirmed | one sheet |

"Recently unlocked" is checked by the phone's secure hardware, not by the SDK or your app. On
Android (the TEE, through the Android Keystore): a strong biometric or the device PIN/pattern/password
in the last 5 minutes, and the phone unlocked now. On iOS (the Secure Enclave): the phone is unlocked
(Face ID, Touch ID or passcode) and a passcode is set. If the hardware cannot confirm it, the sheet
is shown — once. A payment never shows more than one sheet. The three outcomes are unchanged:
`AUTH_CANCELLED`, `AUTH_FAILED` and `AUTH_UNAVAILABLE`, all `NOT_SENT`.

A verified inspection carries the amount (`amountMinorUnits`, plus `amountDisplay` for the
screen), `currencyCode` (ISO 4217 numeric, three digits, e.g. `'566'`) and `merchantOrderId` — the merchant's order ID signed into the QR, and
what `wallet.cancelPayment` takes to cancel paying it (§9.8). It is `null` for a QR from an older
merchant app that carries none; that payment cannot be cancelled, so disable your Cancel while it
is being paid (as the sample does).

A scanned QR that fails verification
returns `{ verified: false, reason }` (`MALFORMED` / `MISSING_SIGNATURE` /
`UNKNOWN_KEY` / `BAD_SIGNATURE` / `EXPIRED`) — never show a confirm screen for it. The
verified `handle` is single-use and never contains the payload.

**Read `payScannedContext`'s outcome from `responseStatus`, not from `approved`.** The push
is a synchronous call, but its *outcome* can still be unknown: the gateway answers
`'PENDING'` when a hop below it timed out (`68`), errored (`06`/`96`) or is still settling
(`09`). That is not a refusal — the SDK records the payment as unresolved and keeps polling
it until the gateway states a final outcome, which then shows on the history row. `approved`
is a convenience for the happy path only (`responseStatus === 'APPROVED'`); it is `false`
for a pending payment as well as a declined one, so a screen that branches on it tells the
payer they were refused when they were not. `'APPROVED'`, `'DECLINED'` and `'FAILED'` are
final; `'NOT_SENT'` means nothing was paid — refused on the phone (`ONLINE_REQUIRED`,
`DEVICE_NOT_BOUND`, `CARD_CANNOT_PAY`…), offline, authentication dismissed, or an unknown or
already-used handle (`INVALID_REQUEST`) — so fix the reason and pay again; anything else —
`'PENDING'` — is pending.

`'RETRY'` also means nothing was charged: the gateway received the payment but never sent it to
the bank. Most `'RETRY'` reasons leave the merchant's QR payable, so the customer can pay it again.
A merchant QR pays only once, though, and four reasons (`QR_EXPIRED`, `QR_ALREADY_USED`,
`AMOUNT_MISMATCH`, `INVALID_REQUEST`) mean this QR can't be paid as presented: ask the merchant for
a new code. See
[If the same QR is scanned again](#if-the-same-qr-is-scanned-again).

`'ACCEPTED'` is not a refusal either: the customer was debited and the credit to the merchant's bank
is queued. Show "Payment accepted - waiting for credit approval" (the outcome's `message`) and don't
pay again; `approved` is `false`, and the final status (`'APPROVED'`, or `'FAILED'` / `CREDIT_FAILED`
when the credit fails and the debit is reversed) arrives on the history row and through
`wallet.observeTransactionResolved` (§7.4 describes the status).

An approved `PaymentOutcome` also carries `creditTransactionId` (the merchant-bank credit's
identifier, for support) and `isCreditConfirmationSupported` (whether the merchant's bank can
confirm the credit at all). Both are settlement news — never the payment's outcome; the credit
line itself lives on the history row (§6.6).

### 6.6 History, receipts and reconciliation

| Call | What it does | Resolves with |
|---|---|---|
| `wallet.getTransactions(ref, limit = 50)` | A token's payments, most recent first, as the SDK last recorded them. On the phone | `TransactionSummary[]` |
| `wallet.reconcilePendingTransactions()` | Asks the backend about **every** `PENDING` or `ACCEPTED` row on the device — on an occasion, never on a loop | `ReconcileResult` |
| `wallet.refreshTransactionStatus(transactionHash)` | Asks about **one** payment now and returns its updated row | `VeyraLookup<TransactionSummary>` |
| `wallet.refreshCreditConfirmation(transactionHash)` | Asks now whether the merchant's bank received the funds for one approved payment | `VeyraLookup<TransactionSummary>` |
| `wallet.processReceipt(qrPayload, expectedHash?)` | Verifies and stores a scanned merchant receipt QR, on the phone | `ReceiptScan` |
| `wallet.getReceipts(limit = 100)` | The stored receipts | `TransactionReceipt[]` |
| `wallet.getReceiptForTransaction(transactionHash)` | The stored receipt for one payment, or `null` | `TransactionReceipt \| null` |

`getTransactions(ref, limit?)` (call `reconcilePendingTransactions()` first to settle
PENDING rows), `processReceipt(qrPayload, expectedHash?)` to verify-and-store a scanned
merchant receipt, `getReceipts(limit?)`, `getReceiptForTransaction(hash)`.
`entryMethod` is `'TAP' | 'QR_GENERATED' | 'QR_SCANNED'`.
A `TransactionSummary` carries `amountMinorUnits`, `currencyCode` (ISO 4217 numeric, three digits,
e.g. `'566'`) and `tokenUniqueReference` (the token that paid). A `TransactionReceipt` carries
`totalAmountMinorUnits` (a number, in minor units), `totalAmountFormatted` for display,
`currencyCode`, and `creditTransactionId`: the merchant's credit identifier (NIP session id
inter-bank, batch reference intra-bank), when known. The SDK takes it from the wallet's own record
of the payment and, failing that, from the merchant's receipt QR; it is `null` when neither knows
it. A receipt whose credit id disagrees with the wallet's record is refused `RECEIPT_MISMATCH`.

Both of these **resolve**; only a setup mistake rejects.

`processReceipt` resolves a `ReceiptScan` (`{ receipt, responseStatus, responseStatusReason,
message }`). The receipt is checked and stored on the phone — nothing is sent — so it answers one of
two statuses: `'APPROVED'` with the stored `receipt`, or `'FAILED'` with `receipt: null` and the
reason. No receipt exists while a payment is `'PENDING'` or `'ACCEPTED'`, and a scan for one is
refused `PAYMENT_NOT_CONFIRMED`, so don't offer Scan receipt or View receipt on such a row until
its outcome is `'APPROVED'`, `'DECLINED'` or `'FAILED'`. A `'RETRY'` was never sent to the bank
and has no receipt either:

| Reason | Meaning | What to do |
|---|---|---|
| `INVALID_RECEIPT` | not a Veyra receipt QR, or one with a missing or unreadable field | ask the customer to scan the merchant's receipt QR |
| `RECEIPT_NOT_FROM_THIS_WALLET` | no payment made by this wallet matches it | tell the customer it is not their receipt |
| `RECEIPT_MISMATCH` | it matches a payment, but its amount, currency, date, merchant, reference or credit transaction id disagree with this wallet's record | do not store or show it as proof of payment |
| `PAYMENT_NOT_CONFIRMED` | the matching payment's outcome is not confirmed yet | scan again shortly |
| `RECEIPT_FOR_ANOTHER_TRANSACTION` | the scan was opened for one transaction (`expectedHash`) and the receipt is for another | open the scan from the right transaction |
| `SDK_INTERNAL_ERROR` | the SDK failed inside itself | report to support |

```ts
const scan = await wallet.processReceipt(qrPayload, expectedHash);
if (scan.responseStatus === 'APPROVED' && scan.receipt) {
  showReceipt(scan.receipt);
} else {
  showProblem(scan.message ?? scan.responseStatusReason);
}
```

`reconcilePendingTransactions` resolves a `ReconcileResult` (`{ checked, failureReason, message }`).
It is a read, so it has no status of its own: `failureReason` is set (and `checked` is `false`) only
when the reconcile itself could not run (e.g. `NO_NETWORK_CONNECTION`). A row whose check fails is
left as it is and the background sweep keeps asking, so reading `getTransactions` afterwards is
always safe either way.

It asks about **every** open row on the device, so call it on an occasion — app foregrounded,
pull-to-refresh, history opened — **never on a loop**; a screen waiting for one payment (a shown QR)
sends nothing: it reads that payment's stored row, which the SDK keeps up to date. A "check now"
button for one payment calls `refreshTransactionStatus` with its hash. If the gateway throttles (`429`),
the pass stops there and the remaining rows wait for the SDK's next sweep.

`TransactionSummary` also carries `merchantOrderId` — the merchant's own order/basket id for
the sale, the id the merchant's systems know it by, so a customer can quote it at the
counter. A scanned-QR (`'QR_SCANNED'`) row carries it from payment time; tap and
generated-QR rows learn it from the status poll, so `null` on a still-open row means "not
learned yet", not "no order id". For display and reconciliation — receipts and status
refreshes key off `transactionHash` / `merchantTransactionReference`.

**How the SDK waits for a `PENDING` or `ACCEPTED` row.** You do not have to poll, schedule
anything, or keep a screen open: the native SDK under the bridge asks on its own, across every
screen, while your app is in the foreground.

- **The gateway sets the pace**, for the merchant (`softpos`) and the wallet alike. Every status
  and credit-confirmation answer carries a poll table: bands by the time since the payment's
  status last changed, how often to ask in each band, a jitter, and when to stop asking. An issuer
  can have its own table; the SDK follows the one each answer carries, so a change to the table
  needs no SDK or app update. Each payment is timed from **when its status last changed** (when it
  was taken, and again at each change, `'PENDING'` → `'ACCEPTED'` say), and the wait is counted
  from when the previous answer came back, so there are never two checks out for one payment.
  Each wait is spread by the table's jitter, so phones don't ask in step.
- **Before the first answer.** A phone that has never had an answer uses the SDK's built-in
  table; after that it uses the last table it saved. The built-in table, with 10% jitter, stops
  asking 30 days after the payment:

  | Since the last status change | Checked every |
  |---|---|
  | under 3 minutes | 5 s |
  | 3–10 minutes | 20 s |
  | 10–30 minutes | 2 minutes |
  | 30 minutes–5 hours | 10 minutes |
  | 5–24 hours | 1 hour |
  | after that | once a day |

- **When a check fails.** With no network, the SDK waits the normal gap and asks again. On a
  `429` it waits as long as the gateway's `Retry-After` says. On any other failure or a timeout,
  the gap doubles with each failure in a row, up to 8 times the normal gap, and goes back to
  normal on the next answer or when the app returns to the foreground. A failed check never
  restarts the clock and never changes the row. A payment handed to a person for reconciliation
  is checked at most every 2 minutes.
- **In the background** the SDK doesn't ask. When the app returns to the foreground, every open
  payment is checked once at once, and a payment its table had stopped is asked once more, so a
  stop the gateway has since lengthened picks it up again.
  `softpos.observeTransactionResolved` and `wallet.observeTransactionResolved` fire at
  `'ACCEPTED'` and again at the final status, so your app needs no polling loop of its own.
- **Credit confirmation** (both sides) runs the same way, timed from the approval, and ends
  `'UNABLE_TO_CONFIRM'` at the table's stop (30 days by default).

**Stopping is not an outcome.** At the table's stop (30 days by default) the row keeps whatever status it has — still
`'PENDING'`, which is still true — and simply leaves the poll list. The SDK never writes
`'FAILED'`, `'DECLINED'` or any verdict of its own; only the backend decides what a payment
was. The same holds for an `'ACCEPTED'` row. Treat a long-`'PENDING'` row as *unresolved*, not failed, however old it is.

**Let the user ask on demand — `refreshTransactionStatus`.** The SDK polls a pending
transaction for you (above), and **stops after 30 days**. Polling never
invents an outcome — a row that ages out simply stops being asked about and stays
`'PENDING'`. Expose **`refreshTransactionStatus`** in your UI so the user can ask on demand,
which is the route for anything still pending after the window closes.

```ts
// wallet: keyed by transaction hash. Resolves a VeyraLookup<TransactionSummary> (§9.4).
const { value, failureReason, message } = await wallet.refreshTransactionStatus(summary.transactionHash);
if (failureReason) showNote(message ?? failureReason);   // the check could not be made — row unchanged
else if (value) showRow(value);                          // the row as it now stands
                                                         // value null: no such row on this device

// merchant: keyed by the merchant transaction reference — VeyraLookup<MerchantTransaction>.
const check = await softpos.refreshTransactionStatus(reference);
```

The per-transaction counterpart to `reconcilePendingTransactions()` (wallet) and
`getTransaction()` (merchant): it asks about that one row now and writes the answer into the
same local store the background sweep writes, so an on-demand check and a background check
can never disagree.

- **Show it only while the row is `'PENDING'` or `'ACCEPTED'`.** A settled row has nothing to ask, and
  offering the action implies the outcome might still change.
- **It works past the 30-day window**, and on a row the sweep never had on its list.
- **It is not a way to force an outcome.** A still-unsettled payment answers `'PENDING'` (or `'ACCEPTED'`)
  again — show a brief "still processing" note rather than retrying in a loop.
- **A lookup that fails changes nothing** — it resolves with `failureReason`
  (`'NO_NETWORK_CONNECTION'` when the device is offline, `'SDK_UNABLE_TO_CONNECT'`,
  `'NOT_AUTHENTICATED'`, `'UPSTREAM_ERROR'`…) and the row as it was. A check states no status of
  its own, so a failed check is never the payment's outcome: show the message and leave the row
  pending.
- **No SDK-side throttle.** Disable the button while the call is in flight, as the samples do
  (`WalletTransactionsScreen.tsx`, `MerchantTransactionsScreen.tsx`).

#### Merchant credit confirmation (wallet side)

Did the money actually reach the merchant's bank? The wallet asks the same question the
merchant SDK asks about that sale, from the payer's side — **settlement confirmation only**,
it never changes or restates the payment outcome.

**The SDK does the checking; your screen renders the stored row and listens.** Once a
payment is approved, the native SDK asks the gateway on the status schedule (§6.6), timed from
the approval, until the table's stop (**30 days** by default), app-scoped: it keeps going across every screen and no
screen starts or stops it. The answer is written to the stored row and announced through
`wallet.observeCreditConfirmation` (below). Read the row when a detail screen opens, and update
it from the event while it is open.

```ts
const sub = wallet.observeCreditConfirmation((e: WalletCreditConfirmationEvent) => {
  // e.transactionHash      — which payment (match your row on this)
  // e.tokenUniqueReference — the card that paid
  // e.creditTransactionId  — the credit's id (NIP session id / batch reference)
  // e.status               — 'RECEIVED', or 'UNABLE_TO_CONFIRM' (a give-up, not "not received")
  // e.amountMinorUnits, e.bankReference, e.creditedAt — RECEIVED only, may be null
});
// sub.remove() on unmount; wallet.stopObservingCreditConfirmation() removes every listener.
```

It fires from the background check and from `wallet.refreshCreditConfirmation`, after the
answer is written to the row; the payment's own status is unchanged (it stays `'APPROVED'`).
Only a change fires, there is no replay (read the row's `creditConfirmationStatus` when a screen
opens), and it fires on Android and iOS alike.

`TransactionSummary` carries five fields for it. The first three are the **eligibility
contract**: they are how you decide whether to render a credit line at all, and whether you
may call `refreshCreditConfirmation` (below). They are not merely a cue to wait.

| Field | What it means for you |
|---|---|
| `isCreditConfirmationSupported: boolean \| null` | **The gate.** `true` ⇒ the merchant's bank is on the confirmation rail, the SDK is polling, and you should render the credit line **and may offer the manual check**. `false`/`null` ⇒ there is nothing to ask — render **no** credit UI for that transaction, and **do not call `refreshCreditConfirmation`**. |
| `creditConfirmationStatus: string \| null` | `null` = no answer yet (with the gate `true`, that is the "confirming…" state) · `'RECEIVED'` = terminal, the funds are confirmed in the merchant's account · `'UNABLE_TO_CONFIRM'` = the 30-day sweep stopped asking. |
| `creditTransactionId: string \| null` | The credit leg's id (NIP session id inter-bank, batch reference intra-bank) — **what you quote to a bank** when the merchant says the money never arrived. Display/support only; never pass it back to the SDK, and render it only where the gate above is `true` — a bare id with no confirmation line reads as a promise. |
| `creditedAt: string \| null` | When the beneficiary bank posted the credit. `'RECEIVED'` only. |
| `bankReference: string \| null` | The beneficiary bank's own reference for the credit. `'RECEIVED'` only. |

Two things to get right, because they are easy to get wrong in the user's favour and wrong
in fact:

- **`'UNABLE_TO_CONFIRM'` does not mean the merchant was not paid.** It means we stopped
  asking after 30 days. Word it as "could not confirm", never as "not received".
- **No credit line at all is a normal state**, not an error: the transaction is not on the
  rail (an older row, a bank that does not support confirmation, or a payment that was not
  approved). Absence means "we cannot ask".

**Platform note:** the wallet rail works the same on both platforms, with the same fields
and the same schedule. On iOS the checks pause while the app is suspended (no OS background
execution) and resume with the app. Neither loses an answer — the state lives in the SDK's
store.

A failed check — device offline, gateway unreachable, an unreadable answer — changes nothing:
the SDK waits twice the gap and asks again, leaving the row exactly as it was. "We could not reach the
server" is never recorded as "the payment failed".

##### `wallet.refreshCreditConfirmation` — let the customer ask on demand

The SDK checks for beneficiary credit confirmation on the status schedule (§6.6), timed from
the approval, and **stops after 30 days**, finalising the row as `'UNABLE_TO_CONFIRM'` — which means "we stopped
asking", never "the funds were not received". Expose **`refreshCreditConfirmation`** in your
UI so the user can ask on demand; it works after the window closes, and a later
`'RECEIVED'` replaces the give-up state.

**Check `isCreditConfirmationSupported` on the transaction first.** Not every merchant's
bank is on this rail. `true` means the SDK is polling and you may offer the manual check;
`false`/`null` means there is nothing to ask — do not call it, and show no credit UI for
that transaction. Offer the action only while

```ts
tx.authorizationStatus === 'APPROVED' &&
  tx.isCreditConfirmationSupported === true &&
  tx.creditConfirmationStatus !== 'RECEIVED'
```

```ts
// Keyed by the row's transaction hash, never by a credit id. VeyraLookup<TransactionSummary>.
const { value, failureReason } = await wallet.refreshCreditConfirmation(tx.transactionHash);
```

- **A row outside that predicate is a no-op**, not a rejection: no request is made and the
  unchanged row resolves as `value`.
- **It works past the 30-day window**, including on a row already stamped
  `'UNABLE_TO_CONFIRM'` — that is the case it exists for. Nothing ever replaces `'RECEIVED'`.
- **Only a confirmation is written.** Anything else leaves the row exactly as it was.
- **Settlement only.** Nothing on this path can change `authorizationStatus`,
  `responseCode` or `responseStatusReason`.
- **A confirmation it finds fires `wallet.observeCreditConfirmation`**, exactly as the
  background check does.
- **A failed call changes nothing** — it resolves with `failureReason` (`NO_NETWORK_CONNECTION`
  when the device is offline) and the row as it was. Show the message and leave the credit line
  reading "not confirmed yet".

### 6.7 Observers

| Call | What it does | Calls back with |
|---|---|---|
| `wallet.observeTokenStatusChanged(listener)` / `wallet.stopObservingTokenStatusChanged()` | The issuer changed a token's status — suspended, reactivated, expired, deactivated | `TokenStatusChangedEvent` |
| `wallet.observeTransactionResolved(listener)` / `wallet.stopObservingTransactionResolved()` | A wallet payment left `PENDING` or `ACCEPTED` reached its final outcome, keyed on `transactionHash`; also once, with `status` `'ACCEPTED'`, when a payment becomes accepted (not final) | `WalletTransactionResolvedEvent` |
| `wallet.observeCreditConfirmation(listener)` / `wallet.stopObservingCreditConfirmation()` | The merchant's bank confirmed it received an approved wallet payment's funds, or the SDK gave up after 30 days, keyed on `transactionHash` | `WalletCreditConfirmationEvent` |
| `wallet.observeTokenKeyStateChanged(listener)` / `wallet.stopObservingTokenKeyStateChanged()` | A token ran out of payment keys, or a refresh replenished them | `TokenKeyStateEvent` |
| `wallet.observePaymentRefusals(ref, listener)` / `wallet.stopObservingPaymentRefusals(ref)` | A payment with that token was refused before anything was sent | `WalletPaymentRefusal` |

A `WalletPaymentRefusal` is one of three shapes, told apart by `type` (`requireOnline`,
`amountExceedCardLimit`, `deviceNotBound`); each carries `tokenUniqueReference`,
`amountMinorUnits`, `rail` and `message`, and `amountExceedCardLimit` adds `cardLimitMinorUnits`.

Each `observeX` returns a subscription — `remove()` it on unmount — and `stopObservingX()` removes
every listener of that kind at once. The same names as the Android and iOS SDKs. Subscribe to the
first three **once, at start-up**: what they report and where it comes from is in §8.1.

#### `wallet.observePaymentRefusals` — a payment refused before anything was sent

A payment can be refused before any proof is built, for three reasons whose **advice differs**. Handlers are registered **per token**: a listener for one `tokenUniqueReference` never hears about another's, which is the same ownership model the Android and iOS SDKs use.

```ts
useEffect(() => {
  const sub = wallet.observePaymentRefusals(card.tokenUniqueReference, refusal => {
    if (refusal.type === 'requireOnline') {
      // Connecting genuinely fixes this one.
      show(`Connect to the internet to pay ${format(refusal.amountMinorUnits)}`);
    } else if (refusal.type === 'deviceNotBound') {
      // Neither connecting nor a smaller amount helps: this card was added on another device
      // (or before a reinstall). The only remedy is to remove it and add it again here.
      show('This card was added on another device — remove it and add it again on this phone');
    } else {
      // NEVER say "go online" here — a refreshed key carries the same cap, so they would
      // connect, retry and fail identically.
      show(refusal.cardLimitMinorUnits
        ? `This card can pay at most ${format(refusal.cardLimitMinorUnits)} at once`
        : 'That amount is too large for this card — try a smaller one, or another card');
    }
  });
  return () => sub.remove();
}, [card.tokenUniqueReference]);
```

- **Rails:** `TAP`, `CPM_QR` and `MPM_QR` on Android; the two QR rails on iOS, which has no tap-to-pay. Read `refusal.rail` if you need to know which.
- **These describe *this payment*, not the token.** `Token.requiresOnline` answers the different question "can this token pay anything offline at all?" and stays `false` for a token that can still make smaller payments — so don't grey a token out on the strength of one refusal.
- **`deviceNotBound` is the exception — it is a token state too.** The backend issues a token's payment keys only to the device the token was added on; a request from another device, or from this phone after the app was reinstalled, is refused. The SDK remembers the refusal for that token, stops requesting keys for it, and sets `Token.deviceNotBound` (§6.3). The shape is `{ type: 'deviceNotBound'; tokenUniqueReference; amountMinorUnits; rail; message }`, with `message` prefixed `DEVICE_NOT_BOUND`. Fires on both platforms (`TAP` on Android only).
- **`tokenUniqueReference: null`** means the SDK could not attribute the refusal to a token. Such a refusal reaches **every** registered handler rather than none: the payer was refused either way.
- `remove()` is idempotent and releases the native registration once that token's last listener has gone.

> **Changed in 1.3.0.** These were `requireOnline` / `amountExceedCardLimit` phases of the SDK-wide `walletTap` event. Every listener heard every token's refusals and had to filter, and a second listener could not be added without the first losing its registration. `walletTap` was also the wrong home: refusals fire on the QR rails, neither of which is a tap. Move a `walletTap` handler's refusal branches to `wallet.observePaymentRefusals` for the token they concern.

## 7. SoftPOS API — `softpos`

Everything here hangs off the `softpos` export (also `Veyra.softpos`) — the same operations, under
the same names, as Android `VeyraSoftPOSSdk` and iOS `VeyraSoftPOS.shared`. An operation that needs
the stored merchant (the one `register` stored) and finds none answers `MISSING_MANDATORY_CONFIG`
and never rejects: `'NOT_SENT'` for a payment (`tap.start`, `chargeCustomerQr`,
`createPaymentContext`), `'FAILED'` for every other call, and `failureReason` on a read.

The calls fall into five groups, each opening with a table of its calls: 7.1 merchant
registration and profile, 7.2 tap to accept, 7.3 QR (MPM and CPM), 7.4 transactions and receipts
(followed by 7.5 retrying a payment safely and 7.6 looking up a payment), and 7.7 observers.

### 7.1 Merchant registration and profile

| Call | What it does | Returns |
|---|---|---|
| `register(registration: MerchantRegistration)` | Registers the merchant on this device (`merchantType` `'PERSONAL'` or `'BUSINESS'`) and stores it for the signed-in customer. | `Promise<MerchantRegistrationResult>` |
| `getBanks()` | Fetches the NUBAN settlement banks for the registration/update bank picker. | `Promise<SettlementBankList>` |
| `updateMerchant(update: MerchantUpdate)` | Updates the stored merchant's profile. | `Promise<MerchantStatusResult>` |
| `activate()` / `deactivate()` | Activate / deactivate the stored merchant. | `Promise<MerchantStatusResult>` |
| `refreshStatus()` | Reads the stored merchant's backend status now (and stores it). A read: never `'PENDING'`. | `Promise<MerchantStatusResult>` |
| `isRegistered()` | Whether a complete merchant is stored on this device. Local read. | `Promise<boolean>` |
| `getStoredMerchantData()` | The merchant persisted by the last successful `register`, or `null`. Local read. | `Promise<StoredMerchant \| null>` |
| `getStoredMerchantId()` | The stored merchant's ID. Local read. | `Promise<string \| null>` |
| `hasStoredMerchant()` | Whether a merchant is stored at all (it may still be incomplete — gate payments on `isRegistered()`). Local read. | `Promise<boolean>` |
| `isMerchantActive()` | The SDK's own reading of whether the stored merchant may take payments (`false` with no merchant stored). Local read. | `Promise<boolean>` |
| `getStoredMerchantData(customerId)` | That customer's stored merchant, **before `Veyra.initialize`** — nothing signed in, started or claimed. | `Promise<StoredMerchant \| null>` |
| `isMerchantRegistered(customerId)` | `isRegistered()` for that customer, **before `Veyra.initialize`**. Gate your Home screen's "Get paid" on it. | `Promise<boolean>` |

`register` takes `{ merchantType: 'PERSONAL' | 'BUSINESS', … }` (BVN for either type: optional
when your payment app provider is registered as the account issuer, otherwise the gateway refuses
with `BVN_REQUIRED`; CAC number for business; optional `walletAccountId`, stored verbatim by
the gateway); `updateMerchant(…)` also accepts optional `walletAccountId` and
`bvn` (left out, the stored BVN is kept; a provider that is not the account issuer is refused
`BVN_REQUIRED` if the update would leave the merchant with no BVN). The merchant belongs to the signed-in customer (§4.1); a successful `register`
overwrites the stored merchant — there is no `clearStored()`. Gate acceptance on the stored merchant's status
being `ACTIVE` — `isMerchantActive()` gives the SDK's own reading (`false` with no merchant stored; a
merchant stored before statuses were kept reads active). There is no `acquirerId` field anywhere: the gateway resolves it from
your `paymentAppProviderId` and the SDK stores it from the responses.

Every call that talks to the gateway resolves with the triple:

| Method | Resolves | Outcomes |
|---|---|---|
| `register(registration)` | `MerchantRegistrationResult` | `'APPROVED'` — registered, `merchantId` set (the same fact as `success`) · `'FAILED'` — refused, `responseStatusReason` names the field or rule (Table D) · `'PENDING'` — sent, no usable answer: call `refreshStatus()` before registering again. A request that never reached Veyra is `'FAILED'` too, with its reason (`INVALID_REQUEST` for a missing field or an unknown `merchantType`, `NO_NETWORK_CONNECTION`…) |
| `getBanks()` | `SettlementBankList` | `banks` on `'APPROVED'`; otherwise `'FAILED'` with the reason and no banks. A read: never `'PENDING'` |
| `refreshStatus()` | `MerchantStatusResult` | `'APPROVED'` with `merchantStatus` · `'FAILED'` (`MERCHANT_NOT_FOUND`…; also `MISSING_MANDATORY_CONFIG` when no merchant is registered, and `NO_NETWORK_CONNECTION`… when it never reached Veyra). A read: never `'PENDING'` |
| `activate()` / `deactivate()` / `updateMerchant(update)` | `MerchantStatusResult` | as `refreshStatus`, plus `'PENDING'` — sent with no usable answer: read the status before trying again. A missing `updateMerchant` field is `'FAILED'` / `INVALID_REQUEST` |

`isRegistered()`, `getStoredMerchantData()`, `getStoredMerchantId()`, `hasStoredMerchant()` and
`isMerchantActive()` are local reads and resolve the stored value directly. A `StoredMerchant`
carries the profile as registered, including `bvn` (when one was supplied) and `cacNumber` (a
`BUSINESS` merchant only).

**Before `Veyra.initialize` — the Home screen.** `softpos.isMerchantRegistered(customerId)` and
`softpos.getStoredMerchantData(customerId)` (with a customer id) read a customer's merchant **without initialising anything** —
callable before `Veyra.initialize`, nothing signed in, started or claimed. Use them to decide whether
to offer "Get paid" on a screen that does not initialise the SDK (this sample's Home screen does).
A customer with no merchant on this device (or a blank `customerId`) reads `false` / `null`.

```ts
const canGetPaid = await softpos.isMerchantRegistered(customerId); // no initialize needed
```

### 7.2 Tap to accept

| Call | What it does | Returns |
|---|---|---|
| `tap.start(request: TapRequest, onEvent: (e: TapEvent) => void)` | Arms the reader for one sale (inside a get-paid session) and reports this tap's events on `onEvent`, ending with exactly one `result` (or iOS `ended`). | `Promise<{ sessionId: string }>` — the outcome arrives as the `result` event's `TapResult` |
| `TapRequest` | `{ amountMinorUnits, currency?, merchantOrderId }` — `currency` defaults to `'566'`; a tap is a purchase. | — |
| `TapEvent` | `cardDetected`, `cardContactLost`, `unsupportedCard`, `cardReadingComplete`, `sendingRequestOnline`, `receivingOnlineResponse`, `result`, and — iOS only — `ended`. | — |
| `isTransactionInProgress()` | A token is being read, or the payment is online. | `Promise<boolean>` |
| `isAwaitingCardTap()` | The reader is armed and no token has been presented yet. | `Promise<boolean>` |
| `cancelPayment(merchantOrderId: string)` | Cancels the payment with that order ID while it is still on the device (§9.8). Needs no session. | `Promise<CancelResult>` |

```ts
await softpos.tap.start({ amountMinorUnits, merchantOrderId: 'ORDER-42' }, (e) => { … });
```

The events are a parameter, as on Android and iOS: `onEvent` hears **this tap's** events only, in
order, ending with exactly one `result` (or iOS `ended`) — after which the SDK stops listening by
itself; there is no subscription to remove. A refusal that ends the tap at once (a `'NOT_SENT'`
`result`) can reach `onEvent` before `start` resolves, so don't put the waiting screen up after
`await` unconditionally — this sample checks whether the tap already ended.

`tap.start` takes a `TapRequest` — `amountMinorUnits`, `currency` (ISO 4217 numeric, default
`'566'`), `merchantOrderId` (required) — a purchase; the same request as Android and iOS. It
rejects only with a setup error (`SESSION_REQUIRED` without `useGetPaidSession`). A
tap refused before anything was sent — a blank order id, an invalid argument, no merchant stored
(`MISSING_MANDATORY_CONFIG`), the other mode's payment in flight — still resolves with a `sessionId` and ends with a `result` event whose
`responseStatus` is `'NOT_SENT'`.

Only `result` (and iOS `ended`) are terminal. `cardContactLost` / `unsupportedCard`
mean the reader **stays armed for a re-tap** — show a transient hint ("Hold steady" /
"Token not supported — try another token") and keep the waiting screen up, exactly like a
physical terminal. `softpos.cancelPayment(merchantOrderId)` cancels the tap by the order ID it
was started with — while the reader waits for a token, while the token is read, and in the moment
between the read and the request being sent (§9.8). A cancelled tap's stream ends with a
`'NOT_SENT'` / `CANCELLED` result — your own cancel, **not a result to show** (skip it, as the
sample does). Once the request has been sent, the cancel answers
`'TOO_LATE_TO_CANCEL_REQUEST_ALREADY_SENT'` and the tap ends with its normal result. `cancelPayment`
needs no session, so a screen can always cancel on its way out.
`softpos.isAwaitingCardTap()` (armed, no token yet) and `softpos.isTransactionInProgress()` (a token
being read, or the payment online) say where a tap is.
The events carry the native names — `cardDetected`, `cardContactLost`, `unsupportedCard`,
`cardReadingComplete`, `sendingRequestOnline`, `receivingOnlineResponse`, `result` (and iOS `ended`).
Progress events `cardContactLost` / `cardReadingComplete` / `sendingRequestOnline` /
`receivingOnlineResponse` fire on **both** platforms (they were Android-only in earlier releases);
`ended` is iOS-only, and reports a reader session that ended *without* a token. Nothing
talks to the token after `cardReadingComplete` — that is the moment to tell the merchant the
tap is over, while the bank is still being contacted.

**Branch on `result.responseStatus`, then `result.responseStatusReason` — never on
`result.responseCode`.** `'APPROVED'`, `'DECLINED'`, `'FAILED'` and `'RETRY'` are final; `'ACCEPTED'` means the customer was debited and the credit to the merchant's bank is queued: not final, so don't release goods yet, show no receipt, and never charge again ([An `ACCEPTED` payment](#an-accepted-payment-the-customer-is-debited-the-credit-is-still-to-come)); `'PENDING'` means
the outcome is not known yet — do **not** re-charge; the SDK polls the sale and
`softpos.observeTransactionResolved` fires when it settles (§7.7). `'NOT_SENT'` means the payment
never reached the gateway; `'RETRY'` means it reached Veyra but was never sent to the bank. Both
mean nothing was charged — fix the reason and retry with the **same** order id (§9.3). A tap that gets no answer
comes back `'PENDING'` with `68` (no reply), `06` (the hop called failed) or `96` (a service
threw); a connection that was provably never opened is `'NOT_SENT'` / `SDK_UNABLE_TO_CONNECT`.
`'99'` is retired. The full code/status table is §9.2, Table B.

The `result` event's `TapResult` carries the triple on **both** platforms:

- **`responseStatus`** — what you branch on. Always set, never `null`.
- **`responseStatusReason`** — the named cause (`'INSUFFICIENT_FUNDS'`, `'NO_RESPONSE_RECEIVED'`,
  `'CANCELLED'`, `'CARD_READ_FAILED'`…), a plain string. Display and log it.
- **`responseCode`** — the wire code, for receipts and support. `null` on `'NOT_SENT'`.
- **`originalPayment`** — on a `DUPLICATE_MERCHANT_ORDER_ID` refusal, the payment already holding
  the order id (§7.3); `null` otherwise.

It also carries `amountMinorUnits` (the amount tapped, a number in minor units), `cardScheme`,
`maskedTokenLast4`, `merchantTransactionReference`, `transactionId` and `merchantStatus`, on
Android and iOS alike. The 2.x `reason` and `sdkErrorCode` fields on the event are gone: read
`responseStatusReason`.

**Show a terminal outcome on a screen, not in an alert.** `result` is where the payment
ends for the merchant standing at the counter: they need the amount, the response and the
reference to stay on screen — an alert that can be dismissed by a stray tap is not enough.
This sample sends every rail (tap, both QR rails, and the wallet's scan-to-pay) to one
`PaymentResult` screen, which also decides when a receipt may be offered:

| Outcome | Receipt? | Why |
|---|---|---|
| Approved (`responseStatus: 'APPROVED'`) | yes | recorded and final |
| Declined / failed (`'DECLINED'` / `'FAILED'`) | yes | the gateway recorded the attempt |
| Duplicate order (`'FAILED'` / `DUPLICATE_MERCHANT_ORDER_ID`) | **no** | this attempt was refused; the order belongs to the original payment — say paid vs still confirming (§7.3) |
| Accepted (`'ACCEPTED'`) | **no** | not final — the customer was debited and the credit is queued; the screen holds until the payment is approved or fails |
| Pending (`'PENDING'`) | **no** | not final — the status can still change |
| Not sent to the bank (`'RETRY'`) | **no** | recorded in history, but no payment was made, so there is nothing to print |
| Never sent (`'NOT_SENT'`) | **no** | nothing was recorded to print |
| Your own cancel (`'NOT_SENT'` / `CANCELLED`) | — | not a result; no result screen at all |

See `src/paymentResult.ts` (the mapping, unit-tested) and
`src/screens/PaymentResultScreen.tsx` (the screen, which holds the result for `AUTO_RETURN_MS`
— 60s — with **Done** dismissing immediately, then returns Home by itself; see §7.4).

**You never handle NFC intents.** The SDK arms and disarms Android reader mode itself for
the duration of a get-paid session, so tokens are read while your screen is open without any
NFC intent filter in the manifest and without forwarding intents from `onNewIntent` — there
is nothing to wire on the React Native side. Declaring a tag intent filter would only pull
taps toward your launcher activity and away from the session.

### 7.3 QR (MPM and CPM)

| Call | What it does | Returns |
|---|---|---|
| `createPaymentContext(amountMinorUnits: number, currency: string \| undefined = '566', merchantOrderId: string, onExpired?: () => void)` | Merchant-presented QR (MPM): creates a gateway-signed payment context for the stored merchant; render `mpmPayload` as the QR. `onExpired` fires once when the QR lapses. | `Promise<PaymentContextQr>` |
| `contextStatus(txRef: string)` | Asks the gateway once for the QR's state. **Not needed while a QR is on screen:** the SDK checks a displayed QR by itself and writes each answer onto the sale's stored row, so your screen reads the row (`getTransaction(txRef)`) instead. | `Promise<VeyraLookup<PaymentContextStatus>>` |
| `cancelQrExpiry()` | Stops the expiry watch `createPaymentContext` armed (call on teardown). | `Promise<void>` |
| `inspectCustomerQr(payload: string)` | Customer-presented QR (CPM): decodes and validates a scanned payload. Nothing is sent. | `Promise<CustomerQrInspection>` |
| `chargeCustomerQr(handle: string, merchantOrderId: string)` | Charges the confirmed customer QR (by the inspection's `handle`) for the amount it carries. | `Promise<CustomerQrChargeOutcome>` |

- **Get-paid QR (merchant-presented):** `createPaymentContext(amountMinorUnits,
  currency | undefined, merchantOrderId)` → `PaymentContextQr`. Render `mpmPayload` only on
  `'APPROVED'` — `txRef` and `mpmPayload` are set only then. Otherwise there is no QR:

  | `responseStatus` | Typical reasons | What to do |
  |---|---|---|
  | `'FAILED'` | `DUPLICATE_MERCHANT_ORDER_ID` (with `originalPayment`), `MERCHANT_NOT_FOUND`, `AMOUNT_REQUIRED`, `INVALID_REQUEST`, `DEVICE_NOT_REGISTERED` | The gateway refused it. For a duplicate, don't take another payment for the order (below). `DEVICE_NOT_REGISTERED`: this phone is not the merchant's registered device — update the merchant from it first |
  | `'PENDING'` | `NO_RESPONSE_RECEIVED`, `UPSTREAM_ERROR` | Sent, no usable answer, so there is no QR to show. Create a new QR |
  | `'NOT_SENT'` | `INVALID_REQUEST` (blank order id), `MISSING_MANDATORY_CONFIG` (no merchant registered), `NO_NETWORK_CONNECTION`, `NOT_AUTHENTICATED` | Nothing was sent. Fix the reason and create it again with the **same** order id |

  **Then do not poll. The SDK does.** From the moment `createPaymentContext` answers, the SDK
  checks the QR with the gateway by itself, as often as the gateway tells it to, across every
  screen, and writes each answer onto the sale's stored row. Your QR screen re-reads that row with
  `softpos.getTransaction(txRef)` (a read of the phone's own store: nothing is sent; the sample
  reads it once a second) and shows what it says:

  | The stored row | What happened | What the screen does |
  |---|---|---|
  | `status` `'PENDING'`, `isQrClaimed` `null` or `false` | Nobody has claimed the QR (`false`: a wallet claimed it, its payment was never sent to the bank, and the QR is payable again) | Keep the QR on screen |
  | `status` `'PENDING'`, `isQrClaimed` `true` | **A wallet has claimed the QR and its payment has no outcome yet.** Nobody else can pay this code | **Take the QR down** and show "payment pending"; keep reading the row |
  | `status` `'ACCEPTED'` | The customer was debited and the credit is queued. Not final | Take the QR down and show "payment accepted" (see [An `ACCEPTED` payment](#an-accepted-payment-the-customer-is-debited-the-credit-is-still-to-come)); keep reading the row |
  | `status` `'APPROVED'` / `'DECLINED'` / `'FAILED'` | The payment ended | Take the QR down; result screen (and receipt when approved) |
  | No row (`getTransaction` resolves `null`) | The QR expired unpaid. An expired QR is never recorded | Blank the QR and offer a new one |

  `isQrClaimed` (`boolean | null`) is on `MerchantTransaction` for merchant-QR sales: `true` once a
  wallet has claimed the QR, `false` when that claim was released, `null` while no claim has been
  seen (and on every other rail). A claimed-pending screen that later reads `isQrClaimed` `false`
  (or no row) tells the merchant nothing was charged and offers a new QR.

  Pass `onExpired` as the fourth argument —
  `createPaymentContext(amountMinorUnits, currency, merchantOrderId, () => blankTheQr())` — to be told
  once when the QR expires (a new create replaces it; `cancelQrExpiry()` on teardown stops it), as
  the `onExpired` parameter does on Android and iOS. Once a QR has expired, create a new QR for the
  **same** order id.

  `contextStatus(txRef)` → `VeyraLookup<PaymentContextStatus>` is still there for a **single,
  on-demand** question: `value.state` is the QR's lifecycle
  (`PENDING → IN_FLIGHT → APPROVED/DECLINED/EXPIRED`); a request that could not be made carries
  `failureReason` and `value: null`. Never call it on a timer: that only repeats the requests the
  SDK already sends.
- **Charge a customer QR (consumer-presented):** `inspectCustomerQr(payload)` →
  `CustomerQrInspection`. `'APPROVED'` carries `qr` (`{ handle, maskedCard, amountMinorUnits,
  currencyCode, cardholderName }` — `currencyCode` is ISO 4217 numeric, three digits, e.g. `'566'`) — confirm its amount on screen. A payload that is not a
  Veyra payment QR is `'FAILED'` / `INVALID_REQUEST` with `qr: null`: show a transient hint and
  stay armed for another scan. Nothing is sent either way (an inspection is checked on the phone, so
  it is never `'NOT_SENT'`). Then
  `chargeCustomerQr(handle, merchantOrderId)` → `CustomerQrChargeOutcome`, which carries the full
  triple: **branch on `responseStatus`**, like a tap. `approved` is `true` only when
  `responseStatus === 'APPROVED'`; it is `false` for a pending payment too, so never read
  `approved: false` as a decline. `'PENDING'` (`68`, `06`, `96`…) is unresolved — never re-charge
  it; `'ACCEPTED'` (`09`) means the customer was debited and the credit is queued — not final, never re-charge; an unknown or already-used handle is `'NOT_SENT'` / `INVALID_REQUEST`.
  A customer QR pays only once: if the scanned QR was already used for a payment, by this merchant
  or any other, the charge ends `'RETRY'` / `12` / `QR_ALREADY_USED`. Nothing was sent to the bank,
  nothing was charged, and nothing about the earlier payment is returned. Ask the customer to show
  a new QR, then charge it with the same order ID.

```ts
const qr = await softpos.createPaymentContext(minorUnits, undefined, orderIdForAttempt());
attemptEnded(qr.responseStatus);                     // the retry rule, §9.3
if (qr.responseStatus === 'APPROVED' && qr.txRef && qr.mpmPayload) {
  show(qr.mpmPayload);
  const txRef = qr.txRef;
  // Watch the stored row. A local read: the SDK does the asking.
  const watch = setInterval(async () => {
    const row = await softpos.getTransaction(txRef).catch(() => undefined);
    if (row === undefined) return;                   // the read failed: says nothing about the row
    if (row === null) { clearInterval(watch); blankTheQr(); return; }   // expired unpaid
    if (['APPROVED', 'DECLINED', 'FAILED'].includes(row.status)) { clearInterval(watch); finish(row); }
    else if (row.status === 'ACCEPTED') { clearInterval(watch); showAccepted(txRef); }   // QR down; result screen waits
    else if (row.isQrClaimed === true) { clearInterval(watch); showPending(txRef); }     // QR down; result screen waits
    // else: unclaimed. The QR stays up.
  }, 1000);
} else if (qr.responseStatusReason === 'DUPLICATE_MERCHANT_ORDER_ID') {
  alert(duplicateOrderMessage(qr.originalPayment)); // never "try again"
} else {
  showProblem(qr.message ?? qr.responseStatusReason);
}
```

> **The transaction reference is minted by the SDK, not by your app.** It comes back on the
> outcome as `merchantTransactionReference` (`{terminalId}-YYYYMMDDHHmmssSSS`) and is the key for
> receipts, `refreshTransactionStatus` and credit confirmation. `merchantOrderId` is the field for
> **your** order / basket / invoice id, echoed back. An order can have **several attempts** — one
> payment per try — and its order id can be used again **until the order is paid or possibly
> paid**: a new attempt is refused `94` / `FAILED` / `DUPLICATE_MERCHANT_ORDER_ID` (with the
> attempt holding the order as `originalPayment`) only while the order is `APPROVED`, `ACCEPTED` or `PENDING`,
> and `createPaymentContext` answers `FAILED` / `DUPLICATE_MERCHANT_ORDER_ID` without creating a QR
> in the same case. Several QRs may share one order id. **Every merchant-initiated rail requires it**: `tap.start`
> (`TapRequest.merchantOrderId`), `createPaymentContext(amountMinorUnits, currency | undefined, merchantOrderId)`
> (pass `undefined` to keep the default currency) and `chargeCustomerQr(handle, merchantOrderId)`.
> The types make it mandatory; a blank (or over-255-character) value ends `NOT_SENT` /
> `INVALID_REQUEST` before anything is sent, on Android and iOS alike. `TapRequest.merchantTransactionReference` is
> **gone** — it was an input the SDK ignored once it began minting the reference itself.
>
> **Which order id for the next attempt** (the retry rule, §9.3): after `'NOT_SENT'` or `'RETRY'`
> nothing was charged — retry with the **same** one. After `'DECLINED'` or `'FAILED'` the same order
> may be tried again too (another token after a decline). After `'APPROVED'`, `'ACCEPTED'` or `'PENDING'` the
> order is paid or may be — never take another payment for it.

#### If the same QR is scanned again

A merchant QR pays **once**. The first scan that reaches the gateway claims the QR **for the token
that paid it**. **A later scan never charges again.** If the **same token** scans it again, it is
answered from that first payment; what it gets depends on how the first payment ended (table below).
A **different token** is refused (see [A different token scans a used QR](#a-different-token-scans-a-used-qr)).

| First payment ended | The QR afterwards (`softpos.contextStatus(txRef)`) | The same token scans it again |
|---|---|---|
| `'APPROVED'` | `'APPROVED'`: paid | Answered with the first payment's approval and transaction id. Nothing new is sent to the bank. |
| `'DECLINED'` or `'FAILED'` | `'DECLINED'`: used | Answered with the first payment's refusal (same code and reason). Nothing is sent to the bank. To try again, show a **new QR** for the same order id. |
| `'RETRY'` (the gateway never sent it to the bank) | Back to `'PENDING'` while unexpired; `'EXPIRED'` after | A new payment, as if the first had not happened. Once the QR has expired: `'RETRY'` / `12` / `'QR_EXPIRED'`. |
| `'NOT_SENT'` (refused on the phone) | Unchanged: `'PENDING'` | A new payment. The gateway never saw the first one. |
| `'PENDING'` (outcome not known yet) or `'ACCEPTED'` (debited, credit queued) | `'IN_FLIGHT'`: locked | Answered with the first payment's current status (`'PENDING'` until it resolves) and transaction id. It is **not** paid again. |

##### A different token scans a used QR

While the QR is claimed by another token, whether that payment is still in progress or has already
ended (`'APPROVED'`, `'DECLINED'`, `'FAILED'`, `'PENDING'` or `'ACCEPTED'`), a scan with any other token is
refused: `'RETRY'` / `12` / `'QR_ALREADY_USED'`, message "Payment context already used". Nothing is
sent to the bank, nothing is charged, and nothing about the other customer's payment is returned.
The refused token's history records the attempt as not sent to the bank. Ask the merchant for a new
QR.

Once a QR is free again (the first payment ended `'RETRY'` or `'NOT_SENT'` and the QR has not
expired), any token can pay it.

**When a `'PENDING'` payment resolves**, the gateway updates the QR. Approved becomes
`'APPROVED'`; declined or failed becomes `'DECLINED'`. If it turns out the payment was never
sent to the bank, the QR goes back to `'PENDING'` (or `'EXPIRED'`) and can be paid again. Until
then the QR stays locked, so an unknown outcome can never lead to a second debit.

What this means for your app:

- **Merchant (the stored row, `softpos.getTransaction(txRef)`).** While a wallet holds the QR
  (`'IN_FLIGHT'`) the row reads `isQrClaimed` `true`: take the QR down and show "payment pending".
  If that payment ended `'RETRY'` the QR is payable again and the row reads `isQrClaimed` `false`:
  tell the merchant nothing was charged and show the QR again or a new one. On `'DECLINED'`, the
  QR can't be paid again.
  Create a new QR with `createPaymentContext` for the same order id. That is allowed after a decline,
  failure or retry; it is refused with `94` / `'DUPLICATE_MERCHANT_ORDER_ID'` only while the order
  is `'APPROVED'`, `'ACCEPTED'` or `'PENDING'`.
- **Wallet (`wallet.payScannedContext(handle)`).** Most `'RETRY'` answers leave the QR payable, so the customer can pay
  it again. Four mean that **this QR can't be paid as presented**; ask the merchant for a new code
  instead: `12` / `'QR_EXPIRED'` (the QR expired), `12` / `'QR_ALREADY_USED'` (the QR was already
  used), `13` / `'AMOUNT_MISMATCH'`, and `30` / `'INVALID_REQUEST'` (its payload was not valid).

**A duplicate order carries the original payment.** The refusal — on `TapResult`,
`CustomerQrChargeOutcome` and `PaymentContextQr` alike — carries `originalPayment: OriginalPayment
| null`, the attempt that decides the order's status (the approved one, otherwise the accepted one, otherwise the pending one —
§9.3):

```ts
interface OriginalPayment {
  responseCode: string | null;          // the original's wire code, e.g. '00' — receipts/support only
  responseStatus: string | null;        // 'APPROVED' (already paid) / 'ACCEPTED' (debited, waiting for approval) / 'PENDING' (still being confirmed)
  responseStatusReason: string | null;
  amountMinorUnits: number | null;
  merchantTransactionReference: string | null;
  transactionId: string | null;
}
```

Tell the merchant which, and **never offer a retry** — the order is paid, or a payment for it is
accepted or still being confirmed. The sample (`src/paymentResult.ts`) uses one sentence for each:

```ts
export function duplicateOrderMessage(original: OriginalPayment | null | undefined): string {
  switch (original?.responseStatus) {
    case 'PENDING':
      return 'A payment for this order is still being confirmed - do not take another payment';
    case 'ACCEPTED':
      // The customer was debited and the credit is queued: not paid yet, and never retried.
      return 'A payment for this order is accepted and waiting for approval - do not take another payment';
    default:
      return 'This order is already paid - do not take another payment';
  }
}
```

`originalPayment` is `null` on every other outcome, and can be `null` on the refusal itself when
the gateway could not read the original (two attempts raced for the order id) — the sample then
shows the "already paid" sentence; either way, do not take another payment for that order.

**Cancelling a QR payment.** Both QR rails cancel through the same call as the tap,
`softpos.cancelPayment(merchantOrderId)`: a `createPaymentContext` or a `chargeCustomerQr` still on
the device resolves `'NOT_SENT'` / `CANCELLED` (§9.8). Once the get-paid QR is showing, its create
has already been sent — closing the screen just stops showing it.

### 7.4 Transactions and receipts

| Call | What it does | Returns |
|---|---|---|
| `getTransactions(limit = 50)` | The payments this device took, most recent first, all rails. Local read. | `Promise<MerchantTransaction[]>` |
| `getTransaction(merchantTransactionReference: string)` | One stored transaction. Local read. | `Promise<MerchantTransaction \| null>` |
| `getReceipt(merchantTransactionReference: string)` | The receipt for one transaction, with a receipt QR the customer's wallet can scan. | `Promise<MerchantReceipt \| null>` |
| `paymentStatus(merchantOrderId: string)` | What happened to an order, across all its attempts and rails (§7.6). | `Promise<VeyraLookup<OrderPaymentStatus>>` |
| `refreshTransactionStatus(merchantTransactionReference: string)` | Asks the gateway about one pending transaction now and updates the stored row. | `Promise<VeyraLookup<MerchantTransaction>>` |
| `refreshCreditConfirmation(merchantTransactionReference: string)` | Asks now whether an approved sale's funds reached the merchant's bank and updates the stored row. | `Promise<VeyraLookup<MerchantTransaction>>` |
| `getTransactionStatus(merchantTransactionReference: string, transactionDate: string)` | The gateway's raw record of one of the stored merchant's transactions; writes nothing. | `Promise<VeyraLookup<TransactionStatus[]>>` |
| `getCreditConfirmation(creditTransactionId: string, amountMinorUnits: number)` | The merchant bank's raw credit answer for a sale; writes nothing. | `Promise<VeyraLookup<CreditConfirmation>>` |

The receipt from `getReceipt(reference)` carries `qrCodeBase64` (Android, ready-made PNG) **or**
`qrPayload` (iOS, render it yourself); display whichever is non-null (see
`MerchantTransactionsScreen.tsx`).

No receipt exists while a payment is `'PENDING'` or `'ACCEPTED'`: `getReceipt` resolves `null`
then, so don't offer Show receipt until the outcome is `'APPROVED'`, `'DECLINED'` or `'FAILED'`.
A `'RETRY'` was never sent to the bank and has no receipt either. Treat a `null` as "no receipt",
not as an error.

`getTransactionStatus(reference, transactionDate)` (date `YYYY-MM-DD`) is the gateway's raw record
of one of the stored merchant's transactions → `VeyraLookup<TransactionStatus[]>`: `value` lists the
gateway's rows (`responseStatus` / `responseStatusReason` — branch on these —, `responseCode`,
`amountMinorUnits`, `transactionId`, `merchantStatus`, `creditTransactionId`,
`isCreditConfirmationSupported`), or `null` with a `failureReason` (`MISSING_MANDATORY_CONFIG` when no
merchant is stored). `getCreditConfirmation(creditTransactionId, amountMinorUnits)` is the merchant
bank's raw credit answer → `VeyraLookup<CreditConfirmation>` (`status` `'RECEIVED'` is final). Both
are reads that write nothing — for reconciliation; the everyday paths are the stored rows and
`refreshTransactionStatus` / `refreshCreditConfirmation` below.

`getTransaction` is a **local** read; `refreshTransactionStatus` is the on-demand check that
asks the gateway and updates the stored row, resolving a `VeyraLookup<MerchantTransaction>` — see
§6.6 for the rules that govern it (pending rows only, works past the 30-day window, `value: null`
for a reference this device does not have, `failureReason: 'NO_NETWORK_CONNECTION'` offline with
the row unchanged).

`refreshCreditConfirmation` is its settlement twin: "has my bank actually received the funds?",
asked on demand for one **approved** sale. Gate it on
`isCreditConfirmationSupported === true` and offer it only while the credit is not already
`'RECEIVED'` — see §7.4, Beneficiary credit confirmation, for the full rules (works past the 30-day window, replaces the
`'UNABLE_TO_CONFIRM'` give-up, never touches the outcome triple). On an approved row the two
buttons sit side by side; on a pending one only `refreshTransactionStatus` applies.

A `MerchantTransaction` also carries `cardholderName` — the paying token's name as it
presented it (EMV tag `5F20`); on a Veyra token that is the token's display name, e.g.
`AFRIGO ****1234`, not a person's name. It is `null` on QR-MPM payments (the merchant
never reads the token) and on transactions recorded by older SDK versions.

And it carries `merchantOrderId` — your own order/basket id exactly as you supplied it on
the charge (`chargeCustomerQr`, `tap.start`, `createPaymentContext`), your reconciliation
key back to your POS/till; `null` on sales that carried none. Receipts and status refreshes
key off `reference`.

**Every attempt is its own row.** An order can be tried more than once (§9.3), so several rows can
carry the same `merchantOrderId` — one per attempt, each with its own `reference` and triple.
`'RETRY'` attempts are recorded and listed too (`status: 'RETRY'`): nothing was charged, but the
merchant and support can see each try. Group rows by `merchantOrderId` to show an order's
attempts together; the order's own status follows the precedence rule in §9.3, not simply the
newest row — or ask `softpos.paymentStatus(merchantOrderId)` (§7.6), which applies it for you and
also sees attempts made on another device.

#### Beneficiary credit confirmation

Has the merchant's bank actually **received the funds** of an approved sale? Settlement
confirmation only — it never changes the sale's payment outcome.

- `MerchantTransaction` carries `creditTransactionId` (the credit's identifier, `null`
  unless the sale was approved and the merchant's bank supports confirmation),
  `isCreditConfirmationSupported` (`true` ⇒ the SDK is polling the confirmation rail for
  this sale; on a merchant-QR row it can be `null` for a few seconds after the settle
  while the SDK learns it from the transaction-status rail — the merchant-QR settle
  itself carries no credit fields) and
  `creditConfirmationStatus` — `"RECEIVED"` once the funds are confirmed,
  `"UNABLE_TO_CONFIRM"` only as the final give-up after 30 days, and `null` while
  unconfirmed. Render `null` as nothing (or "not confirmed yet"), never as "not
  received".
- An approved tap `TapResult` and an approved `CustomerQrChargeOutcome` carry
  `creditTransactionId` + `isCreditConfirmationSupported` directly — the result screen's
  cue to wait.
- `softpos.observeCreditConfirmation(listener)` — fires with a `CreditConfirmationEvent`
  (`merchantTransactionReference`, `creditTransactionId`, `status`, `amountMinorUnits`,
  `bankReference`, `creditedAt`) when a sale's funds are confirmed, or once with
  `"UNABLE_TO_CONFIRM"` when the 30-day window closes. It covers sales on **every rail**
  (tap, customer-QR charge, merchant-presented QR) — the sweep works off the stored rows.
  Match by `merchantTransactionReference` — it can fire for a sale from an earlier
  session. The SDK owns the checking (the status schedule, §6.6); the app just reacts.

**Recommended pattern — the result screen renders the stored row** (see the sample's
`PaymentResultScreen`): when an approved outcome says the merchant's bank supports
confirmation, show "Confirming credit with merchant bank…" on the result screen, flip it
from `softpos.observeCreditConfirmation` — "Funds received by merchant bank" on `RECEIVED`,
"Bank credit could not be confirmed" only on the final give-up — and also re-read
`softpos.getTransaction(ref)` every few seconds while visible, so the same flip works
from the stored `creditConfirmationStatus` (the iOS path, and the merchant-QR path where
the settle can't carry the supported flag and the SDK learns it moments later).

**The polling is SDK-owned and app-scoped, never screen-scoped**: leaving the result
screen changes nothing — the SDK keeps polling while the app is in the foreground, persists the answer
onto the stored row, and screens that re-read the store on focus (as the sample's
transactions screen does) show the updated state on return.

**Platform note:** every merchant rail supports credit confirmation, the SDK polls on
every platform, and **the event now fires on both** — the iOS bridge forwards the same
native channel Android does, with the same name and payload, so shared JS needs no
platform branch. (On iOS the sweep runs while the app is alive — no OS background
execution; it suspends and resumes with the app.) Keep the
stored-row read anyway: the event does not replay, so a screen opened after the answer
landed learns it from `softpos.getTransaction(ref)`, as the sample does.

##### `softpos.refreshCreditConfirmation` — let the merchant ask on demand

The SDK checks for beneficiary credit confirmation on the status schedule (§6.6), timed from
the approval, and **stops after 30 days**, finalising the row as `'UNABLE_TO_CONFIRM'` — which means "we stopped
asking", never "the funds were not received". Expose **`refreshCreditConfirmation`** in your
UI so the merchant can ask on demand; it works after the window closes, and a later
`'RECEIVED'` replaces the give-up state.

**Check `isCreditConfirmationSupported` on the transaction first.** Not every merchant's
bank is on this rail. `true` means the SDK is polling and you may offer the manual check;
`false`/`null` means there is nothing to ask — do not call it, and show no credit UI for
that transaction. Offer the action only while

```ts
tx.status === 'APPROVED' &&
  tx.isCreditConfirmationSupported === true &&
  tx.creditConfirmationStatus !== 'RECEIVED'
```

```ts
const { value, failureReason } = await softpos.refreshCreditConfirmation(reference);
// VeyraLookup<MerchantTransaction>: value is the row as it now stands (null: no such reference here)
```

- **A row outside that predicate is a no-op**, not a rejection: no request is made and the
  unchanged row resolves as `value`. The gateway refuses the same cases, so the SDK does not spend a
  round trip being told.
- **It works past the 30-day window**, including on a row already stamped
  `'UNABLE_TO_CONFIRM'` — that is the case it exists for. Nothing ever replaces `'RECEIVED'`.
- **Only a confirmation is written.** An answer of `'UNABLE_TO_CONFIRM'`, or one this SDK
  version does not recognise, leaves the row exactly as it was — "not confirmed **yet**",
  never "not received".
- **Settlement only.** Nothing on this path can change `status`, `responseCode` or
  `responseStatusReason`.
- **It writes the store and fires `softpos.observeCreditConfirmation`**, exactly as the
  background sweep does — both go through the same write — so your existing subscription
  needs no change.
- **A failed call changes nothing** — it resolves with `failureReason` (`NO_NETWORK_CONNECTION`
  when the device is offline) and the row as it was. Show the message and leave the credit line
  reading "not confirmed yet".
- **No SDK-side throttle.** Disable your button while a call is in flight.

**Holding the result screen (your app's decision, never the SDK's).** A terminal outcome is
a destination, not a notification. `PaymentResultScreen` holds every terminal result —
merchant and wallet, approved, declined, pending and failed alike — for `AUTO_RETURN_MS`
(**60s**, exported from `src/paymentResult.ts` and unit-tested), with **Done** visible for the
whole hold and dismissing immediately; when the hold expires the screen pops back to the top
of the stack on its own. The single exception is an approved sale waiting on credit
confirmation: while the waiting line is up the hold is **cancelled outright** — the screen
must not vanish while the merchant's bank is still being asked — and a **fresh 60s** starts
the moment the confirmation is displayed. Non-terminal states are untouched: an unsupported
token or lost contact keeps the waiting screen up, armed for a re-tap, and holds/dismisses
nothing. How long a result stays up and what dismisses it are app concerns end to end — the
SDK has no concept of a screen and supplies no duration, and dismissing a screen never stops
its app-scoped credit polling.

#### An `ACCEPTED` payment: the customer is debited, the credit is still to come

Some banks answer a transfer before the money has reached the merchant. They debit the customer,
queue the credit to the merchant's bank, and say so. The payment then comes back with
`responseCode` `09`, `responseStatus` `'ACCEPTED'` and `responseStatusReason` `ACCEPTED`.

**`ACCEPTED` is not final.** It says more than `PENDING` does (the debit is done; only the credit is
outstanding), but the sale is not complete until the payment is `APPROVED`.

**`ACCEPTED` is not `PENDING`.** `PENDING` means the outcome is unknown: the customer may or may not
have been debited. `ACCEPTED` means the outcome so far is known: the debit happened and only the
credit is outstanding.

**Expect it on inter-bank payments.** `ACCEPTED` arises where the customer's bank and the merchant's
bank differ and the credit travels through the inter-bank network. A payment within one bank is
normally settled in one step and does not answer `ACCEPTED`.

- **Where you see it.** On every payment result: the token tap (`softpos.tap.start`), `chargeCustomerQr`, a merchant
  QR (below) and the wallet's `wallet.payScannedContext` (`approved` is `false`). Also on history rows
  (`MerchantTransaction.status`, the wallet's `authorizationStatus`), `paymentStatus(merchantOrderId)`
  and `refreshTransactionStatus`.
- **The SDK keeps checking.** It stores the payment and polls it on the same schedule as a `PENDING`
  one, for up to 30 days. You don't poll.
- **What it becomes.** `APPROVED` (`00`) when the credit goes through, or `FAILED` with reason
  `CREDIT_FAILED` (code `22`) when the credit fails: the customer's debit was reversed, so no money was
  kept.
- **Merchant app.** Show "Payment accepted - customer debited. Wait for approval before releasing
  goods" (the SDK's `message`). **Do not release goods until the payment is `APPROVED`.**
- **Wallet app.** Show "Payment accepted - waiting for credit approval". The customer must not pay
  again.
- **No receipt, no credit confirmation.** Hide "View receipt" until the payment is final. Credit
  confirmation starts after `APPROVED`, as it always does.
- **The merchant order ID is held**, exactly as by a `PENDING` payment. Another payment for the order
  is refused `94` / `FAILED` / `DUPLICATE_MERCHANT_ORDER_ID`, and its `originalPayment.responseStatus`
  is `ACCEPTED`. Never take another payment for the order.
- **Check status.** Offer `refreshTransactionStatus` on an accepted row, as you do for a pending one.

**You are told twice.** `observeTransactionResolved`, on the SoftPOS and on the wallet, fires once
with `status` `'ACCEPTED'` and again with the final status. Keep your waiting state on the first one.
Before this status existed the observer fired only on a final status, so an observer that treats
every event as final must now check for `'ACCEPTED'`.

```ts
// Any merchant rail: the tap's result, chargeCustomerQr, or a merchant QR (below).
if (result.responseStatus === 'ACCEPTED') {
  // Debited, credit queued. Not final: no receipt, no credit confirmation, no retry.
  showAccepted(result.message);            // "Payment accepted - customer debited. Wait for approval…"
  waitingFor = result.merchantTransactionReference;
}

const sub = softpos.observeTransactionResolved((e) => {
  if (e.merchantTransactionReference !== waitingFor) return;
  if (e.status === 'ACCEPTED') showAccepted(null);            // fires once: still waiting
  else if (e.status === 'APPROVED') showApproved(waitingFor); // release goods; receipt and credit confirmation apply now
  else showNotCompleted(e.reason);                            // FAILED / CREDIT_FAILED: the debit was reversed
});

// Merchant QR: in your watch of the sale's stored row
const row = await softpos.getTransaction(txRef);
if (row?.status === 'ACCEPTED') {
  hideQr();                                // it can no longer be paid
  showAccepted(null);
}
```

**A merchant QR.** While the customer's push is only accepted the context is not settled: `isSettled`
stays `false`, and the QR can no longer be paid. The SDK writes `ACCEPTED` onto the stored row, so read
the row (`softpos.getTransaction(reference)`) while the QR is up, take the QR down, and show the accepted state.

**`TRANSACTION_IN_PROCESS_ESCALATED`** can replace the reason on an accepted payment that automated
reconciliation has handed to a person. The status stays `ACCEPTED`: keep showing it as accepted, tell
the merchant "we're looking into this", and re-check lazily.

**Keep your default branch.** Code that does not name `ACCEPTED` must fall into the branch for a
status it doesn't know: unresolved, never a refusal, and never a retry.

The sample does this in `src/paymentResult.ts` (`acceptedToParams`, `resolutionOf`) and `PaymentResultScreen`: every rail lands on the same accepted result, which holds (no auto-return), hides **View Receipt**, reads the stored row on mount, listens to `observeTransactionResolved`, and shows `APPROVED` or the failure in place. The wallet shows the accepted state on the same result screen and on the shown QR in `ShowToPayScreen`.

#### Holding a `PENDING` payment, and being told when it settles

Because the SDK no longer invents terminal outcomes, a tap that gets no answer hands you
`result.responseStatus === 'PENDING'`. **That is not a failure and not a decline** — the payment may well have
completed, so the one thing you must not do is charge again.

What the app should do:

1. **Stay on the confirmation screen** and show "processing". Do not navigate away and do not print a
   receipt yet.
2. **Let the SDK resolve it.** It stores the transaction and checks it on the status schedule; you do not have to.
3. **Finish when it settles** — either from `softpos.observeTransactionResolved` (§7.7) or by reading the row with
   `softpos.getTransaction(reference)` / `softpos.getTransactions()`.

A pending row always converges: it becomes `APPROVED`, `DECLINED` or `FAILED` when the backend settles
it — or `RETRY` / `25` / `UNABLE_TO_LOCATE_RECORD` when Veyra has no record of it, meaning nothing
was charged and the order can be paid — or it stays `PENDING`. It never turns into a terminal outcome the SDK made up, and there is no
attempt cap that gives up on it.

**`TRANSACTION_IN_PROCESS_ESCALATED`** is the one reason that changes what *you* do. It means automated
reconciliation has stopped and a human will settle the payment. Stop any tight loop of your own, tell
the merchant "we're looking into this", and re-check lazily — next app open, or a long backoff. It will
still resolve; it just will not resolve in seconds.

##### When the SDK could not start a payment at all

When nothing was ever attempted — request validation, cancellation, softpos not ready, a
mode/arming refusal, a token that could not be read, or the SDK failing before it sent anything —
the result's `responseStatus` is `'NOT_SENT'`, `responseCode` is **null**, and
`responseStatusReason` names the cause (`INVALID_REQUEST`, `CANCELLED`, `MISSING_MANDATORY_CONFIG`,
`MODE_REFUSED`, `CARD_READ_FAILED`, `NO_NETWORK_CONNECTION`…; §9.2, Table A). There is
deliberately no response code: a code asserts that a payment was attempted and something answered
or failed to, so a made-up one would invite you to treat a request that never left the device as a
payment (and put a made-up code on a receipt). Fix what the reason names and try again with the
same `merchantOrderId` — a `NOT_SENT` payment does not use it up. `CANCELLED` is the one to
skip: it is your own `cancelPayment`, not something to show (§9.8).

### 7.5 Retrying a payment safely

`merchantOrderId` is **your** reference for the sale — the order, basket or invoice in your POS —
and it is required on every merchant rail that takes payment: `tap.start`, `createPaymentContext`
and `chargeCustomerQr`. The SDK mints a new `merchantTransactionReference` for each attempt; the
order ID is what ties the attempts of one sale together, and it is what lets you retry without
charging twice.

| Outcome of the attempt | Money moved? | Next payment for the order |
|---|---|---|
| `NOT_SENT` | No — it never reached Veyra | Allowed — fix the reason, use the **same** order ID |
| `RETRY` | No — Veyra did not send it to the bank | Allowed — the **same** order ID |
| `DECLINED` | No — the issuer or bank refused | Allowed — another token or method, the **same** order ID |
| `FAILED` | No | Allowed — fix the reason, the **same** order ID (not after `94`, below) |
| `PENDING` | Maybe | **Refused** — `94` / `FAILED` / `DUPLICATE_MERCHANT_ORDER_ID`, with `originalPayment`. Don't take another payment; wait for the SDK to resolve it |
| `ACCEPTED` | Yes — the customer was debited; the credit to the merchant's bank is queued | **Refused** the same way. Don't take another payment, and don't release goods until it is `APPROVED` |
| `APPROVED` | Yes — the order is paid | **Refused** the same way. Don't take another payment; a new sale gets a new order ID |

Keep the order ID for the life of the sale and drop it only when the order is paid or might be —
the sample's `keepsOrderId` in `src/paymentResult.ts`:

```ts
import type { ResponseStatus } from 'veyra-sdk-react-native';

let saleOrderId: string | null = null;          // your POS order id for the sale on screen

const orderIdForAttempt = () => (saleOrderId ??= newOrderIdFromYourPos());

/** No money moved: the retry keeps the SAME order id. APPROVED, ACCEPTED, PENDING or a status this app
 *  doesn't know (treat it as pending): the order is paid or may be — never pay it again. */
const keepsOrderId = (s: ResponseStatus | null | undefined) =>
  s === 'NOT_SENT' || s === 'RETRY' || s === 'DECLINED' || s === 'FAILED';

async function charge(handle: string) {
  const outcome = await softpos.chargeCustomerQr(handle, orderIdForAttempt());
  if (!keepsOrderId(outcome.responseStatus)) saleOrderId = null;
  show(outcome);                                 // "Try again" simply calls charge again
}
```

The gateway enforces the rule, so reusing an order ID is always safe: the worst case is a `94`
whose `originalPayment` tells you the order is already paid (`APPROVED`), debited and waiting for
approval (`ACCEPTED`) or still being confirmed (`PENDING`). The full rule, with the order-status precedence behind it, is in §9.3.

### 7.6 Looking up a payment

"What happened to this order?" — `softpos.paymentStatus(merchantOrderId)`: one call, by **your**
order ID, for every merchant rail. You don't say which rail took it.

```ts
// A read: it resolves even when the gateway could not be asked; only a setup error rejects.
const lookup = await softpos.paymentStatus(orderId);    // VeyraLookup<OrderPaymentStatus>
if (lookup.failureReason) showNote(`Couldn't ask the gateway (${lookup.failureReason})`);
const order = lookup.value;                              // what is known — from the gateway, or this device
if (!order) return showNothingKnown();                   // no record here, and the gateway was not asked
switch (order.responseStatus) {
  case 'APPROVED': return showPaid(order);               // never take another payment
  case 'ACCEPTED': return showAccepted(order);           // debited; wait for APPROVED, never retry
  case 'PENDING': return showStillConfirming(order);     // never retry; the SDK resolves it
  default: return offerPayment(orderId);                 // DECLINED / FAILED / RETRY: same order id
}
```

**When to use it.** Whenever you hold an order ID but not a settled outcome: a payment that ended
`PENDING` or `ACCEPTED`, or your app restarting (or the JS bundle reloading) before the result arrived. It covers
the token tap, the merchant QR (`createPaymentContext`) and the customer-QR charge — the same order
ID, whichever rail was used, so your POS never needs to remember the rail.

**The result — `OrderPaymentStatus`.** `responseStatus` is the **order's** status, decided by
precedence over all its attempts (§9.3):

| Rank | Rule | `responseStatus` | What to do |
|---|---|---|---|
| 1 | any attempt `APPROVED` | `'APPROVED'` | Paid. Never take another payment for it |
| 2 | otherwise, any attempt `ACCEPTED` | `'ACCEPTED'` | The customer was debited and the credit is queued. **Never retry**, and wait for `APPROVED` before releasing goods; the SDK keeps checking |
| 3 | otherwise, any attempt `PENDING` | `'PENDING'` | It may have moved money. **Never retry**; the SDK keeps checking |
| 4 | otherwise, the **latest** attempt | `'DECLINED'`, `'FAILED'` or `'RETRY'` | No money moved. Pay again with the **same** order ID |
| 5 | no attempts | `'RETRY'`, `responseCode` `'25'`, reason `UNABLE_TO_LOCATE_RECORD` | Nothing was charged. Pay with the same order ID |

The other top-level fields — `responseStatusReason`, `responseCode`, `merchantTransactionReference`,
`transactionId`, `amountMinorUnits` — are the **deciding attempt**'s (the approved one, else the
accepted one, else the pending one, else the latest). `attempts` lists every attempt, newest first (`OrderPaymentAttempt`:
`merchantTransactionReference`, `transactionId`, `amountMinorUnits`, `responseCode`,
`responseStatus`, `responseStatusReason`). `answeredBy` says who answered: `'DEVICE'` or
`'GATEWAY'`.

**Who answers.** When this device's own record of the order is final (`APPROVED`, `DECLINED` or
`FAILED`) the SDK answers from it, with no network call. Otherwise — a local `PENDING`, only `RETRY`
attempts, or no record at all (another device took it, or the app was reinstalled) — it asks the
gateway, because an attempt this device never recorded can outrank its own.

**A payment still on its way counts.** A tap or customer-QR charge is on the history as `PENDING` before its request leaves, and the gateway's answer is combined with this device's own attempts — so while a payment is in flight the lookup answers `PENDING` (don't take another payment), even when the gateway has no record of it yet.

**A merchant QR that has not been paid yet** answers `'PENDING'` on the device that created it — the QR is
on its history from creation, as an open attempt — until the customer pays it. That is not a failure,
and it means the same thing: don't take another payment for the order while the QR can still be paid.
Asked from a device with no record of the QR (another device, or after a reinstall), the gateway has no
attempt to report, so it answers rank 4 — `'RETRY'` / `'25'` / `UNABLE_TO_LOCATE_RECORD`.

**It is a read** (§9.4). It changes nothing, so asking again is always safe, and it never answers
with an outcome of its own. When the gateway could not be asked, `failureReason` says why
(`NO_NETWORK_CONNECTION`, `SDK_UNABLE_TO_CONNECT`, `NO_RESPONSE_RECEIVED`, `UPSTREAM_ERROR`, …) and
`value` is what this device already holds for the order, if anything — so `value: null` with a
`failureReason` means "not known here", **not** "not paid". A blank order ID resolves
`failureReason: 'INVALID_REQUEST'`; a device with no registered merchant resolves
`'MISSING_MANDATORY_CONFIG'` (with the local value, if any). The wallet has no lookup by order ID —
order IDs belong to the merchant side.

The sample has a **Look up an order** field at the top of `MerchantTransactionsScreen.tsx`; its
wording comes from `orderLookupText` in `src/paymentResult.ts` (unit-tested).

### 7.7 Observers

| Call | What it does | Returns |
|---|---|---|
| `observeTransactionResolved(listener: (e: TransactionResolvedEvent) => void)` · `stopObservingTransactionResolved()` | Fires once per pending or accepted sale when it settles — `APPROVED` / `DECLINED` / `FAILED` / `RETRY`, never `PENDING` — and once before that, with `status` `'ACCEPTED'` (not final: keep waiting), when a payment becomes accepted. On any rail, including a sale from an earlier session (below). | `VeyraSubscription` (`.remove()`); stop: `void` |
| `observeCreditConfirmation(listener: (e: CreditConfirmationEvent) => void)` · `stopObservingCreditConfirmation()` | Fires when a sale's funds are confirmed in the merchant's bank (`RECEIVED`), or once with the final 30-day `UNABLE_TO_CONFIRM` (§7.4). | `VeyraSubscription` (`.remove()`); stop: `void` |
| `observeMerchantStatusChanged(listener: (e: MerchantStatusEvent) => void)` · `stopObservingMerchantStatusChanged()` | Fires when the stored merchant's backend status changes — activated, deactivated, suspended (§8.1). | `VeyraSubscription` (`.remove()`); stop: `void` |

Each `observeX` returns a subscription: `.remove()` ends that one listener, and `stopObservingX()` ends every subscription made through it (§8).

#### `softpos.observeTransactionResolved` — the SDK pushes the answer

```ts
import { softpos, type TransactionResolvedEvent } from 'veyra-sdk-react-native';

const sub = softpos.observeTransactionResolved((r: TransactionResolvedEvent) => {
  // r.merchantTransactionReference — which payment
  // r.status — 'APPROVED' / 'DECLINED' / 'FAILED' / 'RETRY', or 'ACCEPTED' once before it (not final; never 'PENDING')
  // r.reason — e.g. 'INSUFFICIENT_FUNDS'
  // r.responseCode — the wire literal, for receipts and support
});
// …and on unmount:
sub.remove();
```

Five things worth knowing before you rely on it:

- **Subscribe once, at start-up** — not per payment. It fires for *any* transaction that resolves,
  including one started in an earlier app session and settled by a later poll. That is the case that
  matters most: a tap that resolves after your app was backgrounded or killed.
- **It fires identically on Android and iOS** — same event, same payload. (In earlier releases it was
  emitted natively on Android only and had no TypeScript binding at all, reachable solely through a raw
  `DeviceEventEmitter`; that is what the typed subscriber above replaces.)
- **It does not replay.** If your app was not running when the row settled, nothing is queued for you —
  read `softpos.getTransactions()` at start-up. The event is a convenience over the store, not a
  delivery guarantee, so keep the read path (the sample's `PaymentResultScreen` does both: it reads the
  row once on mount and subscribes for the live case).
- **The payment result still arrives exactly once**, possibly with `'PENDING'`. The resolution comes on
  this separate channel; the two are not alternatives.
- The event is emitted on the JS thread, like every other Veyra event. Underneath, the native
  registration is single-listener — **last registration wins** — but the bridge owns that one
  registration, so on the JS side you may add and remove as many `addListener` subscriptions as you
  like.

## 8. Events

One `NativeEventEmitter` channel per family. Each wallet `observeX` returns a subscription —
`remove()` it on unmount — and has a matching `stopObservingX()` that removes every listener of that
kind at once (`stopObservingTapEvents`,
`stopObservingTokenStatusChanged`, `stopObservingTransactionResolved`,
`stopObservingTokenKeyStateChanged`, and `stopObservingPaymentRefusals(tur)` per token) — the same
names as the Android and iOS SDKs. Activation is not here: `observeActivation` takes its callbacks
per token (§6.2).
The SoftPOS observers follow the same pattern: `softpos.stopObservingTransactionResolved()`,
`stopObservingCreditConfirmation()`, `stopObservingMerchantStatusChanged()`. `.remove()` on one
subscription ends just that one (calling it twice is harmless).

| Helper | Events |
|---|---|
| `wallet.observeTapEvents` | `transactionStarted` / `transactionCompleted` — Android tap rail only; **throws `VeyraError` `UNSUPPORTED_ON_PLATFORM` on iOS** (a listener that could never fire would be a silent no-op), so guard it with `Platform.OS === 'android'` |
| `wallet.observePaymentRefusals(tur, …)` | `requireOnline` / `amountExceedCardLimit` / `deviceNotBound`, **per token**, on every rail that platform has |
| `softpos.tap.start(request, onEvent)` | `cardDetected` / `cardContactLost` / `unsupportedCard` / progress / `ended` / `result` (a `TapResult` with the triple — every attempt ends with one, `'NOT_SENT'` included; iOS `ended` is a reader session that closed without a token) |
| `softpos.createPaymentContext(…, onExpired)` (the wallet passes `onExpired` to `showQrToPay`) | one `expired` per rendered QR |
| `softpos.observeTransactionResolved` | one settlement per pending or accepted sale — `APPROVED` / `DECLINED` / `FAILED` / `RETRY`, never `PENDING` — preceded by one `ACCEPTED` event (not final) when the payment was accepted first (see §7.7) |
| `softpos.observeCreditConfirmation` | one terminal credit confirmation per sale — `RECEIVED`, or the final 30-day `UNABLE_TO_CONFIRM` (see §7.4) |
| `wallet.observeTokenStatusChanged` | the issuer changed a token's status — suspended, reactivated, expired, deactivated (see §8.1) |
| `wallet.observeTransactionResolved` | one settlement per pending **wallet** payment — the payer-side twin of `softpos.observeTransactionResolved`, keyed on `transactionHash` (see §8.1) |
| `wallet.observeCreditConfirmation` | one terminal credit confirmation per approved **wallet** payment — `RECEIVED`, or the final 30-day `UNABLE_TO_CONFIRM` — keyed on `transactionHash` (see §6.6) |
| `wallet.observeTokenKeyStateChanged` | a token ran out of payment keys, or a refresh replenished them — a `TokenKeyStateEvent` (see §8.1) |
| `softpos.observeMerchantStatusChanged` | the merchant was deactivated, suspended or activated (see §8.1) |


Wallet payment refusals (`wallet.observePaymentRefusals`) are in §6.7.

### 8.1 The SDK tells you when stored truth changes

Four channels that exist because the SDK used to learn these things, write them to its own store,
and say nothing — so your app found out only if it happened to read again. All four fire on
**Android and iOS alike**, with the same event names and the same payload shapes.

The rules below are the same for all four, and are worth reading once:

- **Subscribe once, at start-up** — not per screen. The changes that matter most happen while no
  screen is watching (a token suspended, a merchant deactivated, a payment settling days later), so
  a per-screen subscription misses exactly the cases these exist for. The sample subscribes to the
  payment events (`softpos.observeTransactionResolved`, `wallet.observeTransactionResolved`,
  `wallet.observeCreditConfirmation`) in `src/session.tsx` (`src/paymentEventLog.ts`) and logs each one
  with the prefix `VeyraEvents`.
- **There is no replay.** If your app was not running when it happened, nothing is queued. Keep
  reading the store when a screen appears (`wallet.getTokens()`, `wallet.getTransactions()`,
  `softpos.getStoredMerchantData()`); these events are a live update *on top of* that read, never a
  replacement for it.
- **Last registration wins** on the native side, and each helper returns a subscription — call
  `remove()` on unmount.
- **Only genuine changes fire.** A background poll re-applying the value it already had wakes
  nothing.

```ts
const subs = [
  wallet.observeTokenStatusChanged((e) => {
    // Branch on e.canPay, NOT on e.status: canPay is the SDK's own reading, so a status added to
    // the backend after your build shipped is correctly "cannot pay" rather than an unhandled case.
    if (!e.canPay) markCardUnavailable(e.tokenUniqueReference, e.status);
  }),
  wallet.observeTransactionResolved((e) => {
    // Match your row on e.transactionHash. This is the WALLET's channel — softpos.observeTransactionResolved
    // is the merchant's side of a payment and keys on a reference a wallet never sees.
    finishPendingRow(e.transactionHash, e.status, e.reason);
  }),
  wallet.observeTokenKeyStateChanged((e) => {
    setNeedsOnline(e.tokenUniqueReference, e.requiresOnline);
    // A card that becomes not-bound arrives as { requiresOnline: false, deviceNotBound: true }.
    if (e.deviceNotBound) markCardNeedsReAdd(e.tokenUniqueReference);
  }),
  softpos.observeMerchantStatusChanged((e) => {
    // Same rule as canPay: branch on canAcceptPayments, never on status.
    if (!e.canAcceptPayments) disableGetPaid();
  }),
];
// on unmount: subs.forEach((s) => s.remove());
```

**When a greyed-out token can pay again.** When a refresh gives new keys to a token that had none,
`observeTokenKeyStateChanged` delivers `requiresOnline: false`. Reload the tokens in the listener and the
token is drawn as payable straight away, while the customer is still on the screen:

```ts
wallet.observeTokenKeyStateChanged(() => {
  reloadCards(); // getTokens() already reports the new state
});
```

The event is sent only when the state changes: a refresh of a token that could already pay sends nothing.
This needs SDK 3.0.11 or later. Earlier versions sent it only for the refresh done at sign-in on Android,
and not for the selected token on iOS, so a token could stay grey until the list was next read.

**One limit to know about `observeTokenKeyStateChanged`**, because it changes how you word your UI: it
fires when a payment consumes a token's last key and when a refresh gives new keys to a token that had
none — the moments the SDK is actually executing. Payment keys *also* expire by clock, which happens with no SDK code running, so
**nothing fires for that**; such a token simply reads as `requiresOnline` on your next
`wallet.getTokens()`. Do not present it as live coverage of every case. (`requiresOnline` here is
the same value `getTokens()` reports — the SDK reads one function for both.) The event also carries
`deviceNotBound: boolean`, the same value as `Token.deviceNotBound`: a token the backend refused to
issue keys to on this device arrives as `{ requiresOnline: false, deviceNotBound: true }` — prompt
a remove-and-re-add, not a reconnect.

**Where `wallet.observeTokenStatusChanged`'s answers come from:** the SDK polls each stored token's
server status itself on both platforms — Android from a background job (roughly every 15 minutes,
even with the app backgrounded), iOS at configure, on every return to the foreground, and every
15 minutes while the app runs (nothing runs while iOS keeps the app suspended; the next foreground
catches up). The same poll also self-heals tokens the server marks as needing refresh — a token
nearing its expiry date is re-provisioned in place, with no app involvement and no event unless
the status genuinely changes. There is nothing to wire: no lifecycle observer, no manual sync call.

**And on `softpos.observeMerchantStatusChanged`:** the SDK owns the polling and it is app-scoped on both
platforms. On iOS it pauses while the app is suspended and resumes on foreground; nothing is lost,
because the comparison is against the stored status, so a change that happened while you were away
still arrives on the first poll after you return.

### 8.2 Migrating from 3.0.0 (SoftPOS)

The SoftPOS module is renamed `merchant` → `softpos`, and its names now match Android `VeyraSoftPOSSdk`
and iOS `VeyraSoftPOS.shared`. The old names are removed, not deprecated.

| 3.0.0 | Now |
|---|---|
| `import { merchant } from 'veyra-sdk-react-native'` / `Veyra.merchant` | `import { softpos } from 'veyra-sdk-react-native'` / `Veyra.softpos` |
| `merchant.<call>(…)` | `softpos.<call>(…)` — every other call keeps its name and arguments |
| tap event `readingComplete` | `cardReadingComplete` |
| tap event `sendingOnline` | `sendingRequestOnline` |
| tap event `receivingOnline` | `receivingOnlineResponse` |
| type `MerchantTapEvent` / `MerchantTapResult` | `TapEvent` / `TapResult` |
| `merchant.tap.start(request)` + `merchant.tap.onEvent(listener)` | `softpos.tap.start(request, onEvent)` — this tap's events only; the listener ends itself after `result` / `ended` |
| `merchant.onTransactionResolved(listener)` | `softpos.observeTransactionResolved(listener)`; `stopObservingTransactionResolved()` |
| `merchant.onCreditConfirmation(listener)` | `softpos.observeCreditConfirmation(listener)`; `stopObservingCreditConfirmation()` |
| `merchant.onMerchantStatusChanged(listener)` | `softpos.observeMerchantStatusChanged(listener)`; `stopObservingMerchantStatusChanged()` |
| `merchant.onQrExpired(listener)` | `softpos.createPaymentContext(amountMinorUnits, currency, merchantOrderId, onExpired)` — the expiry is a one-shot callback of the create |
| `QrExpiredEvent.scope` `'merchant'` | `'softpos'` |
| `merchant.createPaymentContext(amountMinorUnits, currency, merchantOrderId)` | unchanged order: `softpos.createPaymentContext(amountMinorUnits, currency = '566', merchantOrderId)` |
| — | `softpos.getStoredMerchantId()`, `hasStoredMerchant()`, `isMerchantActive()` |
| — | `softpos.isTransactionInProgress()`, `isAwaitingCardTap()` |
| `merchant.getSettlementBanks()` | `softpos.getBanks()` |
| `merchant.getStored()` | `softpos.getStoredMerchantData()` |
| `merchant.update(update)` | `softpos.updateMerchant(update)` |
| `TapRequest.txType` | removed — a tap is a purchase |
| — | `softpos.getStoredMerchantData(customerId)`, `isMerchantRegistered(customerId)` — callable before `Veyra.initialize` |
| — | `softpos.getTransactionStatus(merchantTransactionReference, transactionDate)` → `VeyraLookup<TransactionStatus[]>` |
| — | `softpos.getCreditConfirmation(creditTransactionId, amountMinorUnits)` → `VeyraLookup<CreditConfirmation>` |

## 9. Errors and outcomes

Every SDK call ends in one of two ways:

1. **It rejects with a `VeyraError`** — only when your app has not set the SDK up correctly.
   These are bugs in your integration, found during development. You fix the code; you never
   show them to a user. See §9.1.
2. **It resolves with an outcome** — for everything that happens while processing a request:
   approved, declined, failed, still pending, not sent to the bank, or never sent. The outcome is always the same
   fields: `responseStatus` and `responseStatusReason`, plus `responseCode` on payments and
   add-token. See §9.2. A **read** (a status check, a credit check, a QR poll) resolves a
   `VeyraLookup` instead — §9.4.

So a `try`/`catch` around an SDK call catches integration bugs, not payment results. A declined
payment, a lost connection, a duplicate order id or a dismissed authentication sheet all
**resolve** — read the outcome. Code written against 2.x, where many of these rejected, is
covered in §9.5.

### 9.1 Initialisation and configuration errors — thrown

**What they mean.** The SDK cannot run the call at all, because of how the app called it. Nothing
was sent. Retrying will never help until the code changes.

**How to use them.** Let them surface in development — log them, fail loudly, assert. Fix the
integration. Do not build user-facing screens for them, and do not offer the user a retry.

| `VeyraError.code` | When it happens | Fix |
|---|---|---|
| `NOT_CONFIGURED` | any call before `Veyra.initialize`, including — on Android — a call made before an Activity is attached ("no Activity attached") | initialise the SDK first, at app start, and call the SDK only once the app is on screen (§4) |
| `NOT_SIGNED_IN` | no customer: a call made after `Veyra.signOut()` | call `Veyra.initialize` with the customer's `customerId` before using the SDK (§4.1) |
| `INVALID_CONFIGURATION` | `Veyra.initialize` was given a configuration it can't use: an unusable provider; a provider of a different kind from an earlier `initialize` in this app process; a blank `customerId`; missing required config (environment, payment app provider ID, token requestor ID, recommendation standard version, and `appleTeamId` on iOS); a `requestTimeoutSeconds` outside 5–60 or not a whole number | pass a valid configuration; the message names the exact problem (§4.2) |
| `SESSION_REQUIRED` | a payment call without its screen session — `softpos.tap.*` without `useGetPaidSession`, `wallet.setActiveToken` without `usePaySession`. The same calls are gated on Android and iOS | mount the session hook on the payment screen (§5) |
| `UNSUPPORTED_ON_PLATFORM` | a method this platform can't perform — `wallet.observeTapEvents` on iOS throws it synchronously instead of returning a listener that could never fire | don't call it on this platform (§10) |
| `UNKNOWN` | anything the bridge could not classify — an SDK defect, not an outcome; see `message` | log it and report it |

These are the **only** codes a promise rejects with. Things that are **not** thrown, though they
stop a call: a bad call argument (a blank `merchantOrderId`, an amount ≤ 0, a missing
registration field) resolves `INVALID_REQUEST`; the other mode's payment being in
flight resolves `MODE_REFUSED`; a merchant call with no merchant registered resolves
`MISSING_MANDATORY_CONFIG` (Table A) — with status `NOT_SENT` on a payment or a digitisation, and
`FAILED` on any other call.

`wallet.processReceipt`, `wallet.reconcilePendingTransactions` and `wallet.setActiveToken` resolve
too — a `ReceiptScan`, a `ReconcileResult` and a `TokenSelection` (§6.3, §6.6, §9.7); they reject
only on a setup error.

**A cancel answer is not an error.** `TOO_LATE_TO_CANCEL_REQUEST_ALREADY_SENT` and
`TOO_LATE_TO_CANCEL_TASK_ALREADY_PROCESSED` are the reply to a cancel request — not an error, and
not the outcome of the original call. That call still ends with its own outcome.

#### `VeyraError` — the fields

```ts
class VeyraError extends Error {
  code: VeyraErrorCode;          // NOT_CONFIGURED | NOT_SIGNED_IN | INVALID_CONFIGURATION |
                                 // SESSION_REQUIRED | UNSUPPORTED_ON_PLATFORM | UNKNOWN — branch on this
  nativeErrorCode: string | null;// the platform's own error name, when there is one (Android)
  field: string | null;          // not set by any setup error — read the message
}
```

`code` is the contract. `nativeErrorCode` is a **diagnostic**: log it, show it in a support
screen, but never branch on it — the same `code` can arrive with different native codes on
Android and iOS. On iOS `nativeErrorCode` is usually `null`. `field` stays on the type, but no
setup error sets it: the message names the problem.

### 9.2 Processing outcomes — returned as the response triple

**What they mean.** The SDK ran the call. The outcome tells you what happened and, through the
status, whether it is safe to retry.

**How to use them.** **Branch on `responseStatus` first, then on `responseStatusReason`.** Use
`responseCode` only for receipts, disputes and support. Never branch on the message text — it is
for display and logs. Treat a reason you don't recognise as a failure you can't classify (show the
message), never as a parse error: new reasons are added without notice, which is why every reason
is typed as a plain `string`.

| Field | What it is | How to use it |
|---|---|---|
| `responseCode` | Payments: the two-digit code (`'00'`, `'51'`, `'68'`…). Add-token: the issuer's decision. Absent on other calls | Receipts, disputes, support. **Never branch on it** |
| `responseStatus` | One of the seven statuses below | **Branch on this first** |
| `responseStatusReason` | The named cause (`'INSUFFICIENT_FUNDS'`, `'NO_NETWORK_CONNECTION'`…) | Branch on it second; always keep a default |

#### The seven statuses

| `responseStatus` | What it means | Did the request reach Veyra? | Merchant order ID reusable? (payments) | What your app does |
|---|---|---|---|---|
| `'APPROVED'` | It was done | Yes | **No** — the order is paid | Complete the sale / show the token |
| `'DECLINED'` | It was done, and someone with authority refused (issuer, bank, risk rules). No money moved | Yes | Yes | Show the reason. Don't retry automatically; the customer may try another token or method under the **same** order ID |
| `'FAILED'` | It was not performed. On a payment, Veyra received it and retrying with the same reference won't help — mainly `94`, the order is already paid or possibly paid. On any call that is not a payment or a digitisation, it is also the answer when the request never reached Veyra (`NO_NETWORK_CONNECTION`, `INVALID_REQUEST`…) or was checked on the phone | Yes — or, on a non-payment call, maybe not (the reason says) | Yes, except after `94` | Fix what the reason names and try again. After `94`, take no further payment for the order |
| `'PENDING'` | It may have been done; the outcome is not known yet | Maybe | **No** — it may be paid | **Never retry.** The SDK keeps checking and tells you when it's final |
| `'ACCEPTED'` | **Payments only.** The customer was debited and the credit to the merchant's bank is queued. **Not final** | Yes | **No** — the customer was debited | **Never retry, and don't release goods yet.** Show "payment accepted". The SDK keeps checking and tells you when it becomes `'APPROVED'`, or `'FAILED'` / `CREDIT_FAILED` (the credit failed and the debit was reversed). No receipt and no credit confirmation until then |
| `'RETRY'` | It reached Veyra, but the debit was never requested. Nothing was charged | Yes | **Yes** | Fix what the reason names, then retry with the **same** order ID |
| `'NOT_SENT'` | A payment or a digitisation that never reached Veyra (the phone stopped it). Nothing was done. Only those calls answer it | No | **Yes** | Fix what the reason names (connect, authenticate, …), then retry with the **same** order ID |

**`NOT_SENT` and `RETRY` are handled the same way:** nothing was charged, so fix the reason and
retry with the same order ID. The difference is only *where* it stopped, and the reason tells you:
`NOT_SENT` stopped on the phone (no `responseCode`, nothing recorded); `RETRY` stopped inside Veyra
before the bank was asked (it carries Veyra's `responseCode` and reason, and the attempt is
recorded in the merchant's history). On screen, the sample uses one sentence for `RETRY`:
"Payment not sent to the bank - retry with the same order ID".

`PENDING` is the **only** status where the outcome is unknown. `ACCEPTED` is known, and not final:
the customer was debited and only the credit to the merchant's bank is outstanding.

Eight rules follow from this table:

- **`NOT_SENT` is only for payments and digitisation.** The token tap, `chargeCustomerQr`,
  `createPaymentContext`, `payScannedContext`, `showQrToPay` and `digitise` may answer it — it tells
  you the payment or the token never happened, so the same reference is still unused. Every other
  call answers `FAILED` with the same reason (`NO_NETWORK_CONNECTION`, `SDK_UNABLE_TO_CONNECT`,
  `NOT_AUTHENTICATED`, `INVALID_REQUEST`, `MISSING_MANDATORY_CONFIG`…): fix the reason and try
  again. A call checked on the phone (`inspectCustomerQr`, `processReceipt`, `setActiveToken`) is
  never `NOT_SENT`.
- **`NOT_SENT` never has a `responseCode`.** A code only ever means something on the network
  answered, or failed to.
- **`ACCEPTED` is not final, and it is not `PENDING`.** The customer was debited and the credit to the
  merchant's bank is queued. Show it as accepted, never as approved and never as failed; a merchant
  waits for `APPROVED` before releasing goods. See
  [An `ACCEPTED` payment](#an-accepted-payment-the-customer-is-debited-the-credit-is-still-to-come).
- **`PENDING` is never a failure.** Never show it as failed and never charge again. Show "We're
  checking this payment" and wait for the SDK's update (`softpos.observeTransactionResolved` /
  `wallet.observeTransactionResolved`, §7.7 and §8.1).
- **`RETRY` is final for that attempt.** The SDK never polls it; there is nothing to reconcile.
  It appears only on payments — non-payment calls that Veyra could not perform stay `FAILED`.
- **Add-token (digitisation) is different.** There is no reference and no lookup. A digitisation
  that gets no answer ends `FAILED` (never `PENDING`), because the token's keys can never be
  delivered later. Start a new digitisation.
- **Reads are never `PENDING`.** Bank lists, account eligibility, token status, softpos status
  and QR inspection change nothing, so any no-answer — sent or not — is `FAILED`
  (`NO_RESPONSE_RECEIVED`, `UPSTREAM_ERROR`, `NO_NETWORK_CONNECTION`…), and retrying as
  is is always safe. Status checks of a payment answer a `VeyraLookup` and state no status at all
  (§9.4).
- **A merchant order ID can be used again until the order is paid or possibly paid.** A new
  attempt is refused `94` / `FAILED` / `DUPLICATE_MERCHANT_ORDER_ID` only while the order is
  `APPROVED`, `ACCEPTED` or `PENDING`, and the refusal carries the attempt holding the order as
  `originalPayment` (§7.3): tell the merchant whether the order is already paid or still being
  confirmed, and **don't take another payment for it** — never offer a retry. After `DECLINED`,
  `FAILED`, `RETRY` or `NOT_SENT`, the same order ID is accepted (§9.3).

#### Handling an outcome in code

Branch on the status first — it decides what happens next — and only then on the reason, for the
words and for the few reasons that need their own UI. This is the shape of the sample's
`GetPaidScreen` and `src/paymentResult.ts`:

```ts
import { softpos, type TapResult, type ResponseStatus } from 'veyra-sdk-react-native';
import { duplicateOrderMessage, keepsOrderId } from './paymentResult';

let retryOrderId: string | null = null;     // kept after an attempt that moved no money
let currentOrderId: string | null = null;

/** The order id for this attempt: the one kept from an attempt that moved no money, otherwise a new one. */
function orderIdForAttempt(): string {
  const id = retryOrderId ?? newOrderIdFromYourPos();
  retryOrderId = null;
  currentOrderId = id;
  return id;
}

/**
 * After an outcome: keep the order id unless the order is paid or may be. After NOT_SENT, RETRY,
 * DECLINED or FAILED no money moved, so the retry (another card, say) keeps the same order id.
 */
function attemptEnded(status: ResponseStatus | null | undefined) {
  retryOrderId = keepsOrderId(status) ? currentOrderId : null;
}

await softpos.tap.start({ amountMinorUnits, merchantOrderId: orderIdForAttempt() }, (e) => {
  if (e.type !== 'result') return;
  const r: TapResult = e.result;
  attemptEnded(r.responseStatus);

  switch (r.responseStatus) {
    case 'APPROVED':
      return showApproved(r.merchantTransactionReference);
    case 'DECLINED':                                     // another card may pay the same order
      return showDeclined(r.message, r.responseStatusReason);
    case 'FAILED':
      if (r.responseStatusReason === 'DUPLICATE_MERCHANT_ORDER_ID') {
        return showNoRetry(duplicateOrderMessage(r.originalPayment)); // never "try again"
      }
      return showFailed(r.message, r.responseStatusReason);           // fix the reason first
    case 'RETRY':                                        // reached Veyra, never sent to the bank
      return showNotSent(                                // retry keeps the same order id
        'Payment not sent to the bank - retry with the same order ID',
        r.responseStatusReason,
      );
    case 'NOT_SENT':
      switch (r.responseStatusReason) {
        case 'CANCELLED': return;                        // your own cancelPayment — not a result
        case 'NO_NETWORK_CONNECTION': return showNotSent('Connect to the internet');
        case 'CARD_READ_FAILED': return showNotSent('Ask the customer to tap again');
        case 'MODE_REFUSED': return showNotSent('Finish the other payment first');
        default: return showNotSent(r.message);          // retry keeps the same order id
      }
    case 'ACCEPTED':
      // Debited, credit queued: not final. No receipt, no retry; wait for APPROVED.
      return showAccepted(r.message);
    default:
      // PENDING, or a status newer than this build: unresolved. Never retry — the SDK resolves
      // it and softpos.observeTransactionResolved tells you.
      return showPending(r.merchantTransactionReference);
  }
});
```

Every other call follows the same pattern with its own result type (the table below). The
wallet's scan-to-pay reads the same way:

```ts
const outcome = await wallet.payScannedContext(handle);
switch (outcome.responseStatus) {
  case 'APPROVED':
    showSuccess(outcome);
    break;
  case 'NOT_SENT': // nothing was paid: fix the cause, pay again
    if (outcome.responseStatusReason === 'AUTH_CANCELLED') return;
    showProblem(outcome.message);
    break;
  case 'RETRY': // reached Veyra, not sent to the bank: nothing was paid — scan and pay again
    showProblem(outcome.message);
    break;
  case 'DECLINED':
  case 'FAILED':
    showProblem(outcome.message);
    break;
  case 'ACCEPTED': // debited; the credit to the merchant's bank is queued — not final, never pay again
    showAccepted(outcome.message);
    break;
  default: // PENDING, or a status added later — never "failed", never pay again
    showChecking(outcome);
}
```

#### Worked example — a `RETRY`, then the same order ID approved

The merchant's account details could not be confirmed, so Veyra stopped before asking the bank:

1. The merchant starts a tap for order `ORDER-42`. The `result` is `responseStatus: 'RETRY'`,
   `responseStatusReason: 'NAME_ENQUIRY_FAILED'`, `responseCode: '21'`. Nothing was charged; the
   attempt is recorded in the merchant's history with `status: 'RETRY'`.
2. The app shows "Payment not sent to the bank - retry with the same order ID" and keeps
   `ORDER-42`.
3. The merchant taps **Try again**; the app starts a new tap with the **same** `merchantOrderId`.
   The gateway accepts it — the order is neither paid nor pending.
4. The second attempt comes back `APPROVED` / `00`. The order is paid; `getTransactions()` now
   holds two rows for `ORDER-42` — the `RETRY` and the approval.

```ts
const orderId = 'ORDER-42';
const amountMinorUnits = 250_000;

async function charge() {
  await softpos.tap.start({ amountMinorUnits, merchantOrderId: orderId }, onTapEvent);
}

function onTapEvent(e: TapEvent) {
  if (e.type !== 'result') return;
  const r = e.result;
  switch (r.responseStatus) {
    case 'RETRY':      // first attempt: 21 / RETRY / NAME_ENQUIRY_FAILED — nothing was charged
    case 'NOT_SENT':   // handled the same way
      if (r.responseStatusReason === 'CANCELLED') return;
      // Same orderId on the next tap: the gateway accepts it.
      showTryAgain('Payment not sent to the bank - retry with the same order ID', charge);
      return;
    case 'APPROVED':   // second attempt: 00 / APPROVED — the order is paid
      return showApproved(r.merchantTransactionReference);
    // …DECLINED, FAILED, ACCEPTED and PENDING as in the example above
  }
}
```

#### Where each call carries the triple

The fields have the same meaning everywhere; a few result types name them differently. A dash
means the call has no response code by design.

| Call / event | Resolves | Code | Status | Reason |
|---|---|---|---|---|
| `softpos.tap.start`'s `onEvent` → `{ type: 'result', result }` (**contactless tap**) | `TapResult` | `responseCode` | `responseStatus` | `responseStatusReason` |
| `softpos.chargeCustomerQr(...)` (**customer-presented QR**) | `CustomerQrChargeOutcome` | `responseCode` | `responseStatus` | `responseStatusReason` |
| `softpos.inspectCustomerQr(payload)` | `CustomerQrInspection` | — | `responseStatus` (`APPROVED` / `FAILED`) | `responseStatusReason` |
| `softpos.createPaymentContext(...)` (**merchant-presented QR**) | `PaymentContextQr` | — | `responseStatus` | `responseStatusReason` |
| `softpos.contextStatus(txRef)` | `VeyraLookup<PaymentContextStatus>` | `value.responseCode` (`null` while unpaid) | `value.state` — the QR's own lifecycle (below) | `failureReason` when the poll could not be made |
| `softpos.register(...)` | `MerchantRegistrationResult` | — | `responseStatus` | `responseStatusReason` |
| `softpos.refreshStatus()` / `activate()` / `deactivate()` / `updateMerchant(...)` | `MerchantStatusResult` | — | `responseStatus` | `responseStatusReason` |
| `softpos.getBanks()` | `SettlementBankList` | — | `responseStatus` | `responseStatusReason` |
| `softpos.getTransactions()` / `getTransaction(ref)` | `MerchantTransaction` | `responseCode` | `status` | `responseStatusReason` |
| `softpos.refreshTransactionStatus(ref)` / `refreshCreditConfirmation(ref)` | `VeyraLookup<MerchantTransaction>` | on `value` | on `value` | `failureReason` when the check could not be made |
| `softpos.paymentStatus(merchantOrderId)` (**look up an order**) | `VeyraLookup<OrderPaymentStatus>` | `value.responseCode` (the deciding attempt's) | `value.responseStatus` (the **order's**) | `value.responseStatusReason`; `failureReason` when the gateway could not be asked |
| `softpos.observeTransactionResolved` | `TransactionResolvedEvent` | `responseCode` | `status` (never `'PENDING'`; `'ACCEPTED'` once, then the final status) | `reason` |
| `wallet.payScannedContext(handle)` (**scan-to-pay**) | `PaymentOutcome` | `responseCode` | `responseStatus` | `responseStatusReason` |
| `wallet.showQrToPay(amount)` | `PaymentQr` | — | `responseStatus` (`APPROVED` / `NOT_SENT`) | `responseStatusReason` |
| `wallet.getTransactions(...)` | `TransactionSummary` | `responseCode` | `authorizationStatus` | `responseStatusReason` |
| `wallet.refreshTransactionStatus(hash)` / `refreshCreditConfirmation(hash)` | `VeyraLookup<TransactionSummary>` | on `value` | on `value` | `failureReason` when the check could not be made |
| `wallet.observeTransactionResolved` | `WalletTransactionResolvedEvent` | `responseCode` | `status` (never `'PENDING'`; `'ACCEPTED'` once, then the final status) | `reason` |
| `wallet.digitise(...)` | `DigitiseResult` | add-token decision (`'APPROVED'` / `'APPROVE_REQUIRE_AUTH'` / `'DECLINED'`) | `responseStatus` | `responseStatusReason` |
| `wallet.verifyAccount(...)` | `VerifyAccountResponse` | issuer decision | `responseStatus` | `responseStatusReason` |
| `wallet.getBanks(...)` | `BankList` | — | `responseStatus` | `responseStatusReason` |
| `wallet.requestActivationCode(...)` / `wallet.activate(...)` | `ActivationCodeResponse` / `ActivateResponse` | — | `responseStatus` (and `status`: `'SUCCESS'` / `'FAILURE'`) | `responseStatusReason` (and the typed `failureCode`) |
| `wallet.tokenStatus(ref)` | `TokenStatusResult` | — | `responseStatus` | `responseStatusReason` |
| `wallet.deactivateToken(ref)` | `TokenStatusUpdateResponse` | — | `responseStatus` | `responseStatusReason` |
| `wallet.setActiveToken(tokenUniqueReference)` | `TokenSelection` | — | `responseStatus` (`APPROVED` / `FAILED`) | `responseStatusReason` |
| `wallet.openPaySession()` | `PaySessionResult` | — | `responseStatus` (`APPROVED` / `FAILED`) | `responseStatusReason` |
| `wallet.processReceipt(...)` | `ReceiptScan` | — | `responseStatus` (`APPROVED` / `FAILED`) | `responseStatusReason` |
| `wallet.reconcilePendingTransactions()` | `ReconcileResult` | — | — (a read) | `failureReason` when the reconcile could not run |

Some things are not outcomes of a call and have their own vocabularies:

- `softpos.contextStatus`'s `value.state` (`'PENDING'` → `'IN_FLIGHT'` → `'APPROVED'` /
  `'DECLINED'` / `'EXPIRED'`) is the **QR's** lifecycle, not a call's outcome. The SDK reads it
  for a displayed QR and writes it onto the sale's stored row; your screen reads the row
  (`isQrClaimed` is `true` while it is `IN_FLIGHT`) rather than asking for the state itself. Offer
  a fresh QR on `EXPIRED`.
- `wallet.observeTapEvents`'s `transactionCompleted` status (`'APPROVED'` / `'DECLINED'` / `'ERROR'`,
  Android only) is the **offline leg** — what the token told the terminal — not the issuer's
  authorisation. That lands on the history row with the full triple.
- `wallet.inspectScannedQr(payload)` answers `{ verified: true, handle, … }` or
  `{ verified: false, reason }` with `MALFORMED`, `MISSING_SIGNATURE`, `UNKNOWN_KEY`,
  `BAD_SIGNATURE` or `EXPIRED`. Every rejection ends the flow — no payment was attempted.
- `softpos.tap.start`'s `onEvent` events `unsupportedCard` / `cardContactLost` are transient (the reader stays
  armed), and `{ type: 'ended', outcome }` (iOS) means the reader session closed **without** a
  token — nothing was attempted.
- Token lifecycle (`Token.status`, `observeTokenStatusChanged` — branch on `canPay`), merchant status
  (`'ACTIVE'` / `'INACTIVE'` / `'SUSPENDED'` / `'DEACTIVATED'` — branch on `canAcceptPayments`)
  and credit confirmation (`'RECEIVED'` / `'UNABLE_TO_CONFIRM'`, a settlement fact that never
  contradicts the payment's status) are states, not outcomes.

#### Table A — Outcomes the SDK itself produces

Where the status reads `NOT_SENT` / `FAILED`, the reason arrives with `NOT_SENT` on a payment or a
digitisation (tap, `chargeCustomerQr`, `createPaymentContext`, `payScannedContext`, `showQrToPay`,
`digitise`) and with `FAILED` on every other call. "Same order ID" applies to the payments.

| Status | Code | Reason | When | What your app does |
|---|---|---|---|---|
| `NOT_SENT` / `FAILED` | — | `INVALID_REQUEST` | an argument is invalid (e.g. blank merchant order ID, amount ≤ 0, a missing registration or digitisation field, an unknown or already-used QR handle); also a scanned payload that is not a Veyra payment QR (`inspectCustomerQr`, always `FAILED`) | fix the call |
| `NOT_SENT` / `FAILED` | — | `NO_NETWORK_CONNECTION` | the phone has no internet connection | ask the user to connect, retry with the same order ID |
| `NOT_SENT` / `FAILED` | — | `SDK_UNABLE_TO_CONNECT` | the phone is online but could not connect to Veyra | try again shortly with the same order ID |
| `NOT_SENT` / `FAILED` | — | `NOT_AUTHENTICATED` | the SDK could not get credentials (your assertion/proxy provider returned nothing, or the token endpoint refused) | check your provider; retry |
| `NOT_SENT` | — | `CANCELLED` | your app cancelled the call before it was sent (`softpos.cancelPayment`, `wallet.cancelPayment`, `wallet.cancelDigitise` — §9.8) | not a result — don't show it; back to the previous screen |
| `NOT_SENT` | — | `AUTH_CANCELLED` | the customer dismissed the device authentication sheet | stay on the confirm screen, let them try again |
| `NOT_SENT` | — | `AUTH_FAILED` | device authentication did not succeed | stay on the confirm screen |
| `NOT_SENT` | — | `AUTH_UNAVAILABLE` | the device has no passcode and no biometrics | send the customer to Settings |
| `NOT_SENT` | — | `ONLINE_REQUIRED` | the token has run out of payment keys | ask the user to go online; the SDK refreshes the token |
| `NOT_SENT` | — | `TOKEN_NOT_ACTIVE` | the token is not active (e.g. suspended by the issuer) | show the token's state |
| `NOT_SENT` | — | `AMOUNT_EXCEEDS_CARD_LIMIT` | the amount is larger than this token can pay in one go | offer a smaller amount or another token |
| `NOT_SENT` | — | `DEVICE_NOT_BOUND` | the token was added on another device | remove the token and add it again on this phone |
| `NOT_SENT` | — | `MERCHANT_NOT_ACTIVE` | the merchant account is not active | contact support |
| `NOT_SENT` | — | `MERCHANT_PROFILE_INCOMPLETE` | the merchant's account details are missing | finish merchant setup |
| `NOT_SENT` / `FAILED` | — | `MISSING_MANDATORY_CONFIG` | no merchant is registered on this device (any merchant call), or terminal / merchant config is missing | register the merchant / pass the config |
| `NOT_SENT` | — | `MODE_REFUSED` | the other mode's payment is in progress | wait for it to finish |
| `NOT_SENT` | — | `CARD_READ_FAILED` | token tap: the token could not be read, so the payment ended before anything was sent | ask the customer to tap again; same order ID |
| `NOT_SENT` | — | `TRANSACTION_IN_PROGRESS` | token tap: another payment is already armed or in flight on this device | finish or cancel it first |
| `NOT_SENT` | — | `NO_ACTIVE_CARD` | wallet: no token is set as active (e.g. `wallet.showQrToPay`) | ask the user to choose a token |
| `NOT_SENT` | — | `CARD_CANNOT_SHOW_QR` | wallet: the active token can't produce a QR | use another token or tap |
| `NOT_SENT` | — | `CARD_CANNOT_PAY` | wallet scan-to-pay: the active token's material can't make a payment | remove the token and add it again |
| `FAILED` | — | `NO_RESPONSE_RECEIVED` / `UPSTREAM_ERROR` | **reads only** (bank lists, eligibility, token status, softpos status): sent, no usable answer | retry as is — a read changes nothing |
| `NOT_SENT` / `FAILED` | — | `SDK_INTERNAL_ERROR` | the SDK failed before sending (or, on a call checked on the phone, inside itself) | report to support; retry with the same order ID |
| `PENDING` | `68` | `NO_RESPONSE_RECEIVED` | the request was sent but no answer came back (timeout, connection lost) | wait; the SDK resolves it |
| `PENDING` | `06` | `UPSTREAM_ERROR` | Veyra answered with an error or something unreadable | wait; the SDK resolves it |
| `PENDING` | — | `SDK_INTERNAL_ERROR` | the SDK failed after sending | wait; the SDK still resolves the payment |
| `FAILED` | — | `NO_RESPONSE_RECEIVED` / `UPSTREAM_ERROR` | **add-token only**: no answer after sending | start a new digitisation |
| `FAILED` | — | `CARD_NOT_FOUND` | `setActiveToken`: no token with that reference is in this wallet | pass a `tokenUniqueReference` from `getTokens()` |
| `FAILED` | — | `NFC_DISABLED` | `openPaySession`: NFC is switched off (Android) | ask the user to turn NFC on, then open again |
| `FAILED` | — | `NFC_UNAVAILABLE` | `openPaySession`: no NFC on this device — always on iOS, which cannot pay by tap | offer the QR rails |
| `FAILED` | — | `MODE_REFUSED` | `openPaySession`: a SoftPOS payment is in progress (Android) | open again when it ends |
| `FAILED` | — | `SCREEN_NOT_ACTIVE` | `openPaySession`: no screen is in front (Android) | open it from the live pay screen |
| `FAILED` | — | `CARD_DATA_MISSING` | `setActiveToken` (Android): the token is listed but its payment data is not on this phone | remove the token and add it again |
| `FAILED` | — | `INVALID_RECEIPT` | `processReceipt`: not a Veyra receipt QR, or a field is missing or unreadable | ask for the merchant's receipt QR |
| `FAILED` | — | `RECEIPT_NOT_FROM_THIS_WALLET` | `processReceipt`: no payment made by this wallet matches it | tell the customer it is not their receipt |
| `FAILED` | — | `RECEIPT_MISMATCH` | `processReceipt`: amount, currency, date, merchant, reference or credit transaction id disagree with this wallet's record | don't store or show it as proof |
| `FAILED` | — | `PAYMENT_NOT_CONFIRMED` | `processReceipt`: the payment's outcome is not confirmed yet | scan again shortly |
| `FAILED` | — | `RECEIPT_FOR_ANOTHER_TRANSACTION` | `processReceipt` with `expectedHash`: the receipt is for another transaction | open the scan from the right transaction |
| `FAILED` | — | `UNRECOGNISED_RESPONSE_CODE` | **add-token only**: the Veyra token service answered with a code this SDK version doesn't know; the token was discarded, nothing stored | start a new add-token; update the SDK if it persists |

**`NO_NETWORK_CONNECTION` vs `SDK_UNABLE_TO_CONNECT` vs `ONLINE_REQUIRED`.** All three end with
"get online", and they need different copy:

- **`NO_NETWORK_CONNECTION`** — the *phone* has no connection. Nothing recovers until the user
  reconnects.
- **`SDK_UNABLE_TO_CONNECT`** — the phone is online, but the connection to Veyra could not be
  opened. The user's connection is not the problem; try again shortly.
- **`ONLINE_REQUIRED`** — the *token* has run out of payment keys. The phone is usually online
  already; the SDK refreshes the token itself, typically within seconds. A token state, not a
  network state.

**`NOT_AUTHENTICATED`.** With a `VeyraAssertionProvider` it usually means nobody is signed in to
your app — send the user to sign-in, then retry. The SDK never falls back to another connection
mode (§4.2).

**Token-read failures — "token not supported, tap again".** When a tapped token cannot be read, the
reader normally stays armed and you get the `unsupportedCard` / `cardContactLost` tap events — no
`result` event fires. Give the merchant one message — "Token not supported — try another token" —
and keep the waiting screen up. When a token-read failure does end the payment, the `result` is
`NOT_SENT` / `CARD_READ_FAILED`: nothing was sent, so ask for another tap and keep the same order
ID. The `message` names the token-level cause for support; a support log may quote the Android
native code behind it: `NO_NFC_TAG`,
`NFC_CONNECTION_FAILED`, `APPLICATION_SELECTION_FAILED`, `NO_COMBINATION_RESULT`,
`NO_AID_SELECTED`, `NO_GPO_RESULT`, `GPO_FAILED`, `READ_RECORDS_FAILED`,
`PROCESSING_RESTRICTIONS_FAILED`, `CID_VALIDATION_FAILED`, `NO_FINAL_CID`, `GENERATE_AC_FAILED`,
`NO_CRYPTOGRAM_RESULT`, `CDA_FAILED_TC`, `CDA_FAILED_AAC`, `NO_TTQ_IN_PDOL` (the token does not ask
for the terminal transaction qualifiers) or `TC_NOT_SUPPORTED` (the token approved offline; this
product authorises online only). Never end the sale on one.

**A connect timeout is `PENDING`, not `NOT_SENT`.** The request may have been delivered and only
the reply lost. Only a connection that provably never opened is `NOT_SENT` (on a payment or a
digitisation; any other call answers `FAILED` / `SDK_UNABLE_TO_CONNECT`).

#### The triple is the same on every Veyra service

The triple is not payment-only. Every Veyra service the SDK talks to — the Veyra payment gateway,
the Veyra token service, and through them the switch and the issuer's gateway — answers with the
same fields: `responseStatus` (`APPROVED` / `DECLINED` / `FAILED` / `PENDING`, and on payments `ACCEPTED` and
`RETRY`) and `responseStatusReason`, plus a human `message`. **Payments** also carry `responseCode`, an
ISO 8583-style code. **Add-token** carries its own decision in `responseCode`: `'APPROVED'`,
`'APPROVE_REQUIRE_AUTH'` or `'DECLINED'` (not an ISO number). Other non-payment calls carry no
`responseCode`. The SDK passes all of these to your app unchanged. Tables B–D list them by
service.

#### Table B — Payments (Veyra payment gateway; codes from the bank, the issuer's gateway and the switch)

The same vocabulary is used on every rail — contactless tap, both QR rails, the settlement leg and
every status lookup. One code always means one reason.

| Code | Status | Reason | Meaning | What your app does |
|---|---|---|---|---|
| `00` | `APPROVED` | `APPROVED` | approved | complete |
| `05` | `DECLINED` | `DO_NOT_HONOR` | the bank refused without a specific reason | show it; another payment method |
| `07` | `RETRY` | `ACCOUNT_VALIDATION_FAILED` | the beneficiary account failed validation, so the debit was never requested; nothing was charged | check the merchant's account details, then retry with the **same** order ID |
| `14` | `DECLINED` | `INVALID_TOKEN` | the token is not valid | the customer should re-add the token |
| `21` | `RETRY` | `NAME_ENQUIRY_FAILED` | the beneficiary account lookup could not be completed, so the debit was never requested; nothing was charged | check the merchant's account details, then retry with the **same** order ID |
| `51` | `DECLINED` | `INSUFFICIENT_FUNDS` | not enough funds | another payment method |
| `54` | `DECLINED` | `EXPIRED_CARD_OR_TOKEN` | the token has expired | re-add the token |
| `58` | `DECLINED` | `DOMAIN_RESTRICTION_FAILED` | the token can't be used this way (wrong channel / domain) | another payment method |
| `61` | `DECLINED` | `LIMIT_EXCEEDED` | an amount limit was exceeded | smaller amount |
| `63` | `DECLINED` | `SUSPECTED_FRAUD` | refused by risk checks | don't retry |
| `65` | `DECLINED` | `VELOCITY_LIMIT_EXCEEDED` | too many payments in a short time | try later |
| `09` | `PENDING` | `TRANSACTION_IN_PROCESS` | still being processed | wait |
| `09` | `PENDING` | `TRANSACTION_IN_PROCESS_ESCALATED` | a person is reconciling it | show "we're looking into this"; the SDK re-checks less often |
| `09` | `ACCEPTED` | `ACCEPTED` | The bank debited the customer and queued the credit to the merchant's bank. **Not final** | Show "payment accepted"; a merchant waits for `APPROVED` before releasing goods. No receipt or credit confirmation yet; never take another payment for the order. The SDK keeps checking |
| `09` | `ACCEPTED` | `TRANSACTION_IN_PROCESS_ESCALATED` | An accepted payment that a person is now reconciling. Still accepted, still not final | Show "we're looking into this"; the SDK re-checks less often |
| `22` | `FAILED` | `CREDIT_FAILED` | An accepted payment's credit to the merchant's bank failed, and the customer's debit was reversed | Say the payment did not complete. No money was kept; the order can be paid again with the same order ID |
| `68` | `PENDING` | `NO_RESPONSE_RECEIVED` | a hop timed out | wait |
| `06` | `PENDING` | `UPSTREAM_ERROR` | a hop answered with an error | wait |
| `96` | `PENDING` | `SYSTEM_MALFUNCTION` | the Veyra payment gateway hit an internal error while processing | wait; the SDK resolves it |
| `12` | `RETRY` | `QR_EXPIRED` | QR payments: the payment code expired; nothing was charged | show a new QR for the **same** order |
| `12` | `RETRY` | `QR_ALREADY_USED` | Customer QR (SoftPOS `chargeCustomerQr`): the customer's QR was already used for a payment, by this merchant or any other. Nothing was charged, and nothing about the earlier payment is returned. `12` is shared with `QR_EXPIRED`: the reason says which | ask the customer to show a new QR, then charge it with the **same** order |
| `12` | `RETRY` | `QR_ALREADY_USED` | Merchant QR (wallet `payScannedContext`): the merchant's QR was already used by another token. Nothing was charged, and nothing about the other payment is returned | ask the merchant for a new QR |
| `13` | `RETRY` | `AMOUNT_MISMATCH` | QR payments: amount or currency doesn't match the code; nothing was charged | show a new QR for the **same** order |
| `25` | `RETRY` | `UNABLE_TO_LOCATE_RECORD` | a status lookup found no such payment, so nothing was debited | the order can be paid — use the **same** order ID |
| `30` | `RETRY` | `INVALID_REQUEST` (or a more specific reason: `CALLER_NOT_AUTHORISED`, `DEVICE_ATTESTATION_FAILED`, `DEVICE_NOT_REGISTERED`) | the gateway refused the request before sending it on; nothing was charged | fix the request, then retry the **same** order. `DEVICE_NOT_REGISTERED`: the payment came from a phone other than the merchant's registered one — update the merchant from this phone (which re-registers it), then retry |
| `91` | `RETRY` | `ISSUER_SWITCH_NOT_AVAILABLE` | Veyra could not connect to the next hop, so the debit was never requested; nothing was charged | try again shortly with the **same** order ID |
| `94` | `FAILED` | `DUPLICATE_MERCHANT_ORDER_ID` | this merchant order ID is held by an attempt that is approved or still pending; `originalPayment` carries that attempt | do not take another payment for the order, and offer no retry. `originalPayment.responseStatus` `'PENDING'`: "A payment for this order is still being confirmed"; otherwise "This order is already paid" (§7.3) |

**Payment status lookup** (`softpos.refreshTransactionStatus`, `wallet.refreshTransactionStatus`,
and the SDK's own background checks) returns the stored payment's triple from this table on
`value`, or `25` / `RETRY` / `UNABLE_TO_LOCATE_RECORD` when Veyra has no such payment — nothing was
debited, and the order can be paid. If the lookup itself fails, it resolves
with `failureReason`, the SDK leaves the payment as it was and tries again — a failed lookup is
never the payment's outcome (§9.4).

**An unknown code is not a decline.** Read the status. If that is unrecognised too, treat the
payment as unresolved and look it up, rather than reporting a refusal.

#### Table C — Veyra token service (wallet: add-token, activation, token lifecycle)

Wallet API only. No `responseCode` except on add-token.

| Call | Status | Code | Reason | Meaning / what your app does |
|---|---|---|---|---|
| Add token (`wallet.digitise`) | `APPROVED` | `APPROVED` | — | the token is added and active |
| Add token | `APPROVED` | `APPROVE_REQUIRE_AUTH` | — (or the identity mismatch, below) | added, but the customer must activate it — run activation with the returned `activationMethods` (§6.2) |
| Add token | `DECLINED` | `DECLINED` | the issuer's reason (below) | the issuer refused this account; show the reason |
| Add token | `DECLINED` | `DECLINED` | `SUSPECTED_FRAUD` | Veyra's fraud checks refused this add-token before anything was created; no token is stored. Don't retry automatically; tell the customer the token can't be added and to contact their bank |
| Add token | `FAILED` | — | `INTERNAL_ERROR` | the Veyra token service could not complete it; start a new add-token |
| Add token | `FAILED` | — | `NO_RESPONSE_RECEIVED` / `UPSTREAM_ERROR` | no answer (Table A). The token may have been created without reaching the phone: switch it off with `wallet.deactivateDigitise(result.clientRequestId)`, then start a new add-token |
| Activation code request (`wallet.requestActivationCode`) | `FAILED` | — | `TOKEN_NOT_FOUND`, `ACTIVATION_LOCKED`, `CODE_REQUEST_RATE_LIMITED`, `ACTIVATION_FAILED` | can't send a code now; locked / rate-limited → wait or contact the issuer |
| Activation code verify (`wallet.activate`) | `FAILED` | — | `CODE_INVALID`, `CODE_EXPIRED`, `MAX_ATTEMPTS_EXCEEDED`, `NO_PENDING_ACTIVATION`, `TOKEN_NOT_ACTIVATABLE`, `ACTIVATION_LOCKED`, `TOKEN_NOT_FOUND`, `ACTIVATION_FAILED` | wrong / expired code → ask again (`attemptsRemaining` says how many are left); max attempts or locked → remove the token and add it again (`recommendDelete`) |
| Token status (`wallet.tokenStatus`) | `FAILED` | — | `TOKEN_NOT_FOUND` | the token isn't known to the token service |
| Token remove (`wallet.deactivateToken`) | `FAILED` | — | `TOKEN_NOT_FOUND`, `TOKEN_STATE_CONFLICT` | the token isn't known, or the change isn't allowed from its current state — the token was **not** removed |
| Token remove (`wallet.deactivateToken`) | `PENDING` | — | `NO_RESPONSE_RECEIVED` / `UPSTREAM_ERROR` | sent, no usable answer — read `tokenStatus` before trying again |
| Add token | `FAILED` | `DECLINED` | `BVN_REQUIRED` | No BVN was sent and your payment app provider is not registered as the account issuer; nothing was created. Collect the customer's BVN and add the token again |
| Add token | `FAILED` | — | `DUPLICATE_CLIENT_REQUEST_ID` | This `clientRequestId` was already used for an add token; nothing was created. Send a new one (or leave it unset so the SDK generates one) |
| Switch off a lost add token (`wallet.deactivateDigitise`) | `APPROVED` | — | — | The token the add token created was switched off (or already was); `tokenUniqueReference` names it. Let the customer add the token again |
| Switch off a lost add token | `FAILED` | — | `NO_TOKEN_CREATED` | The add token ended before a token was created — nothing to switch off |
| Switch off a lost add token | `FAILED` | — | `DIGITISATION_NOT_FOUND` | No finished add token with that id from this phone; one still running is not found until it ends — call again after a minute |
| Switch off a lost add token | `FAILED` | — | `TOKEN_STATE_CONFLICT` | The token's status does not allow it to be switched off |
| Switch off a lost add token | `PENDING` | — | `NO_RESPONSE_RECEIVED` / `UPSTREAM_ERROR` | Sent, no usable answer — call again; a repeat is harmless |
| Bank lookup (`wallet.getBanks(accountNumber)`, `wallet.verifyAccount`) | `FAILED` | — | `INVALID_ACCOUNT_NUMBER` | check the account number |

The two activation calls carry `responseStatus` / `responseStatusReason` like every other call,
and keep their typed **`failureCode`** beside `status: 'SUCCESS' | 'FAILURE'` — on a `FAILED`
call the two reasons are the same value. Branch on `failureCode` for the activation-specific
cases (§6.2); a call that never reached Veyra is `'FAILED'` with a `responseStatusReason`
(`NO_NETWORK_CONNECTION`, `NOT_AUTHENTICATED`…) and no `failureCode`.

The SDK refreshes a token's payment keys itself; that call's result is not returned to your app.
You see it as token state instead — `Token.requiresOnline`, `wallet.observeTokenKeyStateChanged` and
`wallet.observeTokenStatusChanged` (§8.1). An expired token is never refreshed: the customer adds it
again.

#### Table D — Veyra payment gateway, non-payment calls (merchant: registration and QR codes)

Merchant API only. The gateway's refusals below are `FAILED`; no `responseCode`. A refusal on the
phone (Table A — e.g. `MISSING_MANDATORY_CONFIG` with no merchant registered, `INVALID_REQUEST` for
a field the phone refused before sending) is `FAILED` with that reason too — except
`createPaymentContext`, a payment, where it is `NOT_SENT` — and, for the calls that change
something (`register`, `activate`, `deactivate`, `updateMerchant`, `createPaymentContext`), `PENDING`
when sent with no usable answer (§7.1, §7.3).

| Call | Reasons | What your app does |
|---|---|---|
| Merchant registration (`softpos.register`) | `MERCHANT_TYPE_REQUIRED`, `MERCHANT_NAME_REQUIRED`, `EMAIL_ADDRESS_REQUIRED`, `PHONE_NUMBER_REQUIRED`, `ACCOUNT_NUMBER_REQUIRED`, `ADDRESS_LINE_1_REQUIRED`, `CITY_REQUIRED`, `BANK_INSTITUTION_CODE_REQUIRED`, `PAYMENT_APP_PROVIDER_ID_REQUIRED`, `CAC_NUMBER_REQUIRED`, `BVN_REQUIRED` (no BVN, and your payment app provider is not registered as the account issuer) | ask for the missing field |
| Merchant update / status / activate / deactivate (`softpos.update`, `refreshStatus`, `activate`, `deactivate`) | `MERCHANT_ID_REQUIRED`, `MERCHANT_NOT_FOUND`, `INVALID_REQUEST` (the change is not allowed from the current state), `BVN_REQUIRED` (update only: the merchant would be left with no BVN, and your payment app provider is not registered as the account issuer) | fix the request / check the merchant's state |
| QR payment code creation (`softpos.createPaymentContext`) | `AMOUNT_REQUIRED`, `MERCHANT_NOT_FOUND`, `INVALID_REQUEST`, `DUPLICATE_MERCHANT_ORDER_ID` (includes the original payment), `DEVICE_NOT_REGISTERED` (not the merchant's registered phone) | fix the request; for a duplicate the order is paid or still being confirmed — take no further payment for it (§7.3); for `DEVICE_NOT_REGISTERED` update the merchant from this phone first |

#### Generic fallbacks (any Veyra service, any call)

`INVALID_REQUEST`, `NOT_FOUND`, `INTERNAL_ERROR` and `AUTHENTICATION_FAILURE`, with status
`FAILED`, are used when nothing more specific applies. Show the message.

#### Add a token — the issuer's reasons

`wallet.digitise` and `wallet.verifyAccount` carry the issuer's decision and the call's status
separately. Keep them apart:

| What you read | Values | What it tells you |
|---|---|---|
| `responseCode` | `'APPROVED'` / `'APPROVE_REQUIRE_AUTH'` / `'DECLINED'` (anything else ⇒ the token is **discarded**) | The **issuer's decision** about this account and device |
| `responseStatus` | one of the statuses in §9.2 | What the **call** did. `DECLINED` = it ran and the answer is no; `FAILED` = nothing was decided about the account (including a request that never reached Veyra) |
| `responseStatusReason` | the cause — `'ACCOUNT_NAME_MISMATCH'`, `'ACCOUNT_BLOCKED'`, `'INVALID_ACCOUNT_NUMBER'`, … | **Why** — the field to branch on |
| `message` | free text | The same cause, worded for a human. Display it; never match on it |

The issuer states a cause for every non-approval. The tables below are the causes it states today.
**Keep a default branch**: a cause added after your build reaches you unchanged.

**Identity did not match — these ask for step-up rather than refusing** (`APPROVE_REQUIRE_AUTH`,
so run the activation flow with the returned `activationMethods`):

| Cause | The `message` you receive |
|---|---|
| `ACCOUNT_NAME_MISMATCH` | "Account name does not match; step-up authentication required" — on the earlier availability check it is the plain "Account name does not match" |
| `BVN_MISMATCH` | "BVN does not match; step-up authentication required" |
| `ACCOUNT_NOT_LINKED_TO_BVN` | "Account is not linked to the supplied BVN; step-up authentication required" |
| `ACCOUNT_ADDRESS_MISMATCH` | "Account address does not match; step-up authentication required" |

A mismatch usually means the details your app sent do not match the bank's record. The account
holder name, address and BVN you pass are compared with the bank's records, so check what you
collected before telling the customer their bank has a problem.

**The token service refused the request before asking the issuer** (`FAILED`, code `DECLINED` —
nothing was created):

| Cause | The `message` you receive |
|---|---|
| `BVN_REQUIRED` | "BVN is required for this payment app provider" — no `bvn` was sent and your payment app provider is not registered as the account issuer. Collect the customer's BVN and add the token again |

**The account cannot be tokenised** (`DECLINED` — the flow ends):

| Cause | The `message` you receive |
|---|---|
| `ACCOUNT_TYPE_NOT_ALLOWED` | "Account type is not permitted for token digitisation" |
| `JOINT_ACCOUNT_NOT_ALLOWED` | "Joint accounts are not permitted for token digitisation" |
| `ACCOUNT_INACTIVE` | "Account is not active" |
| `ACCOUNT_BLOCKED` | "Account is blocked" |
| `ACCOUNT_CLOSED` | "Account is closed" |
| `ACCOUNT_DND` | "Account has a Do Not Digitise flag" |
| `ACCOUNT_DNC` | "Account has a Do Not Contact flag" |
| `UNKNOWN_ACCOUNT` | "Unable to retrieve account details" |

**This device, wallet or product is not permitted** (`DECLINED` — retrying the same way cannot help):

| Cause | The `message` you receive |
|---|---|
| `DEVICE_NOT_ALLOWED` | "Device type is not permitted" |
| `DEVICE_REGION_NOT_ALLOWED` | "Device region is not permitted" |
| `WALLET_NOT_ALLOWED` | "Wallet is not permitted" |
| `TOKEN_REQUESTOR_NOT_ALLOWED` | "Token requestor is not permitted" |
| `STORAGE_TECH_NOT_ALLOWED` | "Storage technology is not permitted" |
| `ACCOUNT_SOURCE_NOT_ALLOWED` | "Account number source is not permitted" |
| `PAYMENT_APPLICATION_NOT_ALLOWED` | "Payment application is not permitted" |
| `TOKEN_TYPE_NOT_ALLOWED` | "Token type is not permitted" |
| `CUSTOMER_ID_NOT_ALLOWED` | "Customer identifier is not permitted" |
| `MAX_ACTIVE_TOKENS_EXCEEDED` | "Maximum number of active tokens has been exceeded" — the customer must remove a token before adding another |
| `NO_VALID_ACTIVATION_METHOD` | "No valid activation method is available" — the issuer has no way to reach this customer for step-up |

**Risk refused it** (`DECLINED`):

| Cause | The `message` you receive |
|---|---|
| `RISK_SCORE_BELOW_THRESHOLD` | "Risk score exceeds the configured threshold" |
| `WALLET_PROVIDER_DEVICE_SCORE_TOO_LOW` | "Wallet provider device score is too low" |
| `WALLET_PROVIDER_ACCOUNT_SCORE_TOO_LOW` | "Wallet provider account score is too low" |
| `WALLET_PROVIDER_ACCOUNT_NOT_RECOGNISED` | "Wallet provider account could not be recognised" |

The last three are scored partly from what **your app** supplies — the device and account trust
scores, the recommendation and its reasons, and the wallet account identifier (pass the account's
registered email or phone, never an internal id: the issuer hashes it and compares it with its own
record, so a value the bank does not hold matches nothing and costs the digitisation its identity
signal).

Anything else — including a cause added after your build — arrives as "Account is not eligible for
tokenisation" / "Account is not available for tokenisation". Show the message; never assume a
specific cause from a `DECLINED` alone.

### 9.3 The retry rule — which merchant order ID

An order can have several attempts. Its merchant order ID can be used again **until the order is
paid or possibly paid** — that is what stops a double charge.

| Outcome of the last attempt | Retry? | With which merchant order ID? |
|---|---|---|
| `NOT_SENT` (payments only) | Yes, once the reason is fixed (connect, authenticate, tap again…) — except `CANCELLED`, which was your own choice | The **same** one |
| `RETRY` | Yes, once the reason is fixed (`30`: fix the request; `12` / `13`: show a new QR; `07` / `21`: check the merchant's account details; `91`: try again shortly) | The **same** one |
| `DECLINED` | Not automatically; another token or method is the customer's choice | The **same** one is accepted |
| `FAILED` | Only after fixing what the reason names — **never** for `DUPLICATE_MERCHANT_ORDER_ID` (the order is paid or still being confirmed) | The **same** one is accepted, except after `94` |
| `PENDING` | **Never** — wait for the SDK to resolve it | — (a new attempt is refused `94`) |
| `ACCEPTED` | **Never** — the customer was debited. Wait for the SDK to report `APPROVED` or `FAILED` | — (a new attempt is refused `94`) |
| `APPROVED` | — the order is paid | — (a new attempt is refused `94`); a new sale gets a new one |

**How Veyra decides what state an order is in.** With several attempts per order, "the latest
attempt" is not enough — a later attempt must never hide an earlier one that was paid or may have
been. Veyra applies one precedence rule over all of an order's attempts:

| Rank | Rule | The order is… |
|---|---|---|
| 1 | any attempt `APPROVED` | **`APPROVED`** — paid |
| 2 | otherwise, any attempt `ACCEPTED` | **`ACCEPTED`** — debited; waiting for the credit to be approved |
| 3 | otherwise, any attempt `PENDING` (including one still in flight) | **`PENDING`** — may be paid |
| 4 | otherwise, the **latest** attempt | its status: `DECLINED`, `FAILED` or `RETRY` (token A declined, then token B ended `RETRY` → the order reads `RETRY`) |
| 5 | no attempts | `RETRY` / `25` / `UNABLE_TO_LOCATE_RECORD` — nothing was debited; the order can be paid |

The attempt that sets the order's status (the approved one, else the accepted one, else the pending one, else the latest)
is the **deciding attempt**. The same rule decides whether a new attempt is accepted (refused `94`
at ranks 1 and 2, accepted at 3 and 4) and which attempt a `94` refusal carries as
`originalPayment`. If you show an order's status from your merchant history (§7.4), where each
attempt is its own row, apply the same rule to the rows sharing a `merchantOrderId` — branch on the
order's status, not on the newest row. `softpos.paymentStatus(merchantOrderId)` (§7.6) applies the
rule for you, including to attempts this device never recorded.

Add-token has no order ID: a `FAILED` or `NOT_SENT` digitisation is simply started again. A call
that is neither a payment nor a digitisation has no reference to keep: a `FAILED` answer just means
fix the reason and try again. The
sample's `GetPaidScreen` keeps the order ID after a `NOT_SENT`, `RETRY`, `DECLINED` or `FAILED`
outcome (`orderIdForAttempt()` reuses it, `attemptEnded(status)` keeps or drops it via
`keepsOrderId`) on all three merchant rails (tap, softpos QR, customer QR), and drops it after
`APPROVED`, `ACCEPTED`, `PENDING` or a status it doesn't know; see the code in §9.2 and §7.5.

### 9.4 Reads — `VeyraLookup<T>`

A status check, a credit check and a QR poll are **reads**: they ask about something that already
exists and change nothing about it. They resolve a `VeyraLookup<T>`, not an outcome:

```ts
interface VeyraLookup<T> {
  value: T | null;               // the answer; for a refresh, the stored row as it now stands
  failureReason: string | null;  // why the check could not be made; null when it was made
  message: string | null;        // a human-readable description of the failure, for logs
  checked: boolean;              // true when the check was made and answered (failureReason is null)
}
```

| Call | `value` |
|---|---|
| `softpos.contextStatus(txRef)` | `PaymentContextStatus` — the QR's `state`; `null` when the poll could not be made |
| `softpos.refreshTransactionStatus(ref)` / `refreshCreditConfirmation(ref)` | `MerchantTransaction` — `null` when this device has no such reference |
| `softpos.paymentStatus(merchantOrderId)` | `OrderPaymentStatus` — the order's status; with a `failureReason`, what this device holds (`null` when nothing) |
| `wallet.refreshTransactionStatus(hash)` / `refreshCreditConfirmation(hash)` | `TransactionSummary` — `null` when no row on this device carries that hash |

- **A read is never `PENDING`, and has no status of its own.** When it is about a payment, the
  payment's status is inside `value` (`status` / `authorizationStatus`; for an order lookup, the
  order's `responseStatus`, which can itself be `'PENDING'`).
- **A failed read never changes the payment.** `failureReason` (`NO_NETWORK_CONNECTION`,
  `SDK_UNABLE_TO_CONNECT`, `NOT_AUTHENTICATED`, `UPSTREAM_ERROR`…) says why the check could not be
  made; `value` is then what the device already holds, if anything. Show the message and leave the
  row (or the QR) as it was — never report it as the payment failing.
- **Retrying a read as is is always safe** — it changes nothing.

```ts
const { value, failureReason, message } = await softpos.refreshTransactionStatus(reference);
if (failureReason) {
  showNote(message ?? failureReason);       // e.g. offline — the row is unchanged, still pending
} else if (value?.status === 'PENDING') {
  showNote('Still processing');             // asked; not settled yet — don't loop
} else if (value?.status === 'ACCEPTED') {
  showNote('Still accepted - waiting for approval');
} else if (value) {
  showRow(value);                           // settled: APPROVED / DECLINED / FAILED
}
```

The other reads — `wallet.getBanks`, `softpos.getBanks`, `wallet.verifyAccount`,
`wallet.tokenStatus`, `softpos.refreshStatus`, `softpos.inspectCustomerQr` — do carry
`responseStatus`, because their answer is a decision (a list, an eligibility, a status). They
follow the same rule: never `PENDING`, and retrying as is is safe.

### Migrating from 3.0.0 — Setup

Setup takes the same arguments in the same order on Android, iOS and React Native:
`(customerId, config, provider)`.

| 3.0.0 | 3.0.1 |
|---|---|
| `Veyra.initialize({ customerId, provider, softpos, wallet })` | `Veyra.initialize(customerId, { softpos, wallet }, provider)` |
| `VeyraConfig` type | `VeyraSdkConfig` (`{ softpos, wallet }`); `customerId` and `provider` are arguments |

### Migrating from 3.0.0 — Wallet

The wallet now uses the same names as the Android and iOS SDKs. Tokens are *tokens*, identified by
`tokenUniqueReference`, and every listener follows one pattern: `observeX(listener)` returns a
subscription, and `stopObservingX()` removes every listener of that kind.

| 3.0.0 | Now |
|---|---|
| `wallet.getCards()` → `Card[]` | `wallet.getTokens()` → `Token[]` |
| `wallet.getActiveCard()` → `Card \| null` | `wallet.getActiveToken()` → `Token \| null` |
| `wallet.setActiveCard(card.id)` | `wallet.setActiveToken(token.tokenUniqueReference)` |
| `Card` (with `id` and, on Android, `tokenId`) | `Token` — no `id` or `tokenId`; use `tokenUniqueReference`, now always set |
| `wallet.requestActivationCode(ref, medium, contact, reason)` | `wallet.requestActivationCode(ref, medium, reason)` — the issuer sends the code to the contact it holds for `medium` |
| `wallet.observeActivation(ref)` + `wallet.onActivationEvent(cb)` | `wallet.observeActivation(ref, onActivated, onTimeout, onError?)` — the callbacks for that token, fired once; `stopActivationObserver(ref)` drops them |
| `wallet.onTapEvent(cb)` | `wallet.observeTapEvents(cb)` / `stopObservingTapEvents()` (Android only, as before) |
| tap event `activationFailed` | Removed — `setActiveToken` already answers `FAILED` / `CARD_DATA_MISSING` for that token |
| `wallet.onQrExpired(cb)` | `wallet.showQrToPay(amountMinorUnits, onExpired)` — the callback belongs to the QR it was rendered with; a new `showQrToPay` replaces it and `cancelQrExpiry()` clears it |
| `wallet.onTokenStatusChanged(cb)` | `wallet.observeTokenStatusChanged(cb)` / `stopObservingTokenStatusChanged()` |
| `wallet.onTransactionResolved(cb)` | `wallet.observeTransactionResolved(cb)` / `stopObservingTransactionResolved()` |
| `wallet.onCardKeyStateChanged(cb)` | `wallet.observeTokenKeyStateChanged(cb)` / `stopObservingTokenKeyStateChanged()` (3.0.1 — see below) |
| `wallet.onPaymentRefusal(ref, cb)` | `wallet.observePaymentRefusals(ref, cb)` / `stopObservingPaymentRefusals(ref)` |
| — | new: `wallet.getToken(ref)`, `wallet.hasActivationObserver(ref)`, `wallet.getPaymentApplicationInstanceId()` |

### Migrating from 3.0.0 — type and field names

In 3.0.1 the type and field names match the Android and iOS SDKs. The old names are removed, not
deprecated. Amounts are `amountMinorUnits` (a number), currencies are `currencyCode` — ISO 4217
numeric, three digits (`'566'`) — and every outcome states `responseStatus`: it is never `null`.

| 3.0.0 | 3.0.1 |
|---|---|
| `TapResult.status` (deprecated alias) | removed — read `TapResult.responseStatus` |
| `TapResult.amountDisplay` (a string) | `TapResult.amountMinorUnits` (a number) |
| `TapResult.responseStatus` could be `null` | never `null` |
| `VeyraLookup<T>` `{ value, failureReason, message }` | gains `checked` — `true` when the check was made and answered |
| `ScannedCustomerQr.currencyNumeric` | `ScannedCustomerQr.currencyCode` |
| `StoredMerchant` | gains `bvn` and `cacNumber` |
| `MerchantRegistrationResult.responseStatus`, `CustomerQrChargeOutcome.responseStatus` could be `null` | never `null` |
| `Token.isActive` (on iOS it meant "selected") | `Token.isActive` means activated and can pay, on both platforms; new `Token.isSelected` is the token payments use |
| `CardStatus` | `TokenStatus` |
| `CardKeyStateEvent` | `TokenKeyStateEvent` |
| `wallet.observeCardKeyStateChanged(listener)` / `stopObservingCardKeyStateChanged()` | `wallet.observeTokenKeyStateChanged(listener)` / `stopObservingTokenKeyStateChanged()` |
| `CardSelection` (from `setActiveToken`) | `TokenSelection` |
| `WalletPaymentRefusal.tokenId` | removed — use `tokenUniqueReference` |
| `WalletTapEvent.tokenId` (`transactionStarted`, `transactionCompleted`) | `WalletTapEvent.tokenUniqueReference` |
| `ScanInspection.currencyNumeric` (verified) | `ScanInspection.currencyCode` |
| `PaymentQr.currencyNumeric` | `PaymentQr.currencyCode` |
| `PaymentOutcome.responseStatus` could be `null` | never `null`; gains `creditTransactionId` and `isCreditConfirmationSupported` |
| `TransactionSummary.transactionCurrencyCode` | `TransactionSummary.currencyCode` (three digits); gains `tokenUniqueReference` |
| `TransactionReceipt.totalAmountMinorUnits` (a string) | `TransactionReceipt.totalAmountMinorUnits` (a number) |
| `TransactionReceipt.currency` | `TransactionReceipt.currencyCode` |
| `ActivationCodeResponse`, `ActivateResponse` | gain `failureCodeRaw` (the failure code exactly as sent); `ActivateResponse` also gains `recommendDeleteRaw` |
| `responseStatus` could be `null` on `VerifyAccountResponse`, `DigitiseResult`, `ActivationCodeResponse`, `ActivateResponse`, `TokenStatusUpdateResponse` | never `null` |
| `VeyraWalletConfig` | gains `cdcvmAllowDeviceCredential`, `cdcvmPayTitle`, `cdcvmPaySubtitle`, `cdcvmShowQrTitle`, `cdcvmShowQrSubtitle` (§6.5) |

`VeyraError` codes, `VeyraEnvironment`, `Bank` and `ResponseStatus` keep their React Native names;
the native SDKs now use the same ones.

### 9.5 Migrating from 2.x

3.0.0 changes how every call reports what happened. The rules above are the whole model; this is
the checklist for code written against 2.x.

**Rejections that are now outcomes.** In 2.x these rejected with a `VeyraError` whose `code` was
the cause. In 3.0.0 the promise resolves, and the cause is the outcome's `responseStatusReason`
(or a read's `failureReason`):

| 2.x rejection (`VeyraError.code`) | 3.0.0 |
|---|---|
| `VALIDATION` (a bad call argument; `field` named it) | Resolves `INVALID_REQUEST` — `NOT_SENT` on a payment or a digitisation, `FAILED` on any other call (the message names the field). An unusable `Veyra.initialize` configuration rejects `INVALID_CONFIGURATION` |
| `INVALID_REQUEST` | Resolves `INVALID_REQUEST` — `NOT_SENT` on a payment or a digitisation, `FAILED` on any other call |
| `NO_NETWORK_CONNECTION` | Resolves `NO_NETWORK_CONNECTION` — `NOT_SENT` on a payment or a digitisation, `FAILED` on any other call; on a read, `failureReason: 'NO_NETWORK_CONNECTION'` |
| `NOT_AUTHENTICATED` | Resolves `NOT_AUTHENTICATED` — `NOT_SENT` on a payment or a digitisation, `FAILED` on any other call |
| `AUTH_CANCELLED` / `AUTH_FAILED` / `AUTH_UNAVAILABLE` (`payScannedContext`, `showQrToPay`) | Resolves `NOT_SENT` with the same reason |
| `ONLINE_REQUIRED` / `AMOUNT_EXCEEDS_CARD_LIMIT` / `TOKEN_NOT_ACTIVE` / `DEVICE_NOT_BOUND` | Resolves `NOT_SENT` with the same reason (the per-token refusal event, now `wallet.observePaymentRefusals`, is unchanged) |
| `NO_ACTIVE_CARD` / `CARD_CANNOT_SHOW_QR` | Resolves `NOT_SENT` with the same reason |
| `MODE_REFUSED` | Resolves `NOT_SENT` / `MODE_REFUSED` (on a tap: a `NOT_SENT` `result` event) |
| `MISSING_MANDATORY_CONFIG` (no merchant registered) | Resolves `MISSING_MANDATORY_CONFIG` — `NOT_SENT` on the tap, `chargeCustomerQr` and `createPaymentContext`, `FAILED` on registration and status calls |
| None — new in 3.0.0. 2.x had no `DUPLICATE_MERCHANT_ORDER_ID` code and never refused a reused order ID | Resolves `FAILED` / `DUPLICATE_MERCHANT_ORDER_ID` with `originalPayment` — on `PaymentContextQr` from `createPaymentContext`, and on `TapResult` and `CustomerQrChargeOutcome` (with code `94`) for the payment rails. Tell the merchant paid vs still confirming; never offer a retry |
| `REQUEST_FAILED` (network / backend failure) | Resolves with the triple: `PENDING` (`NO_RESPONSE_RECEIVED` / `UPSTREAM_ERROR`) for a payment or a change, `NOT_SENT` for a payment or digitisation never sent, `FAILED` for a refusal, a read, or any other call never sent |
| A rejection from `inspectCustomerQr` (not a payment QR) | Resolves `FAILED` / `INVALID_REQUEST` with `qr: null` — hint and stay armed |
| A rejection from `chargeCustomerQr` (transport failure) | Always resolves `CustomerQrChargeOutcome`; offline is `NOT_SENT` / `NO_NETWORK_CONNECTION` |
| A rejection from `processReceipt` (`UNKNOWN`) | Resolves a `ReceiptScan`: `APPROVED` with `receipt`, or `FAILED` / `INVALID_RECEIPT` · `RECEIPT_NOT_FROM_THIS_WALLET` · `RECEIPT_MISMATCH` · `PAYMENT_NOT_CONFIRMED` · `RECEIPT_FOR_ANOTHER_TRANSACTION` |
| A rejection from `reconcilePendingTransactions` (`UNKNOWN`) | Resolves a `ReconcileResult`; `failureReason` set only when the reconcile could not run |
| A rejection from iOS `setActiveCard` (`UNKNOWN`, token not in the wallet) | Resolves a `TokenSelection`: `FAILED` / `CARD_NOT_FOUND` (Android also `CARD_DATA_MISSING`) |

**What still rejects:** the five setup codes — `NOT_CONFIGURED`, `NOT_SIGNED_IN`,
`INVALID_CONFIGURATION` (new: it replaces `VALIDATION` on `Veyra.initialize`), `SESSION_REQUIRED`,
`UNSUPPORTED_ON_PLATFORM` — and `UNKNOWN` for an SDK defect the bridge could not classify (§9.1).
`VeyraError.field` stays on the type, but no setup error sets it.

**Return types that changed:**

| Call | 2.x | 3.0.0 |
|---|---|---|
| `wallet.getBanks` | `Bank[]` | `BankList` — `banks` + triple |
| `softpos.getBanks` | `Bank[]` | `SettlementBankList` — `banks` + triple |
| `wallet.tokenStatus` | `CardStatus \| string` | `TokenStatusResult` — `tokenStatus` + triple |
| `wallet.checkTokenActive` | `boolean` | **removed** — `tokenStatus(ref)` and compare `tokenStatus === 'ACTIVE'` |
| `wallet.deactivateToken` | `{ tokenUniqueReference, status, message }` | `TokenStatusUpdateResponse` — gains the triple; only `'APPROVED'` removed the token |
| `wallet.showQrToPay` | `PaymentQr` (rejected when no QR could be made) | `PaymentQr` with the triple; `payload`, `tokenUniqueReference`, `transactionHash` nullable (set on `'APPROVED'`) |
| `wallet.refreshTransactionStatus` / `refreshCreditConfirmation` | `TransactionSummary \| null` | `VeyraLookup<TransactionSummary>` |
| `wallet.setActiveCard` | `void` (iOS rejected `UNKNOWN` for a token not in the wallet) | `TokenSelection` (`setActiveToken`) — `APPROVED`, or `FAILED` / `CARD_NOT_FOUND` · `CARD_DATA_MISSING` (Android) |
| `wallet.processReceipt` | `TransactionReceipt` (rejected `UNKNOWN` when refused) | `ReceiptScan` — `receipt` (set on `'APPROVED'`) + status and reason |
| `wallet.reconcilePendingTransactions` | `void` (rejected `UNKNOWN` when it could not run) | `ReconcileResult` — `checked`, `failureReason`, `message` |
| `softpos.register` | `MerchantRegistrationResult` | gains `responseStatus` / `responseStatusReason` |
| `softpos.refreshStatus` / `activate` / `deactivate` / `updateMerchant` | `MerchantStatus \| null` | `MerchantStatusResult` — `merchantStatus` + triple |
| `softpos.createPaymentContext` | `PaymentContextQr` (rejected when no QR could be made) | `PaymentContextQr` with the triple and `originalPayment`; `txRef` / `mpmPayload` nullable (set on `'APPROVED'`) |
| `softpos.contextStatus` | `PaymentContextStatus` (rejected when the poll failed) | `VeyraLookup<PaymentContextStatus>` |
| `softpos.inspectCustomerQr` | `ScannedCustomerQr` | `CustomerQrInspection` — `qr` (set on `'APPROVED'`) + triple |
| `softpos.chargeCustomerQr` | `CustomerQrChargeOutcome` (`approved` from the code, no status) | gains `responseStatus` / `responseStatusReason` / `originalPayment`; `approved` is `responseStatus === 'APPROVED'` |
| `softpos.refreshTransactionStatus` / `refreshCreditConfirmation` | `MerchantTransaction \| null` | `VeyraLookup<MerchantTransaction>` |
| `softpos.tap.start`'s `onEvent` `result` | `TapResult` with `status`; `reason` / `sdkErrorCode` untyped extras | `responseStatus`, `responseStatusReason`, `originalPayment`; `reason` / `sdkErrorCode` gone (the `status` alias is removed in 3.0.1) |
| `wallet.onTapEvent` on iOS | a listener that never fired | throws `UNSUPPORTED_ON_PLATFORM` |

`ResponseStatus` gains `'NOT_SENT'` and `'RETRY'`: add both branches wherever you switch on a
status — a `default` that treats an unknown status as pending would otherwise show a payment that
was never sent, or never sent to the bank, as "processing". `'RETRY'` is also a value of
`MerchantTransaction.status`, `TransactionSummary.authorizationStatus` and the `status` of both
transaction-resolved events (`wallet.observeTransactionResolved`, `softpos.observeTransactionResolved`).

**The merchant order ID and `RETRY`:**

- **The order ID is no longer single-use.** An order can have several attempts, and the same order
  ID is accepted until the order is `APPROVED`, `ACCEPTED` or `PENDING`; only then is a new attempt refused
  `94` / `FAILED` / `DUPLICATE_MERCHANT_ORDER_ID`, carrying the deciding attempt as
  `originalPayment` (§9.3). After `DECLINED`, `FAILED`, `RETRY` or `NOT_SENT`, retry under the
  same order ID. Drop any code that mints a new order ID because an attempt "used it up".
- **Codes that used to be `FAILED` before the bank was asked are now `RETRY`:** `30`, `12`, `13`,
  `07`, `21` and `91`. Nothing was charged; fix the reason and retry with the **same** order ID
  (Table B).
- **`25` / `UNABLE_TO_LOCATE_RECORD` on a status lookup is now `RETRY`** (was `FAILED`): no such
  payment, so the order can be paid.
- **`FAILED` now means** Veyra received the request and didn't perform it, and retrying with the
  same reference won't help — for payments, mainly `94`. It does not use up the order ID.

**Cancelling (§9.8):**

| 2.x | 3.0.0 |
|---|---|
| `softpos.tap.cancel(sessionId)` | **removed** — `softpos.cancelPayment(merchantOrderId)`, by the order ID the tap was started with. It answers a `CancelResult` and no longer stops a payment that has already been sent |
| — (a QR create or a customer-QR charge could not be cancelled) | `softpos.cancelPayment(merchantOrderId)` covers them too |
| — (scan-to-pay could not be cancelled) | `wallet.cancelPayment(merchantOrderId)`, with the inspection's `merchantOrderId` |
| — (add token could not be cancelled) | `wallet.cancelDigitise(clientRequestId)`; pass your own `clientRequestId` to `digitise` |

### 9.6 Where the codes come from

Payment outcomes travel unchanged from the bank, through the issuer's gateway, the switch and the
Veyra payment gateway, to the SDK:

```
bank → issuer's gateway → switch → Veyra payment gateway → SDK → your app
```

No hop re-interprets them, so the code your app sees is the code the bank gave. The SDK only
produces an outcome itself when it got no answer, or never sent the request (Table A).

### 9.7 Outcome types at a glance

The new and changed result types, condensed from the package's TypeScript definitions (which
carry the full documentation for every field):

```ts
type ResponseStatus = 'APPROVED' | 'ACCEPTED' | 'DECLINED' | 'FAILED' | 'PENDING' | 'RETRY' | 'NOT_SENT' | (string & {});

type CancelResult =                     // the answer to a cancel — never a call's status (§9.8)
  | 'CANCELLED' | 'TOO_LATE_TO_CANCEL_REQUEST_ALREADY_SENT' | 'TOO_LATE_TO_CANCEL_TASK_ALREADY_PROCESSED'
  | 'NO_PAYMENT_IN_PROGRESS_FOR_ORDER_ID' | 'NO_DIGITISATION_IN_PROGRESS_FOR_CLIENT_REQUEST_ID';

interface VeyraLookup<T> { value: T | null; failureReason: string | null; message: string | null; checked: boolean }

interface OriginalPayment {          // on a DUPLICATE_MERCHANT_ORDER_ID refusal only
  responseCode: string | null; responseStatus: string | null; responseStatusReason: string | null;
  amountMinorUnits: number | null; merchantTransactionReference: string | null; transactionId: string | null;
}

// Wallet
interface BankList { banks: Bank[]; responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null }
type TokenStatus = 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'PENDING_ACTIVATION' | 'DEACTIVATED';
interface TokenStatusResult { tokenStatus: TokenStatus | string | null; responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null }
interface TokenStatusUpdateResponse {   // deactivateToken — only APPROVED removed the card
  tokenUniqueReference: string | null; status: string | null; message: string | null;
  responseStatus: ResponseStatus; responseStatusReason: string | null;
}
interface TokenSelection {               // setActiveToken — APPROVED, or FAILED / CARD_NOT_FOUND · CARD_DATA_MISSING (Android)
  responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null;
}
interface ReceiptScan {                 // processReceipt — APPROVED (receipt set) or FAILED with the reason
  receipt: TransactionReceipt | null;
  responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null;
}
interface ReconcileResult {             // reconcilePendingTransactions — a read: no status of its own
  checked: boolean; failureReason: string | null; message: string | null;  // failureReason only when it could not run
}
interface PaymentQr {                   // showQrToPay — APPROVED (payload set) or NOT_SENT
  tokenUniqueReference: string | null; payload: string | null; amountMinorUnits: number;
  currencyCode: string | null; expiresAtEpochMillis: number; transactionHash: string | null;
  responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null;
}
interface PaymentOutcome {              // payScannedContext — branch on responseStatus, not approved
  approved: boolean; responseCode: string | null;
  responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null;
  merchantName: string | null; merchantLocation: string | null;
  creditTransactionId: string | null; isCreditConfirmationSupported: boolean | null;
}
// DigitiseResult, VerifyAccountResponse, ActivationCodeResponse, ActivateResponse: each carries
// responseStatus (never null) + responseStatusReason (+ responseCode where it has one).
// ActivationCodeResponse / ActivateResponse also carry failureCodeRaw (the failure code exactly as
// sent), and ActivateResponse recommendDeleteRaw.

// Merchant
interface SettlementBankList { banks: Bank[]; responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null }
interface MerchantRegistrationResult {
  success: boolean; merchantId: string | null; terminalId: string | null;
  merchantStatus: MerchantStatus | string | null; message: string | null;
  responseStatus: ResponseStatus; responseStatusReason: string | null;
}
interface MerchantStatusResult {        // refreshStatus / activate / deactivate / update
  merchantId: string | null; merchantStatus: MerchantStatus | string | null;
  responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null;
}
interface PaymentContextQr {            // createPaymentContext — txRef / mpmPayload set only on APPROVED
  txRef: string | null; mpmPayload: string | null; expiry: string | null;
  responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null;
  originalPayment: OriginalPayment | null;
}
interface CustomerQrInspection {        // inspectCustomerQr — APPROVED (qr set) or FAILED / INVALID_REQUEST
  qr: ScannedCustomerQr | null; responseStatus: ResponseStatus; responseStatusReason: string | null; message: string | null;
}
interface CustomerQrChargeOutcome {
  approved: boolean;                    // responseStatus === 'APPROVED'
  responseStatus: ResponseStatus; responseStatusReason: string | null;
  responseCode: string | null;          // receipts and support only; null on NOT_SENT
  message: string | null;
  transactionId: string | null; merchantTransactionReference: string | null; merchantOrderId: string | null;
  creditTransactionId: string | null; isCreditConfirmationSupported: boolean | null;
  originalPayment: OriginalPayment | null;
}
interface OrderPaymentStatus {          // softpos.paymentStatus(merchantOrderId) → VeyraLookup<OrderPaymentStatus>
  merchantOrderId: string;
  responseStatus: ResponseStatus;       // the ORDER's: APPROVED / ACCEPTED / PENDING / DECLINED / FAILED / RETRY
  responseStatusReason: string | null;  // the deciding attempt's (UNABLE_TO_LOCATE_RECORD with no attempts)
  responseCode: string | null;          // the deciding attempt's ('25' with no attempts)
  merchantTransactionReference: string | null; transactionId: string | null; amountMinorUnits: number | null;
  attempts: OrderPaymentAttempt[];      // newest first; empty when there are none
  answeredBy: 'DEVICE' | 'GATEWAY' | (string & {});
}
interface OrderPaymentAttempt {
  merchantTransactionReference: string | null; transactionId: string | null; amountMinorUnits: number | null;
  responseCode: string | null; responseStatus: ResponseStatus | null; responseStatusReason: string | null;
}
interface TapResult {           // the tap `result` event
  responseCode: string | null; responseStatus: ResponseStatus; responseStatusReason: string | null;
  message: string | null; amountMinorUnits: number | null; cardScheme: string | null;
  maskedTokenLast4: string | null; merchantTransactionReference: string | null; transactionId: string | null;
  merchantStatus: MerchantStatus | string | null; creditTransactionId: string | null;
  isCreditConfirmationSupported: boolean | null; originalPayment: OriginalPayment | null;
}
```

### 9.8 Cancelling a call

A payment or an add-token can be cancelled **only while its request is still on the device**. Once
it has been sent, nothing is cancellable: the call carries on and delivers its normal result.

Every cancel names the call by a reference you already hold:

| Call | Cancel | Reference |
|---|---|---|
| Token tap (`softpos.tap.start`), customer-QR charge (`chargeCustomerQr`), get-paid QR create (`createPaymentContext`) | `softpos.cancelPayment(merchantOrderId)` | the merchant order ID the payment was started with — you don't say which rail |
| Scan-to-pay (`wallet.payScannedContext`) | `wallet.cancelPayment(merchantOrderId)` | the inspection's `merchantOrderId` — the order ID signed into the QR (`null` on a QR that carries none: that payment cannot be cancelled) |
| Add a token (`wallet.digitise`) | `wallet.cancelDigitise(clientRequestId)` | the `clientRequestId` you passed to `digitise` (without one, the add-token cannot be cancelled) |

The merchant and wallet sides keep separate books, so in an app that does both, the wallet's
`cancelPayment('ORDER-1')` never cancels the merchant's own payment with the same order ID.

```ts
// Add a card, with a Cancel button
const clientRequestId = newUuid();                    // a fresh one per attempt
const pending = wallet.digitise({ ...params, clientRequestId });

// Cancel pressed:
const answer = await wallet.cancelDigitise(clientRequestId);
if (answer === 'TOO_LATE_TO_CANCEL_REQUEST_ALREADY_SENT') {
  showNote('This can no longer be cancelled');        // keep waiting for `pending`
} else if (answer === 'NO_DIGITISATION_IN_PROGRESS_FOR_CLIENT_REQUEST_ID') {
  close();                                            // nothing is running
}                                                     // CANCELLED: `pending` resolves NOT_SENT / CANCELLED

const result = await pending;
if (result.responseStatus === 'NOT_SENT' && result.responseStatusReason === 'CANCELLED') {
  return close();                                     // your own cancel — not a result to show
}

// A card tap, or either QR rail — the same call:
const answer2 = await softpos.cancelPayment(orderId);
```

**The answers** (`CancelResult`). The answer is the reply to the cancel, never the call's status —
the call still delivers its own outcome:

| Answer | Meaning | What to show |
|---|---|---|
| `'CANCELLED'` | Stopped before anything was sent | Nothing yet: the call now ends `'NOT_SENT'` / `CANCELLED` — go back to the previous screen when it does. The same order ID / `clientRequestId` can be used again |
| `'TOO_LATE_TO_CANCEL_REQUEST_ALREADY_SENT'` | The request has already left the device | "This can no longer be cancelled" — keep waiting; the call delivers its normal result |
| `'TOO_LATE_TO_CANCEL_TASK_ALREADY_PROCESSED'` | The call had already finished | The result it already delivered |
| `'NO_PAYMENT_IN_PROGRESS_FOR_ORDER_ID'` | No payment with that order ID is armed or running (wrong ID, never started, already finished, or a scanned QR with no order ID) | Nothing is in progress — just go back |
| `'NO_DIGITISATION_IN_PROGRESS_FOR_CLIENT_REQUEST_ID'` | No add-token with that `clientRequestId` is running (wrong ID, started without one, already finished) | Nothing is in progress — just go back |

The cancel promises reject only with a setup error (§9.1), like every other call.

**What can be cancelled, per rail** — everything before the request is sent:

| Rail | Cancellable (still on the device) | Not cancellable (sent) |
|---|---|---|
| Token tap | arming and waiting for a tap, reading the token, the moment after the token is read until the request is sent | contacting the bank — after `sendingRequestOnline` the tap ends with its normal result |
| Customer-QR charge | preparing the charge, before it is sent | once sent |
| Get-paid QR create | before the create request is sent | once sent; a QR already on screen has been created — closing the screen just stops showing it |
| Scan-to-pay | key top-up, the authentication sheet, building the payment | once sent. An authentication sheet already showing stays up until the customer dismisses it |
| Add a token | attestation and preparing the request, before it is sent | once sent — an approved token is stored as usual |
| Show-QR-to-pay (wallet) | **no wallet-side cancel**: the wallet sends nothing; the merchant's charge is the payment request. Only the merchant can cancel it, with `softpos.cancelPayment` before their charge is sent | — |

**A cancelled call ends `'NOT_SENT'` / `CANCELLED`**, with no `responseCode` — nothing was sent and
nothing needs reconciling. It is your own cancel, not a result: don't show a result screen for it
(see §9.2, *Handling an outcome in code*, and Table A).

**Leaving a screen.** Cancel what is still running on the way out, by the same reference — the
sample's get-paid screen calls `softpos.cancelPayment(orderId)` when it loses focus. A payment
already sent answers `'TOO_LATE_TO_CANCEL_REQUEST_ALREADY_SENT'` and lands in history as usual.

See `src/cancel.ts` (the answer → action rule, unit-tested) and the three screens that use it:
`GetPaidScreen.tsx`, `AddCardScreen.tsx`, `ScanToPayScreen.tsx`.

## 10. Platform availability at a glance

| Capability | Android | iOS |
|---|---|---|
| Wallet tap-to-pay (HCE) | ✅ | ❌ (Apple policy — pay by QR) |
| `wallet.observeTapEvents` | ✅ | throws `VeyraError` `UNSUPPORTED_ON_PLATFORM` |
| …with the app process not initialised (killed / phone restarted) | answered "application not found" until the app initialises with the customer | — |
| Tap acceptance | ✅ | ✅ (NFC-capable iPhones) |
| Tap `result` triple (`responseStatus` / `responseStatusReason` / `responseCode` / `originalPayment`) | ✅ | ✅ |
| Tap `result` `amountMinorUnits` / `cardScheme` / `transactionId` / `merchantStatus` | ✅ | ✅ |
| Scan-to-pay / Show-QR / history / receipts | ✅ | ✅ |
| Merchant registration + QR rails | ✅ | ✅ |
| Receipt QR | PNG (`qrCodeBase64`) | payload (`qrPayload`) |
| `appleTeamId` | — | required |
| `wallet.setActiveToken` answering `FAILED` / `CARD_DATA_MISSING` (token listed, payment data missing) | ✅ | — (only `CARD_NOT_FOUND`) |
| `CustomerQrChargeOutcome.message` | ✅ | ✅ |
| `merchantOrderId` (required) on `chargeCustomerQr` | ✅ | ✅ |
| `merchantOrderId` (required) on `tap.start` | ✅ | ✅ |
| `merchantOrderId` (required) on `createPaymentContext` | ✅ | ✅ |
| Fraud evidence: security patch level, signing digest, developer options, USB debugging, SIM, accessibility services, overlay | ✅ | `NOT_SUPPORTED_ON_PLATFORM` (see [Device evidence](#device-evidence-for-fraud-checks)) |
| Fraud evidence: screen recording by another app | — (mirroring and casting only) | ✅ |
| `softpos.cancelPayment` (tap, customer-QR charge, get-paid QR create) | ✅ | ✅ |
| `wallet.cancelPayment` (scan-to-pay) / `wallet.cancelDigitise` | ✅ | ✅ |

| `softpos.paymentStatus(merchantOrderId)` — look up an order, every rail | ✅ | ✅ |
| Pending-outcome checks (status schedule, 30-day stop) | ✅ | ✅ |
| …but its lifetime | app-scoped: runs while the app runs | **app-scoped only** — no OS background execution |

**What "app-scoped" means on iOS.** The pending-outcome sweep starts when the SDK is
configured and keeps running across every in-app navigation, whatever screen is up. But iOS
suspends timers when the OS suspends the app, so the sweep pauses when the app is
backgrounded and resumes when it returns to the foreground; on Android the checks keep running
while the app process is alive. This costs *time*, never an answer — every result is written to the store, so
a row that resolves while the app is away is simply resolved the next time you read it, and
the 30-day window is measured from the transaction date rather than from time spent polling.

## 11. Troubleshooting

- **A payment "failed" but nothing was thrown** — expected: in 3.0.0 every outcome resolves.
  Read `responseStatus` and `responseStatusReason` (§9.2); only setup mistakes reject (§9.1).
- **`UNSUPPORTED_ON_PLATFORM` thrown at start-up on iOS** — a `wallet.observeTapEvents` subscription
  that is not guarded by `Platform.OS === 'android'`.
- **`SESSION_REQUIRED` on a payment call** — the screen calling tap APIs must mount its
  session hook and be focused. Check you pass `useIsFocused()` (not `true`).
- **Android build can't resolve `co.veyra:*`** — repository credentials missing; see §2.
- **Android build stops with a duplicate class error naming `a.a`, `b.a` or `b.b` in
  `softpos-sdk-android`** — another library in your app has a class of the same name. Update to
  3.0.10 or later, where every class in the Veyra libraries is under `co.veyra`.
- **iOS `pod install` fails downloading the framework** — `~/.netrc` missing or not
  `chmod 600`.
- **iOS build fails in the `fmt` pod with "call to consteval function … is not a constant
  expression"** — not a Veyra failure: React Native 0.80–0.82 vendor {fmt} 11.0.2, whose
  compile-time format-string checking the clang in Xcode 26 rejects (fixed upstream in fmt
  11.1, which React Native picks up in 0.83). Either build with an earlier Xcode, move to
  React Native 0.83+, or copy the `post_install` patch this sample carries in `ios/Podfile`.
- **Device reads as "token not supported" at a terminal while your app is closed** —
  expected: any NFC phone answers at protocol level; nothing is charged and no data is
  read. Only your armed pay screen presents an actual token.
- **Tap works on first launch, then stops after reload** — call `Veyra.initialize`
  (with the signed-in `customerId`) again on app start (this sample's `src/session.tsx`
  pattern); the SDK re-attaches to the recreated native screen.
- **Every call rejects with `NOT_SIGNED_IN`** — `Veyra.signOut()` was called, or your
  app never initialised this launch. Initialise with the signed-in customer (§4.1).
- **Android: terminal says "application not found" while the app is closed** — the app
  process has not initialised since it was killed or the phone restarted. Open the app;
  once it initialises with the customer, taps are answered again.
