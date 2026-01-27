// Clarity Labeler - Internal labeling page for Chrome extension

// ============================================================================
// DEPRECATED: EXCLUSION RULES CONFIGURATION
// ============================================================================
// Note: Exclusion rules were previously enforced server-side in labeler-next-youtube
// These constants are kept for reference but are not used anymore.
// Queue-based labeling now handles candidate selection.
// ============================================================================
const EXCLUSION_RULES = {
  EXCLUDE_IF_SUBSCRIBERS_AT_LEAST: 200000,
  EXCLUDE_IF_CHANNEL_CREATED_BEFORE: '2022-11-30',
  EXCLUDE_IF_VIDEO_IS_LONGFORM: false, // Reserved for future use
};

// ============================================================================
// STATE
// ============================================================================
let selectedIsAi = null;
let isSaving = false;
let lastPredictionId = null;
let currentQueueItem = null; // Stores the current queue item data
let currentQueueItemId = null; // Stores the queue item ID for unlocking
let isLoadingCandidate = false;
let currentState = 'loading'; // 'loading' | 'ready' | 'saving' | 'saved' | 'error' | 'empty_queue'
let pollBackoffDelay = 10000; // Start with 10s backoff for empty queue
let lastLabeledChannel = null; // Stores the most recently labeled channel ID for Go Back functionality
let labelerId = null; // Stores the labeler ID for this session

// ============================================================================
// DOM ELEMENTS
// ============================================================================
const statusBanner = document.getElementById('status-banner');
const statusMessage = document.getElementById('status-message');
const thumbnail = document.getElementById('thumbnail');
const videoLink = document.getElementById('video-link');
const videoTitle = document.getElementById('video-title');
const channelTitle = document.getElementById('channel-title');
const channelHandle = document.getElementById('channel-handle');
const channelId = document.getElementById('channel-id');
const description = document.getElementById('description');
const btnAi = document.getElementById('btn-ai');
const btnNotAi = document.getElementById('btn-not-ai');
const btnGoBack = document.getElementById('btn-go-back');
const channelSignals = document.getElementById('channel-signals');
const exclusionBanner = document.getElementById('exclusion-banner');
const exclusionReasonsEl = document.getElementById('exclusion-reasons');
const btnNext = document.getElementById('btn-next');
const buttonsContainer = document.querySelector('.buttons-container');
const flipClockWrapper = document.getElementById('flip-clock-wrapper');
let currentCounterValue = 0;
let counterUpdateInterval = null;
let flipClockDigits = [];

// Rules banner elements
const rulesBanner = document.getElementById('rules-banner');
const ruleSubscribers = document.getElementById('rule-subscribers');
const ruleChannelCreated = document.getElementById('rule-channel-created');

// Signal elements
const signalSubscribers = document.getElementById('signal-subscribers');
const signalViews = document.getElementById('signal-views');
const signalVideos = document.getElementById('signal-videos');
const signalCreated = document.getElementById('signal-created');
const signalUploadRate = document.getElementById('signal-upload-rate');
const signalUploadRateValue = document.getElementById('signal-upload-rate-value');
const signalShortsRatio = document.getElementById('signal-shorts-ratio');
const signalShortsRatioValue = document.getElementById('signal-shorts-ratio-value');

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

// Get or create a UUID-based anonymous labeler ID for this extension install
function getOrCreateLabelerId() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['labeler_id'], (result) => {
      if (result.labeler_id) {
        resolve(result.labeler_id);
      } else {
        const newId = crypto.randomUUID();
        chrome.storage.local.set({ labeler_id: newId }, () => {
          resolve(newId);
        });
      }
    });
  });
}

// Unlock the current queue item if it's locked by this labeler
async function unlockCurrentItem() {
  if (!currentQueueItemId || !labelerId) {
    return;
  }

  const config = getConfig();
  if (!config.labelerMarkUrl || !config.token) {
    return;
  }

  try {
    // Use labeler-mark to unlock (it will unlock when marking)
    // But we need a way to just unlock without marking. For now, we'll use a direct update.
    // Actually, we can just clear the lock by updating the queue item directly via Supabase
    // But we don't have direct Supabase access from the extension, so we'll need an unlock endpoint
    // For now, if there's an error, the item will remain locked until timeout or manual unlock
    console.log('[Clarity Labeler] Would unlock item:', currentQueueItemId);
    // TODO: Add unlock endpoint if needed, or rely on timeout
  } catch (error) {
    console.error('[Clarity Labeler] Error unlocking item:', error);
  }
}

// Utility: Get URL query parameter
function getQueryParam(name) {
  const params = new URLSearchParams(window.location.search);
  return params.get(name);
}

// Get config values with fallbacks
function getConfig() {
  const config = typeof CLARITY_CONFIG !== 'undefined' ? CLARITY_CONFIG : {};
  const functionUrl = config.SUPABASE_FUNCTION_URL || '';
  const baseUrl = functionUrl.replace('/manual-label', '');
  return {
    functionUrl: functionUrl,
    labelerNextUrl: `${baseUrl}/labeler-next`,
    labelerMarkUrl: `${baseUrl}/labeler-mark`,
    labelerStatsUrl: `${baseUrl}/labeler-stats`,
    labelerUndoUrl: `${baseUrl}/labeler-undo`,
    token: config.MANUAL_LABELER_TOKEN || '',
    anonKey: config.SUPABASE_ANON_KEY || '',
  };
}

// Parse number safely (handles strings, null, undefined)
function parseNumberSafe(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const num = typeof value === 'string' ? parseFloat(value.replace(/,/g, '')) : Number(value);
  return isNaN(num) ? null : num;
}

// Parse date safely (handles ISO strings, Date objects, null, undefined)
function parseDateSafe(value) {
  if (!value) return null;
  try {
    const date = new Date(value);
    return isNaN(date.getTime()) ? null : date;
  } catch (e) {
    return null;
  }
}

