// YouTube Enqueue Content Script
// Passively enqueues videos/channels for labeling from watch pages and feed
// Throttles to once per channel per 24 hours using localStorage

(function() {
  'use strict';
  
  console.log('[Clarity Enqueue] ⚡ Script file loaded and executing');
  console.log('[Clarity Enqueue] Current URL:', window.location.href);
  console.log('[Clarity Enqueue] Pathname:', window.location.pathname);

  // Check if we're on a YouTube page
  if (!window.location.hostname.includes('youtube.com')) {
    console.log('[Clarity Enqueue] Not a YouTube page, exiting');
    return;
  }

  const isWatchPage = window.location.pathname.startsWith('/watch');
  // Feed pages include homepage, feed, results, hashtags, and other browse pages
  const isFeedPage = window.location.pathname === '/' || 
                     window.location.pathname === '/feed' || 
                     window.location.pathname.startsWith('/results') ||
                     window.location.pathname.startsWith('/hashtag/') ||
                     window.location.pathname.startsWith('/channel/') ||
                     window.location.pathname.startsWith('/@') ||
                     window.location.pathname.startsWith('/user/');
  
  if (!isWatchPage && !isFeedPage) {
    console.log('[Clarity Enqueue] Not a watch page or feed page, skipping');
    return;
  }

  console.log(`[Clarity Enqueue] ${isWatchPage ? 'Watch' : 'Feed'} page detected (${window.location.pathname}), initializing...`);

  // Extract channel ID from watch page using YouTube's internal data (most reliable method)
  function getChannelIdFromWatchPage() {
    try {
      // Method 1: Use pageManager data (like inject.js does)
      const pageManager = document.querySelector('ytd-page-manager');
      if (pageManager) {
        const pageData = pageManager.data || pageManager.__data;
        if (pageData && pageData.playerResponse && pageData.playerResponse.videoDetails) {
          const channelId = pageData.playerResponse.videoDetails.channelId;
          if (channelId) {
            console.log('[Clarity Enqueue] Found channel ID from pageManager:', channelId);
            return channelId;
          }
        }
      }

      // Method 2: Use video owner renderer data
      const ownerRenderer = document.querySelector('ytd-video-owner-renderer');
      if (ownerRenderer) {
        const ownerData = ownerRenderer.data || ownerRenderer.__data;
        if (ownerData && ownerData.title && ownerData.title.runs && ownerData.title.runs[0]) {
          const navEndpoint = ownerData.title.runs[0].navigationEndpoint;
          if (navEndpoint && navEndpoint.browseEndpoint) {
            const channelId = navEndpoint.browseEndpoint.browseId;
            if (channelId && channelId.startsWith('UC')) {
              console.log('[Clarity Enqueue] Found channel ID from ownerRenderer:', channelId);
              return channelId;
            }
          }
        }
      }

      // Method 3: Look for channel link in DOM
      const channelLink = document.querySelector('a[href*="/channel/UC"]');
      if (channelLink) {
        const href = channelLink.getAttribute('href');
        const match = href.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
        if (match) {
          console.log('[Clarity Enqueue] Found channel ID from link:', match[1]);
          return match[1];
        }
      }

      // Method 4: Try to find in channel name link
      const channelNameLink = document.querySelector('ytd-channel-name a, ytd-video-owner-renderer #channel-name a');
      if (channelNameLink) {
        const href = channelNameLink.getAttribute('href');
        if (href) {
          const match = href.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
          if (match) {
            console.log('[Clarity Enqueue] Found channel ID from channel name link:', match[1]);
            return match[1];
          }
        }
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error extracting channel ID from watch page:', e);
    }

    return null;
  }

  // Extract channel ID from feed item element
  function getChannelIdFromFeedItem(element) {
    try {
      // Try to get from element's data attribute (YouTube stores data in __data)
      const elementData = element.__data || element.data;
      if (elementData) {
        // Try various paths where channel ID might be stored
        const paths = [
          ['channelId'],
          ['channel', 'id'],
          ['owner', 'channelId'],
          ['shortBylineText', 'runs', 0, 'navigationEndpoint', 'browseEndpoint', 'browseId'],
          ['longBylineText', 'runs', 0, 'navigationEndpoint', 'browseEndpoint', 'browseId'],
          ['ownerText', 'runs', 0, 'navigationEndpoint', 'browseEndpoint', 'browseId'],
          ['owner', 'title', 'runs', 0, 'navigationEndpoint', 'browseEndpoint', 'browseId'],
        ];

        for (const path of paths) {
          let value = elementData;
          for (const key of path) {
            if (value && typeof value === 'object') {
              value = value[key];
            } else {
              value = null;
              break;
            }
          }
          if (value && typeof value === 'string' && value.startsWith('UC') && value.length === 24) {
            return value;
          }
        }
      }

      // Fallback: Try to find channel link in the element
      const channelLink = element.querySelector('a[href*="/channel/UC"]');
      if (channelLink) {
        const href = channelLink.getAttribute('href');
        const match = href.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
        if (match) {
          return match[1];
        }
      }

      // Also try @handle links
      const handleLink = element.querySelector('a[href^="/@"]');
      if (handleLink) {
        const href = handleLink.getAttribute('href');
        // For handles, we can't extract UC ID directly, but we can use the handle as identifier
        // The backend will need to resolve it
        if (href && href.startsWith('/@')) {
          return href; // Return handle format "/@username"
        }
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error extracting channel ID from feed item:', e);
    }

    return null;
  }

  // Extract video ID from feed item
  function getVideoIdFromFeedItem(element) {
    try {
      const elementData = element.__data || element.data;
      if (elementData) {
        const paths = [
          ['videoId'],
          ['id'],
          ['video', 'id'],
          ['navigationEndpoint', 'watchEndpoint', 'videoId'],
        ];

        for (const path of paths) {
          let value = elementData;
          for (const key of path) {
            if (value && typeof value === 'object') {
              value = value[key];
            } else {
              value = null;
              break;
            }
          }
          if (value && typeof value === 'string') {
            return value;
          }
        }
      }

      // Fallback: Try to find video link
      const videoLink = element.querySelector('a[href*="/watch?v="]');
      if (videoLink) {
        const href = videoLink.getAttribute('href');
        const match = href.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
        if (match) {
          return match[1];
        }
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error extracting video ID from feed item:', e);
    }

    return null;
  }

  // Extract video title from feed item
  function getVideoTitleFromFeedItem(element) {
    try {
      // Try multiple selectors for video title
      const selectors = [
        '#video-title',
        '#video-title-link',
        'a#video-title',
        'ytd-rich-item-renderer #video-title',
        'ytd-video-renderer #video-title',
        'h3 a',
        'h3',
        '[id*="title"]',
      ];
      
      for (const selector of selectors) {
        const titleElement = element.querySelector(selector);
        if (titleElement) {
          const text = titleElement.textContent?.trim() || titleElement.getAttribute('title') || titleElement.getAttribute('aria-label');
          if (text && text.length > 0) {
            return text;
          }
        }
      }
      
      // Try to get from element data
      const elementData = element.__data || element.data;
      if (elementData) {
        const paths = [
          ['title'],
          ['video', 'title'],
          ['heading', 'runs', 0, 'text'],
          ['title', 'runs', 0, 'text'],
        ];
        
        for (const path of paths) {
          let value = elementData;
          for (const key of path) {
            if (value && typeof value === 'object') {
              value = value[key];
            } else {
              value = null;
              break;
            }
          }
          if (value && typeof value === 'string' && value.length > 0) {
            return value;
          }
        }
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error extracting title from feed item:', e);
    }
    return null;
  }

  // Extract channel title from feed item
  function getChannelTitleFromFeedItem(element) {
    try {
      // Try multiple selectors for channel name
      const selectors = [
        '#channel-name a',
        '#channel-name',
        '#metadata-line a',
        'yt-formatted-string#channel-name',
        'a[href*="/channel/"]',
        'a[href*="/@"]',
        '#owner-text a',
        '#owner-text',
      ];
      
      for (const selector of selectors) {
        const channelNameElement = element.querySelector(selector);
        if (channelNameElement) {
          const text = channelNameElement.textContent?.trim();
          if (text && text.length > 0 && !text.startsWith('@') && !text.startsWith('/@')) {
            return text;
          }
        }
      }
      
      // Try to get from element data
      const elementData = element.__data || element.data;
      if (elementData) {
        const paths = [
          ['channelTitle'],
          ['channel', 'title'],
          ['ownerText', 'runs', 0, 'text'],
          ['shortBylineText', 'runs', 0, 'text'],
          ['longBylineText', 'runs', 0, 'text'],
        ];
        
        for (const path of paths) {
          let value = elementData;
          for (const key of path) {
            if (value && typeof value === 'object') {
              value = value[key];
            } else {
              value = null;
              break;
            }
          }
          if (value && typeof value === 'string' && value.length > 0) {
            return value;
          }
        }
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error extracting channel title from feed item:', e);
    }
    return null;
  }

  // Extract handle from feed item
  function getHandleFromFeedItem(element) {
    try {
      const handleLink = element.querySelector('a[href^="/@"]');
      if (handleLink) {
        const href = handleLink.getAttribute('href');
        if (href && href.startsWith('/@')) {
          return href;
        }
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error extracting handle from feed item:', e);
    }
    return null;
  }

  // Extract video description from feed item (often not available, but try)
  function getVideoDescriptionFromFeedItem(element) {
    try {
      // Try multiple selectors for description/metadata
      const selectors = [
        '#description-text',
        '#description',
        '.metadata-snippet-text',
        '#metadata-snippet',
        'yt-formatted-string#description-text',
      ];
      
      for (const selector of selectors) {
        const descElement = element.querySelector(selector);
        if (descElement) {
          const text = descElement.textContent?.trim();
          if (text && text.length > 0) {
            return text.substring(0, 400); // Limit to 400 chars
          }
        }
      }
      
      // Try to get from element data
      const elementData = element.__data || element.data;
      if (elementData) {
        const paths = [
          ['descriptionSnippet', 'runs', 0, 'text'],
          ['description', 'runs', 0, 'text'],
          ['snippet', 'description'],
          ['description'],
        ];
        
        for (const path of paths) {
          let value = elementData;
          for (const key of path) {
            if (value && typeof value === 'object') {
              value = value[key];
            } else {
              value = null;
              break;
            }
          }
          if (value && typeof value === 'string' && value.length > 0) {
            return value.substring(0, 400);
          }
        }
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error extracting description from feed item:', e);
    }
    return null;
  }

  // Get thumbnail URL
  function getThumbnail(videoId) {
    if (!videoId) return null;
    return `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  }

  // Build video URL
  function buildVideoUrl(videoId) {
    if (!videoId) return null;
    return `https://www.youtube.com/watch?v=${videoId}`;
  }

  // Check if we should skip (throttle: once per channel per 24h)
  function shouldSkip(channelId) {
    if (!channelId) return true;

    const storageKey = `clarity_enqueue_${channelId}`;
    const lastEnqueued = localStorage.getItem(storageKey);

    if (lastEnqueued) {
      const lastTime = parseInt(lastEnqueued, 10);
      const now = Date.now();
      const twentyFourHours = 24 * 60 * 60 * 1000;

      if (now - lastTime < twentyFourHours) {
        return true; // Skip, already enqueued in last 24h
      }
    }

    return false; // Should proceed
  }

  // Mark channel as enqueued (save timestamp)
  function markEnqueued(channelId) {
    if (!channelId) return;
    const storageKey = `clarity_enqueue_${channelId}`;
    localStorage.setItem(storageKey, Date.now().toString());
  }

  // Get config from chrome.storage.local
  async function getConfig() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const result = await chrome.storage.local.get('CLARITY_CONFIG');
        return result.CLARITY_CONFIG || null;
      }
    } catch (e) {
      console.warn('[Clarity Enqueue] Error reading config:', e);
    }
    return null;
  }

  // Enqueue candidate to Supabase Edge Function
  async function enqueueCandidate(data) {
    const config = await getConfig();
    if (!config) {
      console.warn('[Clarity Enqueue] Config not available. Cannot enqueue candidate.');
      return false;
    }

    const enqueueUrl = config.SUPABASE_ENQUEUE_URL || '';
    const token = config.MANUAL_LABELER_TOKEN || '';

    if (!enqueueUrl) {
      console.warn('[Clarity Enqueue] SUPABASE_ENQUEUE_URL not configured.');
      return false;
    }
    if (!token) {
      console.warn('[Clarity Enqueue] MANUAL_LABELER_TOKEN not configured.');
      return false;
    }

    const anonKey = config.SUPABASE_ANON_KEY || '';
    const headers = {
      'Content-Type': 'application/json',
      'X-Manual-Labeler-Token': token,
    };

    if (anonKey) {
      headers['apikey'] = anonKey;
      headers['Authorization'] = `Bearer ${anonKey}`;
    }

    try {
      console.log(`[Clarity Enqueue] Sending enqueue request to: ${enqueueUrl} for channel: ${data.youtube_channel_id}`);
      const response = await fetch(enqueueUrl, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(data),
      });

      console.log(`[Clarity Enqueue] Response status: ${response.status} ${response.statusText}`);

      let responseData;
      try {
        const responseText = await response.text();
        responseData = JSON.parse(responseText);
      } catch (parseError) {
        console.error('[Clarity Enqueue] 🚨 Failed to parse response as JSON. Response text:', responseText?.substring(0, 500));
        return false;
      }

      if (response.ok && responseData.ok) {
        console.log(`[Clarity Enqueue] ✅ Successfully enqueued channel ${data.youtube_channel_id} (action: ${responseData.action})`);
        return { success: true };
      } else {
        const error = responseData.error || 'Unknown error';
        
        // Handle queue_full - don't retry, mark as skipped permanently
        if (error === 'queue_full') {
          // Set global flag to stop all future enqueuing attempts
          queueIsFull = true;
          console.log(`[Clarity Enqueue] ⏸️ Queue is full - skipping ${data.youtube_channel_id} (will not retry)`);
          console.log('[Clarity Enqueue] ⚠️ Queue is FULL - stopping all enqueuing attempts until page reload');
          return { success: false, reason: 'queue_full', permanent: true };
        }
        
        console.warn('[Clarity Enqueue] ❌ Failed to enqueue:', {
          status: response.status,
          error: error,
          response: responseData
        });
        return { success: false, reason: 'enqueue_failed' };
      }
    } catch (error) {
      console.error('[Clarity Enqueue] 🚨 Error enqueuing candidate:', error, 'Channel:', data.youtube_channel_id);
      return false;
    }
  }

  // Wait for element to appear
  function waitForElement(selector, maxWait = 3000) {
    return new Promise((resolve) => {
      if (document.querySelector(selector)) {
        resolve(document.querySelector(selector));
        return;
      }

      const observer = new MutationObserver((mutations, obs) => {
        const element = document.querySelector(selector);
        if (element) {
          obs.disconnect();
          resolve(element);
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });

      setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, maxWait);
    });
  }

  // Extract and enqueue from watch page
  async function extractFromWatchPage() {
    console.log('[Clarity Enqueue] Starting watch page extraction on:', window.location.href);
    
    await waitForElement('ytd-watch-metadata, ytd-page-manager', 5000);

    const videoId = new URLSearchParams(window.location.search).get('v');
    if (!videoId) {
      console.log('[Clarity Enqueue] No video ID found in URL');
      return;
    }
    console.log('[Clarity Enqueue] Found video ID:', videoId);

    const channelId = getChannelIdFromWatchPage();
    if (!channelId) {
      console.log('[Clarity Enqueue] No channel ID found on page');
      return;
    }
    console.log('[Clarity Enqueue] Found channel ID:', channelId);

    if (shouldSkip(channelId)) {
      console.log(`[Clarity Enqueue] ⏭️ Skipping ${channelId} (enqueued in last 24h)`);
      return;
    }

    // Extract additional data
    const titleElement = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, h1.ytd-watch-metadata');
    const videoTitle = titleElement ? titleElement.textContent?.trim() : null;
    
    const channelNameLink = document.querySelector('ytd-channel-name a');
    const channelTitle = channelNameLink ? channelNameLink.textContent?.trim() : null;
    
    const handleLink = document.querySelector('a[href^="/@"]');
    const handle = handleLink ? handleLink.getAttribute('href') : null;

    const descriptionElement = document.querySelector('#description-text');
    const description = descriptionElement ? descriptionElement.textContent?.trim().substring(0, 400) : null;

    const payload = {
      youtube_channel_id: channelId,
      sample_video_id: videoId,
      sample_video_url: buildVideoUrl(videoId),
      sample_title: videoTitle || null,
      sample_description: description || null,
      sample_thumbnail: getThumbnail(videoId),
      channel_title: channelTitle || null,
      handle: handle || null,
    };

    const success = await enqueueCandidate(payload);
    if (success) {
      markEnqueued(channelId);
    }
  }

  // Track processed items to avoid duplicates (use stable videoId as primary key)
  const processedItems = new Set();
  
  // Track channels seen on this page to avoid duplicate enqueues for same channel
  const channelsSeenThisPage = new Set();
  
  // Scan lock to prevent overlapping scans
  let scanInFlight = false;
  let scanQueued = false;

  // Check if an item has already been processed (use stable videoId as key)
  function isItemProcessed(item) {
    const videoId = getVideoIdFromFeedItem(item);
    const channelId = getChannelIdFromFeedItem(item);
    // Prefer videoId as key (most stable), fallback to channelId
    const key = videoId ? `v:${videoId}` : (channelId ? `c:${channelId}` : null);
    if (!key) return false; // Don't mark as processed if we can't identify it
    
    // Also check DOM marker for stability
    if (item.dataset && item.dataset.clarityProcessed === "1") {
      return true;
    }
    
    return processedItems.has(key);
  }

  // Mark item as processed (mark both Set and DOM)
  function markItemProcessed(item) {
    const videoId = getVideoIdFromFeedItem(item);
    const channelId = getChannelIdFromFeedItem(item);
    const key = videoId ? `v:${videoId}` : (channelId ? `c:${channelId}` : null);
    
    if (key) {
      processedItems.add(key);
      // Also mark in DOM for stability across rerenders
      if (item.dataset) {
        item.dataset.clarityProcessed = "1";
      }
    }
  }

  // Global flag to track if queue is full (stops all enqueuing attempts)
  let queueIsFull = false;
  
  // Check queue status once at the start
  async function checkQueueStatus() {
    if (queueIsFull) {
      return true; // Already know queue is full
    }
    
    // Try to enqueue a dummy request to check queue status
    // We'll use the first channel we encounter to check
    return false; // Will be set by enqueueCandidate response
  }

  // Extract and enqueue from feed items (can be called multiple times as new items load)
  async function extractFromFeed() {
    // If queue is full, don't even try to extract
    if (queueIsFull) {
      console.log('[Clarity Enqueue] ⏸️ Queue is full - skipping all extraction');
      return;
    }
    
    // Prevent overlapping scans - CHECK SYNCHRONOUSLY FIRST
    if (scanInFlight) {
      scanQueued = true;
      return;
    }
    
    // Set flag IMMEDIATELY before any async operations
    scanInFlight = true;
    
    try {
      console.log('[Clarity Enqueue] Starting feed extraction on:', window.location.href);

      // Wait for feed items container (if not already loaded)
      const feedContainer = document.querySelector('ytd-browse, ytd-two-column-browse-results-renderer, #contents, ytd-rich-grid-renderer');
      if (!feedContainer) {
        await waitForElement('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-browse', 5000);
      }

      // Find all video items on the page
      const selectors = [
        'ytd-rich-item-renderer',
        'ytd-video-renderer',
        'ytd-grid-video-renderer',
      ];

      const items = [];
      for (const selector of selectors) {
        const elements = document.querySelectorAll(selector);
        items.push(...Array.from(elements));
      }

      // First pass: Extract IDs and filter out items we can't identify yet (they'll be retried later)
      // NOTE: We need BOTH videoId AND channelId to enqueue, so filter accordingly
      const itemsWithIds = [];
      const itemsWithoutIds = [];
      
      for (const item of items) {
        const videoId = getVideoIdFromFeedItem(item);
        const channelId = getChannelIdFromFeedItem(item);
        
        // Need BOTH videoId and channelId to process (required for enqueue payload)
        if (videoId && channelId) {
          // We can identify this item - check if already processed
          if (!isItemProcessed(item)) {
            itemsWithIds.push(item);
          }
        } else {
          // Can't identify yet - might just need time to load, don't process now
          itemsWithoutIds.push(item);
        }
      }
      
      const newItems = itemsWithIds;
      const skippedUnidentified = itemsWithoutIds.length;
      
      console.log(`[Clarity Enqueue] Found ${items.length} total items: ${newItems.length} processable (${skippedUnidentified} still loading, ${processedItems.size} already processed)`);

      if (newItems.length === 0) {
        return; // No new items to process
      }

    let enqueued = 0;
    let skipped = 0;

      // Process items in parallel batches for speed
      const batchSize = 10; // Process 10 items at a time
      for (let i = 0; i < newItems.length; i += batchSize) {
        const batch = newItems.slice(i, i + batchSize);
        
        // Process batch in parallel
        const promises = batch.map(async (item) => {
          const videoId = getVideoIdFromFeedItem(item);
          const channelId = getChannelIdFromFeedItem(item);

          // Should never happen (we filtered above), but double-check
          if (!videoId || !channelId) {
            return { success: false, reason: 'no_ids' };
          }
        
          // Mark as processed IMMEDIATELY to prevent duplicate processing across overlapping scans
          markItemProcessed(item);
          
          // Skip if we've already seen this channel on this page (avoid duplicate enqueues)
          if (channelId && channelsSeenThisPage.has(channelId)) {
            return { success: false, reason: 'channel_already_seen' };
          }
        
          if (channelId && shouldSkip(channelId)) {
            // Mark channel as seen so we don't keep trying
            channelsSeenThisPage.add(channelId);
            return { success: false, reason: 'skipped' };
          }

          const videoTitle = getVideoTitleFromFeedItem(item);
          const channelTitle = getChannelTitleFromFeedItem(item);
          const handle = getHandleFromFeedItem(item);
          const videoDescription = getVideoDescriptionFromFeedItem(item);

          const payload = {
            youtube_channel_id: channelId,
            sample_video_id: videoId,
            sample_video_url: buildVideoUrl(videoId),
            sample_title: videoTitle || null,
            sample_description: videoDescription || null,
            sample_thumbnail: getThumbnail(videoId),
            channel_title: channelTitle || null,
            handle: handle || null,
          };

          const result = await enqueueCandidate(payload);
          // Handle both boolean and object returns
          const success = typeof result === 'boolean' ? result : result.success;
          const reason = typeof result === 'object' && result.reason ? result.reason : 'enqueue_failed';
          const isPermanent = typeof result === 'object' && result.permanent === true;
          
          if (success) {
            // Mark channel as seen to avoid duplicate enqueues
            channelsSeenThisPage.add(channelId);
            markEnqueued(channelId);
            return { success: true };
          }
          
          // If queue is full, mark as skipped permanently (don't retry)
          if (isPermanent || reason === 'queue_full') {
            channelsSeenThisPage.add(channelId);
            markEnqueued(channelId); // Mark as processed so we don't retry
            return { success: false, reason: 'queue_full', permanent: true };
          }
          
          // Note: Item is already marked as processed, but channel not added to seen set
          // This allows retry on next scan if needed, but prevents processing same item multiple times
          return { success: false, reason: reason || 'enqueue_failed' };
        });

      // Wait for batch to complete
      const results = await Promise.all(promises);
      
      // Count results
      let queueFullCount = 0;
      for (const result of results) {
        if (result.success) {
          enqueued++;
        } else if (result.reason === 'skipped') {
          skipped++;
        } else if (result.reason === 'channel_already_seen') {
          skipped++;
        } else if (result.reason === 'queue_full') {
          queueFullCount++;
          skipped++; // Count as skipped since we're not retrying
        } else if (result.reason === 'no_ids') {
          // Don't count these - they'll be retried next time
        } else if (result.reason === 'enqueue_failed') {
          // Log failures but don't count them as processed
          console.warn('[Clarity Enqueue] Some items failed to enqueue (will retry)');
        }
      }
      
      // Log queue full status once per batch
      if (queueFullCount > 0) {
        console.log(`[Clarity Enqueue] ⏸️ Queue is full - ${queueFullCount} channels skipped (not retrying)`);
      }
      
      // Tiny delay between batches (10ms) to avoid overwhelming the server
      if (i + batchSize < newItems.length) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }

      if (enqueued > 0 || skipped > 0) {
        console.log(`[Clarity Enqueue] ✅ Processed ${newItems.length} items: ${enqueued} enqueued, ${skipped} skipped`);
      }
    } finally {
      scanInFlight = false;
      // Run queued scan if one was scheduled
      if (scanQueued) {
        scanQueued = false;
        // Use setTimeout to allow other code to run
        setTimeout(() => extractFromFeed(), 50);
      }
    }
  }

  // Main extraction function (routes to watch or feed)
  async function extractAndEnqueue() {
    if (isWatchPage) {
      await extractFromWatchPage();
    } else if (isFeedPage) {
      await extractFromFeed();
    }
  }

  // Feed observer for infinite scroll (watches for new items being added)
  let feedObserver = null;
  let feedCheckInterval = null;

  function setupFeedObserver() {
    if (feedObserver) {
      feedObserver.disconnect();
    }

    // Use both MutationObserver and interval checking for reliability
    feedObserver = new MutationObserver((mutations) => {
      let hasNewItems = false;
      
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          // Check if any added nodes are video items
          for (const node of mutation.addedNodes) {
            if (node.nodeType === 1) { // Element node
              if (node.matches && (
                node.matches('ytd-rich-item-renderer') ||
                node.matches('ytd-video-renderer') ||
                node.matches('ytd-grid-video-renderer')
              )) {
                hasNewItems = true;
                break;
              }
              // Also check if node contains video items
              if (node.querySelector && node.querySelector('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer')) {
                hasNewItems = true;
                break;
              }
            }
          }
          if (hasNewItems) break;
        }
      }

      if (hasNewItems) {
        // Debounce: schedule scan with delay (will be queued if scan already in flight)
        // Use longer debounce to prevent rapid-fire scans
        clearTimeout(window.clarityEnqueueDebounceTimer);
        window.clarityEnqueueDebounceTimer = setTimeout(() => {
          extractFromFeed();
        }, 1000); // Wait 1 second for YouTube to populate item data
      }
    });

    // Observe the feed container
    const feedContainer = document.querySelector('ytd-browse, ytd-two-column-browse-results-renderer, #contents, ytd-rich-grid-renderer, #primary');
    if (feedContainer) {
      feedObserver.observe(feedContainer, {
        childList: true,
        subtree: true,
      });
      console.log('[Clarity Enqueue] Feed observer set up');
    }
  }

  // Periodic check as backup (in case MutationObserver misses items)
  function setupFeedInterval() {
    if (feedCheckInterval) {
      clearInterval(feedCheckInterval);
    }

    feedCheckInterval = setInterval(() => {
      if (isFeedPage && !scanInFlight) {
        // Only trigger if no scan is in flight (avoid overlapping)
        extractFromFeed();
      }
    }, 5000); // Check every 5 seconds for new items (backup check, less frequent)
  }

  // Initialize based on page type
  console.log('[Clarity Enqueue] Setting up extraction handlers, document.readyState:', document.readyState);
  
  function initialize() {
    if (isWatchPage) {
      // For watch pages, just run once (reduced delay)
      setTimeout(extractFromWatchPage, 500);
    } else if (isFeedPage) {
      // For feed pages, run initially and set up observers (reduced delay)
      setTimeout(() => {
        extractFromFeed();
        setupFeedObserver();
        setupFeedInterval();
      }, 500);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      console.log('[Clarity Enqueue] DOMContentLoaded fired, initializing');
      initialize();
    });
  } else {
    initialize();
  }

  // Listen for SPA navigation (YouTube is a SPA)
  let lastUrl = window.location.href;
  const navigationObserver = new MutationObserver(() => {
    const currentUrl = window.location.href;
    if (currentUrl !== lastUrl) {
      const currentIsWatch = currentUrl.includes('/watch');
      const currentIsFeed = currentUrl === 'https://www.youtube.com/' || 
                            currentUrl === 'https://www.youtube.com/feed' || 
                            currentUrl.startsWith('https://www.youtube.com/results') ||
                            currentUrl === 'https://www.youtube.com' ||
                            currentUrl.startsWith('https://www.youtube.com/hashtag/') ||
                            currentUrl.startsWith('https://www.youtube.com/channel/') ||
                            currentUrl.startsWith('https://www.youtube.com/@') ||
                            currentUrl.startsWith('https://www.youtube.com/user/');
      
      if (currentIsWatch || currentIsFeed) {
        console.log('[Clarity Enqueue] SPA navigation detected:', currentUrl);
        lastUrl = currentUrl;
        
        // Clear processed items and channels seen on navigation
        processedItems.clear();
        channelsSeenThisPage.clear();
        scanInFlight = false;
        scanQueued = false;
        
        // Disconnect old observers
        if (feedObserver) {
          feedObserver.disconnect();
          feedObserver = null;
        }
        if (feedCheckInterval) {
          clearInterval(feedCheckInterval);
          feedCheckInterval = null;
        }
        
        // Re-initialize for new page
        setTimeout(() => {
          if (currentIsWatch) {
            extractFromWatchPage();
          } else if (currentIsFeed) {
            extractFromFeed();
            setupFeedObserver();
            setupFeedInterval();
          }
        }, 500);
      }
    }
  });

  if (document.body) {
    navigationObserver.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      navigationObserver.observe(document.body, { childList: true, subtree: true });
    });
  }

  console.log('[Clarity Enqueue] Initialization complete');
})();
