# MelaTag demo

A privacy-first QR wristband for lost children. Team Ctrl C Ctrl V, OpenVerse '26.

**Quick look:** [melatag.onrender.com/demo](https://melatag.onrender.com/demo) (the first load can take about a minute). It shows the finder's phone and the parent's phone side by side.

## Put it online (Render, free plan)

1. Push this repo to GitHub and sign in to https://render.com with GitHub.
2. Choose **New > Blueprint** and pick this repo. `render.yaml` sets up the app and its database.
3. Open the address Render gives you. The free plan sleeps when idle, so the first load can take about a minute.

## Run it on a laptop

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
- Storage: Postgres when `DATABASE_URL` is set, otherwise one local JSON file.
- Phone alerts: standard Web Push (`web-push` package). They work with the page closed and hold no personal details.
- The finder page is in English, Hindi and Telugu.
- "My child is with me now" stops the tag, and later scans say the child is safe.
- The finder's page only receives the tag's status. Guardian details need a separate private key.
- The parent can choose to show their number. It is off by default, and appears only after "I found this child" is tapped.
- The finder can leave their own number so the family can call them.
- The guardian page shows when the tag was last scanned.
- If the parent closes their page, the home page on the same phone takes them back to their active tags.
- The parent can add time to a tag without printing a new QR.
- An expired tag can still raise an alert for 24 hours, in case the event runs late. A cancelled tag stops at once.
- After those 24 hours the tag stops and its data is deleted, while the server is running or when it next starts.

## Not done yet

- No SMS or WhatsApp. Phone alerts depend on the parent's browser allowing notifications. Otherwise the page must stay open.
- No organiser dashboard.
- GPS works only on https and only if the finder allows it. Otherwise they type a landmark.
- The app does not encrypt stored details itself, and there is no login. Use made-up details.
- No offline support.

## AI use

Built with AI assistance.
