'use strict';

console.log('[Clarity] Background service worker starting...');

// Load user identity module for crowdsourced voting
importScripts('user_identity.js');

// Load config file if it exists (gitignored, each developer can have their own)
try {
  importScripts('../../config.js');
  console.log('[Clarity] Config.js loaded');
} catch (e) {
  // Config file doesn't exist, use defaults
  console.log('[Clarity] No config.js found, using defaults');
}

// Default config - can be overridden by config.js
// If no config.js exists, no default URL is set (user must configure in options)
const DEFAULT_CLARITY_CONFIG = typeof CLARITY_CONFIG !== 'undefined' ? CLARITY_CONFIG : {
  DEFAULT_API_URL: '',  // No default - must be set in config.js or extension options
  DEFAULT_THRESHOLD: 0.5,
};

const has = Object.prototype.hasOwnProperty;
const unicodeBoundry = "[ \n\r\t!@#$%^&*()_\\-=+\\[\\]\\\\\\|;:'\",\\.\\/<>\\?`~:]+";
const ports = {};
let enabled = true;
let initStorage = false;
let compiledStorage;
let storage = {
  filterData: {
    videoId: [],
    channelId: [],
    channelName: [],
    comment: [],
    title: [],
    vidLength: [null, null],
    javascript: "",
    percentWatchedHide: null
  },
  options: {
    trending: false,
    mixes: false,
    shorts: false,
    movies: false,
    suggestions_only: false,
    autoplay: false,
    enable_javascript: false,
    block_message: "",
    block_feedback: false,
    disable_db_normalize: false,
    disable_you_there: false,
    disable_on_history: false,
    clarity_api_enabled: true,
    clarity_api_url: DEFAULT_CLARITY_CONFIG.DEFAULT_API_URL || '',  // No default - must be set in config.js or options
    clarity_api_key: "",
    clarity_threshold: DEFAULT_CLARITY_CONFIG.DEFAULT_THRESHOLD
  },
};

const CLARITY_CACHE_TTL = 1000 * 60 * 60 * 12; // 12 hours
let clarityState = { flags: {} };
const clarityPending = new Set();

// Manual blocklist for channels the ML model gets wrong
// These channels will always be flagged as pred=1 (should block)
const CLARITY_MANUAL_BLOCKLIST = new Set([
  'UCPrWnIyY8iKVPvNg93osLZw', // @DiaperDiplomacy
  'UCPQhb-wBarYTKiFHKOPIpjQ', // @TheDaily.Diaper
]);

const utils = {
  compileRegex(entriesArr, type) {
    if (!(entriesArr instanceof Array)) {
      return undefined;
    }
    // empty dataset
    if (entriesArr.length === 1 && entriesArr[0] === '') return [];

    // skip empty and comments lines
    const filtered = [...new Set(entriesArr.filter(x => !(!x || x === '' || x.startsWith('//'))))];

    return filtered.map((v) => {
      v = v.trim();

      // unique id
      if (['channelId', 'videoId'].includes(type)) {
        return [`^${v}$`, ''];
      }

      // raw regex
      const parts = /^\/(.*)\/(.*)$/.exec(v);
      if (parts !== null) {
        return [parts[1], parts[2]];
      }

      // regular keyword
      return ['(^|' + unicodeBoundry + ')(' +
        v.replace(/[\\^$*+?.()|[\]{}]/g, '\\$&') +
        ')(' + unicodeBoundry + '|$)', 'i'];
    });
  },

  compileAll(data) {
    // Ensure we always have valid data structure
    if (!data || typeof data !== 'object') {
      return { filterData: {}, options: (storage && storage.options) || {} };
    }

    // Safely get options with fallback
    const options = (data && data.options && typeof data.options === 'object')
      ? data.options
      : ((storage && storage.options) || {});

    const sendData = { filterData: {}, options: options };

    // compile regex props
    if (data.filterData && typeof data.filterData === 'object') {
      ['title', 'channelName', 'channelId', 'videoId', 'comment'].forEach((p) => {
        if (data.filterData[p] !== undefined) {
          const dataArr = this.compileRegex(data.filterData[p], p);
          if (dataArr) {
            sendData.filterData[p] = dataArr;
          }
        }
      });

      sendData.filterData.vidLength = data.filterData.vidLength;
      sendData.filterData.javascript = data.filterData.javascript;
    }

    return sendData;
  },

  sendFilters(port) {
    port.postMessage({ type: 'filtersData', data: { storage, compiledStorage, enabled, clarity: clarityState } });
  },

  sendFiltersToAll() {
    Object.keys(ports).forEach((p) => {
      try {
        ports[p].postMessage({ type: 'filtersData', data: { storage, compiledStorage, enabled, clarity: clarityState } });
      } catch (e) {
        console.error('Where are you my child?');
      }
    });
  },

  sendReloadToAll() {
    Object.keys(ports).forEach((p) => {
      try {
        ports[p].postMessage({ type: 'reloadRequired' });
      } catch (e) {
        console.error('Where are you my child?');
      }
    });
  }
};

