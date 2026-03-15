let pollInterval  = null;
let isRunning     = false;
let isPaused      = false;
let logLines      = [];
let jobQueue      = [];
let viewerPage    = 1;
let viewerPosts   = [];
let viewerHasMore = false;
let lbIndex       = 0;

function siteKey() { return document.getElementById('sel-site').value; }
function tags()    { return document.getElementById('inp-tags').value.trim(); }

function fmtBytes(b) {
  if (b < 1024)        return b + ' B';
  if (b < 1048576)     return (b/1024).toFixed(1) + ' KB';
  if (b < 1073741824)  return (b/1048576).toFixed(1) + ' MB';
  return (b/1073741824).toFixed(2) + ' GB';
}

function setStatus(state) {
  document.getElementById('status-indicator').className = state;
  document.getElementById('status-text').textContent    = state;
  document.getElementById('hdr-status').textContent     = state;
}

function switchTab(name, el) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  document.getElementById('tab-' + name).classList.add('active');
}

function authParams() {
  const login  = document.getElementById('inp-auth-login').value.trim();
  const apiKey = document.getElementById('inp-auth-key').value.trim();
  return login ? `&auth_login=${encodeURIComponent(login)}&auth_api_key=${encodeURIComponent(apiKey)}` : '';
}

function getFilters() {
  return {
    minRating: document.getElementById('sel-rating-min').value,
    maxRating: document.getElementById('sel-rating-max').value,
    blacklist: document.getElementById('inp-blacklist').value.trim().split(/\s+/).filter(Boolean),
    minWidth:  parseInt(document.getElementById('inp-min-width').value)  || 0,
    minHeight: parseInt(document.getElementById('inp-min-height').value) || 0,
  };
}

function normalizeRating(r) {
  r = (r || 's').toLowerCase().trim();
  if (['s','safe','g','general'].includes(r))          return 's';
  if (['q','questionable','sensitive'].includes(r))    return 'q';
  if (['e','explicit'].includes(r))                    return 'e';
  return 's';
}

function applyFilters(posts) {
  const f = getFilters();
  const ro = {s:0, q:1, e:2};
  return posts.filter(p => {
    const r = normalizeRating(p.rating);
    if (ro[r] < ro[f.minRating]) return false;
    if (ro[r] > ro[f.maxRating]) return false;
    if (f.blacklist.length) {
      const pt = (p.tags || '').split(/\s+/);
      if (f.blacklist.some(b => pt.includes(b))) return false;
    }
    if (f.minWidth  && p.width  && p.width  < f.minWidth)  return false;
    if (f.minHeight && p.height && p.height < f.minHeight) return false;
    return true;
  });
}

function viewerReload() { viewerLoad(viewerPage); }
function viewerPrev()   { if (viewerPage > 1) viewerLoad(viewerPage - 1); }
function viewerNext()   { if (viewerHasMore)  viewerLoad(viewerPage + 1); }

