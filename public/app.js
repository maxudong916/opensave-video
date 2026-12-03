const state = {
  activeTab: 'home',
  parsed: null,
  selectedItemIndex: 0,
  selectedFormatId: null,
  activeDownloadId: null,
  downloads: [],
  downloadFilter: 'all',
  cookiesStatus: {},
  activeCookiePlatform: 'douyin',
  health: null,
  deferredInstallPrompt: null,
  pollTimer: null,
};

const $ = (id) => document.getElementById(id);

const els = {
  linkInput: $('link-input'),
  btnClear: $('btn-clear'),
  extractedHint: $('extracted-hint'),
  extractedUrlText: $('extracted-url-text'),
  btnPastePrimary: $('btn-paste-primary'),
  btnPasteLabel: $('btn-paste-label'),
  btnParse: $('btn-parse'),
  btnParseLabel: $('btn-parse-label'),
  parseSpinner: $('parse-spinner'),
  btnInstallPwa: $('btn-install-pwa'),
  chipChannelsInfo: $('chip-channels-info'),
  errorBox: $('error-box'),
  errorTitle: $('error-title'),
  errorHint: $('error-hint'),
  errorCookieCta: $('error-cookie-cta'),
  btnOpenCookieFromErr: $('btn-open-cookie-from-err'),
  resultArea: $('result-area'),
  multiItemTabs: $('multi-item-tabs'),
  resultCover: $('result-cover'),
  resultCoverFallback: $('result-cover-fallback'),
  resultDuration: $('result-duration'),
  resultPlatform: $('result-platform'),
  resultWatermark: $('result-watermark'),
  resultTitle: $('result-title'),
  resultAvatar: $('result-avatar'),
  resultAuthor: $('result-author'),
  resultStats: $('result-stats'),
  formatsSection: $('formats-section'),
  formatsList: $('formats-list'),
  btnRetryCookie: $('btn-retry-cookie'),
  btnStartDownload: $('btn-start-download'),
  imagesSection: $('images-section'),
  imagesCountLabel: $('images-count-label'),
  imagesGrid: $('images-grid'),
  btnDownloadAllImages: $('btn-download-all-images'),
  inlineProgress: $('inline-progress'),
  inlineProgressText: $('inline-progress-text'),
  inlineProgressPct: $('inline-progress-pct'),
  inlineProgressBar: $('inline-progress-bar'),
  inlineProgressActions: $('inline-progress-actions'),
  inlineSaveDevice: $('inline-save-device'),
  inlinePlayBtn: $('inline-play-btn'),
  inlineGotoDownloads: $('inline-goto-downloads'),
  viewHome: $('view-home'),
  viewDownloads: $('view-downloads'),
  navHome: $('nav-home'),
  navDownloads: $('nav-downloads'),
  navBadge: $('nav-badge'),
  downloadsSummary: $('downloads-summary'),
  downloadsList: $('downloads-list'),
  downloadsEmpty: $('downloads-empty'),
  btnRefreshDownloads: $('btn-refresh-downloads'),
  btnHelp: $('btn-help'),
  btnCookies: $('btn-cookies'),
  cookieDot: $('cookie-dot'),
  btnMenu: $('btn-menu'),
  modalCookies: $('modal-cookies'),
  cookieStatusBar: $('cookie-status-bar'),
  cookieTextarea: $('cookie-textarea'),
  btnSaveCookie: $('btn-save-cookie'),
  btnDeleteCookie: $('btn-delete-cookie'),
  modalHelp: $('modal-help'),
  modalMenu: $('modal-menu'),
  lanUrlsList: $('lan-urls-list'),
  envStatusList: $('env-status-list'),
  modalPlayer: $('modal-player'),
  playerTitle: $('player-title'),
  playerVideo: $('player-video'),
  playerAudio: $('player-audio'),
  playerImage: $('player-image'),
  playerDownloadLink: $('player-download-link'),
  toast: $('toast'),
};

let toastTimer = null;
function showToast(msg, duration = 2600) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), duration);
}