// Format number as compact string (e.g., 8970000 -> "8.97M")
function formatCompactNumber(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  if (n >= 1000000000) {
    return (n / 1000000000).toFixed(2).replace(/\.0$/, '') + 'B';
  }
  if (n >= 1000000) {
    return (n / 1000000).toFixed(2).replace(/\.0$/, '') + 'M';
  }
  if (n >= 1000) {
    return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return n.toString();
}

// Calculate years ago from a date
function yearsAgo(date) {
  if (!date) return null;
  const now = new Date();
  const diffMs = now - date;
  const diffYears = diffMs / (1000 * 60 * 60 * 24 * 365.25);
  return Math.floor(diffYears);
}

// DEPRECATED: Exclusion rules evaluation
// Note: Exclusion rules were previously enforced server-side in labeler-next-youtube
// This function is kept for reference but is not used anymore.
// Queue-based labeling now handles candidate selection.

// Utility: Show status banner
function showStatus(type, message, autoHide = true) {
  if (!statusBanner || !statusMessage) {
    console.warn('[Clarity Labeler] Status banner elements not found');
    return;
  }
  statusBanner.className = `status-banner ${type}`;
  statusMessage.textContent = message;
  statusBanner.classList.remove('hidden');

  // Auto-hide after 3 seconds for success/info, 5 seconds for errors
  if (autoHide) {
    if (type === 'success' || type === 'info') {
      setTimeout(() => {
        statusBanner.classList.add('hidden');
      }, 3000);
    } else if (type === 'error') {
      setTimeout(() => {
        statusBanner.classList.add('hidden');
      }, 5000);
    }
  }
}

// Utility: Hide status banner
function hideStatus() {
  if (statusBanner) statusBanner.classList.add('hidden');
}

// Utility: Truncate description
function truncateDescription(text, maxLength = 400) {
  if (!text || text.length <= maxLength) {
    return text || '(unknown)';
  }
  return text.substring(0, maxLength) + '...';
}

// Utility: Build YouTube video URL from videoId
function buildVideoUrl(videoId) {
  if (!videoId) return '#';
  return `https://www.youtube.com/watch?v=${videoId}`;
}

// Update channel signals UI from new format (has channelStats directly)
function updateChannelSignalsFromNewFormat(candidate) {
  const stats = candidate.channelStats || {};

  // Show signals card (with null check)
  if (channelSignals) {
    channelSignals.classList.remove('hidden');
  }

  // Update subscribers (with null check)
  if (signalSubscribers) {
    signalSubscribers.textContent = stats.subscriberCount !== null && stats.subscriberCount !== undefined
      ? formatCompactNumber(stats.subscriberCount)
      : '—';
  }

  // Update views (with null check)
  if (signalViews) {
    signalViews.textContent = stats.viewCount !== null && stats.viewCount !== undefined
      ? formatCompactNumber(stats.viewCount)
      : '—';
  }

  // Update videos (with null check)
  if (signalVideos) {
    signalVideos.textContent = stats.videoCount !== null && stats.videoCount !== undefined
      ? formatCompactNumber(stats.videoCount)
      : '—';
  }

  // Update created date (with null check)
  if (signalCreated) {
    const channelCreatedAt = parseDateSafe(stats.channelCreatedAt);
    if (channelCreatedAt) {
      const dateStr = channelCreatedAt.toISOString().split('T')[0];
      const years = yearsAgo(channelCreatedAt);
      signalCreated.textContent = years !== null
        ? `${dateStr} (${years} ${years === 1 ? 'year' : 'years'} ago)`
        : dateStr;
    } else {
      signalCreated.textContent = '—';
    }
  }

  // Hide upload rate and shorts ratio for now (not available)
  if (signalUploadRate) signalUploadRate.classList.add('hidden');
  if (signalShortsRatio) signalShortsRatio.classList.add('hidden');
}

// DEPRECATED: Exclusion checks
// Note: Exclusion checks were previously done server-side in labeler-next-youtube
// Queue-based labeling now handles candidate selection.

// Hide exclusion state (cleanup function, banner is never shown but we keep this for safety)
function hideExclusionState() {
  isExcluded = false;
  if (exclusionBanner) exclusionBanner.classList.add('hidden');
  if (buttonsContainer) buttonsContainer.classList.remove('excluded');
  if (btnAi) btnAi.disabled = false;
  if (btnNotAi) btnNotAi.disabled = false;
  if (btnGoBack) btnGoBack.disabled = false;
}

// Update rules banner with active exclusion rules
function updateRulesBanner(rules) {
  if (!rules) {
    if (rulesBanner) rulesBanner.classList.add('hidden');
    return;
  }

  // Show rules banner (with null check)
  if (rulesBanner) rulesBanner.classList.remove('hidden');

  // Format subscribers threshold (show the exclusion rule)
  const subsK = rules.excludeSubscribersAtLeast >= 1000
    ? (rules.excludeSubscribersAtLeast / 1000).toFixed(0) + 'k'
    : rules.excludeSubscribersAtLeast.toString();
  if (ruleSubscribers) ruleSubscribers.textContent = `Subs < ${subsK}`;

  // Format channel created threshold (show the exclusion rule)
  const createdDate = new Date(rules.excludeChannelCreatedBefore);
  const dateStr = createdDate.toISOString().split('T')[0];
  if (ruleChannelCreated) ruleChannelCreated.textContent = `Channel created ≥ ${dateStr}`;
}

// Load candidate data into UI from queue item format
function loadCandidateData(queueItem) {
  if (!queueItem) {
    // Show empty state (with null checks)
    if (videoLink) videoLink.href = '#';
    if (thumbnail) {
      thumbnail.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="640" height="360"%3E%3Crect fill="%23ddd" width="640" height="360"/%3E%3Ctext fill="%23999" font-family="sans-serif" font-size="20" x="50%25" y="50%25" text-anchor="middle" dy=".3em"%3ENo thumbnail%3C/text%3E%3C/svg%3E';
      thumbnail.alt = 'No thumbnail available';
    }
    if (videoTitle) videoTitle.textContent = '(unknown)';
    if (channelTitle) channelTitle.textContent = '(unknown)';
    if (channelHandle) channelHandle.textContent = '(unknown)';
    if (channelId) channelId.textContent = '(unknown)';
    if (description) description.textContent = '(unknown)';
    if (channelSignals) channelSignals.classList.add('hidden');
    hideExclusionState();
    return;
  }

  // Hide rules banner (not used for queue-based labeling)
  if (rulesBanner) {
    rulesBanner.classList.add('hidden');
  }

  // Extract video info from queue item format
  const videoId = queueItem.sample_video_id || null;
  const videoUrl = queueItem.sample_video_url || (videoId ? buildVideoUrl(videoId) : null);
  const thumbnailUrl = queueItem.sample_thumbnail || null;
  const title = queueItem.sample_title || null;
  const desc = queueItem.sample_description || null;

  // Extract channel info from queue item format
  const chId = queueItem.youtube_channel_id;
  const chTitle = queueItem.channel_title || null;
  const handle = queueItem.handle || null;

  // Set video link (fall back to channel page if no video)
  if (videoLink) {
    if (videoUrl) {
      videoLink.href = videoUrl;
    } else if (videoId) {
      videoLink.href = buildVideoUrl(videoId);
    } else if (chId) {
      // If no video, link to the channel page
      // Handle both UC channel IDs and @handles
      if (chId.startsWith('@') || chId.startsWith('/@')) {
        const handlePath = chId.startsWith('/@') ? chId : `/${chId}`;
        videoLink.href = `https://www.youtube.com${handlePath}`;
      } else {
        videoLink.href = `https://www.youtube.com/channel/${chId}`;
      }
    } else {
      videoLink.href = '#';
    }
  }

  // Set thumbnail
  if (thumbnail) {
    if (thumbnailUrl) {
      thumbnail.src = thumbnailUrl;
      thumbnail.alt = title || 'Video thumbnail';
    } else {
      thumbnail.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="640" height="360"%3E%3Crect fill="%23ddd" width="640" height="360"/%3E%3Ctext fill="%23999" font-family="sans-serif" font-size="20" x="50%25" y="50%25" text-anchor="middle" dy=".3em"%3ENo thumbnail%3C/text%3E%3C/svg%3E';
      thumbnail.alt = 'No thumbnail available';
    }
  }

  // Set video title (use channel title if no video title, fall back to channel ID)
  if (videoTitle) {
    if (title) {
      videoTitle.textContent = title;
    } else if (chTitle) {
      videoTitle.textContent = chTitle;
    } else if (chId) {
      videoTitle.textContent = `Channel: ${chId}`;
    } else {
      videoTitle.textContent = '(unknown)';
    }
  }

  // Set channel info
  if (channelTitle) channelTitle.textContent = chTitle || '(unknown)';

  // Handle can be in format /@username or @username
  if (channelHandle) {
    if (handle) {
      let displayHandle = handle;
      if (handle.startsWith('/@')) {
        displayHandle = handle.substring(1); // Remove leading slash: /@username -> @username
      } else if (!handle.startsWith('@')) {
        displayHandle = `@${handle}`; // Add @ if missing
      }
      channelHandle.textContent = displayHandle;
    } else {
      channelHandle.textContent = chId || '(unknown)'; // Show channel ID if no handle
    }
  }

  // Set channel ID (make it a clickable link to YouTube channel)
  // Handle both UC channel IDs and @handles
  if (channelId) {
    if (chId) {
      channelId.textContent = chId;
      if (chId.startsWith('@') || chId.startsWith('/@')) {
        // Handle format - link to channel handle page
        const handlePath = chId.startsWith('/@') ? chId : `/${chId}`;
        channelId.href = `https://www.youtube.com${handlePath}`;
      } else if (chId.startsWith('UC') && chId.length === 24) {
        // UC channel ID format
        channelId.href = `https://www.youtube.com/channel/${chId}`;
      } else {
        // Fallback: try channel page anyway
        channelId.href = `https://www.youtube.com/channel/${chId}`;
      }
      channelId.classList.remove('no-link');
    } else {
      channelId.textContent = '(unknown)';
      channelId.href = '#';
      channelId.classList.add('no-link');
    }
  }

  // Set description
  if (description) description.textContent = truncateDescription(desc || '(unknown)');

  // Hide channel signals (not available in queue item format)
  if (channelSignals) {
    channelSignals.classList.add('hidden');
  }

  // Hide exclusion banner (not used for queue-based labeling)
  hideExclusionState();
  currentState = 'ready';
}

// Show "done" state when no more items to label
function showDoneState() {
  // Hide main content, show done message
  document.querySelector('.container').style.display = 'none';
  const doneDiv = document.createElement('div');
  doneDiv.className = 'container';
  doneDiv.innerHTML = `
    <div style="text-align: center; padding: 40px 20px;">
      <h1 style="font-size: 24px; margin-bottom: 16px; color: #1f2937;">🎉 All Done!</h1>
      <p style="font-size: 16px; color: #6b7280; line-height: 1.6;">
        No more unlabeled items. Great work!
      </p>
    </div>
  `;
  document.body.appendChild(doneDiv);
}

// Fetch next candidate from queue
async function fetchNextCandidate(isPolling = false) {
  if (isLoadingCandidate && !isPolling) {
    return; // Prevent concurrent fetches (but allow polling retries)
  }

  const config = getConfig();
  if (!config.labelerNextUrl || !config.token) {
    showStatus('error', 'Error: Supabase configuration missing. Please set SUPABASE_FUNCTION_URL and MANUAL_LABELER_TOKEN in config.js');
    return;
  }

  // Get or create labeler ID
  if (!labelerId) {
    labelerId = await getOrCreateLabelerId();
    console.log('[Clarity Labeler] Using labeler ID:', labelerId);
  }

  isLoadingCandidate = true;

  if (!isPolling) {
    showStatus('loading', 'Loading next item…', false);
  }

  btnAi.disabled = true;
  btnNotAi.disabled = true;

  try {
    // Build headers with anon key to bypass JWT verification at gateway level
    const headers = {
      'X-Manual-Labeler-Token': config.token,
    };

    // Add anon key to bypass JWT verification at gateway level
    if (config.anonKey) {
      headers['apikey'] = config.anonKey;
      headers['Authorization'] = `Bearer ${config.anonKey}`;
    }

    // Add labeler_id as query parameter
    const url = new URL(config.labelerNextUrl);
    url.searchParams.set('labeler_id', labelerId);

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: headers,
    });

    let data;
    try {
      const text = await response.text();
      console.log('[Clarity Labeler] labeler-next response:', { status: response.status, statusText: response.statusText, text: text.substring(0, 500) });
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = { ok: false, error: `Invalid JSON response: ${text.substring(0, 200)}` };
      }
    } catch (e) {
      data = { ok: false, error: `Failed to read response: ${e.message}` };
    }

    if (!response.ok) {
      const errorMsg = data.error || `HTTP ${response.status}: ${response.statusText}`;
      console.error('[Clarity Labeler] API Error:', {
        status: response.status,
        statusText: response.statusText,
        url: config.labelerNextUrl,
        error: data
      });

      // Unlock current item if we had one locked
      if (currentQueueItemId) {
        await unlockCurrentItem();
        currentQueueItemId = null;
      }

      showStatus('error', `Error: ${errorMsg} (HTTP ${response.status})`);
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isLoadingCandidate = false;
      return;
    }

    // Handle empty_queue error with exponential backoff polling
    if (!data.ok && data.error === 'empty_queue') {
      currentState = 'empty_queue';
      const previousDelay = pollBackoffDelay;
      pollBackoffDelay = Math.min(pollBackoffDelay * 2, 60000); // 10s → 20s → 40s → cap at 60s

      console.log(`[Clarity Labeler] Queue empty, polling again in ${pollBackoffDelay / 1000}s (backoff: ${previousDelay}ms → ${pollBackoffDelay}ms)`);
      showStatus('info', `Queue empty — keep browsing YouTube (retrying in ${pollBackoffDelay / 1000}s…)`, false);
      isLoadingCandidate = false;

      // Poll again after backoff (prevents infinite loops by using setTimeout)
      setTimeout(() => {
        fetchNextCandidate(true); // Pass isPolling=true
      }, pollBackoffDelay);
      return;
    }

    // Reset backoff delay on successful fetch (prevents infinite backoff growth)
    pollBackoffDelay = 10000;
    console.log('[Clarity Labeler] Reset backoff delay after successful fetch');

    // Handle other errors
    if (!data.ok || !data.item) {
      const errorMsg = data.error || 'Unknown error';
      console.error('[Clarity Labeler] Error response:', data);

      // Unlock current item if we had one locked
      if (currentQueueItemId) {
        await unlockCurrentItem();
        currentQueueItemId = null;
      }

      showStatus('error', `Error: ${errorMsg}`);
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isLoadingCandidate = false;
      return;
    }

    // Success: Load queue item into UI
    console.log('[Clarity Labeler] Loaded queue item:', data.item.youtube_channel_id, 'created_at:', data.item.created_at);
    console.log('[Clarity Labeler] Queue item data:', {
      id: data.item.id,
      youtube_channel_id: data.item.youtube_channel_id,
      sample_video_id: data.item.sample_video_id,
      sample_title: data.item.sample_title,
      sample_description: data.item.sample_description,
      channel_title: data.item.channel_title,
      handle: data.item.handle,
      sample_thumbnail: data.item.sample_thumbnail,
      locked_by: data.item.locked_by,
    });
    currentQueueItem = data.item;
    currentQueueItemId = data.item.id; // Store the ID for unlocking if needed
    loadCandidateData(data.item);

    // Reset UI state
    selectedIsAi = null;
    btnAi.classList.remove('selected');
    btnNotAi.classList.remove('selected');
    btnAi.disabled = false;
    btnNotAi.disabled = false;
    if (btnGoBack) btnGoBack.disabled = !lastLabeledChannel; // Disable if no previous label

    hideStatus();
    isLoadingCandidate = false;
    currentState = 'ready';
  } catch (error) {
    console.error('[Clarity Labeler] Unexpected error:', error);

    // Unlock current item if we had one locked
    if (currentQueueItemId) {
      await unlockCurrentItem();
      currentQueueItemId = null;
    }

    showStatus('error', `Error: ${error.message}`);
    btnAi.disabled = false;
    btnNotAi.disabled = false;
    if (btnGoBack) btnGoBack.disabled = false;
    isLoadingCandidate = false;
  }

  /* OLD CODE BELOW - YouTube API-based candidate discovery (disabled)
  if (isLoadingCandidate && retryCount === 0) {
    return; // Prevent concurrent fetches (but allow retries)
  }

  const config = getConfig();
  if (!config.labelerNextUrl || !config.token) {
    showStatus('error', 'Error: Supabase configuration missing. Please set SUPABASE_FUNCTION_URL and MANUAL_LABELER_TOKEN in config.js');
    return;
  }

  isLoadingCandidate = true;
  
  // Show appropriate status message
  if (retryCount === 0) {
    showStatus('loading', 'Loading next item…', false);
  } else if (retryCount >= 30) {
    showStatus('info', 'Still searching…', false);
  } else {
    showStatus('info', `Fetching candidates… (retry ${retryCount})`, false);
  }
  
  btnAi.disabled = true;
  btnNotAi.disabled = true;

  try {
    console.log(`[Clarity Labeler] Fetching candidate from: ${config.labelerNextUrl} (retry ${retryCount})`);
    
    // Build headers with anon key to bypass JWT verification at gateway level
    const headers = {
      'X-Manual-Labeler-Token': config.token,
    };
    
    // Add anon key to bypass JWT verification at gateway level
    if (config.anonKey) {
      headers['apikey'] = config.anonKey;
      headers['Authorization'] = `Bearer ${config.anonKey}`;
    }
    
    const response = await fetch(config.labelerNextUrl, {
      method: 'GET',
      headers: headers,
    });

    console.log('[Clarity Labeler] Response status:', response.status, response.statusText);

    let data;
    try {
      const text = await response.text();
      try {
        data = JSON.parse(text);
        console.log('[Clarity Labeler] Response data:', data);
      } catch (e) {
        data = { ok: false, error: `Invalid JSON response: ${text.substring(0, 200)}` };
      }
    } catch (e) {
      data = { ok: false, error: `Failed to read response: ${e.message}` };
    }

    if (!response.ok) {
      const errorMsg = data.error || `HTTP ${response.status}: ${response.statusText}`;
      console.error('[Clarity Labeler] API Error:', {
        status: response.status,
        statusText: response.statusText,
        url: config.labelerNextUrl,
        error: data
      });
      
      if (response.status === 404) {
        showStatus('error', `Error: The labeler-next-youtube function is not deployed. Please deploy it to Supabase first. (404: ${config.labelerNextUrl})`);
      } else {
        showStatus('error', `Error: ${errorMsg} (HTTP ${response.status})`);
      }
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isLoadingCandidate = false;
      return;
    }

    // Handle YouTube API errors - stop rapid retries, show clear error
    if (!data.ok && (data.error === 'youtube_error' || data.error === 'no_items_from_search')) {
      console.error('[Clarity Labeler] YouTube API error:', {
        error: data.error,
        which: data.which,
        status: data.status,
        body: data.body,
        request: data.request,
      });
      
      isLoadingCandidate = false;
      showStatus('error', `YouTube API error: ${data.which || 'unknown'} (${data.status || 'unknown status'})`);
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      
      // Still allow manual retry by reloading or clicking again, but don't auto-retry
      return;
    }

    // Handle "no_eligible_found" error with exponential backoff and jitter
    if (!data.ok && data.error === 'no_eligible_found') {
      // Log debug information from server
      if (data.debug) {
        const dbg = data.debug;
        console.log('[Clarity Labeler] No eligible candidates found. Server debug:', {
          batchesTried: dbg.batchesTried,
          videosSeen: dbg.videosSeen,
          uniqueChannelsSeen: dbg.uniqueChannelsSeen,
          excludedSubsHigh: dbg.excludedSubsHigh,
          excludedTooOld: dbg.excludedTooOld,
          missingSubscriberCount: dbg.missingSubscriberCount,
          missingChannelCreatedAt: dbg.missingChannelCreatedAt,
          queryMixUsed: dbg.queryMixUsed,
          lastQueryUsed: dbg.lastQueryUsed,
        });
      }
      
      // Calculate exponential backoff with jitter
      // Start: 300ms, then 600ms, 1200ms, 2000ms, cap at 3000ms
      const baseDelay = Math.min(300 * Math.pow(2, Math.min(retryCount, 3)), 3000);
      const jitter = Math.random() * 100; // Add 0-100ms random jitter
      const delay = Math.floor(baseDelay + jitter);
      
      // Cap retries at 30, but keep trying at capped interval
      const cappedRetryCount = Math.min(retryCount + 1, 30);
      
      isLoadingCandidate = false;
      
      // Retry after backoff delay
      setTimeout(() => {
        fetchNextCandidate(cappedRetryCount);
      }, delay);
      return;
    }

    // Handle other errors
    if (!data.ok || !data.candidate) {
      const errorMsg = data.error || 'Unknown error';
      console.error('[Clarity Labeler] Error response:', data);
      showStatus('error', `Error: ${errorMsg}`);
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isLoadingCandidate = false;
      return;
    }

    // Success: Load candidate into UI
    if (data.debug) {
      console.log('[Clarity Labeler] Found candidate! Server debug:', {
        batchesTried: data.debug.batchesTried,
        videosSeen: data.debug.videosSeen,
        queryMixUsed: data.debug.queryMixUsed,
        lastQueryUsed: data.debug.lastQueryUsed,
      });
    }
    
    currentCandidate = data.candidate;
    loadCandidateData(data.candidate, data.rules);

    // Reset UI state
    selectedIsAi = null;
    btnAi.classList.remove('selected');
    btnNotAi.classList.remove('selected');
    btnAi.disabled = false;
    btnNotAi.disabled = false;
    if (btnGoBack) btnGoBack.disabled = false;
    
    hideStatus();
    isLoadingCandidate = false;
  } catch (error) {
    console.error('[Clarity Labeler] Unexpected error:', error);
      showStatus('error', `Error: ${error.message}`);
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isLoadingCandidate = false;
  }
  END OF OLD CODE */
}