async function viewerLoad(page) {
  const t = tags();
  if (!t) { alert('enter tags first'); return; }

  const grid    = document.getElementById('preview-grid');
  const perPage = parseInt(document.getElementById('sel-per-page').value);
  viewerPage    = page;

  grid.innerHTML = `<div class="empty-state"><div class="big" style="animation:pulse 1s infinite">◈</div><div>loading page ${page}...</div></div>`;
  grid.scrollTop = 0;
  document.getElementById('btn-prev').disabled = true;
  document.getElementById('btn-next').disabled = true;
  document.getElementById('viewer-page-info').textContent = `${page} / …`;
  document.getElementById('hdr-site').textContent = 'site: ' + siteKey();

  try {
    const f       = getFilters();
    const url     = `/api/preview?site=${siteKey()}&tags=${encodeURIComponent(t)}&page=${page}&per_page=${perPage}`
      + `&min_rating=${f.minRating}&max_rating=${f.maxRating}`
      + `&blacklist=${encodeURIComponent(f.blacklist.join(' '))}`
      + `&min_width=${f.minWidth}&min_height=${f.minHeight}`
      + authParams();
    const r    = await fetch(url);
    const data = await r.json();

    if (data.error) {
      grid.innerHTML = `<div class="empty-state"><div class="big" style="color:var(--red)">✗</div><div>${data.error}</div></div>`;
      return;
    }

    const filtered = data.posts || [];
    viewerPosts    = filtered;
    viewerHasMore  = data.has_more || false;

    if (!filtered.length) {
      grid.innerHTML = `<div class="empty-state"><div class="big">∅</div><div>no results</div><div style="color:var(--text-dim);font-size:10px">try adjusting filters</div></div>`;
    } else {
      renderGrid(filtered);
    }

    document.getElementById('viewer-page-info').textContent = viewerHasMore ? `${page} / ?` : `${page} / ${page}`;
    document.getElementById('btn-prev').disabled = page <= 1;
    document.getElementById('btn-next').disabled = !viewerHasMore;
  } catch(e) {
    grid.innerHTML = `<div class="empty-state"><div class="big" style="color:var(--red)">✗</div><div>error: is server running?</div><div style="color:var(--text-dim);font-size:10px">${e.message}</div></div>`;
  }
}

function renderGrid(posts) {
  const grid = document.getElementById('preview-grid');
  grid.innerHTML = '';
  posts.forEach((p, i) => {
    const rating  = normalizeRating(p.rating);
    const ext     = (p.ext || '').toUpperCase().replace('.', '');
    const size    = p.file_size ? fmtBytes(p.file_size) : '?';
    const w = p.width || '?'; const h = p.height || '?';
    const isVideo = ['.webm', '.mp4'].includes(p.ext);

    const card = document.createElement('div');
    card.className = 'preview-card';
    card.innerHTML = isVideo
      ? `<video src="/api/proxy?url=${encodeURIComponent(p.file_url)}" muted loop preload="none"></video>`
      : `<img src="/api/proxy?url=${encodeURIComponent(p.preview_url)}" loading="lazy" />`;
    card.innerHTML += `
      <span class="card-rating rating-${rating}">${rating.toUpperCase()}</span>
      <div class="card-info">#${p.id} · ${ext} · ${w}×${h} · ${size}</div>
    `;

    if (isVideo) {
      card.addEventListener('mouseenter', () => card.querySelector('video').play());
      card.addEventListener('mouseleave', () => { const v = card.querySelector('video'); v.pause(); v.currentTime = 0; });
    } else {
      card.querySelector('img').addEventListener('load', function() { this.classList.add('loaded'); });
    }
    card.addEventListener('click', () => lightboxOpen(i));
    grid.appendChild(card);
  });
}

function lightboxOpen(index) {
  lbIndex = index;
  lightboxShow();
  document.getElementById('lightbox').style.display = 'flex';
}

function lightboxShow() {
  const p        = viewerPosts[lbIndex];
  const isVideo  = ['.webm', '.mp4'].includes(p.ext);
  const existing = document.getElementById('lightbox-img');
  const info     = document.getElementById('lightbox-info');
  const style    = 'max-width:90vw;max-height:82vh;object-fit:contain;border:1px solid #2a3a5a;display:block';

  if (isVideo) {
    const vid    = document.createElement('video');
    vid.id       = 'lightbox-img';
    vid.controls = true;
    vid.autoplay = true;
    vid.loop     = true;
    vid.style.cssText = style;
    vid.src = `/api/proxy?url=${encodeURIComponent(p.file_url)}`;
    existing.replaceWith(vid);
  } else {
    const img = document.createElement('img');
    img.id    = 'lightbox-img';
    img.style.cssText = style;
    img.src = `/api/proxy?url=${encodeURIComponent(p.sample_url || p.file_url)}`;
    existing.replaceWith(img);
  }

  const ext  = (p.ext || '').toUpperCase().replace('.', '');
  const size = p.file_size ? fmtBytes(p.file_size) : '?';
  info.innerHTML = `
    <span>#${p.id}</span><span>${ext}</span>
    <span>${p.width || '?'}×${p.height || '?'}</span><span>${size}</span>
    <span style="color:var(--accent);cursor:pointer" onclick="window.open('${p.file_url}','_blank')">⬇ original</span>
  `;
}