function getClaritySettings() {
  const options = storage.options || {};
  return {
    enabled: !!options.clarity_api_enabled,
    baseUrl: (options.clarity_api_url || "").trim(),
    apiKey: (options.clarity_api_key || "").trim(),
    threshold: Number.isFinite(options.clarity_threshold)
      ? options.clarity_threshold
      : parseFloat(options.clarity_threshold) || 0.5,
  };
}

function isClarityEnabled() {
  const settings = getClaritySettings();
  return settings.enabled && settings.baseUrl.length > 0;
}

function pruneClarityState() {
  if (!clarityState || typeof clarityState !== 'object') {
    clarityState = { flags: {} };
  }
  if (!clarityState.flags || typeof clarityState.flags !== 'object') {
    clarityState.flags = {};
  }
  const now = Date.now();
  Object.keys(clarityState.flags).forEach((channelId) => {
    const entry = clarityState.flags[channelId];
    const updatedAt = entry?.updatedAt || 0;
    if (!updatedAt || now - updatedAt > CLARITY_CACHE_TTL * 2) {
      delete clarityState.flags[channelId];
    }
  });
}

function persistClarityState() {
  pruneClarityState();
  chrome.storage.local.set({ clarityState });
}

function setClarityFlag(channelId, payload) {
  const previousFlag = clarityState.flags[channelId];
  const settings = getClaritySettings();
  const shouldBlock = payload.pred === 1 || (payload.probability !== undefined && payload.probability >= settings.threshold);

  clarityState.flags[channelId] = {
    ...(clarityState.flags[channelId] || {}),
    ...payload,
    updatedAt: payload.updatedAt || Date.now(),
  };
  persistClarityState();

}

// Helper: Check if channel ID is valid (not a YouTube internal/special channel)
function isValidChannelId(channelId) {
  if (!channelId || typeof channelId !== 'string') {
    return false;
  }

  // Valid YouTube channel IDs start with UC followed by 22 base64url characters
  // Or are handles starting with @
  if (channelId.startsWith('@')) {
    return true; // Handles are valid
  }

  // Check for valid UC format (UC + 22 chars)
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(channelId)) {
    return true;
  }

  // Filter out known invalid patterns:
  // - SP* (special pages like SPreport_history)
  // - FE* (frontend channels like FEdownloads, FEhistory)
  // - VL* (video list channels like VLLL, VLWL)
  // - MY_* (my channels like MY_VIDEOS_CAIRO)
  // - YOUTUBE_* (YouTube internal like YOUTUBE_MUSIC, YOUTUBE_KIDS_ROUND)
  const invalidPatterns = [
    /^SP/,      // Special pages
    /^FE/,      // Frontend channels
    /^VL/,      // Video list channels
    /^MY_/,     // My channels
    /^YOUTUBE_/, // YouTube internal
  ];

  for (const pattern of invalidPatterns) {
    if (pattern.test(channelId)) {
      return false;
    }
  }

  return false; // If it doesn't match UC format and isn't a handle, it's invalid
}

