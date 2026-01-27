/**
 * Clarity Voting Module
 * 
 * Provides crowdsourced voting functionality for the Chrome extension.
 * Allows users to vote on whether a YouTube channel produces AI content.
 */

(function () {
    'use strict';

    const STORAGE_KEY_PUBLIC_ID = 'clarity_user_public_id';

    /**
     * Get user's public ID from storage
     */
    async function getPublicId() {
        return new Promise((resolve) => {
            chrome.storage.local.get([STORAGE_KEY_PUBLIC_ID], (result) => {
                resolve(result[STORAGE_KEY_PUBLIC_ID] || null);
            });
        });
    }

    /**
     * Get Supabase config from storage
     */
    async function getConfig() {
        return new Promise((resolve) => {
            chrome.storage.local.get(['CLARITY_CONFIG'], (result) => {
                const config = result.CLARITY_CONFIG || {};

                // Try to get SUPABASE_URL directly, or extract from existing function URLs
                let supabaseUrl = config.SUPABASE_URL;
                if (!supabaseUrl && config.SUPABASE_FUNCTION_URL) {
                    // Extract base URL from SUPABASE_FUNCTION_URL
                    // e.g., "https://xxx.supabase.co/functions/v1/manual-label" -> "https://xxx.supabase.co"
                    const match = config.SUPABASE_FUNCTION_URL.match(/(https:\/\/[^\/]+\.supabase\.co)/);
                    if (match) {
                        supabaseUrl = match[1];
                    }
                }

                resolve({
                    supabaseUrl: supabaseUrl || null,
                    anonKey: config.SUPABASE_ANON_KEY || null,
                });
            });
        });
    }

    /**
     * Submit a vote for a channel
     * @param {string} youtubeChannelId - The channel ID to vote on
     * @param {boolean} isAI - true = AI content, false = not AI
     * @returns {Promise<object>} Vote result with consensus info
     */
    async function submitVote(youtubeChannelId, isAI) {
        const publicId = await getPublicId();
        if (!publicId) {
            return { ok: false, error: 'Not registered' };
        }

        const config = await getConfig();
        if (!config.supabaseUrl) {
            return { ok: false, error: 'Supabase not configured' };
        }

        const url = `${config.supabaseUrl}/functions/v1/vote-submit`;

        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(config.anonKey && { 'apikey': config.anonKey }),
                },
                body: JSON.stringify({
                    public_id: publicId,
                    youtube_channel_id: youtubeChannelId,
                    vote: isAI,
                }),
            });

            const data = await response.json();
            return data;
        } catch (error) {
            console.error('[Clarity Voting] Error:', error);
            return { ok: false, error: error.message };
        }
    }

    /**
     * Get current channel from active YouTube tab
     * @returns {Promise<object|null>} Channel info or null
     */
    async function getCurrentChannel() {
        return new Promise((resolve) => {
            // Use runtime.sendMessage instead of tabs.sendMessage
            // The content script will respond if it's on a YouTube page
            chrome.runtime.sendMessage({ type: 'GET_CHANNEL_INFO' }, (response) => {
                if (chrome.runtime.lastError) {
                    console.log('[Clarity Voting] Could not get channel info:', chrome.runtime.lastError.message);
                    resolve(null);
                    return;
                }
                resolve(response || null);
            });
        });
    }

    /**
     * Create voting UI elements
     * @param {HTMLElement} container - Container to append voting UI to
     * @param {object} channelInfo - Channel information (id, title, handle)
     */
    function createVotingUI(container, channelInfo) {
        if (!channelInfo || !channelInfo.channelId) {
            return null;
        }

        const votingSection = document.createElement('div');
        votingSection.className = 'voting-section';
        votingSection.innerHTML = `
      <div class="voting-header">
        <span class="voting-label">Vote on this channel:</span>
        <span class="channel-name" title="${channelInfo.channelId}">${channelInfo.title || channelInfo.handle || 'Unknown'}</span>
      </div>
      <div class="voting-buttons">
        <button class="vote-btn vote-ai" data-vote="ai" title="Mark as AI Content (A)">
          <span class="vote-icon">🤖</span> AI Content
        </button>
        <button class="vote-btn vote-human" data-vote="human" title="Mark as Genuine (H)">
          <span class="vote-icon">✓</span> Genuine
        </button>
      </div>
      <div class="voting-result" style="display: none;">
        <span class="result-message"></span>
        <div class="consensus-info"></div>
      </div>
    `;

        // Add event listeners
        const aiBtn = votingSection.querySelector('.vote-ai');
        const humanBtn = votingSection.querySelector('.vote-human');
        const resultDiv = votingSection.querySelector('.voting-result');
        const resultMessage = votingSection.querySelector('.result-message');
        const consensusInfo = votingSection.querySelector('.consensus-info');

        async function handleVote(isAI) {
            // Disable buttons during vote
            aiBtn.disabled = true;
            humanBtn.disabled = true;
            aiBtn.classList.add('loading');
            humanBtn.classList.add('loading');

            const result = await submitVote(channelInfo.channelId, isAI);

            aiBtn.disabled = false;
            humanBtn.disabled = false;
            aiBtn.classList.remove('loading');
            humanBtn.classList.remove('loading');

            resultDiv.style.display = 'block';

            if (result.ok) {
                resultMessage.textContent = isAI ? '🤖 Marked as AI' : '✓ Marked as Genuine';
                resultMessage.className = isAI ? 'result-message voted-ai' : 'result-message voted-human';

                // Show consensus (per design decision: show after voting)
                if (result.consensus) {
                    const total = result.consensus.total;
                    const aiPct = total > 0 ? Math.round((result.consensus.vote_count_ai / total) * 100) : 0;
                    consensusInfo.innerHTML = `
            <span class="consensus-bar">
              <span class="ai-bar" style="width: ${aiPct}%"></span>
            </span>
            <span class="consensus-text">
              ${result.consensus.vote_count_ai} AI / ${result.consensus.vote_count_human} Genuine
              ${result.consensus.status !== 'pending' ? `(${result.consensus.status})` : `(${result.consensus.n_min - total} more votes needed)`}
            </span>
          `;
                }
            } else {
                resultMessage.textContent = result.error === 'rate_limited'
                    ? '⏳ Rate limited - try again later'
                    : `❌ ${result.error || 'Vote failed'}`;
                resultMessage.className = 'result-message error';
            }
        }

        aiBtn.addEventListener('click', () => handleVote(true));
        humanBtn.addEventListener('click', () => handleVote(false));

        container.appendChild(votingSection);
        return votingSection;
    }

    /**
     * Initialize voting UI in popup
     */
    async function initVotingUI() {
        const container = document.querySelector('.popup-container');
        if (!container) return;

        // Check if we're on a YouTube page with a channel
        const channelInfo = await getCurrentChannel();

        if (channelInfo && channelInfo.channelId) {
            // Insert voting section after blocked card
            const blockedCard = container.querySelector('.blocked-card');
            if (blockedCard) {
                const votingUI = createVotingUI(document.createElement('div'), channelInfo);
                if (votingUI) {
                    blockedCard.after(votingUI);
                }
            }
        }
    }

    // Export for use by popup
    window.ClarityVoting = {
        submitVote,
        getCurrentChannel,
        createVotingUI,
        initVotingUI,
    };

    console.log('[Clarity Voting] Module loaded');
})();