function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (!num) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = num;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatDuration(sec) {
  if (!sec || sec <= 0) return '';
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatCount(n) {
  const num = Number(n || 0);
  if (!num) return '0';
  if (num >= 10000) return `${(num / 10000).toFixed(1)}万`;
  return String(num);
}

function extractClientUrlPreview(text) {
  const match = text.match(/https?:\/\/[^\s<>"'`\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]+/i);
  if (!match) return null;
  return match[0].replace(/[.,;:!?)}\]>'"，。！？；：、】）》」』]+$/, '');
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({ ok: false, error: `请求失败 (${res.status})` }));
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.code = data.code;
    err.hint = data.hint;
    err.platform = data.platform;
    throw err;
  }
  return data;
}

// --- Navigation ---
function switchTab(tab) {
  state.activeTab = tab;
  const isHome = tab === 'home';
  els.viewHome.classList.toggle('active', isHome);
  els.viewDownloads.classList.toggle('active', !isHome);
  els.navHome.classList.toggle('active', isHome);
  els.navDownloads.classList.toggle('active', !isHome);
  if (!isHome) {
    loadDownloads();
  }
}

// --- Input Sync ---
function syncInputUI() {
  const raw = els.linkInput.value.trim();
  const hasValue = raw.length > 0;
  els.btnClear.classList.toggle('hidden', !hasValue);
  els.btnParse.classList.toggle('hidden', !hasValue);
  els.btnPasteLabel.textContent = hasValue ? '重新黏贴' : '黏贴';

  const previewUrl = hasValue ? extractClientUrlPreview(raw) : null;
  if (previewUrl && previewUrl !== raw) {
    els.extractedUrlText.textContent = previewUrl;
    els.extractedHint.classList.remove('hidden');
  } else {
    els.extractedHint.classList.add('hidden');
  }
}

async function handlePasteClick() {
  try {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      throw new Error('NO_CLIPBOARD_API');
    }
    const text = await navigator.clipboard.readText();
    if (!text || !text.trim()) {
      showToast('剪贴板为空，请先复制抖音或公众号链接');
      els.linkInput.focus();
      return;
    }
    els.linkInput.value = text.trim();
    syncInputUI();
    await handleParse();
  } catch {
    els.linkInput.focus();
    els.linkInput.select();
    showToast('当前浏览器未授予剪贴板权限，请长按输入框直接粘贴');
  }
}

// --- Parse Flow ---
function showError(title, hint = '', showCookieAction = false) {
  els.errorTitle.textContent = title;
  els.errorHint.textContent = hint;
  els.errorHint.classList.toggle('hidden', !hint);
  els.errorCookieCta.classList.toggle('hidden', !showCookieAction);
  els.errorBox.classList.remove('hidden');
}

function hideError() {
  els.errorBox.classList.add('hidden');
}

async function handleParse({ preferCookie = false } = {}) {
  const input = els.linkInput.value.trim();
  if (!input) {
    showToast('请先输入或粘贴视频链接');
    els.linkInput.focus();
    return;
  }

  hideError();
  els.btnParse.disabled = true;
  els.parseSpinner.classList.remove('hidden');
  els.btnParseLabel.textContent = '解析中...';
  els.inlineProgress.classList.add('hidden');

  try {
    const data = await apiJson('/api/parse', {
      method: 'POST',
      body: JSON.stringify({ input, preferCookie }),
    });
    state.parsed = data;
    state.selectedItemIndex = 0;
    renderParsedResult();
    showToast(`解析成功：共找到 ${data.items.length} 个媒体资源`);
  } catch (err) {
    els.resultArea.classList.add('hidden');
    const suggestCookie =
      err.code === 'DOUYIN_EXTRACT_FAILED' ||
      err.code === 'XHS_EXTRACT_FAILED' ||
      err.code === 'WECHAT_CAPTCHA';
    if (err.platform === 'xiaohongshu' || err.platform === 'douyin') {
      state.activeCookiePlatform = err.platform;
    } else if (err.platform === 'wechat_mp') {
      state.activeCookiePlatform = 'wechat';
    }
    showError(err.message, err.hint || '', suggestCookie);
  } finally {
    els.btnParse.disabled = false;
    els.parseSpinner.classList.add('hidden');
    els.btnParseLabel.textContent = '开始解析';
  }
}

