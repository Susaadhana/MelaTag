# MelaTag demo

A privacy-first QR wristband for lost children. Team Ctrl C Ctrl V, OpenVerse '26.

## Run it

1. Install Node.js 18 or newer from https://nodejs.org (LTS version).
2. Open a terminal in this folder and run `npm install`, then `npm start`.
3. Open http://localhost:3000 on the laptop.
4. Connect the phones to the same Wi-Fi or hotspot as the laptop. If Windows asks about the firewall, allow access.

If PowerShell blocks npm, use `npm.cmd install` and `npm.cmd start`.

Run the tests with `npm test`.

## Turn on GPS (needs https)

Phones share location only with https sites. Keep the demo running, then in a second terminal:

1. `winget install --id Cloudflare.cloudflared` (once), then close and reopen the terminal.
2. `cloudflared tunnel --url http://localhost:3000`
3. Open the `https://….trycloudflare.com` address it prints **on the laptop** and create a new tag there.

Anyone with that address can open the demo while the tunnel runs. Use made-up details.

## Try the full journey

1. On the laptop, create a tag. The guardian page opens with the QR.
2. Scan the QR with a phone and tap "I found this child".
3. Type a landmark and send it.
4. The alert appears on the guardian page within about 2 seconds.
5. Cancel the tag and scan again. It no longer works.

## How it works

- Server: Node.js with its built-in `http` module. Pages: plain HTML, CSS and JavaScript.
- QR: the `qrcode` package. The QR holds only a link with a random tag code.
- Storage: one JSON file (`data/tags.json`).
- The finder's page only receives the tag's status. Guardian details need a separate private key.
- The parent can choose to show their number. It is off by default, and appears only after "I found this child" is tapped.
- The finder can leave their own number so the family can call them.
- The guardian page shows when the tag was last scanned.
- The parent can add time to a tag without printing a new QR.
- An expired tag can still raise an alert for 24 hours, in case the event runs late. A cancelled tag stops at once.
- After those 24 hours the tag stops and its data is deleted, while the server is running or when it next starts.

## Not done yet

- Alerts show on the guardian page only. There is no SMS, WhatsApp or push.
- GPS works only on https and only if the finder allows it. Otherwise they type a landmark.
- The stored data is not encrypted, and there is no login. Use made-up details.
- No offline support.
- not fully done yet

## AI use

Built with help from Claude (AI).
