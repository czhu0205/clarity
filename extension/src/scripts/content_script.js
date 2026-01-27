(function () {
  'use strict';

  let port;
  let globalStorage;
  let compiledStorage;
  let enabled;
  let clarityState;

  const utils = {
    sendStorage() {
      const payload = enabled ? (compiledStorage || globalStorage) : undefined;
      window.postMessage({
        from: 'CLARITY_CONTENT',
        type: 'storageData',
        data: {
          storage: payload,
          clarity: clarityState,
          enabled,
        },
      }, document.location.origin);
    },
    sendReload(msg, duration) {
      window.postMessage({
        from: 'CLARITY_CONTENT',
        type: 'reloadRequired',
        data: { msg, duration }
      }, document.location.origin);
    }
  };

  const events = {
    contextBlock(data) {
      if (!data.info.id) return;

      const options = {
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric"
      }
      let now = new Intl.DateTimeFormat(undefined, options).format(new Date())
      const entries = [`// Blocked by context menu (${data.info.text}) (${now})`];
      const id = Array.isArray(data.info.id) ? data.info.id : [data.info.id];
      entries.push(...id);
      entries.push('');
      port.postMessage({ 'type': 'contextBlock', 'data': { 'type': data.type, 'entries': entries } })
    }
  };

  function connectToPort() {
    port = chrome.runtime.connect();
    // Listen for messages from background page
    port.onMessage.addListener((msg) => {
      switch (msg.type) {
        case 'filtersData': {
          if (msg.data) {
            globalStorage = msg.data.storage;
            compiledStorage = msg.data.compiledStorage;
            enabled = msg.data.enabled;
            clarityState = msg.data.clarity;
            utils.sendStorage();
          }
          break;
        }
        case 'reloadRequired': {
          utils.sendReload();
          break;
        }
        default:
          break;
      }
    });

    port.onDisconnect.addListener(() => {
      connectToPort();

    });
  }

  connectToPort();

  // Listen for messages from injected page script
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (!event.data.from || event.data.from !== 'CLARITY_PAGE') return;

    switch (event.data.type) {
      case 'contextBlockData': {
        events.contextBlock(event.data.data);
        break;
      }
      case 'clarityPredict': {
        if (event.data.data) {
          port.postMessage({ type: 'clarityPredict', data: event.data.data });
        }
        break;
      }
      case 'incrementCounters': {
        console.log('[Clarity] incrementCounters received', event.data.data);
        const { channelId, reason, today, videoId, probability, modelVersion, channelHandle } = event.data.data;
        chrome.storage.local.get(['blockedCount', 'blockedChannels', 'lastResetDate'], (result) => {
          let count = result.blockedCount || 0;
          let channels = result.blockedChannels || {};
          const lastReset = result.lastResetDate;

          // Reset if new day
          if (lastReset !== today) {
            count = 0;
            channels = {};
          }

          // Increment video count
          count++;

          // Add channel to set (object used as set for JSON storage)
          channels[channelId] = true;

          // Save back to storage
          console.log('[Clarity] writing counters', {
            count: count,
            channelCount: Object.keys(channels).length,
            lastResetDate: lastReset,
            today: today
          });
          chrome.storage.local.set({
            blockedCount: count,
            blockedChannels: channels,
            lastResetDate: today
          });
        });

        // If this is an AI video block (clarity_ml), notify background script
        if (reason === 'clarity_ml' && port) {
          port.postMessage({
            type: 'aiVideoBlocked',
            data: {
              channelId,
              videoId,
              probability,
              modelVersion,
              channelHandle
            }
          });
        }
        break;
      }
      case 'ready': {
        utils.sendStorage();
      }
      default:
        break;
    }
  }, true);

  // Listen for messages from extension popup and background
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'GET_CHANNEL_INFO') {
      // Get channel info from the page for voting UI
      // Only respond if we're on a YouTube page
      if (window.location.hostname.includes('youtube.com')) {
        const channelInfo = getChannelInfoFromPage();
        sendResponse(channelInfo);
      } else {
        sendResponse(null);
      }
      return true;
    }

    if (request.type === 'GET_VIDEO_CONTEXT') {
      // Get video context for labeler
      // Only respond if we're on a YouTube page
      if (window.location.hostname.includes('youtube.com')) {
        const context = getVideoContextFromPage();
        sendResponse(context);
      } else {
        sendResponse(null);
      }
      return true;
    }

    if (request.type === 'RELOAD_PAGE') {
      // Reload the page when extension is toggled
      window.location.reload();
      sendResponse({ success: true });
      return false;
    }

    return false;
  });

  /**
   * Extract channel information from YouTube page DOM
   */
  function getChannelInfoFromPage() {
    try {
      // Try to get channel ID from ytInitialPlayerResponse
      const scripts = document.querySelectorAll('script');
      for (const script of scripts) {
        const text = script.textContent || '';
        if (text.includes('ytInitialPlayerResponse')) {
          const match = text.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/);
          if (match) {
            try {
              const data = JSON.parse(match[1]);
              const channelId = data?.videoDetails?.channelId;
              const title = data?.videoDetails?.author;
              if (channelId) {
                return { channelId, title, handle: null };
              }
            } catch (e) { }
          }
        }
      }

      // Fallback: Try to get from meta tags
      const channelLink = document.querySelector('link[itemprop="url"][href*="/channel/"]');
      if (channelLink) {
        const href = channelLink.getAttribute('href');
        const match = href.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
        if (match) {
          const titleEl = document.querySelector('[itemprop="author"] [itemprop="name"]');
          return {
            channelId: match[1],
            title: titleEl?.textContent || null,
            handle: null,
          };
        }
      }

      // Fallback: Try channel page URL
      const url = window.location.href;
      const channelMatch = url.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})/);
      if (channelMatch) {
        const titleEl = document.querySelector('#channel-name');
        return {
          channelId: channelMatch[1],
          title: titleEl?.textContent?.trim() || null,
          handle: null,
        };
      }

      // Try @handle URL
      const handleMatch = url.match(/youtube\.com\/@([^\/\?]+)/);
      if (handleMatch) {
        const titleEl = document.querySelector('#channel-name');
        return {
          channelId: null,
          title: titleEl?.textContent?.trim() || null,
          handle: '@' + handleMatch[1],
        };
      }

      return null;
    } catch (error) {
      console.error('[Clarity] Error getting channel info:', error);
      return null;
    }
  }

  /**
   * Extract video context from YouTube page for labeler
   */
  function getVideoContextFromPage() {
    try {
      const url = window.location.href;
      const videoIdMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);

      if (!videoIdMatch) return null;

      const videoId = videoIdMatch[1];
      const channelInfo = getChannelInfoFromPage();

      // Try to get more details from page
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
        channelId: channelInfo?.channelId || null,
        channelTitle: channelInfo?.title || null,
        handle: channelInfo?.handle || null,
      };
    } catch (error) {
      console.error('[Clarity] Error getting video context:', error);
      return null;
    }
  }

}());
