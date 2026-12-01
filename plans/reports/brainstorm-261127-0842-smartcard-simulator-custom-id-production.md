---
title: "Production Smart Card Simulator & Custom ID Card Ticketing Brainstorm"
date: 2026-11-27
mode: "ultra + advice"
status: accepted-pending-plan
winner: "Candidate A (Slot #4, 77/80)"
supervisor: "kongming (GO)"
---

# Brainstorm: Production Smart Card Simulator & Custom ID Card Ticketing Platform

## 1. Brainstorm Contract

### Outcome
Transform **SecureTicket (`quan-li-ticket`)** from an evaluator-oriented AndroidKeyStore demo into a **production-grade, fail-closed Smart Card Identity & Event Ticketing system** where:
1. Every cryptographic identity, PIN/PUK verification, on-card E-Purse payment authorization, ticket ownership signature, transfer/refund signature, and gate tap challenge-response executes exclusively inside a real **ISO 7816-4 JavaCard Applet Simulator** (`jCardSim` running natively on OpenJDK 17, with pluggable TCP socket forwarding to external JCIDE / PC/SC virtual readers).
2. Every cardholder is issued and visually represented by a **Verified Custom ID Card** (`portrait photo, Citizen/Member Card ID, full name, DOB, role/tier, issue/expiry dates, chip public key fingerprint, and live card status`) rendered consistently across **Card Personalization**, **Profile / Card Wallet**, **Ticket Ownership & Transfer**, and **Staff Gate Check-in**.
3. All demo shortcuts, pre-filled credentials, evaluator account switchers, hardcoded fallback strings, `2.000 ₫` test pricing, raw QR JSON paste inputs, and sandbox webhook bypasses are completely eradicated.

### Constraints
- **Host & Runtime Platform:** macOS host with OpenJDK `17.0.20.1`, Node.js `v26.8.1` (`express` 4.21 + `mysql2` 3.12), and Android Gradle (`compileSdk = 35`, `minSdk = 24`, Kotlin/JVM 17, Jetpack Compose Material3, Retrofit/OkHttp, ZXing).
  - **OS Simulator Constraint:** JCIDE is Windows-only; the simulator runtime must execute natively out-of-the-box on macOS via **jCardSim** (JavaCard Classic 2.2.2 / 3.0.x JVM simulator) while speaking standard length-prefixed TCP / ISO 7816-4 APDUs so an external Windows JCIDE socket can optionally attach without changing backend or Android code.
- **Fail-Closed Simulator-Only Security Rule:** Zero fallback to phone `AndroidKeyStore` ECDSA keys, phone NFC HCE (`SecureTicketHceService`), or mock UI bypasses for user identity, transaction signing, or gate tap check-in. If no simulated card is inserted (`CARD_ABSENT`), the simulator bridge is unreachable, or the card PIN is locked (`SW = 6983`), all card-backed operations fail closed immediately. (`AndroidKeyStore` AES-256-GCM may remain strictly for local at-rest cache encryption in `EncryptedTicketVault` / `SecurePreferences`.)
- **JavaCard Hardware & APDU Constraints:**
  - Standard short ISO 7816-4 APDUs cap command payload `Lc <= 255` bytes and response `Le <= 256` bytes.
  - JavaCard Classic EEPROM is bounded (32 KB–64 KB) and JavaCard Classic lacks 64-bit `long` primitives (`short` is signed 16-bit, max `32,767`, which cannot hold realistic VND prices directly without multi-byte array arithmetic).
  - Portrait images cannot be streamed raw inside single short APDUs; high-resolution UI portraits must be cryptographically bound to the chip via an on-card **SHA-256 portrait digest** (plus optional chunked micro-thumbnail) verified on read.
  - Card PIN (`OwnerPIN`, 6 digits, 3 retries: `63C2` -> `63C1` -> `63C0`/`6983`) and PUK (8 digits, 5 retries) state transitions must be enforced inside the JavaCard applet EEPROM using atomic `JCSystem.beginTransaction()` / `commitTransaction()`.
- **Scope & Compatibility Boundaries:** Preserve existing hardened backend strengths (JWT access/refresh rotation with reuse detection, MySQL row-locking `FOR UPDATE`, anti-scalping seat quotas, dynamic 30-second TOTP QR anti-screenshot defense, `FLAG_SECURE`, and AES-256-GCM PII column encryption) while replacing phone-keystore binding with Smart Card binding.