// Save label to Supabase Edge Function
async function saveLabel(isAi) {
  // Prevent double submits
  if (isSaving || !currentQueueItem) {
    return;
  }

  // Note: Server-side filtering ensures candidates are eligible, so no exclusion check needed

  // Get config
  const config = getConfig();
  if (!config.functionUrl || !config.token) {
    showStatus('error', 'Error: Supabase configuration missing. Please set SUPABASE_FUNCTION_URL and MANUAL_LABELER_TOKEN in config.js');
    return;
  }

  // Get data from current queue item
  const channelId = currentQueueItem.youtube_channel_id;
  if (!channelId) {
    showStatus('error', 'Error: Channel ID is required');
    return;
  }

  const handle = currentQueueItem.handle || null;
  const channelTitle = currentQueueItem.channel_title || null;
  const videoId = currentQueueItem.sample_video_id || null;
  const videoUrl = currentQueueItem.sample_video_url || null;
  const thumbnail = currentQueueItem.sample_thumbnail || null;
  const title = currentQueueItem.sample_title || null;
  const description = currentQueueItem.sample_description || null;

  // Build channel_metadata (minimal for queue-based labeling)
  const channelMetadata = {
    source: 'manual_labeler',
    videoId: videoId,
    videoUrl: videoUrl,
    thumbnail: thumbnail,
    title: title,
    description: description,
    channelTitle: channelTitle,
  };

  // Build request body for manual-label function
  const requestBody = {
    youtube_channel_id: channelId,
    handle: handle || null,
    tags: [], // Can be extended later if we want to send tags
    channel_metadata: channelMetadata,
    feature_vector: null, // Can be extended later if we want to send feature vectors
    is_ai: isAi,
  };

  // Set saving state
  isSaving = true;
  btnAi.disabled = true;
  btnNotAi.disabled = true;
  if (btnGoBack) btnGoBack.disabled = true;
  showStatus('loading', 'Saving…', false);

  try {
    console.log('[Clarity Labeler] Saving label:', { youtube_channel_id: channelId, is_ai: isAi });

    // Build headers with anon key to bypass JWT verification at gateway level
    const headers = {
      'Content-Type': 'application/json',
      'X-Manual-Labeler-Token': config.token,
    };

    // Add anon key to bypass JWT verification at gateway level
    if (config.anonKey) {
      headers['apikey'] = config.anonKey;
      headers['Authorization'] = `Bearer ${config.anonKey}`;
    }

    const response = await fetch(config.functionUrl, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(requestBody),
    });

    console.log('[Clarity Labeler] manual-label response status:', response.status);

    let data;
    try {
      const text = await response.text();
      try {
        data = JSON.parse(text);
      } catch (e) {
        // If response is not JSON, create error object
        data = { error: `Invalid JSON response: ${text.substring(0, 200)}` };
      }
    } catch (e) {
      data = { error: `Failed to read response: ${e.message}` };
    }

    if (!response.ok) {
      // Handle error response
      const errorMsg = data.error || `HTTP ${response.status}: ${response.statusText}`;
      showStatus('error', `Error: ${errorMsg}`);
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isSaving = false;
      return;
    }

    // Success - now mark as labeled in queue
    if (data.ok && data.prediction_id) {
      lastPredictionId = data.prediction_id;
      console.log('[Clarity Labeler] Saved label to manual-label:', { is_ai: isAi, prediction_id: data.prediction_id, channel_id: data.channel_id });

      // Store the last labeled channel ID for Go Back functionality
      lastLabeledChannel = channelId;

      // Enable Go Back button now that we have a previous label
      if (btnGoBack) btnGoBack.disabled = false;

      // Mark as labeled in queue (prevents duplicate labeling and unlocks the item)
      const marked = await markQueueItem('labeled');
      if (!marked) {
        console.warn('[Clarity Labeler] Failed to mark queue item as labeled, but label was saved');
      }

      // Clear the queue item ID since it's been unlocked
      currentQueueItemId = null;

      // Update counter immediately after labeling (will animate if value changed)
      updateCounter();

      // Fetch next item
      console.log('[Clarity Labeler] Fetching next item after successful label');
      showStatus('loading', 'Loading next item…', false);
      setTimeout(() => {
        isSaving = false;
        fetchNextCandidate(false);
      }, 300);
    } else {
      // Unexpected response format
      showStatus('error', 'Error: Unexpected response format');
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isSaving = false;
    }
  } catch (error) {
    // Network or other error
    showStatus('error', `Error: ${error.message}`);
    btnAi.disabled = false;
    btnNotAi.disabled = false;
    if (btnGoBack) btnGoBack.disabled = false;
    isSaving = false;
  }
}

