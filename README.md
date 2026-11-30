# Samaya's Sky

A quiet phone window for Samaya, age 3, in Seattle. The whole screen is the sky. She taps a sun, a cloud, rain, or the moon on the windowsill, and the sky changes. Notes stay in this browser, on this phone.

There is no account and no robot voice.

## Run it

```bash
node server.js
```

Open [http://127.0.0.1:8741](http://127.0.0.1:8741).

The page is static. Any file host works, including GitHub Pages. `server.js` is only a local preview.

## Her window

Before 6:00 PM Seattle time the window is a morning sky. From 6:00 PM it is night, and the big moon can be tapped through full, half, thin, and cloud-covered. One tap saves the day. If Amma has recorded that sound, it plays. Rain also makes a soft water-plop. Nothing on her screen is a sentence.

To try a time:

- Morning: `?hour=10`
- Night moon: `?hour=20`
- A chosen day: `?on=2026-11-30`

## Amma

Press and hold the small ring in the top corner for about a second and a half. A short tap does nothing. That page has this week's season note, the last thirty days as pictures, and which voice clips are recorded.

Put `.m4a` files in `audio/`:

- `audio/rain.m4a`
- `audio/cloud.m4a`
- `audio/sun.m4a`
- `audio/moon.m4a`
- `audio/moon-full.m4a`
- `audio/moon-half.m4a`
- `audio/moon-thin.m4a`
- `audio/moon-hidden.m4a`

## Tests

```bash
npm install
npx playwright install chromium
npm test
```

Playwright checks the page at 320×568 and 390×844.