function renderParsedResult() {
  const parsed = state.parsed;
  if (!parsed || !parsed.items?.length) {
    els.resultArea.classList.add('hidden');
    return;
  }

  els.resultArea.classList.remove('hidden');

  // Multi-item tabs (e.g. multiple videos in one WeChat article)
  if (parsed.items.length > 1) {
    els.multiItemTabs.classList.remove('hidden');
    els.multiItemTabs.innerHTML = '';
    parsed.items.forEach((_, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `multi-tab${idx === state.selectedItemIndex ? ' active' : ''}`;
      btn.textContent = `视频 ${idx + 1}`;
      btn.addEventListener('click', () => {
        state.selectedItemIndex = idx;
        renderParsedResult();
      });
      els.multiItemTabs.appendChild(btn);
    });
  } else {
    els.multiItemTabs.classList.add('hidden');
  }

  const item = parsed.items[state.selectedItemIndex];
  els.resultPlatform.textContent = item.platformLabel || item.platform;
  els.resultWatermark.textContent = item.mediaType === 'images' ? `图集 ${item.images.length} 张` : '无水印';
  els.resultTitle.textContent = item.title || '未命名视频';
  els.resultAuthor.textContent = item.author?.name || '';

  if (item.author?.avatar) {
    els.resultAvatar.src = item.author.avatar;
    els.resultAvatar.classList.remove('hidden');
  } else {
    els.resultAvatar.classList.add('hidden');
  }

  if (item.cover) {
    els.resultCover.src = item.cover;
    els.resultCover.classList.remove('hidden');
    els.resultCoverFallback.classList.add('hidden');
    els.resultCover.onerror = () => {
      els.resultCover.classList.add('hidden');
      els.resultCoverFallback.classList.remove('hidden');
    };
  } else {
    els.resultCover.classList.add('hidden');
    els.resultCoverFallback.classList.remove('hidden');
  }

  const dur = formatDuration(item.durationSec);
  els.resultDuration.textContent = dur;
  els.resultDuration.classList.toggle('hidden', !dur);

  const statsParts = [];
  if (item.stats?.likes) statsParts.push(`赞 ${formatCount(item.stats.likes)}`);
  if (item.stats?.comments) statsParts.push(`评论 ${formatCount(item.stats.comments)}`);
  if (item.stats?.shares) statsParts.push(`转发 ${formatCount(item.stats.shares)}`);
  els.resultStats.textContent = statsParts.join(' · ');
  els.resultStats.classList.toggle('hidden', statsParts.length === 0);

  // Retry with cookie button if configured for this platform
  const cookiePlatform =
    item.platform === 'douyin'
      ? 'douyin'
      : item.platform === 'xiaohongshu'
        ? 'xiaohongshu'
        : 'wechat';
  els.btnRetryCookie.classList.toggle('hidden', !state.cookiesStatus[cookiePlatform]?.configured);

  // Formats list
  const formats = item.formats || [];
  if (formats.length > 0) {
    els.formatsSection.classList.remove('hidden');
    const firstAvailable = formats.find((f) => f.available) || formats[0];
    if (!formats.some((f) => f.id === state.selectedFormatId && f.available)) {
      state.selectedFormatId = firstAvailable?.id || null;
    }

    els.formatsList.innerHTML = '';
    for (const fmt of formats) {
      const card = document.createElement('div');
      card.className = `format-option${fmt.id === state.selectedFormatId ? ' selected' : ''}${
        fmt.available ? '' : ' disabled'
      }`;
      const subParts = [];
      if (fmt.width && fmt.height) subParts.push(`${fmt.width}×${fmt.height}`);
      if (fmt.sizeBytes) subParts.push(formatBytes(fmt.sizeBytes));
      if (!fmt.available && fmt.requiresFfmpeg) subParts.push('需要环境安装 FFmpeg');
      else if (fmt.kind === 'audio') subParts.push('无需转码 · 直接保存音频');
      else if (fmt.kind === 'extract_mp3') subParts.push('自动转码提取 MP3');

      card.innerHTML = `
        <div class="format-left">
          <span class="format-radio" aria-hidden="true"></span>
          <div>
            <div class="format-title"></div>
            <div class="format-sub"></div>
          </div>
        </div>
        <span class="format-tag"></span>
      `;
      card.querySelector('.format-title').textContent = fmt.label;
      card.querySelector('.format-sub').textContent = subParts.join(' · ') || fmt.ext.toUpperCase();
      card.querySelector('.format-tag').textContent = fmt.badge || fmt.ext.toUpperCase();

      card.addEventListener('click', () => {
        if (!fmt.available) {
          showToast('该项需要 FFmpeg 转码，请安装 FFmpeg 或使用 Docker 部署');
          return;
        }
        state.selectedFormatId = fmt.id;
        renderParsedResult();
      });
      els.formatsList.appendChild(card);
    }
  } else {
    els.formatsSection.classList.add('hidden');
  }

  // Slides / Images Gallery
  const images = item.images || [];
  if (images.length > 0) {
    els.imagesSection.classList.remove('hidden');
    els.imagesCountLabel.textContent = `无水印图集（共 ${images.length} 张）`;
    els.imagesGrid.innerHTML = '';
    images.forEach((img, idx) => {
      const tile = document.createElement('div');
      tile.className = 'slide-tile';
      tile.innerHTML = `
        <img alt="图集第 ${idx + 1} 张" loading="lazy" />
        <button class="slide-save-btn" type="button">保存 #${idx + 1}</button>
      `;
      tile.querySelector('img').src = img.previewUrl;
      tile.querySelector('.slide-save-btn').addEventListener('click', () => {
        triggerDownload({ imageIndex: idx });
      });
      els.imagesGrid.appendChild(tile);
    });
  } else {
    els.imagesSection.classList.add('hidden');
  }
}