// Mark queue item as labeled or skipped
async function markQueueItem(status, skippedReason = null) {
  if (!currentQueueItem) {
    console.error('[Clarity Labeler] No current queue item to mark');
    return false;
  }

  const config = getConfig();
  if (!config.labelerMarkUrl || !config.token) {
    console.error('[Clarity Labeler] Missing config for labeler-mark');
    return false;
  }

  const requestBody = {
    youtube_channel_id: currentQueueItem.youtube_channel_id,
    status: status,
  };

  if (status === 'skipped' && skippedReason) {
    requestBody.skipped_reason = skippedReason;
  }

  try {
    const headers = {
      'Content-Type': 'application/json',
      'X-Manual-Labeler-Token': config.token,
    };

    if (config.anonKey) {
      headers['apikey'] = config.anonKey;
      headers['Authorization'] = `Bearer ${config.anonKey}`;
    }

    const response = await fetch(config.labelerMarkUrl, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(requestBody),
    });

    const data = await response.json();

    if (response.ok && data.ok) {
      console.log('[Clarity Labeler] Marked queue item:', { status, youtube_channel_id: currentQueueItem.youtube_channel_id });
      return true;
    } else {
      console.error('[Clarity Labeler] Failed to mark queue item:', data.error);
      return false;
    }
  } catch (error) {
    console.error('[Clarity Labeler] Error marking queue item:', error);
    return false;
  }
}


