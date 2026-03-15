import time
import hashlib
import threading
import urllib.parse
from pathlib import Path

import requests
from flask import Flask, jsonify, request, send_from_directory

app = Flask(__name__, static_folder=".", static_url_path="")

SITES = {
    "yandere":      {"name": "yande.re",    "base_url": "https://yande.re",           "api_type": "moebooru", "page_limit": 100},
    "danbooru":     {"name": "Danbooru",    "base_url": "https://danbooru.donmai.us", "api_type": "danbooru", "page_limit": 200},
    "konachan":     {"name": "Konachan",    "base_url": "https://konachan.com",       "api_type": "moebooru", "page_limit": 100},
    "gelbooru":     {"name": "Gelbooru",    "base_url": "https://gelbooru.com",       "api_type": "gelbooru", "page_limit": 100},
}

HEADERS = {"User-Agent": "BooruScraper/2.0 (personal use)"}

ALLOWED_PROXY_DOMAINS = (
    "yande.re", "danbooru.donmai.us", "cdn.donmai.us",
    "konachan.com", "konachan.net", "gelbooru.com",
)

download_state = {
    "running": False, "paused": False,
    "done": 0, "failed": 0, "skipped": 0, "bytes": 0,
    "current_file": "", "queue": [], "queue_index": 0, "log": [],
}
state_lock = threading.Lock()


def log(msg: str):
    with state_lock:
        download_state["log"].append(msg)
        if len(download_state["log"]) > 500:
            download_state["log"] = download_state["log"][-500:]

def fetch_posts_page(site_key: str, tags: str, page: int, auth: dict = None) -> list:
    site  = SITES[site_key]
    base  = site["base_url"]
    limit = site["page_limit"]
    api   = site["api_type"]

    auth_params = {}
    if auth and auth.get("login") and auth.get("api_key"):
        if api in ("moebooru", "danbooru"):
            auth_params = {"login": auth["login"], "api_key": auth["api_key"]}

    try:
        if api == "moebooru":
            r = requests.get(f"{base}/post.json",
                             params={"tags": tags, "page": page, "limit": limit, **auth_params},
                             headers=HEADERS, timeout=15)
            return r.json() if r.ok else []

        elif api == "danbooru":
            r = requests.get(f"{base}/posts.json",
                             params={"tags": tags, "page": page, "limit": limit, **auth_params},
                             headers=HEADERS, timeout=15)
            return r.json() if r.ok else []

        elif api == "gelbooru":
            params = {"page": "dapi", "s": "post", "q": "index",
                      "json": 1, "tags": tags, "pid": page - 1, "limit": limit}
            if auth and auth.get("login") and auth.get("api_key"):
                params["api_key"] = auth["api_key"]
                params["user_id"] = auth["login"]
            r = requests.get(f"{base}/index.php", params=params,
                             headers=HEADERS, timeout=15)
            if r.ok:
                data = r.json()
                return data.get("post", []) if isinstance(data, dict) else []
            print(f"[gelbooru] HTTP {r.status_code}: {r.text[:100]}")
            return []
    except Exception as e:
        log(f"[ERROR] fetch page {page}: {e}")
        return []


def best_url(post: dict, api_type: str) -> tuple:
    if api_type == "moebooru":
        url = post.get("file_url") or post.get("jpeg_url", "")
    else:
        url = post.get("file_url", "")
    if not url:
        return "", ""
    ext = Path(urllib.parse.urlparse(url).path).suffix.lower()
    return url, ext


def normalize_rating(raw) -> str:
    r = (raw or "s").lower().strip()
    if r in ("s", "safe", "g", "general"):           return "s"
    if r in ("q", "questionable", "sensitive"):       return "q"
    if r in ("e", "explicit"):                        return "e"
    return "s"


