# PipeStream AI — Project Rules & Memory

## Core Architecture & Privacy Rules
- **0 YouTube Embeds:** Never use `youtube.com`, `youtu.be`, or `youtube-nocookie.com` `<iframe>` embeds. All media playback must use native HTML5 `<video>` / `<audio>` elements.
- **0 View Counts:** Never display view counts anywhere in the UI (video cards, watch page, channel feeds, or search results).
- **`yt-dlp` Stream Proxy:** `/api/stream/:videoId` is the exclusive primary stream resolver using `yt-dlp` (`~/.local/bin/yt-dlp` locally, `/usr/local/bin/yt-dlp` or `PATH` in Docker) with `--js-runtimes node`, a 15-minute in-memory URL cache, `/api/prefetch/:videoId` pre-warming, process cleanup on video switch, and exact HTTP `206 Partial Content` / `Range` / `Content-Range` / `Content-Length` / `Accept-Ranges: bytes` / `Content-Type: video/mp4` proxy forwarding for iPad Safari compatibility.
- **Server Binding:** `server.ts` must listen on `0.0.0.0` using `process.env.PORT || 3000`.

## Environment & Workflow Rules
- **Low-RAM HDD Rule:** Do NOT run `npm run lint` or `tsc` on the low-RAM HDD development machine (it hangs). Verify changes directly via targeted endpoint/runtime checks.
- **Branding:** Always preserve **Made by Ansh Maurya** branding.
