# Spoolink

Watch and control your **Elegoo Centauri Carbon** from your iPhone or Android phone, anywhere. It also keeps your projects, with their STL files (shown in 3D), notes and prints.

It has two parts:

| Part | Where it runs | What it does |
| --- | --- | --- |
| `bridge/` | An always-on computer at home, on the same network as the printer (Raspberry Pi, old laptop, NAS, mini PC) | Talks to the printer over Elegoo's local SDCP protocol, shares the camera, stores projects and STLs, and serves a secure API |
| `app/` | Your phones (iOS and Android), plus a web version the bridge serves | The dashboard: live progress, camera, temperatures, pause, resume, stop, light, projects, STL upload and 3D preview |

```
 Phone (anywhere) ──Tailscale / Cloudflare Tunnel──▶ Bridge (home) ──LAN──▶ Centauri Carbon
```

The printer only talks on your home network, so something at home has to relay for it. That is the bridge. Every request to it needs your access token.

### Two ways to connect

- **Home Wi-Fi only (no setup):** in the Android app, open Settings, choose **Home Wi-Fi only** and tap **Search my network**. The app finds the printer and talks to it directly. You don't need a bridge or Tailscale. It only works while your phone is on the same Wi-Fi as the printer, and projects are kept on that phone. The first time you open a 3D preview in this mode, it needs internet to load the 3D viewer.
- **Anywhere:** set up the bridge on your computer below (one double-click on Windows). It works from any network, and projects are shared between all your phones and the web version.

You can switch between them in Settings at any time.

---

## 1. Set up your home computer

### Windows (one installer)