// Handle button click
function handleButtonClick(isAi) {
  // Update state
  selectedIsAi = isAi;

  // Update button visuals
  btnAi.classList.toggle('selected', isAi === true);
  btnNotAi.classList.toggle('selected', isAi === false);

  // Save immediately
  saveLabel(isAi);
}

// Handle "Next" button click or keyboard shortcut
function handleNext() {
  console.log('[Clarity Labeler] Manual next requested');
  fetchNextCandidate(false);
}

// Handle Go Back button click
async function handleGoBack() {
  if (!lastLabeledChannel) {
    showStatus('info', 'No previous label to undo', true);
    return;
  }

  if (isSaving || isLoadingCandidate) {
    return; // Prevent concurrent operations
  }

  const config = getConfig();
  if (!config.labelerUndoUrl || !config.token) {
    showStatus('error', 'Error: Supabase configuration missing for undo function');
    return;
  }

  isLoadingCandidate = true;
  btnAi.disabled = true;
  btnNotAi.disabled = true;
  if (btnGoBack) btnGoBack.disabled = true;
  showStatus('loading', 'Undoing last label…', false);

  try {
    const headers = {
      'Content-Type': 'application/json',
      'X-Manual-Labeler-Token': config.token,
    };

    if (config.anonKey) {
      headers['apikey'] = config.anonKey;
      headers['Authorization'] = `Bearer ${config.anonKey}`;
    }

    const requestBody = {
      youtube_channel_id: lastLabeledChannel,
    };

    // Include prediction_id if available (for precise deletion)
    if (lastPredictionId) {
      requestBody.prediction_id = lastPredictionId;
    }

    const response = await fetch(config.labelerUndoUrl, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(requestBody),
    });

    let data;
    try {
      const text = await response.text();
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = { error: `Invalid JSON response: ${text.substring(0, 200)}` };
      }
    } catch (e) {
      data = { error: `Failed to read response: ${e.message}` };
    }

    if (!response.ok) {
      const errorMsg = data.error || `HTTP ${response.status}: ${response.statusText}`;
      showStatus('error', `Error: ${errorMsg}`);
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isLoadingCandidate = false;
      return;
    }

    if (data.ok && data.item) {
      console.log('[Clarity Labeler] Successfully undone label, re-queued channel:', lastLabeledChannel);

      // Clear the last labeled channel and prediction (can't go back again until another label)
      lastLabeledChannel = null;
      lastPredictionId = null;

      // Update counter (decrement)
      updateCounter();

      // Load the re-queued item immediately
      currentQueueItem = data.item;
      currentQueueItemId = data.item.id; // Store the new queue item ID
      loadCandidateData(data.item);

      // Reset UI state
      selectedIsAi = null;
      btnAi.classList.remove('selected');
      btnNotAi.classList.remove('selected');
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;

      hideStatus();
      isLoadingCandidate = false;
      currentState = 'ready';

      showStatus('success', 'Last label undone — channel re-queued', true);
    } else {
      showStatus('error', 'Error: Unexpected response format');
      btnAi.disabled = false;
      btnNotAi.disabled = false;
      if (btnGoBack) btnGoBack.disabled = false;
      isLoadingCandidate = false;
    }
  } catch (error) {
    console.error('[Clarity Labeler] Error undoing label:', error);
    showStatus('error', `Error: ${error.message}`);
    btnAi.disabled = false;
    btnNotAi.disabled = false;
    if (btnGoBack) btnGoBack.disabled = false;
    isLoadingCandidate = false;
  }
}