async function triggerDownload({ imageIndex = null } = {}) {
  if (!state.parsed) return;
  els.btnStartDownload.disabled = true;

  try {
    const payload = {
      token: state.parsed.token,
      itemIndex: state.selectedItemIndex,
    };
    if (imageIndex !== null) {
      payload.imageIndex = imageIndex;
    } else {
      payload.formatId = state.selectedFormatId;
    }

    const { task } = await apiJson('/api/downloads', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    state.activeDownloadId = task.id;
    renderInlineProgress(task);
    startPolling();
    await loadDownloads();
    showToast('已加入下载队列');
  } catch (err) {
    showToast(err.message || '启动下载失败', 3400);
  } finally {
    els.btnStartDownload.disabled = false;
  }
}

async function handleDownloadAllImages() {
  const item = state.parsed?.items?.[state.selectedItemIndex];
  if (!item?.images?.length) return;
  showToast(`开始保存全部 ${item.images.length} 张图片...`);
  for (let i = 0; i < item.images.length; i += 1) {
    try {
      await apiJson('/api/downloads', {
        method: 'POST',
        body: JSON.stringify({
          token: state.parsed.token,
          itemIndex: state.selectedItemIndex,
          imageIndex: i,
        }),
      });
    } catch {
      // Continue saving remaining images
    }
  }
  startPolling();
  await loadDownloads();
  showToast('图集任务已全部加入下载列表');
}

function renderInlineProgress(task) {
  if (!task) return;
  els.inlineProgress.classList.remove('hidden');
  els.inlineProgressBar.style.width = `${task.progress || 0}%`;
  els.inlineProgressPct.textContent = `${task.progress || 0}%`;

  if (task.status === 'downloading') {
    const transferred = task.downloadedBytes ? ` ${formatBytes(task.downloadedBytes)}` : '';
    const total = task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : '';
    const speed = task.speedBytesPerSec ? ` · ${formatBytes(task.speedBytesPerSec)}/s` : '';
    els.inlineProgressText.textContent = `多线程下载中${transferred}${total}${speed}`;
    els.inlineProgressActions.classList.add('hidden');
  } else if (task.status === 'converting') {
    els.inlineProgressText.textContent = '正在用 FFmpeg 提取 MP3 音频...';
    els.inlineProgressActions.classList.add('hidden');
  } else if (task.status === 'completed') {
    els.inlineProgressText.textContent = `下载完成 · ${formatBytes(task.sizeBytes)}`;
    els.inlineSaveDevice.href = task.fileUrl;
    els.inlineSaveDevice.setAttribute('download', task.downloadName || '');
    els.inlinePlayBtn.onclick = () => openPlayer(task);
    els.inlineProgressActions.classList.remove('hidden');
  } else if (task.status === 'failed') {
    els.inlineProgressText.textContent = `下载失败：${task.error || '未知错误'}`;
    els.inlineProgressActions.classList.add('hidden');
  }
}

// --- Downloads Manager ---
async function loadDownloads() {
  try {
    const data = await apiJson('/api/downloads');
    state.downloads = data.tasks || [];
    renderDownloadsList(data.stats);

    if (state.activeDownloadId) {
      const current = state.downloads.find((t) => t.id === state.activeDownloadId);
      if (current) {
        renderInlineProgress(current);
        if (current.status === 'completed' || current.status === 'failed') {
          state.activeDownloadId = null;
        }
      }
    }

    const hasActive = state.downloads.some(
      (t) => t.status === 'downloading' || t.status === 'converting'
    );
    if (!hasActive) {
      stopPolling();
    }
  } catch {
    // Ignore transient polling errors
  }
}

function startPolling() {
  if (state.pollTimer) return;
  state.pollTimer = setInterval(loadDownloads, 850);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function renderDownloadsList(stats = {}) {
  const count = stats.total || state.downloads.length;
  const totalSizeStr = stats.totalBytes ? ` · 共占用 ${formatBytes(stats.totalBytes)}` : '';
  els.downloadsSummary.textContent = `共 ${count} 个记录${totalSizeStr}`;

  if (count > 0) {
    els.navBadge.textContent = stats.active > 0 ? `${stats.active}` : `${count}`;
    els.navBadge.classList.remove('hidden');
  } else {
    els.navBadge.classList.add('hidden');
  }

  const filtered = state.downloads.filter((task) => {
    if (state.downloadFilter === 'all') return true;
    return task.kind === state.downloadFilter;
  });

  els.downloadsList.innerHTML = '';
  els.downloadsEmpty.classList.toggle('hidden', filtered.length > 0);

  for (const task of filtered) {
    const card = document.createElement('div');
    card.className = 'dl-card';

    const thumbHtml = task.hasCover
      ? `<img src="${task.coverUrl}" alt="" loading="lazy" />`
      : task.kind === 'audio'
        ? 'MP3'
        : task.kind === 'image'
          ? '图片'
          : 'MP4';

    const speedStr = task.speedBytesPerSec ? ` · ${formatBytes(task.speedBytesPerSec)}/s` : '';
    const statusText =
      task.status === 'completed'
        ? formatBytes(task.sizeBytes)
        : task.status === 'converting'
          ? '转码中...'
          : task.status === 'downloading'
            ? `下载中 ${task.progress}%${speedStr}`
            : '下载失败';

    card.innerHTML = `
      <div class="dl-thumb">${thumbHtml}</div>
      <div class="dl-body">
        <div class="dl-title"></div>
        <div class="dl-meta">
          <span></span>
          <span></span>
          <span></span>
        </div>
        ${
          task.status === 'downloading' || task.status === 'converting'
            ? `<div class="progress-track"><div class="progress-fill" style="width:${task.progress}%"></div></div>`
            : ''
        }
        ${task.status === 'failed' ? `<div class="dl-error"></div>` : ''}
        <div class="dl-actions"></div>
      </div>
    `;

    card.querySelector('.dl-title').textContent = task.title;
    const metaSpans = card.querySelectorAll('.dl-meta span');
    metaSpans[0].textContent = task.platformLabel;
    metaSpans[1].textContent = task.qualityLabel;
    metaSpans[2].textContent = statusText;

    if (task.status === 'failed') {
      card.querySelector('.dl-error').textContent = task.error || '下载出错';
    }

    const actions = card.querySelector('.dl-actions');
    if (task.status === 'completed') {
      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'dl-btn dl-btn-primary';
      playBtn.textContent = task.kind === 'image' ? '查看大图' : '播放';
      playBtn.addEventListener('click', () => openPlayer(task));
      actions.appendChild(playBtn);

      const saveLink = document.createElement('a');
      saveLink.className = 'dl-btn';
      saveLink.href = task.fileUrl;
      saveLink.setAttribute('download', task.downloadName || '');
      saveLink.textContent = '保存到设备';
      actions.appendChild(saveLink);
    }

    if (task.sourceUrl) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'dl-btn';
      copyBtn.textContent = '复制原链';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(task.sourceUrl);
          showToast('已复制原始链接');
        } catch {
          showToast(task.sourceUrl);
        }
      });
      actions.appendChild(copyBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'dl-btn dl-btn-danger';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      try {
        await apiJson(`/api/downloads/${task.id}`, { method: 'DELETE' });
        showToast('已删除');
        await loadDownloads();
      } catch (err) {
        showToast(err.message);
      }
    });
    actions.appendChild(delBtn);

    els.downloadsList.appendChild(card);
  }
}