### Non-Goals
- Manufacturing or provisioning physical plastic NXP JCOP / Javacard smart cards over USB CCID in this delivery (PC/SC or JCIDE TCP socket compatibility is preserved at the transport boundary, but verification runs 100% against the Smart Card Simulator).
- Integrating third-party government national eKYC / Ministry of Public Security RAR C06 APIs (identity issuance is performed by the platform's Issuer Authority during the in-app Card Personalization & Organizer/Admin lifecycle).
- Building iOS or web customer frontends (scope is the Android native Compose client, Express/MySQL backend, and Java 17 Smart Card Simulator daemon).
- Multi-currency FX ledger or external credit-card gateway integration (simulated Smart Card E-Purse in VND handles self-contained production-grade card checkout; real signed Napas247 webhook endpoint remains optional).

### Acceptance Criteria
1. **Zero Demo Artifacts (Static & UI Proof):**
   - `LoginScreen` opens with empty email/password inputs; zero `"Evaluator"` account-switcher sheet; zero hardcoded `"0988.765.432"` or `"079204***889"` fallbacks across Android and backend.
   - `HomeScreen`, `OrganizerDashboardScreen`, and `seed.js` contain zero `"Đồng giá 2.000 ₫"` or `"Tạo sự kiện 2k"` labels, zero destructive ticket wipes on startup, and Organizer event creation uses real interactive Date/Time pickers and realistic VND pricing (`>= 50,000 ₫`).
   - `ScannerScreen` has zero `"Dán mã QR"` manual JSON text box; `/lab`, `/lab.js`, and `/api/payment/simulate-signed-webhook` are removed from production server routes; `KeystoreManager` exposes zero ECDSA transaction/ticket signing helpers.
2. **Real JavaCard Applet Execution & Fail-Closed Proof:**
   - The `card-simulator` JVM service loads a compiled `javacard.framework.Applet` (`AID = F0 53 45 43 49 44 01`) on macOS OpenJDK 17 and processes raw ISO 7816-4 APDUs (`CLA INS P1 P2 Lc Data Le` -> `Data SW1 SW2`).
   - When the card slot state is `EJECTED` (`CARD_ABSENT`) or the `card-simulator` daemon is stopped, attempting to sign a booking, authorize payment, transfer/refund a ticket, or perform a gate card tap returns an explicit card-absent error and blocks the operation with zero fallback key usage.
3. **Custom ID Card UI & Cryptographic Portrait Binding Proof:**
   - Personalization captures a user portrait photo, Full Name, Citizen/Member ID, DOB, and Role/Tier; stores `portrait_sha256` + identity TLV + on-chip generated `secp256r1` keypair inside the simulated JavaCard; and renders the interactive Front/Back **Custom ID Card** in Profile/Wallet.
   - Modifying stored portrait bytes on disk/DB without re-personalizing the card causes `SHA-256(portrait) != card.portrait_sha256` detection and displays a `TAMPERED PHOTO` warning instead of a verified badge.
   - `TicketDetailScreen` displays the bound holder's Custom ID summary, and `ScannerScreen` renders the attendee's full **Custom ID Card** (portrait photo, ID number, full name, DOB, role/tier, seat, and chip verification status) upon both Dynamic QR and Smart Card Gate Tap check-in.
4. **Complete Smart Card Lifecycle & E-Purse UX Proof:**
   - Virtual Card Reader Tray supports **Insert Card** (`ATR` + `SELECT AID` -> `9000`), **Tap Card**, and **Eject Card** (clearing volatile PIN session state).
   - Entering wrong 6-digit PIN decrements the on-card `OwnerPIN` counter (`63C2` -> `63C1` -> `63C0` / `6983` Locked); locked cards reject all signing/payment APDUs until unblocked via valid 8-digit **PUK** (`INS 0x2C` -> `9000`, resetting retries to `3/3`), and support **Change PIN** (`INS 0x24`).
   - Booking, E-Purse top-up (`INS 0x42`), E-Purse ticket purchase (`INS 0x44`), ticket transfer, ticket refund (crediting VND back to E-Purse), and Staff gate tap check-in (`INS 0x10` / `0x88`) succeed end-to-end with realistic VND amounts (`> 100,000 ₫`) and real on-chip ECDSA P-256 signatures.
5. **Automated Build & Verification Suite Proof:**
   - `./gradlew assembleDebug testDebugUnitTest` passes cleanly on macOS OpenJDK 17.
   - Simulator JUnit/APDU test suite + Backend integration test suite deterministically pass: applet personalization, APDU chunking/TLV parsing, PIN `63C2->63C1->6983` lockout & PUK unblock, `byte[8]` VND E-Purse overflow/underflow safety, fail-closed rejection when card is ejected, tamper rejection on altered portrait bytes, and atomic gate check-in replay blocking.

---

## 2. Confirmed Evidence & Key Technical Constraints

### Repository Gap Matrix (Current State vs. Target Production State)

| Subsystem | Confirmed Current Repository State | Target Production State |
| :--- | :--- | :--- |
| **Client Crypto & Binding** | `KeystoreManager.kt` generates phone-local `AndroidKeyStore` ECDSA key (`SecureTicket_DeviceBindingKey`) and signs `BUY`, `TRANSFER`, `REFUND`, and HCE challenges locally on phone without a smart card. | Phone ECDSA signing removed. All identity keys (`ALG_EC_FP` P-256) are generated on-chip inside the JavaCard Simulator (`INS_PERSONALIZE`), never leave the simulated chip, and require `VERIFY PIN` (`00 20`) + `CARD_INSERTED` state. |
| **Network & Simulator Connectivity** | `ApiClient.kt:15` hardcodes `http://42.96.5.186:5000/`. Express (`backend/src/index.js:25,58`) listens on `0.0.0.0:5000` with `1mb` JSON body limit. No JavaCard simulator exists in repo. | Configurable `BuildConfig` / endpoint profile (`10.0.2.2:5000` for Emulator, LAN IP for physical handset, HTTPS for prod). Express bridges `/api/card/*` to local Java 17 `card-simulator` (`127.0.0.1:9025` TCP APDU daemon) or external JCIDE TCP socket. |
| **User Identity & Profile UI** | `users` table has only `(id, email, password_hash, full_name, phone, role, ..., device_public_key)`. `HomeScreen.kt:1364-1600` (`SettingsView`) renders a static `MA` initials square + email. `LoginScreen.kt` pre-fills test credentials & evaluator sheet. | Dedicated `smart_cards` schema + `CustomIdCard` UI (`portrait photo, card_id, full_name, dob, role/tier, issue/expiry, ATR/chip status, e-Purse balance`) with 3D flip (front/back), PIN/PUK controls, and Virtual Reader Tray. |
| **Event Pricing & Checkout** | `seed.js:82-183` forces `2000.00` VND across 10 events & deletes customer tickets on run (`L216`). `PaymentScreen.kt` relies on external VietQR transfer or `/lab` `simulate-signed-webhook` (`paymentRoutes.js:563`), leaving orders stuck on `PENDING`. | Realistic VND event pricing (`450,000 ₫`–`3,500,000 ₫`). Self-contained **Smart Card E-Purse Checkout**: card PIN unlocks on-chip `byte[8]` VND balance debit + ECDSA payment receipt signature -> instant `PAID` ticket issuance. |
| **Gate Check-in (`ScannerScreen`)** | `ScannerScreen.kt:387-394, 514-550` exposes `"Dán mã QR"` JSON text input; `L422-465` shows a 1-line green banner (`eventTitle · ownerName`); `NfcReaderHelper.kt` expects phone-to-phone Android HCE. | Raw JSON paste removed. Supports **Real Camera Dynamic QR** + **Smart Card Simulator Gate Tap**; check-in renders full **Attendee Custom ID Card** with verified portrait photo, ID number, DOB, seat, and 5-point crypto proof. |

### Resolution of the Three Core Engineering Constraints

1. **Unified Connectivity Across Android Emulator, Physical LAN Devices, and macOS `jCardSim` / External JCIDE:**
   - Android Emulator (`10.0.2.2`), physical Wi-Fi phones (`192.168.x.x`), and Staff + Customer dual-device setups already converge on one HTTP/HTTPS endpoint: the Express backend (`PORT 5000`).
   - Running the Java 17 `jCardSim` simulator as a local companion daemon (`card-simulator` listening on loopback TCP `127.0.0.1:9025`) behind Express (`smartCardBridgeService.js`) means **Android needs zero secondary raw socket configuration or firewall hole-punching**.
   - Express frames ISO 7816-4 APDUs over a length-prefixed TCP protocol (`[2B slotId][2B apduLen][rawApduBytes]`) that defaults to embedded `jCardSim` on macOS OpenJDK 17, and can be pointed via env (`CARD_READER_MODE=JCIDE_TCP`, `JCIDE_HOST`, `JCIDE_PORT`) to a Windows JCIDE virtual smart card socket without changing a single line of Android or Express route code.

2. **Safe Portrait `image` Handling Under JavaCard EEPROM (32–64 KB) & Short APDU (`Lc <= 255B`) Limits:**
   - A crisp UI portrait (`320×400` WebP/JPEG, ~25–55 KB) cannot fit in one 255-byte short APDU and would exhaust classic JavaCard EEPROM if stored uncompressed alongside keys, PINs, E-Purse, and ticket slots.
   - **Cryptographic Hash-on-Chip + Verified Encrypted Off-Chip Asset (ICAO 9303 / eID Pattern):**
     - During personalization, Android crops and compresses the user's photo to `320×400` WebP/JPEG (`<= 60 KB`, fitting comfortably within Express's `1mb` JSON limit) and computes `portrait_sha256 = SHA-256(photoBytes)` (exact `32` bytes).
     - Inside the JavaCard applet EEPROM, `EF_IDENTITY` (`<= 220` bytes TLV — readable in **one single short APDU**) stores `(cardId, fullNameUtf8, dobYyyyMmDd, roleTier, issuedEpochSec, expiryEpochSec, portraitSha256)` plus the Issuer's 64-byte ECDSA signature (`EF_ISSUER_SIG`). Optionally, a compact `<= 3072`-byte micro-thumbnail (`EF_THUMB`, `48×60` WebP) is written/read via ISO 7816-4 offset chunking (`INS 0xD6` / `0xB0`, `P1:P2` 16-bit offset, `200` bytes/chunk) for pure chip inspection.
     - The full `320×400` portrait is stored AES-256-GCM encrypted on the backend (`smart_cards.encrypted_portrait`). Every time Wallet, Profile, or Staff Gate Scanner renders the Custom ID Card, the client/server recomputes `SHA-256(decryptedPortraitBytes)` and compares it byte-for-byte against the **on-card `portraitSha256`**. Any mismatch fails closed with a cryptographic tamper alert.