// Handle keyboard shortcuts
function handleKeyPress(event) {
  // Ignore if typing in an input field or if saving is in progress
  if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || isSaving) {
    return;
  }

  const key = event.key.toLowerCase();

  // B key: Go Back (undo last label)
  if (key === 'b') {
    event.preventDefault();
    handleGoBack();
    return;
  }

  // A key: AI content farm
  if (key === 'a') {
    event.preventDefault();
    handleButtonClick(true);
    btnAi.focus();
    return;
  }

  // H key: Not AI (Human)
  if (key === 'h') {
    event.preventDefault();
    handleButtonClick(false);
    btnNotAi.focus();
    return;
  }
}

// Initialize flip clock digits (supports up to 8 digits for 100 million)
function initFlipClock() {
  flipClockWrapper.innerHTML = '';
  flipClockDigits = [];

  // Create 8 digit positions (for numbers up to 99,999,999)
  for (let i = 0; i < 8; i++) {
    const numsContainer = document.createElement('div');
    numsContainer.className = 'flip-clock-nums';
    numsContainer.setAttribute('data-current', '0'); // Initialize bottom half

    // Create 10 number divs (0-9) for this digit position
    // All digits are always in the DOM, z-index is controlled by CSS nth-of-type selectors
    for (let j = 0; j <= 9; j++) {
      const numDiv = document.createElement('div');
      numDiv.className = 'flip-clock-num';
      numDiv.setAttribute('data-num', j);
      numDiv.setAttribute('data-num-next', (j + 1) % 10);
      numsContainer.appendChild(numDiv);
    }

    flipClockWrapper.appendChild(numsContainer);
    flipClockDigits.push(numsContainer);
  }

  // Initially hide leading zeros
  updateFlipClockDisplay(0);
}

