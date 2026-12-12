# TikTok downloader

A mobile-first media utility for TikTok links. It uses the TikWM API for metadata and media URLs, a small Vercel serverless layer to keep the API key private, and FFmpeg WebAssembly for optional local compression/audio processing.

> Use this project only for videos and audio you own or are explicitly authorized to download, transform, and save. This tool does not grant rights to third-party content. Follow TikTok's terms and the API provider's terms.

## Features

- Video metadata analysis and in-page preview.
- Photo-mode carousel detection from TikWM's `data.images` array.
- Per-slide selection, Select all / Clear controls, and selected-photo export.
- Multi-file photo exports are packaged as a ZIP locally in the browser; a single selected file downloads directly.
- Optional Live Photo motion pairing when the provider actually returns matching still-image and motion-video URLs. This is provider-dependent and is not guaranteed for every post.
- Standard and HD source selection when provided by the API.
- Music preview and MP3 download.
- Video-only export (audio track removed).
- Optional video compression with a real FFmpeg WebAssembly encode.
- Optional audio re-encoding with a selectable MP3 bitrate.
- Random file names in the format `Tiktok_downloader_12345.mp4` / `.mp3`.
- Progress reflects transferred bytes or encoder progress events. API lookup and engine loading use an indeterminate state because those providers do not expose a reliable percentage.
- Provider quota is shown only when TikWM returns quota headers.
- Media is proxied from allow-listed TikTok CDN hostnames; no media files are persisted by this application.

## Stack

- Vite + vanilla JavaScript
- Vercel Node.js Functions
- TikWM API
- FFmpeg WebAssembly (runs in the visitor's browser)

## Anonymous request protection

## Deploy to Vercel

1. Push this repository to GitHub and import it into Vercel.
2. In Vercel, open **Project → Settings → Environment Variables**.
3. Add a variable named `TIKWM_API_KEY`.
4. Choose **Secret** as the variable type and apply it to Production (and Preview if needed).
5. Save, then redeploy the project.

The key is read only by `api/resolve.js`. It is never sent to the browser and must never be committed to GitHub.

API reference: [TikWM API docs](https://tikwmapi.com/docs.html). The documented video endpoint is `GET https://api.tikwmapi.com/?url=...` and it requires the `x-tikwmapi-key` header.

## Local development

Requires Node.js 20 or newer.

```bash
npm install
cp .env.example .env.local
```

Put your own API key in `.env.local`:

```env
TIKWM_API_KEY=your_private_key
```

Then run:

```bash
npm run dev
```

Vite does not execute Vercel Functions by itself. For local API testing, use the Vercel CLI with `vercel dev` after linking the project, or deploy a preview to Vercel.

## Progress and device limitations

- Link analysis is an API request, not a media transfer, so it is shown as a live/indeterminate state.
- Direct media downloads report a percentage only when the upstream CDN provides a content length. Otherwise, the UI reports bytes received and does not invent a percentage.
- FFmpeg WebAssembly is loaded on first edit (about 31 MB for the core). Encoding time depends on device speed, file length, and resolution. Low-end phones may need to keep clips short.
- Large downloads can be interrupted by the browser, network, or hosting function limits. The site does not claim to continue downloads in the background.
- Browser-side FFmpeg processing can use significant device memory. If a phone reports an out-of-memory error, try a shorter or smaller source.
- Photo ZIP export runs locally and is capped at 120 MB per export to reduce memory pressure on phones. Select fewer slides if the cap is reached.
- Photo carousel support depends on the API returning its image URL array. Live Photo motion is optional: the current public TikWM post schema exposes `images`, but does not guarantee a paired motion-video field, so regular photo carousels are supported independently of Live Photo.