3. **Self-Contained Smart Card Checkout & JavaCard 16-Bit Arithmetic Safety:**
   - JavaCard Classic (`javacard.framework.*`) only guarantees signed 16-bit `short` (`-32,768 .. 32,767`) and `byte`, so realistic Vietnamese ticket prices (`450,000 ₫` – `4,500,000 ₫`) overflow native `short`.
   - The applet stores the **On-Card E-Purse Balance** as an **unsigned 64-bit big-endian `byte[8]` array** in VND (max `> 9 × 10^18 ₫`), manipulated via a constant-time 8-byte carry/borrow helper inside `JCSystem.beginTransaction()` / `JCSystem.commitTransaction()`.
   - Top-ups (`INS_CREDIT_PURSE`) require a **Backend Issuer ECDSA/HMAC Authorization Token** over `(cardId || creditAmount || monotonicTopupSeq)` verified on-card so an attacker cannot craft raw APDUs to inflate their balance.
   - Purchases (`INS_DEBIT_PURSE`) require `userPin.isValidated() == true`, atomically deduct `orderAmount` from `byte[8] balance`, increment `txCounter`, and output an on-card **ECDSA P-256 Debit Receipt Signature** (`DEBIT|<cardId>|<orderId>|<amountVnd>|<newBalanceVnd>|<txCounter>`). Backend verifies this chip signature and immediately transitions the order from `PENDING` -> `PAID` and issues the card-bound ticket—zero stuck VietQR polling and zero demo webhook hacks.

---

## 3. Viable Architectural Approaches (3 Options Compared)

### Option A: Backend-Bridged JVM `jCardSim` Daemon + Pluggable TCP/JCIDE Reader Bus *(Recommended)*
- **Architecture Summary:**
  - Add a lightweight Java 17 module (`card-simulator/`) running `com.licel.jcardsim` with a real `SecureIdTicketApplet` (`javacard.framework.Applet`), persistent encrypted per-card EEPROM state snapshots on disk, and an explicit Virtual Reader Slot manager (`INSERTED` / `EJECTED` per reader slot: User Slot & Gate Terminal Slot).
  - Express (`backend/src/services/smartCardBridgeService.js`) connects to `card-simulator` over local TCP (`127.0.0.1:9025`)—or forwards identical ISO 7816-4 APDUs over TCP to an external Windows JCIDE simulator when configured—and exposes authenticated `/api/card/*` reader lifecycle & APDU-backed workflows to the Android app over the existing HTTP/HTTPS channel.
- **Load-Bearing Assumption:**
  - Routing card reader APDUs through the authenticated backend API adds negligible UX latency (`< 50 ms` local loopback per APDU command sequence) while preserving 100% authentic JavaCard applet execution, `OwnerPIN` retry counters, and on-chip ECDSA signing.
- **First-Failure Condition:**
  - Breaks first if the companion `card-simulator` JVM process is not running or crashes without auto-restart supervision—causing Express `/api/card/*` health/transceive calls to return `503 CARD_READER_OFFLINE` (failing closed as required, blocking card operations until the daemon restarts).
- **Worst Plausible Case:**
  - Concurrent requests for the same card or shared global `jCardSim` static state interleave `SELECT` / volatile `CLEAR_ON_DESELECT` PIN state, or a crash mid-write leaves the disk EEPROM snapshot behind the MySQL `smart_cards` metadata row. *(Mitigated cleanly via one isolated `CardSimulator` instance per `card_id`, a per-card async mutex, and atomic temp-file rename after `9000`.)*

### Option B: Direct Android-to-Workstation Raw TCP Socket APDU Client
- **Architecture Summary:**
  - Android embeds a raw `java.net.Socket` ISO 7816-4 APDU client that connects directly from the handset/emulator to a workstation IP:port (`10.0.2.2:9025` or `192.168.x.x:9025`) hosting `jCardSim` or JCIDE. Android drives `SELECT`, `VERIFY PIN`, and `SIGN` APDUs directly over raw TCP, then submits resulting signatures over HTTP to the Express API.
- **Load-Bearing Assumption:**
  - Every Android device (including physical Customer + Staff phones on Wi-Fi/4G) has direct, unblocked Layer-4 TCP routability to the developer laptop's port `9025` simultaneously with HTTP access to the backend server.