// --- Built-in Player Modal ---
function openPlayer(task) {
  els.playerTitle.textContent = task.title;
  els.playerDownloadLink.href = task.fileUrl;
  els.playerDownloadLink.setAttribute('download', task.downloadName || '');

  els.playerVideo.pause();
  els.playerAudio.pause();
  els.playerVideo.removeAttribute('src');
  els.playerAudio.removeAttribute('src');
  els.playerVideo.classList.add('hidden');
  els.playerAudio.classList.add('hidden');
  els.playerImage.classList.add('hidden');

  if (task.kind === 'audio') {
    els.playerAudio.src = task.previewUrl;
    els.playerAudio.classList.remove('hidden');
    els.playerAudio.play().catch(() => {});
  } else if (task.kind === 'image') {
    els.playerImage.src = task.previewUrl;
    els.playerImage.classList.remove('hidden');
  } else {
    els.playerVideo.src = task.previewUrl;
    els.playerVideo.classList.remove('hidden');
    els.playerVideo.play().catch(() => {});
  }

  openModal(els.modalPlayer);
}

// --- Cookie Manager ---
async function loadCookiesStatus() {
  try {
    const data = await apiJson('/api/cookies');
    state.cookiesStatus = data.cookies || {};
    const anyConfigured = Object.values(state.cookiesStatus).some((c) => c.configured);
    els.cookieDot.classList.toggle('hidden', !anyConfigured);
    renderCookieModalState();
  } catch {
    // Ignore
  }
}

