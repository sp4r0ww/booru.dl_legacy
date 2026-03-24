# booru.dl (legacy)

> ⚠️ **This is the legacy web-only version.** I strongly recommend using the new version, which is a full desktop application for Windows with significantly more features, custom site support, and no Python setup required. You can download it and read about the new features here: **[booru.dl Electron App](https://gitlab.com/sp4r0ww/booru.dl)**

---

Image scraper and browser for booru sites with a web UI. Downloads in highest available resolution (prefers PNG over JPEG).

## Supported sites
- yande.re
- Danbooru (2 tag limit for anonymous and free account)
- Konachan
- Gelbooru (auth required)

## Requirements
Python 3.8+
```
pip install flask requests
```

## Usage
```
python server.py
```
Then open `http://localhost:5000`.

## Auth
Some sites require or benefit from authentication:
- **Danbooru** — anonymous and free account: 2 tag limit. gold account: 6 tag limit. login + API key from account settings
- **Gelbooru** — login (user_id) + API key required for post browsing; find both in account → options → API

## Features

**Viewer**
- Paginated image browser (12 / 24 / 48 / 100 per page)
- Video preview on hover (webm/mp4)
- Lightbox with ← → keyboard navigation and cross-page browsing
- Tag autocomplete as you type
- All filters apply to the viewer in real time

**Filters**
- Min / max rating range (safe / questionable / explicit)
- Blacklist tags (space-separated)
- Min resolution (width × height)

**Downloader**
- Download queue — stack multiple site+tag jobs, runs sequentially
- Filename templates: `{id}_{artist}_{character}` etc.
- Duplicate detection (MD5 hash, shared across queue jobs)
- Sort downloads into subfolders by rating
- Download videos (webm/mp4) optionally
- Configurable delay and retry count with exponential backoff
- Skips already downloaded files (resumable)
- Pause / resume / stop

**UI**
- Live download log with export to .txt
- Browser notification on completion
- Dark anime aesthetic

## File structure
```
booru_downloads/
└── {site}/
    └── {tags}/
        ├── 12345.png          # flat mode
        └── 67890.jpg

        # or with "sort by rating":
        ├── safe/
        ├── questionable/
        └── explicit/
```

## Filename template tokens
`{id}` `{artist}` `{character}` `{series}` `{rating}` `{width}` `{height}` `{md5}`