function lightboxClose() {
  document.getElementById('lightbox').style.display = 'none';
  const el = document.getElementById('lightbox-img');
  if (el.tagName === 'VIDEO') { el.pause(); el.src = ''; }
  else el.src = '';
}

function lightboxPrev() {
  if (lbIndex > 0) { lbIndex--; lightboxShow(); }
  else if (viewerPage > 1) {
    lightboxClose();
    viewerLoad(viewerPage - 1).then(() => { lbIndex = viewerPosts.length - 1; lightboxOpen(lbIndex); });
  }
}

function lightboxNext() {
  if (lbIndex < viewerPosts.length - 1) { lbIndex++; lightboxShow(); }
  else if (viewerHasMore) {
    lightboxClose();
    viewerLoad(viewerPage + 1).then(() => lightboxOpen(0));
  }
}

document.addEventListener('keydown', e => {
  const lb = document.getElementById('lightbox');
  if (lb.style.display === 'none' || !lb.style.display) return;
  if (e.key === 'ArrowLeft')  lightboxPrev();
  if (e.key === 'ArrowRight') lightboxNext();
  if (e.key === 'Escape')     lightboxClose();
});

function addToQueue() {
  const t = tags();
  if (!t) { alert('enter tags first'); return; }
  jobQueue.push({ site: siteKey(), tags: t });
  renderQueue();
}

function clearQueue() { jobQueue = []; renderQueue(); }

function removeFromQueue(i) { jobQueue.splice(i, 1); renderQueue(); }

function renderQueue() {
  const el = document.getElementById('queue-list');
  el.innerHTML = '';
  jobQueue.forEach((job, i) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;font-family:Share Tech Mono,monospace;font-size:11px;color:var(--text-dim);background:var(--bg2);padding:6px 8px;border:1px solid var(--border)';
    row.innerHTML = `<span style="color:var(--accent)">${job.site}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${job.tags}</span><span onclick="removeFromQueue(${i})" style="cursor:pointer;color:var(--red);padding:0 4px">✕</span>`;
    el.appendChild(row);
  });
  document.getElementById('btn-clear-queue').style.display = jobQueue.length ? 'block' : 'none';
}

async function doStart() {
  if (isRunning) return;
  const jobs = jobQueue.length > 0 ? jobQueue : (() => {
    const t = tags();
    if (!t) { alert('enter tags first'); return null; }
    return [{ site: siteKey(), tags: t }];
  })();
  if (!jobs) return;

  const body = {
    queue:             jobs,
    output_dir:        document.getElementById('inp-output').value,
    limit:             parseInt(document.getElementById('inp-limit').value) || 0,
    min_rating:        document.getElementById('sel-rating-min').value,
    max_rating:        document.getElementById('sel-rating-max').value,
    skip_existing:     document.getElementById('tog-skip').checked,
    download_videos:   document.getElementById('tog-videos').checked,
    sort_by_rating:    document.getElementById('tog-sort-rating').checked,
    dedup:             document.getElementById('tog-dedup').checked,
    delay:             parseFloat(document.getElementById('inp-delay').value) || 1.0,
    retries:           parseInt(document.getElementById('inp-retries').value) || 3,
    blacklist:         document.getElementById('inp-blacklist').value.trim(),
    min_width:         parseInt(document.getElementById('inp-min-width').value)  || 0,
    min_height:        parseInt(document.getElementById('inp-min-height').value) || 0,
    auth_login:        document.getElementById('inp-auth-login').value.trim(),
    auth_api_key:      document.getElementById('inp-auth-key').value.trim(),
    filename_template: document.getElementById('inp-template').value.trim(),
  };

  try {
    const r    = await fetch('/api/start', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body) });
    const data = await r.json();
    if (data.error) { alert(data.error); return; }

    isRunning = true; isPaused = false;
    setStatus('running');
    document.getElementById('btn-start').disabled = true;
    document.getElementById('btn-pause').disabled = false;
    document.getElementById('btn-stop').disabled  = false;
    document.getElementById('progress-area').style.display = 'block';
    document.getElementById('progress-fill').classList.add('indeterminate');
    document.getElementById('hdr-site').textContent = `${data.jobs} job${data.jobs > 1 ? 's' : ''}`;

    switchTab('log', document.querySelectorAll('.tab')[1]);
    logLines = [];
    document.getElementById('log-output').innerHTML = `<div class="log-line info">// started ${data.jobs} job(s)</div>`;
    startPolling();
  } catch(e) {
    alert('Could not connect to server: ' + e.message);
  }
}