function renderCookieModalState() {
  const status = state.cookiesStatus[state.activeCookiePlatform];
  document.querySelectorAll('.cookie-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.cookiePlatform === state.activeCookiePlatform);
  });

  if (status?.configured) {
    const keysPreview = (status.keys || []).slice(0, 5).join(', ');
    els.cookieStatusBar.textContent = `已配置 · 共 ${status.count} 项 (${status.format}) · 字段: ${keysPreview}`;
    els.btnDeleteCookie.classList.remove('hidden');
  } else {
    els.cookieStatusBar.textContent = '当前未配置 Cookie（将使用免登录解析模式）';
    els.btnDeleteCookie.classList.add('hidden');
  }
}

async function handleSaveCookie() {
  const cookie = els.cookieTextarea.value.trim();
  if (!cookie) {
    showToast('请先粘贴 Cookie 内容');
    return;
  }
  try {
    await apiJson(`/api/cookies/${state.activeCookiePlatform}`, {
      method: 'PUT',
      body: JSON.stringify({ cookie }),
    });
    els.cookieTextarea.value = '';
    await loadCookiesStatus();
    showToast('Cookie 已安全保存到本地');
  } catch (err) {
    showToast(err.message, 3200);
  }
}

async function handleDeleteCookie() {
  try {
    await apiJson(`/api/cookies/${state.activeCookiePlatform}`, { method: 'DELETE' });
    await loadCookiesStatus();
    showToast('已清除 Cookie');
  } catch (err) {
    showToast(err.message);
  }
}

// --- Health & Menu Info ---
async function loadHealth() {
  try {
    const data = await apiJson('/api/health');
    state.health = data;
    state.cookiesStatus = data.cookies || {};
    const anyConfigured = Object.values(state.cookiesStatus).some((c) => c.configured);
    els.cookieDot.classList.toggle('hidden', !anyConfigured);
    renderMenuModalInfo();
  } catch {
    // Ignore
  }
}