def sizeof_fmt(num: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if num < 1024.0:
            return f"{num:.1f} {unit}"
        num /= 1024.0
    return f"{num:.1f} TB"


def build_filename(post: dict, template: str) -> str:
    if not template:
        return str(post.get("id", "unknown"))

    def sanitize(s: str) -> str:
        for ch in '/\\:<>"|?*': s = s.replace(ch, "_")
        return s[:64]

    def first_tag(raw: str) -> str:
        parts = (raw or "").strip().split()
        return parts[0] if parts else "unknown"

    tokens = {
        "id":        str(post.get("id", "unknown")),
        "rating":    normalize_rating(post.get("rating")),
        "width":     str(post.get("image_width") or post.get("width") or "0"),
        "height":    str(post.get("image_height") or post.get("height") or "0"),
        "md5":       post.get("md5") or "",
        "artist":    sanitize(first_tag(post.get("tag_string_artist") or post.get("author") or "")),
        "character": sanitize(first_tag(post.get("tag_string_character") or "")),
        "series":    sanitize(first_tag(post.get("tag_string_copyright") or "")),
    }
    try:
        result = template.format(**tokens)
    except (KeyError, ValueError):
        result = str(post.get("id", "unknown"))
    return result or str(post.get("id", "unknown"))


def file_hash(path: Path) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def post_to_dict(p: dict, api_type: str) -> dict:
    url, ext = best_url(p, api_type)

    if api_type == "danbooru":
        preview_url = p.get("preview_file_url") or url
        sample_url  = p.get("large_file_url") or url
    else:
        preview_url = p.get("preview_url") or p.get("sample_url") or url
        sample_url  = p.get("sample_url") or url

    return {
        "id":          p.get("id"),
        "preview_url": preview_url,
        "file_url":    url,
        "sample_url":  sample_url,
        "ext":         ext,
        "width":       p.get("image_width") or p.get("width"),
        "height":      p.get("image_height") or p.get("height"),
        "file_size":   p.get("file_size"),
        "rating":      normalize_rating(p.get("rating")),
        "tags":        p.get("tag_string") or p.get("tags", ""),
        "md5":         p.get("md5", ""),
    }

def download_worker(site_key, tags, output_dir,
                    limit, min_rating, max_rating,
                    skip_existing, delay,
                    download_videos, sort_by_rating,
                    retries, blacklist,
                    min_width, min_height,
                    auth, filename_template,
                    dedup, known_hashes):

    site     = SITES[site_key]
    api_type = site["api_type"]
    out      = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    rating_order = {"s": 0, "q": 1, "e": 2}
    rating_names = {"s": "safe", "q": "questionable", "e": "explicit"}

    log(f"Starting: {site['name']} | tags: {tags}")
    if blacklist:          log(f"Blacklist: {', '.join(blacklist)}")
    if min_width:          log(f"Min res: {min_width}x{min_height}")
    if filename_template:  log(f"Template: {filename_template}")
    if dedup:              log(f"Dedup: on ({len(known_hashes)} known)")
    if auth.get("login"):  log(f"Auth: {auth['login']}")
    log(f"Output: {out.resolve()}")

    page         = 1
    downloaded   = 0
    total_bytes  = 0
    debug_logged = False

    while True:
        with state_lock:
            if not download_state["running"]:
                log("Stopped.")
                break

        while True:
            with state_lock:
                paused  = download_state["paused"]
                running = download_state["running"]
            if not running or not paused:
                break
            time.sleep(0.3)

        with state_lock:
            if not download_state["running"]:
                break

        log(f"Fetching page {page}...")
        posts = fetch_posts_page(site_key, tags, page, auth=auth)
        if not posts:
            log("No more posts.")
            break

        for post in posts:
            with state_lock:
                if not download_state["running"]:
                    break
            while True:
                with state_lock:
                    p = download_state["paused"]
                    r = download_state["running"]
                if not r or not p:
                    break
                time.sleep(0.3)
            with state_lock:
                if not download_state["running"]:
                    break

            post_id    = post.get("id", "?")
            rating     = normalize_rating(post.get("rating"))
            post_level = rating_order.get(rating, 0)

            if not debug_logged and blacklist:
                debug_logged = True
                raw = post.get("tag_string") or post.get("tags", "")
                log(f"  [debug] tags sample: {str(raw)[:120]}")

            if post_level < rating_order.get(min_rating, 0):
                with state_lock: download_state["skipped"] += 1
                continue
            if post_level > rating_order.get(max_rating, 2):
                with state_lock: download_state["skipped"] += 1
                continue

            if blacklist:
                raw_tags  = post.get("tag_string") or post.get("tags", "")
                post_tags = set(raw_tags if isinstance(raw_tags, list) else raw_tags.split())
                matched   = post_tags & blacklist
                if matched:
                    log(f"  [{post_id}] skip blacklist: {', '.join(matched)}")
                    with state_lock: download_state["skipped"] += 1
                    continue

            width  = post.get("image_width")  or post.get("width")  or 0
            height = post.get("image_height") or post.get("height") or 0
            if (min_width and width and width < min_width) or \
               (min_height and height and height < min_height):
                with state_lock: download_state["skipped"] += 1
                continue

            url, ext = best_url(post, api_type)
            if not url:
                with state_lock: download_state["skipped"] += 1
                continue

            if ext in (".webm", ".mp4", ".swf") and not download_videos:
                with state_lock: download_state["skipped"] += 1
                continue

            dest_dir = out / rating_names.get(rating, "safe") if sort_by_rating else out
            dest_dir.mkdir(parents=True, exist_ok=True)

            stem     = build_filename(post, filename_template)
            filename = dest_dir / f"{stem}{ext}"

            if skip_existing and filename.exists():
                with state_lock:
                    download_state["skipped"] += 1
                    download_state["done"]    += 1
                continue

            if dedup:
                post_md5 = post.get("md5", "")
                if post_md5 and post_md5 in known_hashes:
                    with state_lock: download_state["skipped"] += 1
                    continue

            with state_lock:
                download_state["current_file"] = f"{stem}{ext}"

            success = False
            for attempt in range(1, retries + 1):
                try:
                    r = requests.get(url, headers={**HEADERS, "Referer": url},
                                     timeout=60, stream=True)
                    if r.ok:
                        with open(filename, "wb") as f:
                            for chunk in r.iter_content(65536):
                                f.write(chunk)
                        file_size    = filename.stat().st_size
                        total_bytes += file_size
                        downloaded  += 1
                        if dedup:
                            known_hashes.add(post.get("md5") or file_hash(filename))
                        log(f"  ✓ [{post_id}] {ext[1:].upper()} {sizeof_fmt(file_size)}")
                        with state_lock:
                            download_state["done"]  += 1
                            download_state["bytes"] = total_bytes
                        success = True
                        break
                    else:
                        log(f"  ✗ [{post_id}] HTTP {r.status_code} (attempt {attempt}/{retries})")
                except Exception as e:
                    log(f"  ✗ [{post_id}] {e} (attempt {attempt}/{retries})")
                if attempt < retries:
                    time.sleep(2 ** attempt)

            if not success:
                log(f"  ✗ [{post_id}] gave up after {retries} attempts")
                with state_lock: download_state["failed"] += 1
                if filename.exists():
                    filename.unlink()

            if limit > 0 and downloaded >= limit:
                break
            time.sleep(delay)

        if limit > 0 and downloaded >= limit:
            log(f"Limit of {limit} reached.")
            break
        if len(posts) < site["page_limit"]:
            log("Last page. Done!")
            break
        page += 1
        time.sleep(delay)

    with state_lock:
        download_state["current_file"] = ""
    log(f"Summary: {downloaded} downloaded, {sizeof_fmt(total_bytes)}")

def queue_runner(jobs: list, s: dict):
    known_hashes = set()
    for i, job in enumerate(jobs):
        with state_lock:
            if not download_state["running"]:
                log("Queue stopped.")
                break
            download_state["queue_index"] = i

        tags    = job["tags"]
        sk      = job["site"]
        out_dir = str(Path(s["output_dir"]) / sk / tags.replace(" ", "_"))
        log(f"\n[Queue {i+1}/{len(jobs)}] {sk} — {tags}")

        download_worker(
            site_key=sk, tags=tags, output_dir=out_dir,
            limit=s["limit"], min_rating=s["min_rating"], max_rating=s["max_rating"],
            skip_existing=s["skip_existing"], delay=s["delay"],
            download_videos=s["download_videos"], sort_by_rating=s["sort_by_rating"],
            retries=s["retries"], blacklist=s["blacklist"],
            min_width=s["min_width"], min_height=s["min_height"],
            auth=s["auth"], filename_template=s["filename_template"],
            dedup=s["dedup"], known_hashes=known_hashes,
        )

    with state_lock:
        download_state["running"]      = False
        download_state["current_file"] = ""
    log("All jobs finished.")

@app.route("/")
def index():
    return send_from_directory(".", "index.html")


@app.route("/api/sites")
def get_sites():
    return jsonify({k: v["name"] for k, v in SITES.items()})


@app.route("/api/preview")
def preview():
    site_key   = request.args.get("site", "yandere")
    tags       = request.args.get("tags", "")
    page       = int(request.args.get("page", 1))
    per_page   = min(int(request.args.get("per_page", 24)), 100)
    min_rating = request.args.get("min_rating", "s")
    max_rating = request.args.get("max_rating", "e")
    blacklist  = set(request.args.get("blacklist", "").split()) - {""}
    min_width  = int(request.args.get("min_width",  0) or 0)
    min_height = int(request.args.get("min_height", 0) or 0)
    auth = {
        "login":   request.args.get("auth_login", "").strip(),
        "api_key": request.args.get("auth_api_key", "").strip(),
    }
    if site_key not in SITES:
        return jsonify({"error": "unknown site"}), 400

    rating_order = {"s": 0, "q": 1, "e": 2}
    api_type     = SITES[site_key]["api_type"]

    result    = []
    api_page  = page
    has_more  = False

    while len(result) < per_page:
        raw = fetch_posts_page(site_key, tags, api_page, auth=auth)
        if not raw:
            break

        for p in raw:
            r = normalize_rating(p.get("rating"))
            if rating_order.get(r, 0) < rating_order.get(min_rating, 0): continue
            if rating_order.get(r, 0) > rating_order.get(max_rating, 2): continue
            if blacklist:
                pt = set((p.get("tag_string") or p.get("tags", "")).split())
                if pt & blacklist: continue
            w = p.get("image_width")  or p.get("width")  or 0
            h = p.get("image_height") or p.get("height") or 0
            if min_width  and w and w < min_width:  continue
            if min_height and h and h < min_height: continue
            result.append(post_to_dict(p, api_type))
            if len(result) == per_page:
                has_more = True
                break

        if len(raw) < SITES[site_key]["page_limit"]:
            break 
        if not has_more:
            api_page += 1

    return jsonify({
        "posts":    result,
        "page":     page,
        "per_page": per_page,
        "has_more": has_more,
    })


@app.route("/api/start", methods=["POST"])
def start_download():
    global download_state
    with state_lock:
        if download_state["running"]:
            return jsonify({"error": "already running"}), 400

    data      = request.json
    raw_queue = data.get("queue")

    if raw_queue:
        jobs = raw_queue
    else:
        site_key = data.get("site", "yandere")
        tags     = data.get("tags", "")
        if site_key not in SITES:
            return jsonify({"error": "unknown site"}), 400
        if not tags.strip():
            return jsonify({"error": "tags required"}), 400
        jobs = [{"site": site_key, "tags": tags}]

    shared = {
        "output_dir":        data.get("output_dir", "./booru_downloads"),
        "limit":             int(data.get("limit", 0)),
        "min_rating":        data.get("min_rating", "s"),
        "max_rating":        data.get("max_rating", "e"),
        "skip_existing":     data.get("skip_existing", True),
        "delay":             float(data.get("delay", 1.0)),
        "download_videos":   data.get("download_videos", False),
        "sort_by_rating":    data.get("sort_by_rating", False),
        "retries":           max(1, min(10, int(data.get("retries", 3)))),
        "blacklist":         set(t.strip() for t in data.get("blacklist", "").split() if t.strip()),
        "min_width":         int(data.get("min_width", 0) or 0),
        "min_height":        int(data.get("min_height", 0) or 0),
        "auth":              {"login":   data.get("auth_login", "").strip(),
                              "api_key": data.get("auth_api_key", "").strip()},
        "filename_template": data.get("filename_template", "").strip(),
        "dedup":             data.get("dedup", False),
    }

    with state_lock:
        download_state = {
            "running": True, "paused": False,
            "done": 0, "failed": 0, "skipped": 0, "bytes": 0,
            "current_file": "",
            "queue": [f"{j['site']}:{j['tags']}" for j in jobs],
            "queue_index": 0, "log": [],
        }

    threading.Thread(target=queue_runner, args=(jobs, shared), daemon=True).start()
    return jsonify({"ok": True, "jobs": len(jobs)})


@app.route("/api/pause", methods=["POST"])
def pause_download():
    with state_lock:
        download_state["paused"] = not download_state["paused"]
        paused = download_state["paused"]
    return jsonify({"paused": paused})


@app.route("/api/stop", methods=["POST"])
def stop_download():
    with state_lock:
        download_state["running"] = False
        download_state["paused"] = False
    return jsonify({"ok": True})


@app.route("/api/proxy")
def proxy():
    raw_qs = request.query_string.decode("utf-8")
    url = ""
    for part in raw_qs.split("&"):
        if part.startswith("url="):
            url = urllib.parse.unquote(part[4:])
            break

    if not url:
        return jsonify({"error": "no url"}), 400
    if not any(d in url for d in ALLOWED_PROXY_DOMAINS):
        return jsonify({"error": "domain not allowed"}), 403
    try:
        req      = requests.Request("GET", url, headers={**HEADERS, "Referer": url})
        prepared = req.prepare()
        prepared.url = url
        with requests.Session() as sess:
            r = sess.send(prepared, timeout=30, stream=True)

        content_type = r.headers.get("Content-Type", "application/octet-stream")
        is_video     = any(t in content_type for t in ("video", "octet-stream"))

        if is_video:
            from flask import Response as FlaskResponse
            def generate():
                for chunk in r.iter_content(65536):
                    yield chunk
            return FlaskResponse(
                generate(),
                status=r.status_code,
                headers={
                    "Content-Type":   content_type,
                    "Cache-Control":  "public, max-age=3600",
                    "Content-Length": r.headers.get("Content-Length", ""),
                    "Accept-Ranges":  "bytes",
                }
            )

        return (r.content, r.status_code, {
            "Content-Type":  content_type,
            "Cache-Control": "public, max-age=3600",
        })
    except Exception as e:
        print(f"[proxy] ERROR {e}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/status")
def status():
    with state_lock:
        s = dict(download_state)
        s["queue_total"] = len(s.get("queue", []))
    return jsonify(s)


if __name__ == "__main__":
    print("╔══════════════════════════════════════╗")
    print("║  booru.dl — starting...              ║")
    print("╠══════════════════════════════════════╣")
    print("║  http://localhost:5000               ║")
    print("╚══════════════════════════════════════╝")
    app.run(debug=False, port=5000, threaded=True)