async function doPause() {
  const data = await (await fetch('/api/pause', { method: 'POST' })).json();
  isPaused = data.paused;
  document.getElementById('btn-pause').textContent = isPaused ? '▶ Resume' : '⏸ Pause';
  setStatus(isPaused ? 'paused' : 'running');
}

async function doStop() { await fetch('/api/stop', { method: 'POST' }); }

function startPolling() {
  if (pollInterval) clearInterval(pollInterval);
  pollInterval = setInterval(pollStatus, 800);
}

async function pollStatus() {
  try {
    const s = await (await fetch('/api/status')).json();

    document.getElementById('ps-done').textContent    = s.done;
    document.getElementById('ps-failed').textContent  = s.failed;
    document.getElementById('ps-skipped').textContent = s.skipped;
    document.getElementById('ps-bytes').textContent   = fmtBytes(s.bytes || 0);
    document.getElementById('sb-done').textContent    = s.done;
    document.getElementById('sb-failed').textContent  = s.failed;
    document.getElementById('sb-bytes').textContent   = fmtBytes(s.bytes || 0);
    document.getElementById('sb-file').textContent    = s.current_file || '—';

    const total = s.queue_total || 0;
    document.getElementById('sb-job').textContent = total > 1 ? `${(s.queue_index||0)+1}/${total}` : '—';

    const logEl   = document.getElementById('log-output');
    const newLines = (s.log || []).slice(logLines.length);
    newLines.forEach(line => {
      logLines.push(line);
      const div = document.createElement('div');
      let cls = 'log-line';
      if      (line.includes('✓'))                                           cls += ' ok';
      else if (line.includes('✗') || line.includes('ERROR'))                cls += ' err';
      else if (line.startsWith('[Queue') || line.startsWith('Starting') ||
               line.startsWith('Fetching') || line.startsWith('//'))        cls += ' info';
      else if (line.startsWith('  [') && !line.includes('✗'))               cls += ' dim';
      div.className   = cls;
      div.textContent = line;
      logEl.appendChild(div);
    });
    if (newLines.length) logEl.scrollTop = logEl.scrollHeight;

    if (!s.running && isRunning) {
      isRunning = false; isPaused = false;
      clearInterval(pollInterval);
      setStatus('idle');
      document.getElementById('btn-start').disabled = false;
      document.getElementById('btn-pause').disabled = true;
      document.getElementById('btn-pause').textContent = '⏸ Pause';
      document.getElementById('btn-stop').disabled  = true;
      document.getElementById('progress-fill').classList.remove('indeterminate');
      document.getElementById('hdr-status').textContent = 'done';
      document.getElementById('sb-job').textContent = '—';
      notifyDone(s.done, s.failed);
    }
  } catch { /*hiccup ignore*/ }
}