// Update flip clock display with new value
function updateFlipClockDisplay(value) {
  const valueStr = String(value).padStart(8, '0');
  const digits = valueStr.split('').map(Number);

  // Hide leading zeros by setting display: none on the entire nums container
  for (let i = 0; i < flipClockDigits.length; i++) {
    const isLeadingZero = i < flipClockDigits.length - digits.length;
    if (value === 0 && i < flipClockDigits.length - 1) {
      // For zero value, show only the last digit
      flipClockDigits[i].style.display = 'none';
    } else if (isLeadingZero) {
      flipClockDigits[i].style.display = 'none';
    } else {
      flipClockDigits[i].style.display = 'inline-block';
    }
  }

  // Set initial positions for all digits using z-index (matching original design)
  // The original uses nth-of-type CSS rules, so we don't need to set z-index in JS
  // Just ensure the correct digit is visible by using the CSS z-index stacking
  for (let i = 0; i < 8; i++) {
    const targetDigit = digits[i];
    const numsContainer = flipClockDigits[i];
    const numDivs = Array.from(numsContainer.querySelectorAll('.flip-clock-num'));

    // Update data-current to show the current digit in the bottom half
    numsContainer.setAttribute('data-current', String(targetDigit));

    // Reset all transforms
    numDivs.forEach((numDiv) => {
      numDiv.style.transform = 'rotateX(0)';
      numDiv.classList.remove('flip');
    });

    // The z-index is handled by CSS nth-of-type selectors
    // Digit 0 has z-index 11, digit 9 has z-index 2
    // We need to reorder the DOM elements so the target digit is first (highest z-index)
    const targetDiv = numDivs.find(div => parseInt(div.getAttribute('data-num')) === targetDigit);
    if (targetDiv && targetDiv !== numsContainer.firstElementChild) {
      // Move target div to first position (highest z-index from CSS)
      numsContainer.insertBefore(targetDiv, numsContainer.firstElementChild);
    }
  }
}

// Animate counter with flip animation
let counterAnimating = false;
let pendingCounterValue = null;