1. Download `Spoolink-Setup-<version>.exe` and open it. No admin rights needed. If Windows shows "Windows protected your PC", click **More info** then **Run anyway** (the installer isn't code-signed yet).
2. Click **Install**. It brings its own copy of Node.js, starts Spoolink, makes it start by itself when you sign in, and downloads OrcaSlicer in the background.
3. The **Use Spoolink away from home** page walks through Tailscale and checks each step for you: install Tailscale, sign in, and turn on the away-from-home link (Funnel). You can skip it and finish later from the Spoolink page.
4. Leave **Open Spoolink** ticked and click **Finish**. The Spoolink page (`http://localhost:8787/setup`, also the **Spoolink** shortcut in the Start menu and on the desktop) shows a QR code, a 6-digit code, and whether your printers, slicer and away-from-home access are working.

Everything goes in `%LOCALAPPDATA%\CentauriAnywhere`, so updating keeps your printers and projects. The log is `bridge.log` there. To remove Spoolink, use **Settings > Apps**.

Build the installer on Linux with `bridge/windows/installer/build.sh` (needs `nsis`). The older zip with `Install Spoolink.cmd` still works.

### Connect your phone

In the app, tap **Connect to my computer**, then **Scan QR code** (or type the 6 digits). On iPhone you can also just point the Camera app at the QR code. That's all: no address or token to type.

The code works once, for 10 minutes, and only while the setup page is open. Five wrong guesses throw it away, and pairing stops for an hour after 20 wrong guesses, so it's safe even though the bridge is on the internet. The setup page itself only opens on the computer running the bridge.

After pairing, the Android app uses the computer's home address while you're on your Wi-Fi and its internet address when you're away. It switches by itself the moment the phone joins or leaves a network.

If you used Home Wi-Fi mode before, pairing copies that phone's printers (Bambu access codes included), projects with their STL files and settings, spools and calendar to the computer. Running it again (Settings, **Copy to my computer**) only adds what's missing.

**Slicing:** the Windows installer downloads OrcaSlicer for you. If it's missing, press **Install slicer** on the setup page; no restart needed.

### Mac, Linux or Docker

You need Node.js 20 or newer (or Docker).

```bash
cd bridge
npm install
npm start
```

Then open `http://localhost:8787/setup` on that computer and connect your phone as above. It finds an Elegoo printer by itself; you can add others in the app.

**With Docker:** `docker compose up -d` in `bridge/` (uses host networking so discovery works). Open the setup page on the host.

Settings (environment variables, all optional):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PRINTER_IP` | discovered | Printer address |
| `ACCESS_TOKEN` | generated | Token the app sends (pairing hands it over for you) |
| `PORT` | `8787` | Bridge port |
| `DATA_DIR` | `bridge/data` | Where projects and STLs are kept |
| `CAMERA_URL` | from printer, else `http://PRINTER_IP:3031/video` | Override the camera stream |
| `MAX_UPLOAD_MB` | `200` | Biggest STL you can upload |
| `ORCA_SLICER` | found automatically | Path to the OrcaSlicer program, for slicing |
| `PUBLIC_URL` | from Tailscale | Your bridge's internet address, if you use something other than Tailscale Funnel |

## 2. Use it away from home

Install Tailscale on the **computer only** (https://tailscale.com/download) and sign in. Nothing goes on your phone. Then press **Turn on** next to "Away from home" on the setup page. That runs `tailscale funnel --bg 8787`, which gives the bridge an address like `https://my-pc.tail1234.ts.net`. The first time, Tailscale asks you to approve Funnel in a browser tab.

If you paired before turning it on, tap **Connect again** in the app's Settings so the phone learns the new address.

Prefer Cloudflare Tunnel? Point it at `http://localhost:8787` and start the bridge with `PUBLIC_URL=https://printer.yourdomain.com`.

## 3. Put the app on your phones

### Fastest: the web version (iOS and Android, no app store)

Open your bridge address in Safari (iPhone) or Chrome (Android), enter the token, then use **Share → Add to Home Screen** (iPhone) or **⋮ → Add to Home screen** (Android). It opens full screen like an app.

### Native app with Expo Go (good for trying it)

```bash
cd app
npm install
npx expo start --tunnel
```

Install **Expo Go** from the App Store or Play Store and scan the QR code. This needs your computer running `expo start`.

### Native app installed for good

Build in the cloud with Expo's build service (free tier works). You need a free Expo account.

```bash
cd app
npx eas-cli@latest login
npx eas-cli@latest build:configure

# Android: makes an .apk you can install directly
npx eas-cli@latest build -p android --profile preview

# iPhone: needs an Apple Developer account ($99/year), then TestFlight
npx eas-cli@latest build -p ios --profile production
npx eas-cli@latest submit -p ios
```

Before building, change `ios.bundleIdentifier` and `android.package` in `app/app.json` if you want different IDs.

In the app, open **Settings**, enter the bridge address and token, and tap **Test and save**.

## More than one printer (Elegoo and Bambu Lab)

The home screen shows every printer you add, each with its live camera, progress, time left and temperatures. Tap a printer for its full page.

Add printers from the **Add** button on the home screen or from **Settings → Printers**. **Search my network** finds Elegoo printers (UDP discovery) and Bambu printers (they announce themselves on UDP 2021), or you can type the IP address.

**Bambu Lab A1, A1 mini, P1S, P1P** (Home Wi-Fi mode in the Android app, or Anywhere mode with the bridge):

1. On the printer's screen, open Settings → Network (WLAN). Note the **IP address** and the **access code**.
2. Find the **serial number** in the printer's device info or in Bambu Handy.
3. Add the printer in the app with those three. In Anywhere mode the access code stays in `bridge/data/printers.json` on your bridge and is never sent back to the app. In Home Wi-Fi mode it stays in the phone's secure storage.
4. Status and camera work right away. For **pause, stop and the light**, recent Bambu firmware also needs **LAN Only mode** and **Developer mode** turned on in the same Network menu. Without them the printer ignores those commands.

Bambu printers don't keep a print history, so the bridge records each job it sees finish and shows those under Recent prints. Prints you slice in the app can be sent to the A1 (LAN Only plus Developer mode needed); reprinting older jobs is still done from Bambu Studio or Handy.

Home Wi-Fi mode (no bridge) talks to Elegoo and Bambu printers directly from the Android app: status, camera, pause, stop and the light. The iPhone home-screen web app can't open the encrypted connection Bambu printers use, so it reaches them through the bridge. Away from home, switch to Anywhere mode; that always goes through the bridge. Slicing, alerts and the camera check need the bridge in either case.

## Slicing and printing from the app

Open an STL in a project, pick the printer, tap **Slice**. The bridge slices it with OrcaSlicer using the official Elegoo Centauri Carbon or Bambu Lab A1 profile plus the settings saved with that STL (scale, material, layer height, infill, supports, copies). You see a 3D layer preview, the print time and the grams. **Print now** sends the file to the printer and starts it.

- **Docker:** the image includes OrcaSlicer (x86-64 computers). Nothing to install.
- **Without Docker:** install [OrcaSlicer](https://github.com/SoftFever/OrcaSlicer/releases) on the bridge computer. The bridge finds it in the usual place on Mac, Windows and Linux, or set `ORCA_SLICER` to the program's path.
- The Centauri Carbon gets the file over its normal upload port (the same one Elegoo's slicer uses). The A1 gets it over FTPS and needs **LAN Only** plus **Developer mode**; it prints from the external spool.
- Bed temperature uses the textured PEI plate that ships with both printers.

### 3D preview

The model and the sliced result show in 3D on the printer's build plate, drawn to scale (256 × 256 mm with a 10 mm grid and the full print space outlined), so you can see how much room a part takes. Drag to turn, pinch to zoom, two fingers to move, double-tap to jump between the whole plate and a close-up. After slicing, switch between **Sliced** and **Model** and drag the layer slider to see the print build up. **Full screen and tools** opens it on its own screen, where turning the phone sideways is allowed.

### Slicer tools (full screen)

Tap **☰ Tools** in full screen. It's a side bar when the phone is sideways and a sheet from the bottom when it's upright, with the model in the rest of the screen.

- **Settings:** layer height, infill, supports and copies, plus about 40 OrcaSlicer settings: walls, top and bottom layers, infill and top patterns, seam, wall generator, ironing, fuzzy skin, vase mode, first layer, elephant foot, support type, style, angle, gap and interface, brim, skirt, speeds, nozzle and bed temperatures, fan, flow ratio and retraction. Anything you don't change keeps the printer profile's value, shown under each setting.
- **Edit:** rotate 90° on any axis, lay flat by tapping a side, scale, stretch along one axis, and cut across, left/right or front/back (keep one piece or both; the second piece is added to the project). Undo, and **Original** puts back the uploaded file.
- **Supports:** paint where supports must go (green) or must not (red) with a brush, or paint every overhang steeper than an angle in one tap. With supports set to None, only painted spots get support. The painting goes to OrcaSlicer in a 3MF.
- **Slice** saves your changes and slices; the result shows in 3D with time and filament.

## Alerts and print watch

Open **Settings → Alerts and print watch**.

- **Phone alerts** go through the free [ntfy](https://ntfy.sh) app (iPhone and Android, no account). Tap **Make one** for a private topic name, then **Open in ntfy** to subscribe. You get a message with a camera picture when a printer reports an error and when a print finishes. Alerts come from the bridge, so they arrive even when the app is closed.
- **Camera failure check**: while a print runs the bridge looks at a camera frame every 10 seconds with Obico's open-source failure detection model (it downloads once, about 200 MB, and runs on the bridge; nothing is uploaded). If it sees spaghetti or a loose part you get an alert, and with **Pause when it looks failed** turned on it pauses the print when it's quite sure.
- **Print watch** (from the printer page) shows the camera with what the check sees boxed in red, next to what the slice should look like at the current layer.
- The detector needs a computer with a 64-bit processor (a Raspberry Pi 4/5 with 64-bit OS works, a little slower).

## What's in the app

- **Home**: every printer at a glance with its camera feed. A day and night switch in the corner changes the theme, with the sun turning into a moon.
- **Printer**: live state, progress with layer count, time left and a finish time, camera (live or a data saver mode with a still every 2 s; tap it for fullscreen, and rotate to landscape), nozzle, bed and chamber temperatures, chamber light, pause and resume, and hold-to-stop (press and hold so a stray tap can't cancel a print).
- **Recent prints**: the printer's own history with a picture of each print, when it ran, how long it took and whether it finished, failed or was stopped. Tap one to print it again if the file is still on the printer.
- **Calendar**: plan prints for a day with a printer, a spool, the grams and print time from your slicer. Finished prints from every printer show up on their day. Mark a plan done, or log a finished print, and its filament comes off the spool. Slipped plans and plans that need more filament than a spool has are flagged.
- **Filament**: every spool with what's left, what it's loaded on, grams and cost used this month, an 8-week usage chart and use by material. Spools that run low or empty get a Reorder button (your saved shop link, or a shopping search for the same filament) and a "New roll arrived" button that adds a fresh copy. Printers don't report how much filament a job used, so the grams come from your slicer.
- **Projects**: Active, Saved for later and Done. Each has STL models, links to model pages (Printables, MakerWorld, Thingiverse, Thangs, Cults and others, saved with the page's title and picture), notes that save themselves, and a log of prints you add from any printer's current job.
- **Each STL**: a 3D preview you can rotate and zoom, plus print settings that are saved with it: scale (with the printed size and a check against the 256 mm build volume), material, filament color (the preview takes that color), layer height, infill, supports, copies and notes. Changes save automatically and show up on every phone.
- **Settings**: Home Wi-Fi or Anywhere mode, printer search, bridge address, token (stored in the iOS Keychain or Android Keystore), appearance (System, Light or Dark), camera mode.

The look follows the reference videos: a soft grey canvas, white rounded cards, one deep-blue hero card with bar chart, black pill buttons, and the small interactions (sliding pill tabs, squash toggle, hold to confirm, loading skeletons, a button that turns into an upload progress bar).

## Try it without the printer

```bash
cd bridge
npm run mock-printer          # pretend Centauri Carbon with a test camera
npm run mock-bambu            # pretend Bambu A1 (serial MOCKA1SERIAL01, access code 12345678)
PRINTER_IP=127.0.0.1 npm start
```

## Updating the web version

The bridge serves a built copy of the app from `bridge/app-web`. After changing the app:

```bash
cd app && npm run build:web
```

## Notes and limits

- Elegoo doesn't publish the SDCP protocol. This uses the community documentation (OpenCentauri and Home Assistant projects). It was tested against the included simulator, not a real printer yet, so expect small fixes on first contact. Most likely to need a tweak are the light command and some status codes. The bridge logs what it gets from the printer.
- The printer allows only a few connections at once. The bridge opens one camera stream and shares it between all your phones.
- If Elegoo's own app or slicer is connected at the same time, it counts toward that limit.
- Slicing, the upload and the camera check were tested against the simulators and the real OrcaSlicer and detector, not yet against the real printers.
- The camera check catches clear failures (spaghetti, a part knocked loose). It can't see small defects, and a dark chamber hurts it, so leave the light on.

## Bridge API (all routes need `Authorization: Bearer <token>`)

| Method and path | What it does |
| --- | --- |
| `GET /api/health` | No token needed. Checks the bridge is up |
| `POST /api/pair` | No token needed. `{code}` from the setup page, returns the token and the bridge addresses |
| `GET /setup` | Setup page with QR code. Only from the computer itself |
| `GET/POST /api/printers` | All printers with their status, or add one `{ brand, name, ip, model, serial, accessCode }` |
| `GET /api/printers/discover` | Search the network for Elegoo and Bambu printers |
| `GET/PATCH/DELETE /api/printers/:id` | One printer (an empty access code on PATCH keeps the saved one) |
| `/api/printers/:id/status` · `print/*` · `light` · `files` · `history` · `camera/*` | The same routes as below, for one printer |
| `GET /api/filament` | Spools, recent use, planned prints, stats and shortfalls |
| `POST /api/spools` · `PATCH/DELETE /api/spools/:id` · `POST …/:id/use` `{ grams, label }` · `POST …/:id/restock` | Spools and filament use |
| `DELETE /api/usage/:id` | Undo a logged use |
| `POST /api/plans` · `PATCH/DELETE /api/plans/:id` | Planned prints (`status: "done"` takes the grams off the spool) |
| `POST /api/projects/:id/links` `{ "url": "…" }` · `DELETE …/links/:linkId` | Save or remove a model page link |
| `GET /api/status` | First printer's status (the routes below act on the first printer, for older apps) |
| `GET /api/slicer` | Whether slicing is available |
| `POST /api/models/:id/slice` `{ printerId }` | Slice an STL with its saved settings (returns a job to poll) |
| `GET /api/slices?modelId=` · `GET/DELETE /api/slices/:id` · `GET …/:id/preview` · `GET …/:id/file` | Slice jobs, layer preview, the sliced file |
| `POST /api/slices/:id/print` `{ printerId?, useAms? }` | Send the sliced file to the printer and start it |
| `GET /api/alerts` · `PATCH /api/alerts/settings` · `POST /api/alerts/test` · `DELETE /api/alerts` | Alert settings, recent alerts, test message |
| `GET /api/printers/:id/watch` | Camera check state and the slice being printed |
| `WS /api/live?token=` | Pushes `printers` (all statuses) and `status` (first printer) messages |
| `POST /api/print/pause` · `resume` · `stop` | Job control |
| `POST /api/light` `{ "on": true }` | Chamber light |
| `GET /api/camera/stream` · `snapshot` | MJPEG stream or one JPEG |
| `GET /api/files` · `POST /api/print/start` | Files on the printer, start a file |
| `GET /api/history` · `GET /api/history/thumb?url=` | Recent prints, and their pictures from the printer |
| `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` | Projects |
| `POST /api/projects/:id/models` (multipart) · `DELETE …/models/:modelId` | STL files |
| `PATCH /api/projects/:id/models/:modelId` `{ "settings": { "scalePct": 150 } }` | Save print settings for an STL |
| `GET /api/models/:modelId` | One STL's details, size and settings |
| `POST /api/projects/:id/prints` | Add the current job to the project's print log |
| `GET /viewer?model=&token=` · `GET /camera?token=` | Pages the app embeds |