function exportLog() {
  if (!logLines.length) return;
  const a = document.createElement('a');
  a.href     = URL.createObjectURL(new Blob([logLines.join('\n')], { type: 'text/plain' }));
  a.download = `booru_log_${new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
}

let notifPermission = false;
(async () => {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') { notifPermission = true; return; }
  if (Notification.permission !== 'denied') {
    notifPermission = (await Notification.requestPermission()) === 'granted';
  }
})();

function notifyDone(done, failed) {
  if (!notifPermission) return;
  new Notification('booru.dl — finished', { body: `${done} downloaded, ${failed} failed`, silent: false });
}

let acTimer    = null;
let acSelected = -1;
const tagsInput = document.getElementById('inp-tags');
const acList    = document.getElementById('ac-list');

tagsInput.addEventListener('input', () => {
  clearTimeout(acTimer);
  const parts   = tagsInput.value.split(' ');
  const current = parts[parts.length - 1];
  if (current.length < 2) { closeAc(); return; }
  acTimer = setTimeout(() => fetchAcSuggestions(current), 300);
});

tagsInput.addEventListener('keydown', e => {
  const items = acList.querySelectorAll('.ac-item');
  if (e.key === 'Enter') {
    if (acSelected >= 0 && items[acSelected]) { selectAcItem(items[acSelected].dataset.tag); e.preventDefault(); }
    else { closeAc(); viewerLoad(1); }
    return;
  }
  if (e.key === 'ArrowDown')  { e.preventDefault(); acSelected = Math.min(acSelected + 1, items.length - 1); items.forEach((el, i) => el.classList.toggle('selected', i === acSelected)); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); acSelected = Math.max(acSelected - 1, -1); items.forEach((el, i) => el.classList.toggle('selected', i === acSelected)); }
  else if (e.key === 'Escape') closeAc();
});

tagsInput.addEventListener('blur', () => setTimeout(closeAc, 150));

async function fetchAcSuggestions(term) {
  const site  = siteKey();
  const bases = { yandere: 'https://yande.re', danbooru: 'https://danbooru.donmai.us', konachan: 'https://konachan.com', gelbooru: 'https://gelbooru.com' };
  const base  = bases[site];

  let url;
  if      (site === 'danbooru') url = `${base}/autocomplete.json?search[query]=${encodeURIComponent(term)}&search[type]=tag_query&limit=10`;
  else if (site === 'gelbooru') url = `${base}/index.php?page=autocomplete2&term=${encodeURIComponent(term)}&type=tag_query&limit=10`;
  else                          url = `${base}/tag.json?name=${encodeURIComponent(term)}*&limit=10&order=count`;

  try {
    const r    = await fetch(`/api/proxy?url=${encodeURIComponent(url)}`);
    if (!r.ok) return;
    const data = await r.json();

    let tags;
    if (site === 'danbooru' || site === 'gelbooru')
      tags = (Array.isArray(data) ? data : []).map(t => ({ name: t.value || t.label || '', count: parseInt(t.post_count) || 0 })).filter(t => t.name);
    else
      tags = (Array.isArray(data) ? data : []).map(t => ({ name: t.name || '', count: parseInt(t.post_count) || 0 })).filter(t => t.name);

    if (!tags.length) { closeAc(); return; }

    acList.innerHTML = '';
    acSelected = -1;
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    tags.forEach(tag => {
      const div = document.createElement('div');
      div.className   = 'ac-item';
      div.dataset.tag = tag.name;
      div.innerHTML   = `<span>${tag.name.replace(new RegExp(`(${esc})`, 'i'), '<em>$1</em>')}</span><span class="ac-item-count">${tag.count >= 1000 ? (tag.count/1000).toFixed(1)+'k' : tag.count || ''}</span>`;
      div.addEventListener('mousedown', () => selectAcItem(tag.name));
      acList.appendChild(div);
    });
    acList.classList.add('open');
  } catch { closeAc(); }
}

function selectAcItem(tag) {
  const parts = tagsInput.value.split(' ');
  parts[parts.length - 1] = tag;
  tagsInput.value = parts.join(' ') + ' ';
  closeAc();
  tagsInput.focus();
}

function closeAc() {
  acList.classList.remove('open');
  acList.innerHTML = '';
  acSelected = -1;
}

document.getElementById('inp-blacklist').addEventListener('keydown', e => {
  if (e.key === 'Enter') viewerLoad(1);
});