async function requestClarityPrediction({ channelId, channelHandle, context }) {
  if (!channelId || !isClarityEnabled()) {
    return;
  }

  // Validate channel ID format (skip invalid YouTube internal channels)
  if (!isValidChannelId(channelId)) {
    // Silently skip invalid channel IDs (no logging to reduce noise)
    return;
  }

  // Check manual blocklist first
  if (CLARITY_MANUAL_BLOCKLIST.has(channelId)) {
    console.log(`[Clarity] Channel ${channelId} is in manual blocklist - blocking immediately`);
    setClarityFlag(channelId, {
      pred: 1,
      probability: 1.0,
      model_version: 'manual_override',
      updatedAt: Date.now(),
    });
    utils.sendFiltersToAll(); // Notify content scripts immediately
    return;
  }

  const existing = clarityState.flags[channelId];
  if (existing && existing.updatedAt && Date.now() - existing.updatedAt < CLARITY_CACHE_TTL) {
    console.log(`[Clarity] Using cached prediction for ${channelId} (cached ${Math.round((Date.now() - existing.updatedAt) / 1000 / 60)} minutes ago)`);
    return;
  }
  if (clarityPending.has(channelId)) {
    console.log(`[Clarity] Prediction already pending for ${channelId}`);
    return;
  }

  console.log(`[Clarity] 🔍 Requesting prediction for channel: ${channelId} (handle: ${channelHandle || 'none'})`);
  clarityPending.add(channelId);

  const settings = getClaritySettings();
  // Use the analyze endpoint which handles data fetching
  const endpoint = `${settings.baseUrl.replace(/\/$/, "")}/channels/analyze`;
  const headers = {
    "Content-Type": "application/json",
  };
  if (settings.apiKey) {
    headers.Authorization = `Bearer ${settings.apiKey}`;
  }

  // ChannelAnalyzeRequest requires 'handle'. We prefer channelHandle if available,
  // otherwise fallback to channelId (which the API also accepts as handle).
  const handle = channelHandle || channelId;

  const body = {
    handle: handle,
    // Optional: pass context if needed, though the API schema defines it as optional
  };

  if (context) {
    body.context = context;
  }

  try {
    console.log(`[Clarity] 📡 Calling API: ${endpoint} for channel ${channelId}`);
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const now = Date.now();

    if (!response.ok) {
      const errorText = await response.text();
      let errorData;
      try {
        errorData = JSON.parse(errorText);
      } catch {
        errorData = { message: errorText };
      }

      // Only log errors that aren't expected 404s (invalid channels)
      // 404 "Application not found" is expected for invalid channels
      if (response.status === 404 && errorData.message === 'Application not found') {
        // Silently skip - this is an invalid channel ID
        clarityPending.delete(channelId);
        return;
      }

      // Log other errors
      console.error(`[Clarity] ❌ API error for ${channelId}:`, errorText);
      setClarityFlag(channelId, {
        pred: 0,
        probability: 0,
        error: errorText,
        updatedAt: now,
      });
      clarityPending.delete(channelId);
      return;
    }

    const data = await response.json();
    // Response is ChannelAnalyzeResponse
    // { traits: {...}, features: {...}, prediction: { pred, proba, ... }, ... }

    const prediction = data.prediction || {};
    const proba = prediction.proba ?? prediction.probability ?? 0;
    const pred = prediction.pred ?? 0;
    const channelName = data.traits?.title || data.traits?.channel_name || channelHandle || channelId;
    const shouldBlock = pred === 1 || proba >= getClaritySettings().threshold;

    console.log(`[Clarity] ✅ Prediction received for ${channelName} (${channelId}):`);
    console.log(`[Clarity]    - Prediction: ${pred === 1 ? 'BLOCK (AI)' : 'ALLOW (genuine)'}`);
    console.log(`[Clarity]    - Confidence: ${(proba * 100).toFixed(1)}%`);
    console.log(`[Clarity]    - Threshold: ${(getClaritySettings().threshold * 100).toFixed(1)}%`);
    console.log(`[Clarity]    - Will block: ${shouldBlock ? 'YES ✅' : 'NO'}`);
    console.log(`[Clarity]    - Cache status: ${data.supabase_status || 'unknown'}`);

    setClarityFlag(channelId, {
      pred: pred,
      probability: proba,
      model_version: prediction.model_version,
      profile: data.traits, // Use the returned traits as the profile
      feature_order: prediction.feature_order,
      updatedAt: now,
    });

    utils.sendFiltersToAll(); // Notify content scripts to update filters
  } catch (err) {
    console.error(`[Clarity] ❌ API request failed for ${channelId}:`, err);
    setClarityFlag(channelId, {
      pred: 0,
      probability: 0,
      error: err?.message || String(err),
      updatedAt: Date.now(),
    });
  } finally {
    clarityPending.delete(channelId);
  }
}