function renderMenuModalInfo() {
  const h = state.health;
  if (!h) return;

  els.lanUrlsList.innerHTML = '';
  const urls = h.lanUrls?.length ? h.lanUrls : [window.location.origin];
  urls.forEach((u) => {
    const row = document.createElement('div');
    row.className = 'lan-url-row';
    row.innerHTML = `<span></span><button class="text-btn" type="button">复制</button>`;
    row.querySelector('span').textContent = u;
    row.querySelector('button').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(u);
        showToast('已复制局域网访问地址');
      } catch {
        showToast(u);
      }
    });
    els.lanUrlsList.appendChild(row);
  });

  els.envStatusList.innerHTML = '';
  const items = [
    `版本：OpenSave Video v${h.version}`,
    `FFmpeg 音频转码：${h.ffmpeg?.available ? `已就绪 (${h.ffmpeg.source})` : '未检测到（抖音直链原声可用，MP4转MP3需安装FFmpeg）'}`,
    `已启用解析器：${(h.supportedPlatforms || []).map((p) => p.name).join('、')}`,
  ];
  items.forEach((line) => {
    const div = document.createElement('div');
    div.textContent = line;
    els.envStatusList.appendChild(div);
  });
}

// --- Modals ---
function openModal(modal) {
  modal.classList.remove('hidden');
}

function closeModal(modal) {
  modal.classList.add('hidden');
  if (modal === els.modalPlayer) {
    els.playerVideo.pause();
    els.playerAudio.pause();
  }
}

// --- PWA Share Target & Install ---
function handleSharedQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const shared = [
    params.get('share_url'),
    params.get('share_text'),
    params.get('share_title'),
    params.get('url'),
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  if (shared) {
    els.linkInput.value = shared;
    syncInputUI();
    // Clean URL without reloading
    window.history.replaceState({}, document.title, '/');
    handleParse();
  }
}

function setupPwa() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    els.btnInstallPwa.classList.remove('hidden');
  });

  els.btnInstallPwa.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    els.btnInstallPwa.classList.add('hidden');
  });
}

// --- Event Bindings ---
function bindEvents() {
  els.navHome.addEventListener('click', () => switchTab('home'));
  els.navDownloads.addEventListener('click', () => switchTab('downloads'));

  els.linkInput.addEventListener('input', syncInputUI);
  els.linkInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleParse();
    }
  });

  els.btnClear.addEventListener('click', () => {
    els.linkInput.value = '';
    syncInputUI();
    hideError();
    els.linkInput.focus();
  });

  els.btnPastePrimary.addEventListener('click', handlePasteClick);
  els.btnParse.addEventListener('click', () => handleParse());
  els.btnRetryCookie.addEventListener('click', () => handleParse({ preferCookie: true }));
  els.btnStartDownload.addEventListener('click', () => triggerDownload());
  els.btnDownloadAllImages.addEventListener('click', handleDownloadAllImages);
  els.inlineGotoDownloads.addEventListener('click', () => switchTab('downloads'));
  els.btnRefreshDownloads.addEventListener('click', () => {
    loadDownloads();
    showToast('已刷新下载列表');
  });

  document.querySelectorAll('.filter-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.downloadFilter = btn.dataset.filter;
      document.querySelectorAll('.filter-tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderDownloadsList();
    });
  });

  els.btnHelp.addEventListener('click', () => openModal(els.modalHelp));
  els.chipChannelsInfo.addEventListener('click', () => openModal(els.modalHelp));
  els.btnCookies.addEventListener('click', () => {
    renderCookieModalState();
    openModal(els.modalCookies);
  });
  els.btnOpenCookieFromErr.addEventListener('click', () => {
    renderCookieModalState();
    openModal(els.modalCookies);
  });
  els.btnMenu.addEventListener('click', () => {
    renderMenuModalInfo();
    openModal(els.modalMenu);
  });

  document.querySelectorAll('.cookie-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCookiePlatform = btn.dataset.cookiePlatform;
      renderCookieModalState();
    });
  });
  els.btnSaveCookie.addEventListener('click', handleSaveCookie);
  els.btnDeleteCookie.addEventListener('click', handleDeleteCookie);

  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => {
      const modal = el.closest('.modal');
      if (modal) closeModal(modal);
    });
  });
}

// --- Boot ---
bindEvents();
syncInputUI();
setupPwa();
loadHealth();
loadDownloads();
handleSharedQueryParams();