function animateCounter(newValue) {
  // If we're mid-animation, just remember the latest value and exit.
  if (counterAnimating) {
    pendingCounterValue = newValue;
    return;
  }

  const targetValue = newValue;
  const startValue = currentCounterValue;

  if (targetValue === startValue) return;

  counterAnimating = true;

  const targetStr = String(targetValue).padStart(8, '0');
  const startStr = String(startValue).padStart(8, '0');

  // Hide/show digit containers based on new value
  const numDigits = targetValue === 0 ? 1 : String(targetValue).length;
  for (let i = 0; i < flipClockDigits.length; i++) {
    const isLeadingZero = i < flipClockDigits.length - numDigits;
    if (targetValue === 0 && i < flipClockDigits.length - 1) {
      flipClockDigits[i].style.display = 'none';
    } else if (isLeadingZero) {
      flipClockDigits[i].style.display = 'none';
    } else {
      flipClockDigits[i].style.display = 'inline-block';
    }
  }

  // Count how many digit animations we’ll run
  let animationsRemaining = 0;

  for (let i = 0; i < 8; i++) {
    const targetDigit = Number(targetStr[i]);
    const startDigit = Number(startStr[i]);

    if (targetDigit === startDigit) continue;

    animationsRemaining++;

    const numsContainer = flipClockDigits[i];
    const numDivs = Array.from(numsContainer.querySelectorAll('.flip-clock-num'));

    const startDiv = numDivs.find(d => Number(d.getAttribute('data-num')) === startDigit);
    const targetDiv = numDivs.find(d => Number(d.getAttribute('data-num')) === targetDigit);

    if (!startDiv || !targetDiv) {
      animationsRemaining--;
      continue;
    }

    // Clean any previous flip state
    numDivs.forEach(d => d.classList.remove('flip'));
    startDiv.style.transform = 'rotateX(0)';

    // Make flipping card topmost (nth-of-type z-index depends on DOM order)
    numsContainer.insertBefore(startDiv, numsContainer.firstElementChild);

    // Ensure the "under card" is the TARGET digit,
    // so the flip reveals the correct next face.
    numsContainer.insertBefore(targetDiv, startDiv.nextSibling);


    // TEMPORARILY set what the flip shows
    startDiv.setAttribute('data-num', String(startDigit));
    startDiv.setAttribute('data-num-next', String(targetDigit));

    // Update bottom half around halfway through the animation
    setTimeout(() => {
      numsContainer.setAttribute('data-current', String(targetDigit));
    }, 300 + i * 30);

    const onEnd = () => {
      startDiv.classList.remove('flip');
      startDiv.style.transform = 'rotateX(0)';

      // IMPORTANT: restore startDiv back to its real identity (startDigit)
      startDiv.setAttribute('data-num', String(startDigit));
      startDiv.setAttribute('data-num-next', String((startDigit + 1) % 10));

      // Now put the TRUE target digit div on top for the resting state
      numsContainer.insertBefore(targetDiv, numsContainer.firstElementChild);

      animationsRemaining--;
      if (animationsRemaining === 0) {
        currentCounterValue = targetValue;
        counterAnimating = false;

        // If polling got a newer value while animating, animate to it next
        if (pendingCounterValue !== null && pendingCounterValue !== currentCounterValue) {
          const next = pendingCounterValue;
          pendingCounterValue = null;
          animateCounter(next);
        } else {
          pendingCounterValue = null;
        }
      }
    };

    startDiv.addEventListener('animationend', onEnd, { once: true });

    // Trigger the flip (stagger)
    setTimeout(() => {
      startDiv.classList.add('flip');
    }, i * 30);
  }

  // If no digits changed (shouldn’t happen), unlock
  if (animationsRemaining === 0) {
    currentCounterValue = targetValue;
    counterAnimating = false;
  }
}

// Track if we've already warned about missing config (to avoid spamming)
let hasWarnedMissingCounterConfig = false;

// Fetch and update counter from backend
async function updateCounter() {
  const config = getConfig();
  if (!config.labelerStatsUrl || !config.token) {
    if (!hasWarnedMissingCounterConfig) {
      console.warn('[Clarity Labeler] Missing config for counter stats - counter polling disabled');
      hasWarnedMissingCounterConfig = true;
    }
    return;
  }

  try {
    const headers = {
      'X-Manual-Labeler-Token': config.token,
    };

    if (config.anonKey) {
      headers['apikey'] = config.anonKey;
      headers['Authorization'] = `Bearer ${config.anonKey}`;
    }

    const response = await fetch(config.labelerStatsUrl, {
      method: 'GET',
      headers: headers,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[Clarity Labeler] Counter stats response not OK:', response.status, response.statusText, errorText.substring(0, 500));
      return;
    }

    const data = await response.json();
    console.log('[Clarity Labeler] Counter stats response:', data);

    if (data.ok && typeof data.channelsLabeled === 'number') {
      const newCount = data.channelsLabeled;
      console.log('[Clarity Labeler] Current counter value:', currentCounterValue, 'New value:', newCount);

      if (flipClockDigits.length === 0) {
        // Initialize if not already done
        initFlipClock();
        updateFlipClockDisplay(newCount);
        currentCounterValue = newCount;
      } else if (newCount !== currentCounterValue) {
        animateCounter(newCount);
      } else if (currentCounterValue === 0 && newCount === 0) {
        // Ensure display is updated even if value is 0
        updateFlipClockDisplay(0);
      }
    } else {
      console.warn('[Clarity Labeler] Invalid counter stats data:', data);
    }
  } catch (error) {
    console.error('[Clarity Labeler] Error fetching counter stats:', error);
  }
}

// Start polling for counter updates
function startCounterPolling() {
  // Initial fetch
  updateCounter();

  // Poll every 2 seconds for real-time updates
  if (counterUpdateInterval) {
    clearInterval(counterUpdateInterval);
  }
  counterUpdateInterval = setInterval(updateCounter, 2000);
}

// Stop counter polling (cleanup)
function stopCounterPolling() {
  if (counterUpdateInterval) {
    clearInterval(counterUpdateInterval);
    counterUpdateInterval = null;
  }
}

// Initialize
function init() {
  // Initialize flip clock display
  initFlipClock();

  // Start counter polling for real-time updates
  startCounterPolling();

  // Get labeler ID on init
  getOrCreateLabelerId().then((id) => {
    labelerId = id;
    console.log('[Clarity Labeler] Initialized with labeler ID:', labelerId);

    // Always fetch from queue on page load
    fetchNextCandidate(false);
  });

  // Set up button click handlers
  btnAi.addEventListener('click', () => handleButtonClick(true));
  btnNotAi.addEventListener('click', () => handleButtonClick(false));
  if (btnGoBack) {
    btnGoBack.addEventListener('click', () => handleGoBack());
    // Initially disable Go Back button (no previous label yet)
    btnGoBack.disabled = !lastLabeledChannel;
  }

  // Set up keyboard shortcuts
  document.addEventListener('keydown', handleKeyPress);

  // Unlock any locked items on page unload (cleanup)
  // Use pagehide instead of beforeunload to avoid back/forward cache invalidation
  window.addEventListener('pagehide', () => {
    if (currentQueueItemId && labelerId) {
      // Try to unlock, but don't wait (page is unloading)
      unlockCurrentItem().catch(() => { });
    }
  });

  // Hide status banner initially
  hideStatus();
}

// Run initialization when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