- **First-Failure Condition:**
  - Breaks immediately on physical phones when macOS firewall, router AP client isolation, DHCP IP rotation, or remote backend hosting (`ApiClient.kt`'s `42.96.5.186:5000` vs local laptop `9025`) prevents the handset from reaching the raw TCP simulator port.
- **Worst Plausible Case:**
  - Exposing an unauthenticated raw TCP APDU socket on LAN allows any device on the same network to spam `00 20 00 00` (`VERIFY PIN`) with random guesses, burning all 3 PIN retries (`6983`) and 5 PUK retries to permanently brick active users' cards, while Customer and Staff phones deadlock contending for a single single-connection JCIDE/`jCardSim` socket.

### Option C: In-Process `jCardSim` Embedded Inside the Android APK
- **Architecture Summary:**
  - Package `jcardsim.jar` and `SecureIdTicketApplet` directly inside `app/build.gradle.kts` so each Android handset simulates its own JavaCard inside ART memory, storing applet state in local app files and syncing public keys to Express.
- **Load-Bearing Assumption:**
  - `jCardSim` (compiled for desktop JRE `javax.smartcardio.*`, `java.rmi.*`, and legacy BouncyCastle internal classes) passes Android D8/R8 bytecode shrinking (`minSdk = 24`, `isMinifyEnabled = true`) and runs without `NoClassDefFoundError` or Android system `BC` provider collisions.
- **First-Failure Condition:**
  - Fails at Gradle D8/R8 compilation or first applet instantiation on Android ART due to missing `javax.smartcardio.*` classes and BouncyCastle `org.bouncycastle.*` security provider conflicts on Android 12–15 (`compileSdk = 35`).
- **Worst Plausible Case:**
  - Even after heavy bytecode shading/forking of `jCardSim`, the simulated card is trapped inside one phone's local storage: external Smart Card Simulators (JCIDE / desktop APDU tools) cannot connect at all, Staff's gate device cannot tap the Customer's simulated card without reverting to phone NFC HCE (violating the simulator-only rule), and uninstalling/clearing app data permanently destroys the user's card private key and E-Purse funds.

### Trade-Off Summary

| Criterion | Option A: Backend-Bridged `jCardSim` + TCP Bus | Option B: Direct Android TCP Socket | Option C: In-APK Android `jCardSim` |
| :--- | :--- | :--- | :--- |
| **macOS OpenJDK 17 Native** | Yes (zero-GUI JVM daemon) | Yes (requires LAN port exposure) | Broken on Android ART (`javax.smartcardio` / BC) |
| **External JCIDE TCP Compatibility** | Yes (pluggable TCP transport) | Yes | No |
| **Emulator + Physical Phone + Dual-Device Gate Tap** | Seamless over existing API URL | Fragile (split IP/firewall + socket contention) | Cannot cross-tap between Staff & Customer phones |
| **Security & PIN Brute-Force Protection** | Authenticated JWT + per-card mutex + audit logs | Raw LAN socket vulnerable to PIN lockout DoS | Local file state lost/tampered on rooted phone |
| **Cost to Debug / Abandon** | Lowest (clean APDU boundary, testable via CLI) | Medium | Highest (custom `jCardSim` Android fork) |

---

## 4. Recommended Direction & Production UX / APDU Blueprint

### Recommendation: Option A (Backend-Bridged JVM `jCardSim` Daemon + Pluggable TCP/JCIDE Adapter)

Option A is the smallest, cleanest architecture (KISS & DRY) that satisfies 100% of the contract:
- Runs a **real `javacard.framework.Applet`** on macOS OpenJDK 17 via `jCardSim` with zero Windows dependency, while retaining a 1:1 raw APDU TCP adapter for Windows JCIDE.
- Works identically on Android Emulator, physical phones over Wi-Fi/4G, and two-device Customer + Staff check-in flows using one unified network configuration.
- Centralizes APDU telemetry and SIEM security logging (`PIN_VERIFY_FAILED`, `CARD_LOCKED_6983`, `PUK_UNBLOCKED`, `EPURSE_DEBIT_SIGNED`, `PORTRAIT_HASH_MISMATCH`) without leaking raw card sockets onto untrusted networks.

```mermaid
flowchart LR
    subgraph Android["Android Production App (Compose)"]
        UI["Custom ID Card UI + Wallet + Scanner"]
        Tray["Virtual Card Reader Tray (Insert / Tap / Eject / PIN)"]
    end

    subgraph Backend["Express + MySQL Backend (:5000)"]
        API["/api/auth, /api/card, /api/events, /api/tickets, /api/payment, /api/validate"]
        Bridge["SmartCardBridgeService (Per-Slot Mutex + APDU Framing)"]
        DB[("MySQL 8\nusers, smart_cards,\nevents, orders, tickets")]
    end

    subgraph Sim["Java 17 Smart Card Simulator (:9025)"]
        JCS["jCardSim Engine (macOS/Linux Native)"]
        Applet["SecureIdTicketApplet\nAID: F0 53 45 43 49 44 01\nECDSA P-256 + OwnerPIN/PUK + byte[8] E-Purse"]
        Store[("Encrypted Card\nEEPROM Snapshots")]
        JCIDE["Optional External TCP Target\n(JCIDE / PC/SC Virtual Reader)"]
    end

    UI --> Tray
    Tray -- "HTTPS / HTTP + JWT" --> API
    API --> DB
    API --> Bridge
    Bridge -- "Length-Prefixed ISO 7816-4 APDUs" --> JCS
    JCS --> Applet
    JCS <--> Store
    Bridge -. "Optional TCP Forward" .-> JCIDE
```

---

### JavaCard Applet & ISO 7816-4 APDU Specification

- **Applet Name:** `SecureIdTicketApplet`
- **Applet AID:** `F0 53 45 43 49 44 01` (`"SECID\x01"`, 7 bytes)
- **On-Chip Cryptography (`javacard.security.*`):**
  - `KeyPair(KeyPair.ALG_EC_FP, KeyBuilder.LENGTH_EC_FP_256)` (`secp256r1` / P-256) generated **on-card** during personalization; private key never leaves the applet.
  - `Signature.getInstance(Signature.ALG_ECDSA_SHA_256, false)` for transaction, E-Purse receipt, and gate challenge signing.
  - `ECPublicKey` (Issuer Authority P-256 public key provisioned at install) to verify backend-authorized `CREDIT_PURSE` and `PERSONALIZE` commands on-card.
- **PIN / PUK State Machine (`javacard.framework.OwnerPIN`):**
  - `userPin`: length `6` digits, `maxTries = 3`. Validated flag automatically cleared on card `deselect()` / `reset` (eject).
  - `pukCode`: length `8` digits, `maxTries = 5`. Calling `UNBLOCK_PIN` with valid PUK invokes `userPin.resetAndUnblock()` and sets the new 6-digit PIN.

#### Complete ISO 7816-4 APDU Command Table

| Command | `CLA` | `INS` | `P1` | `P2` | Command `Data` (`Lc <= 255`) | Response `Data` (`Le <= 256`) | Status Words (`SW1 SW2`) |
| :--- | :---: | :---: | :---: | :---: | :--- | :--- | :--- |
| **SELECT APPLET** | `00` | `A4` | `04` | `00` | `07 F0 53 45 43 49 44 01` | `[1B lifecycleState][1B pinTries][1B pukTries][1B appletVer]` | `9000` OK, `6A82` Aid not found |
| **PERSONALIZE CARD** *(once)* | `80` | `10` | `00` | `00` | `[6B initPin][8B initPuk][65B issuerPubKey][Identity TLV <=160B]` | `[65B cardPubKeyW (04\|\|X\|\|Y)]` | `9000` OK, `6985` Already personalized, `6A80` Bad TLV |
| **STORE ISSUER CERT SIG** | `80` | `12` | `00` | `00` | `[<=72B DER ECDSA Issuer Sig over IdentityTLV\|\|cardPubKeyW]` | Empty | `9000` OK, `6985` Wrong state |
| **READ IDENTITY & STATUS** | `80` | `14` | `00` | `00` | Empty | `[1B status][1B pinTries][8B balanceVnd][Identity TLV]` | `9000` OK, `6985` Not personalized |
| **READ PUBLIC KEY & CERT** | `80` | `16` | `00` | `00` | Empty | `[65B cardPubKeyW][1B sigLen][DER Issuer Sig]` | `9000` OK, `6985` Not personalized |
| **WRITE THUMBNAIL CHUNK** | `80` | `D6` | `offHi` | `offLo` | `[<=200B compressed thumbnail slice]` (`max 3072B`) | Empty | `9000` OK, `6982` PIN req, `6A80` Offset overflow |
| **READ THUMBNAIL CHUNK** | `80` | `B0` | `offHi` | `offLo` | Empty (`Le = chunkLen <= 200`) | `[chunkBytes]` | `9000` OK, `6B00` Wrong offset |
| **VERIFY PIN** | `00` | `20` | `00` | `01` | `[6B ASCII PIN]` | Empty | `9000` OK, `63C2` (2 left), `63C1` (1 left), `63C0`/`6983` PIN Blocked |
| **CHANGE PIN** | `00` | `24` | `00` | `01` | `[6B oldPin][6B newPin]` | Empty | `9000` OK, `63Cx` Wrong old PIN, `6983` PIN Blocked, `6A80` Weak/format |
| **UNBLOCK PIN (PUK)** | `00` | `2C` | `00` | `01` | `[8B ASCII PUK][6B newPin]` | Empty | `9000` OK (resets PIN tries to 3), `63Cx` PUK retries (`4..0`), `6983` Card Terminated |
| **GET E-PURSE BALANCE** | `80` | `40` | `00` | `00` | Empty | `[8B uint64 VND balance][2B txCounter]` | `9000` OK, `6985` Card inactive |
| **CREDIT E-PURSE** *(Top-up / Refund)* | `80` | `42` | `00` | `00` | `[8B creditVnd][4B topupSeq][<=72B Issuer ECDSA Sig]` | `[8B newBalanceVnd][2B txCounter]` | `9000` OK, `6982` Invalid Issuer Sig, `6985` Replay `topupSeq` |
| **DEBIT E-PURSE & SIGN RECEIPT** | `80` | `44` | `00` | `00` | `[8B amountVnd][16B orderIdUuidBytes][4B timestampSec]` | `[8B newBalanceVnd][2B txCounter][<=72B Card ECDSA Sig]` | `9000` OK, `6982` PIN not verified, `6983` Locked, `6984` Insufficient funds |
| **SIGN TRANSACTION PAYLOAD** | `80` | `2A` | `00` | `00` | `[32B SHA-256 digest of canonical BUY/TRANSFER/REFUND string]` | `[<=72B DER ECDSA P-256 Signature]` | `9000` OK, `6982` PIN not verified, `6983` PIN Blocked |
| **GATE CHALLENGE-RESPONSE** *(Tap)* | `80` | `88` | `00` | `00` | `[32B random server gate challenge]` *(No PIN needed for fast gate tap, requires `CARD_ACTIVE`)* | `[12B cardId][<=72B Card ECDSA Sig over (challenge\|\|cardId)]` | `9000` OK, `6985` Card revoked/unpersonalized, `6983` Terminated |
| **WRITE / CLEAR TICKET SLOT** | `80` | `50` | `slotIdx` | `op` | `slotIdx=0..5`; `op=01` write `[16B ticketUuid][12B code][4B eventTs]`, `op=00` clear | `[1B activeSlotCount]` | `9000` OK, `6A84` All 6 slots full |

---

### Custom ID Card Visual & Data Specification

A shared, high-craft `CustomIdCardView` Jetpack Compose component renders an authentic polycarbonate smart ID card (`aspectRatio = 1.586f`, ISO/IEC 7810 ID-1 credit-card proportions, protected under `FLAG_SECURE`):

#### Front Face (Primary Identity & Chip View)
- **Header Band:** Platform crest (`SECURETICKET VERIFIED ID`), Role/Tier pill (`CITIZEN · VIP` / `STAFF INSPECTOR` / `ORGANIZER`), and live Simulator Chip Badge (`CHIP INSERTED · 9000`, `PIN LOCKED · 6983`, or `CARD EJECTED`).
- **Left Column:**
  - **Portrait Photo (`3:4` frame):** `320×400` cropped portrait with subtle holographic border + green shield micro-badge (`SHA-256 CHIP MATCH`) verified against on-card `EF_IDENTITY.portraitSha256`.
  - **Gold/Silver ISO 7816 Contact Pad + Contactless Wave Emblem** right below portrait.
- **Right Column (Tabular Typography):**
  - **Card / Citizen ID (`card_id`):** e.g., `079204008192` (12-digit Citizen/Member ID, `FontFamily.Monospace`, `tnum`).
  - **Full Name (`full_name`):** Uppercase Vietnamese diacritics preserved (`NGUYỄN MINH ANH`).
  - **Date of Birth (`dob`) & Tier (`department_or_tier`):** e.g., `14/08/2002` · `Hạng Thành Viên: PLATINUM`.
  - **Validity (`issued_at` / `expires_at`):** `Cấp: 27/11/2026 · Giá trị đến: 27/11/2031`.
  - **On-Card E-Purse Strip:** Live chip balance (`Số dư Ví Thẻ: 2,500,000 ₫`) read from `INS 0x40`.

#### Back Face (Tap-to-Flip 3D Cryptographic Inspection)
- **Applet & Reader Telemetry:** `AID: F0 53 45 43 49 44 01` · `ATR: 3B F8 13 00 00 81 31 FE 45 ...` · `PIN Retries: 3/3` · `Active On-Card Ticket Slots: 2/6`.
- **Chip Public Key Fingerprint:** Truncated SHA-256 of on-chip `ECPublicKey` (`ECDSA-P256: 9F4A:81C2:...:0E7B`) + `ISSUER SIGNATURE: VALID`.
- **Machine-Readable Zone (MRZ Footer):** `IDVNM079204008192<<<<<<<<<<<0208147F3111275NGUYEN<<MINH<ANH<<<<`.

#### Database Schema Additions (`MySQL` Idempotent Migration)
- **`smart_cards` table:**
  - `card_id VARCHAR(24) PRIMARY KEY` (12-digit Citizen/Member ID or `ST-xxxxxxxx`), `user_id VARCHAR(36) UNIQUE NOT NULL`, `card_aid VARCHAR(32) NOT NULL DEFAULT 'F0534543494401'`, `card_public_key TEXT NOT NULL`, `issuer_signature TEXT NOT NULL`, `dob DATE NOT NULL`, `department_or_tier VARCHAR(64) NOT NULL`, `portrait_sha256 CHAR(64) NOT NULL`, `encrypted_portrait MEDIUMTEXT NOT NULL` (AES-256-GCM encrypted image payload), `cached_balance_vnd BIGINT NOT NULL DEFAULT 0`, `last_topup_seq INT UNSIGNED NOT NULL DEFAULT 0`, `pin_tries_remaining TINYINT NOT NULL DEFAULT 3`, `card_status ENUM('ACTIVE','LOCKED_PIN','REVOKED','TERMINATED') NOT NULL DEFAULT 'ACTIVE'`, `issued_at DATETIME NOT NULL`, `expires_at DATETIME NOT NULL`.
- **`tickets` & `orders` updates:**
  - Bind tickets to `bound_card_id VARCHAR(24)` and `card_bound_public_key TEXT` (replacing phone `device_bound_public_key`).
  - Support `payment_method ENUM('SMARTCARD_EPURSE', 'VIETQR')` and `card_tx_receipt_sig TEXT NULL` on `orders`.

---

### End-to-End Production User Journeys

1. **Clean Authentication & Smart Card Personalization Wizard:**
   - User registers or logs in on a clean, un-prefilled `LoginScreen` (no evaluator sheet, no prefilled credentials).
   - If the authenticated account has no active `smart_cards` record (`cardStatus == NONE`), the app routes into a mandatory 3-step **Card Personalization & Issuance Wizard**:
     1. *Identity & Portrait:* Upload/capture portrait photo (cropped to `3:4`), enter 12-digit Citizen/Member ID, Full Name, Date of Birth, and Member Tier/Department (live Custom ID Card preview updates in real time).
     2. *Chip PIN Setup:* Choose a 6-digit Smart Card PIN (rejects trivial `000000` / `123456` sequential PINs).
     3. *Simulator Issuance & One-Time PUK Backup:* Virtual card is inserted into the `jCardSim` slot -> `SELECT AID` -> `INS_PERSONALIZE` generates the `secp256r1` keypair on-chip -> Backend signs `(IdentityTLV || cardPubKey)` with Issuer Private Key -> `INS_STORE_ISSUER_CERT_SIG` -> displays the generated **8-digit PUK Unblock Code** once with an explicit confirmation checkbox before entering Home.

2. **Persistent Virtual Smart Card Reader Tray & PIN/PUK Lifecycle UX:**
   - A compact **Smart Card Reader Status Pill** sits in the top bar and expands into the **Virtual Card Reader Bottom Sheet**:
     - Shows Reader Connection (`jCardSim OpenJDK 17 · ONLINE` or `OFFLINE`), Card Slot toggle (**Insert Card** / **Eject Card**), ATR hex string, PIN Retry Counter (`3/3`), and E-Purse Balance.
     - **Change PIN:** Prompts current 6-digit PIN + new 6-digit PIN (`00 24`).
     - **PIN Lockout & PUK Unblock:** Entering a wrong PIN displays exact ISO 7816 feedback (`Sai mã PIN — còn 2 lần thử [SW=63C2]` -> `còn 1 lần thử [SW=63C1]` -> `Thẻ đã khóa tạm thời [SW=6983]`). When `6983` is active, a dedicated **"Mở khóa Thẻ bằng mã PUK"** dialog sends `00 2C` with the 8-digit PUK + new 6-digit PIN, restoring `ACTIVE (3/3)`.
     - **E-Purse Top-Up:** In Wallet/Card tab, user selects top-up amount (`500,000 ₫`, `1,000,000 ₫`, `2,000,000 ₫`, or custom VND); backend signs an Issuer credit authorization (`INS 0x42`), crediting the simulated chip's `byte[8]` E-Purse atomically.

3. **Realistic Event Booking & Smart Card E-Purse Checkout:**
   - User browses realistic events (`450,000 ₫` – `3,500,000 ₫`), picks seat zone & number on `EventBookingScreen`.
   - Clicking **"Giữ ghế & Thanh toán"** checks that the simulated card is `INSERTED`, prompts for the **6-digit Card PIN**, executes `VERIFY PIN (00 20)` + `SIGN TRANSACTION (80 2A)` over `BUY:<eventId>:<zone>:<seat>:<nonce>:<ts>`, and creates the 5-minute seat-locked order.
   - On `PaymentScreen`, the user sees their **Custom ID Card summary**, **On-Card E-Purse Balance** vs **Order Amount** (with an inline quick top-up button if balance is insufficient -> `SW 6984`), and taps **"Thanh toán bằng Thẻ Định Danh (PIN)"**.
   - Entering the 6-digit Card PIN triggers `DEBIT E-PURSE & SIGN RECEIPT (80 44)` on the JavaCard Simulator -> Backend verifies the chip's ECDSA receipt signature -> issues the server-signed ticket bound to `card_id` -> writes the compact ticket slot to card EEPROM (`80 50`) -> transitions immediately to `PaymentSuccessOverlay` and `TicketDetailScreen`.

4. **Ticket Ownership, Card-Signed Transfer & E-Purse Refund:**
   - `TicketDetailScreen` displays the rotating 30-second Dynamic QR, anti-screenshot shield (`FLAG_SECURE` + mirror-display lock), and the **Bound Custom ID Card Strip** (holder photo, name, `card_id`, chip key fingerprint).
   - **Transfer (`POST /api/tickets/transfer`):** `verify-recipient` verifies that the recipient email exists **and owns an `ACTIVE` Personalized Smart Card** (displaying recipient's masked `card_id` and full name). Sender enters their 6-digit Card PIN -> chip signs `TRANSFER:<ticketId>:<recipientCardId>:<nonce>:<ts>` (`80 2A`) -> Backend rotates `qr_secret_seed`, re-binds `bound_card_id` + `card_bound_public_key` to the recipient's smart card, clears sender's card slot, and writes recipient's card slot.
   - **Refund (`POST /api/tickets/:id/refund`):** Owner enters 6-digit Card PIN -> chip signs `REFUND:<ticketId>:<nonce>:<ts>` -> Backend revokes the ticket, restores seat inventory, and credits the refunded VND directly back onto the holder's simulated Smart Card E-Purse (`INS_CREDIT_PURSE` `80 42`).

5. **Staff Gate Check-In Terminal with Full Custom ID Card & Photo Match:**
   - `ScannerScreen` removes `"Dán mã QR"` completely and offers two production gate modes:
     - **Mode 1 — Optical Dynamic QR Camera:** Scans rotating 30s QR -> Backend validates Server ECDSA + TOTP window + anti-replay `FOR UPDATE` + `smart_cards.card_status == 'ACTIVE'` -> returns ticket details **plus the attendee's decrypted portrait (`portrait_sha256` verified) and Custom ID Card record**.
     - **Mode 2 — Smart Card Simulator Gate Tap:** Attendee taps their simulated card on the Virtual Gate Reader -> Backend issues 32-byte random challenge -> `SELECT AID` -> `READ IDENTITY (80 14)` -> `GATE CHALLENGE-RESPONSE (80 88)` signed by the card's on-chip P-256 key -> Backend verifies chip signature against `card_bound_public_key`, verifies `SHA-256(portrait) == onCard.portraitSha256`, locates the active ticket for the selected event, and marks `USED`.
   - **Gate Verification Result Sheet:** Displays the attendee's **Custom ID Card** (large high-contrast portrait photo for Staff face matching, Full Name, `card_id`, DOB, Tier, Seat `VIP-A · 12`) alongside the **5-Point Gate Cryptographic Checklist** (`1. Card Status ACTIVE`, `2. Server Ticket ECDSA`, `3. Chip Challenge/TOTP Proof`, `4. Portrait SHA-256 Chip Match`, `5. Anti-Replay Lock`).

6. **Organizer Realistic Event Creation & Smart Card Governance:**
   - `OrganizerDashboardScreen` replaces `"Tạo sự kiện 2k"` and hardcoded timestamps with a complete Event Creation Sheet featuring Material3 `DatePickerDialog` + `TimePickerDialog`, venue input, capacity, and VND ticket price validation (`>= 50,000 ₫`, formatted cleanly).
   - Adds a **Smart Card Registry & Revocation** tab allowing `ORGANIZER` / `ADMIN` to inspect issued card metadata (masked PII, `card_status`, `pin_tries_remaining`), revoke compromised cards (`REVOKED` -> immediately fails closed at gate and booking), or authorize card re-issuance.

---

### Demo-to-Production Eradication Checklist

| File Path | Demo / Shortcut Artifact Found | Production Replacement |
| :--- | :--- | :--- |
| `app/.../ui/screens/LoginScreen.kt` (L69–70, L94, L102, L439–609) | Pre-filled `customer@secureticket.com` / `SecureTicket@2026`; `"Chuyển nhanh tài khoản kiểm thử (Evaluator)"` sheet; hardcoded `"0988.765.432"` & `"079204***889"`; phone Keystore bind call. | Empty inputs; delete Evaluator bottom sheet; require real profile/card fields; post-login check for issued Smart Card -> Personalization Wizard if unissued. |
| `app/.../ui/screens/HomeScreen.kt` (L88–89, L794, L1364–1600) | Fallback `"Nguyễn Minh Anh"` / `"customer@secureticket.com"`; `"Đồng giá 2.000 ₫"` Spotlight tag; plain `MA` square in `SettingsView`. | Bind strictly to authenticated user + `smart_cards` profile; dynamic `Từ <minPrice> ₫` Spotlight tag; full interactive Front/Back `CustomIdCardView` + Virtual Reader Tray + PIN/PUK & E-Purse management. |
| `app/.../ui/screens/OrganizerDashboardScreen.kt` (L213, L496–497) | `"Tạo sự kiện 2k"` button; hardcoded `"2026-12-30T19:30:00"` / `"2026-12-30T23:00:00"`. | `"Tạo sự kiện mới"` CTA; interactive Material3 Date & Time pickers; realistic VND price input validation; Card Governance & Revocation controls. |
| `app/.../ui/screens/TicketDetailScreen.kt` (L150–164, transfer/refund modals) | Demo fallbacks (`"SECUREFEST VIETNAM 2026"`, `"TKT-PREMIUM-001"`, `"secure-seed-..."`, `"MEYCIQC3vXf09N4..."`); `KeystoreManager.signTransferPayload` / `signRefundPayload`; `SecureTicketHceService`. | Fail closed if ticket signature/seed missing; show Bound Holder Custom ID Strip; require Smart Card Simulator `INSERTED` + 6-digit Card PIN APDU signature (`INS 0x2A`) for transfer & refund. |
| `app/.../ui/screens/EventBookingScreen.kt` (L157) & `PaymentScreen.kt` | `KeystoreManager.signBuyPayload`; VietQR-only checkout stuck on `PENDING` without external bank/lab webhook. | Card PIN + `INS 0x2A` seat-lock signing; primary **Smart Card E-Purse Checkout** (`INS 0x44`) with live chip balance, inline E-Purse top-up, and instant chip-signed `PAID` ticket issuance. |
| `app/.../ui/screens/ScannerScreen.kt` (L387–394, L422–465, L514–550) | `"Dán mã QR"` raw JSON paste button/field; 1-line text banner (`eventTitle · ownerName`); phone HCE mode. | Delete manual JSON paste UI; add **Smart Card Gate Tap** mode (`/api/validate/card-tap`); render full **Attendee Custom ID Card + Portrait Photo Match** verification sheet. |
| `app/.../security/KeystoreManager.kt`, `NfcReaderHelper.kt`, `service/SecureTicketHceService.kt` | Phone `AndroidKeyStore` ECDSA signing (`signBuyPayload`, `signTransferPayload`, `signRefundPayload`, `signChallenge`) and phone-to-phone HCE service. | Delete ECDSA signing methods & remove `SecureTicketHceService` from `AndroidManifest.xml` (retain `KeystoreManager` AES-256-GCM solely for local `EncryptedTicketVault` encryption). |
| `app/.../data/api/ApiClient.kt` (L15) | Hardcoded `http://42.96.5.186:5000/` raw IP literal. | `BuildConfig.DEFAULT_API_BASE_URL` + persisted Server Connection setting (`Emulator 10.0.2.2:5000` / `LAN Host` / `Production HTTPS`) with live Backend + Card Simulator health indicator. |
| `backend/src/seed.js` (L81–183, L216), `index.js` (L76–87), `paymentRoutes.js` (L563–692), `authRoutes.js` (L289), `ticketRoutes.js` (L33) | `2000.00` VND seed prices; `DELETE FROM tickets` wipe; `/lab` & `/api/payment/simulate-signed-webhook`; hardcoded `'0988.765.432'` phone fallbacks; phone `device_public_key` wording. | Non-destructive idempotent bootstrap with realistic VND pricing (`450,000 ₫`–`2,500,000 ₫`) & sample personalized `jCardSim` cards; remove `/lab` and simulated webhook routes; enforce `smart_cards` (`ACTIVE` + chip ECDSA) fail-closed across all routes. |

---

## 5. Unresolved Risks & Open Questions

1. **Production Backend Deployment Topology (`42.96.5.186` VPS vs. Local macOS Host):**
   - `ApiClient.kt` currently points to remote Ubuntu VPS `http://42.96.5.186:5000/`. Because both the Express backend and the OpenJDK 17 `jCardSim` daemon run cleanly on Linux/macOS, deploying the companion `card-simulator` JVM service alongside Express (both locally on macOS for dev/JCIDE bridge and on the Ubuntu VPS if remote access is still used) keeps behavior identical everywhere—confirm during planning whether the VPS deployment script (`deployToVps.js`) should also ship OpenJDK 17 + `card-simulator` or if local macOS/LAN execution is the primary target.
2. **Pre-Seeded Accounts vs. Fresh Personalization on First Login:**
   - Existing sample accounts (`customer@secureticket.com`, `staff@secureticket.com`, `organizer@secureticket.com`) currently have no smart card. Recommended default in non-destructive seed: pre-provision realistic Custom ID Cards + `jCardSim` EEPROM snapshots for the seeded sample accounts (with documented initial PIN/PUK in developer docs only, never in UI) while requiring any newly registered account to walk through the interactive in-app **Card Personalization Wizard**.
3. **External JCIDE Applet `.cap` Binary Parity (Optional Windows Workflow):**
   - `jCardSim` loads `SecureIdTicketApplet` directly from compiled Java 17 bytecode on macOS, whereas Windows JCIDE loads JavaCard `.cap` packages or source projects (`JavaCard 2.2.2 / 3.0.4` subset). Keeping `SecureIdTicketApplet.java` strictly restricted to standard `javacard.framework.*` and `javacard.security.*` APIs (zero `java.lang.String`, zero `int`/`long`, zero dynamic GC allocations after `install()`) guarantees the exact same `.java` source compiles cleanly in both `jCardSim` on macOS and JCIDE on Windows.

---

## Appendix: `--ultra` Best-of-5 Verifier Ranking & `--advice` (`kongming`) Supervision

### Runtime Disclosure
- `--ultra` ran as a same-tier best-of-5 parallel pass (5 independent read-only samples + `kongming` rubric selection on the session's active model tier), not asymmetric cross-model verification.
- `--advice` could not pin external Fable/Sol on this host and ran as same-model `kongming` counsel across both pre-fork and post-round checkpoints.

### Anonymized Scorecard (`kongming` Verifier — Confidence `94%`)

| Anonymized ID | Original Slot | Faithfulness (`/20`) | Evidence & JavaCard Accuracy (`/20`) | Acceptance Sharpness (`/20`) | Unknowns & Worst-Case Rigor (`/20`) | Total (`/80`) | Rank |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Candidate A** | **#4** | **20** | **19** | **19** | **19** | **77** | **1 (WINNER)** |
| **Candidate C** | #5 | 18 | 18 | 18 | 17 | 71 | 2 (Tie) |
| **Candidate D** | #1 | 18 | 18 | 17 | 18 | 71 | 2 (Tie) |
| **Candidate B** | #2 | 18 | 16 | 18 | 18 | 70 | 4 |
| **Candidate E** | #3 | 18 | 13 | 17 | 16 | 64 | 5 |

- **Why Candidate A Won:** Candidate A was the only brainstorm to simultaneously enforce JavaCard Classic 16-bit arithmetic safety (`byte[8]` big-endian VND balance arithmetic inside `JCSystem.beginTransaction()` / `commitTransaction()`), on-chip Issuer `ECPublicKey` verification for **both** `PERSONALIZE` and `CREDIT_PURSE` (`topupSeq` anti-replay), multi-slot isolation with per-card mutex, full 4-surface CR80 `CustomIdCardView` UX, and complete repo hazard identification (`ApiClient.kt` `42.96.5.186` + `seed.js` ticket wipe).

### Mandatory `kongming` Checkpoint 2 Guardrails for `/ak:plan --advice` (`GO`)
1. **Maven Artifact & JDK 17 JPMS Flags:** Use **`com.klinec:jcardsim:3.0.5.11`** from Maven Central (not legacy `com.licel:jcardsim`, which fails clean Maven Central resolution) and pass `--add-modules java.smartcardio --add-opens java.base/java.lang=ALL-UNNAMED --add-opens java.base/java.lang.reflect=ALL-UNNAMED --add-opens java.base/java.util=ALL-UNNAMED` on OpenJDK 17.
2. **Explicit Host-Side NVM Serializer:** Do not assume `CardSimulator` / `OwnerPIN` / `ECPrivateKey` implement `java.io.Serializable`; export/re-hydrate explicit applet EEPROM fields encrypted with AES-256-GCM via atomic temp-file `fsync` + `rename` before returning `9000`.
3. **ASN.1 DER Signature Sizing & X.509 SPKI Prefix:** Allocate `byte[74]` + `short sigLen` on-card for `ALG_ECDSA_SHA_256` ASN.1 DER signatures (`70–72B`, never fixed `byte[64]`), and prepend the 26-byte P-256 SPKI DER header (`3059301306072a8648ce3d020106082a8648ce3d030107034200`) to `65B` uncompressed `0x04||X||Y` points so `cryptoService.js` verifies them natively.
4. **Complete Demo Route Removal:** Remove **both** `POST /api/payment/simulate-signed-webhook` and `POST /api/payment/simulate-transfer` in `paymentRoutes.js` alongside `/lab` and `/lab.js` in `index.js`, and remove `SecureTicketHceService` + `apduservice.xml` from `AndroidManifest.xml`.
5. **Per-Transaction `userPin.reset()` + Contactless Gate Lease:** Call `userPin.reset()` at the end of `0x44` (`DEBIT_PURSE`), `0x2A` (`SIGN_TX`), `0x24` (`CHANGE_PIN`), and `deselect()`, while keeping `0x88` (`GATE_CHALLENGE_RESPONSE`) PIN-less behind a short-lived (20s) single-use Virtual Gate Tap Lease.