// Store CLARITY_CONFIG in chrome.storage.local so content scripts can access it
if (typeof CLARITY_CONFIG !== 'undefined') {
  chrome.storage.local.set({ CLARITY_CONFIG });
  console.log('[Clarity] Stored CLARITY_CONFIG in chrome.storage.local');
}

chrome.storage.local.get(['storageData', 'enabled', 'clarityState'], (data) => {
  if (data !== undefined && Object.keys(data).length > 0 && data.storageData) {
    storage = data.storageData;
    compiledStorage = utils.compileAll(data.storageData);
  } else {
    // Initialize with default storage if nothing exists
    compiledStorage = utils.compileAll(storage);
  }
  if (Object.hasOwn(data, 'enabled')) {
    enabled = data.enabled
  }
  if (Object.hasOwn(data, 'clarityState') && data.clarityState) {
    clarityState = data.clarityState;
  }

  // Pre-populate manual blocklist entries into clarityState
  CLARITY_MANUAL_BLOCKLIST.forEach(channelId => {
    if (!clarityState.flags[channelId] || clarityState.flags[channelId].model_version !== 'manual_override') {
      clarityState.flags[channelId] = {
        pred: 1,
        probability: 1.0,
        model_version: 'manual_override',
        updatedAt: Date.now(),
      };
    }
  });

  pruneClarityState();
  persistClarityState(); // Save the updated state with blocklist
  initStorage = true;
  utils.sendFiltersToAll();

  chrome.runtime.onConnect.addListener((port) => {
    port.onDisconnect.addListener((port) => {
      const key = port.sender.contextId || port.sender.frameId;
      delete ports[key];
    });
    const key = port.sender.contextId || port.sender.frameId;
    ports[key] = port;
    port.onMessage.addListener((msg) => {
      switch (msg.type) {
        case 'contextBlock': {
          storage.filterData[msg.data.type].push(...msg.data.entries);
          chrome.storage.local.set({ storageData: storage });
          break;
        }
        case 'clarityPredict': {
          requestClarityPrediction(msg.data);
          break;
        }
      }
    });
    utils.sendFilters(port);
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (has.call(changes, 'storageData')) {
      storage = changes.storageData.newValue || storage;
      compiledStorage = utils.compileAll(changes.storageData.newValue || storage);
      utils.sendFiltersToAll();
    }
    if (has.call(changes, 'enabled')) {
      enabled = changes.enabled.newValue;
      utils.sendFiltersToAll();
    }
    if (has.call(changes, 'clarityState')) {
      clarityState = changes.clarityState.newValue || { flags: {} };
      pruneClarityState();
      utils.sendFiltersToAll();
    }
  });

});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === chrome.runtime.OnInstalledReason.UPDATE) {
    utils.sendReloadToAll();
  }

  // Create context menu for manual labeling
  chrome.contextMenus.create({
    id: 'clarity-label-video',
    title: 'Label this video',
    contexts: ['page'],
    documentUrlPatterns: ['https://www.youtube.com/*'],
  });
});

// Helper function to build labeler URL from video context
function buildLabelerUrl(context) {
  const baseUrl = chrome.runtime.getURL('src/pages/labeler/labeler.html');
  const params = new URLSearchParams();

  // Add non-null/undefined params
  if (context.videoId) params.append('videoId', context.videoId);
  if (context.videoUrl) params.append('videoUrl', context.videoUrl);
  if (context.thumbnail) params.append('thumbnail', context.thumbnail);
  if (context.title) params.append('title', context.title);
  if (context.description) params.append('description', context.description);
  if (context.channelId) params.append('channelId', context.channelId);
  if (context.channelTitle) params.append('channelTitle', context.channelTitle);
  if (context.handle) params.append('handle', context.handle);

  return `${baseUrl}?${params.toString()}`;
}

// Helper function to open labeler for a tab
async function openLabelerForTab(tab) {
  try {
    // Use chrome.scripting.executeScript to get video context directly
    // This requires scripting permission instead of tabs permission
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        // Extract video context from the page
        try {
          const url = window.location.href;
          const videoIdMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
          if (!videoIdMatch) return null;

          const videoId = videoIdMatch[1];
          
          // Get channel info
          let channelId = null;
          let channelTitle = null;
          let handle = null;
          
          // Try to get from ytInitialPlayerResponse
          const scripts = document.querySelectorAll('script');
          for (const script of scripts) {
            const text = script.textContent || '';
            if (text.includes('ytInitialPlayerResponse')) {
              const match = text.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/);
              if (match) {
                try {
                  const data = JSON.parse(match[1]);
                  channelId = data?.videoDetails?.channelId;
                  channelTitle = data?.videoDetails?.author;
                } catch (e) { }
              }
            }
          }

          // Fallback: Try meta tags
          if (!channelId) {
            const channelLink = document.querySelector('link[itemprop="url"][href*="/channel/"]');
            if (channelLink) {
              const href = channelLink.getAttribute('href');
              const match = href.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
              if (match) {
                channelId = match[1];
                const titleEl = document.querySelector('[itemprop="author"] [itemprop="name"]');
                channelTitle = titleEl?.textContent || null;
              }
            }
          }

          // Try @handle URL
          if (!channelId) {
            const handleMatch = url.match(/youtube\.com\/@([^\/\?]+)/);
            if (handleMatch) {
              handle = '@' + handleMatch[1];
              const titleEl = document.querySelector('#channel-name');
              channelTitle = titleEl?.textContent?.trim() || null;
            }
          }

          const titleEl = document.querySelector('h1.ytd-video-primary-info-renderer') ||
            document.querySelector('h1.ytd-watch-metadata');
          const descEl = document.querySelector('#description-inline-expander') ||
            document.querySelector('#description');

          return {
            videoId,
            videoUrl: url,
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            title: titleEl?.textContent?.trim() || null,
            description: descEl?.textContent?.trim()?.slice(0, 500) || null,
            channelId,
            channelTitle,
            handle,
          };
        } catch (error) {
          console.error('[Clarity] Error getting video context:', error);
          return null;
        }
      }
    });

    const context = results && results[0] && results[0].result ? results[0].result : null;

    if (!context) {
      console.warn('[Clarity] No video context received from content script');
      return;
    }

    // Build and open labeler URL using windows.create instead of tabs.create
    const labelerUrl = buildLabelerUrl(context);
    chrome.windows.create({ url: labelerUrl, type: 'popup', width: 800, height: 600 });
  } catch (error) {
    // Content script may not be available (e.g., page not fully loaded)
    console.warn('[Clarity] Error getting video context:', error.message);
    console.warn('[Clarity] Make sure you are on a YouTube video page and the page has finished loading');
  }
}

// Handle context menu clicks
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'clarity-label-video') {
    await openLabelerForTab(tab);
  }
});
