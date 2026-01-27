/**
 * Clarity User Identity Module
 * 
 * Generates and manages a persistent pseudonymous user ID for crowdsourced voting.
 * The ID is stored in chrome.storage.local and persists across sessions.
 * 
 * Usage:
 *   import { getUserId, registerUser, getUserStats } from './user_identity.js';
 *   const userId = await getUserId();
 */

(function () {
    'use strict';

    const STORAGE_KEY = 'clarity_user_public_id';
    const USER_DATA_KEY = 'clarity_user_data';

    /**
     * Generate a UUID v4
     * @returns {string} A new UUID
     */
    function generateUUID() {
        // Use crypto.randomUUID if available (modern browsers)
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID();
        }
        // Fallback for older environments
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    /**
     * Get or create the user's public ID
     * @returns {Promise<string>} The user's public ID
     */
    async function getUserId() {
        return new Promise((resolve) => {
            chrome.storage.local.get([STORAGE_KEY], (result) => {
                if (result[STORAGE_KEY]) {
                    console.log('[Clarity Identity] Existing user ID found');
                    resolve(result[STORAGE_KEY]);
                } else {
                    const newId = generateUUID();
                    console.log('[Clarity Identity] Generated new user ID:', newId);
                    chrome.storage.local.set({ [STORAGE_KEY]: newId }, () => {
                        resolve(newId);
                    });
                }
            });
        });
    }

    /**
     * Get cached user data (stats, status, etc.)
     * @returns {Promise<object|null>} Cached user data or null
     */
    async function getCachedUserData() {
        return new Promise((resolve) => {
            chrome.storage.local.get([USER_DATA_KEY], (result) => {
                resolve(result[USER_DATA_KEY] || null);
            });
        });
    }

    /**
     * Cache user data locally
     * @param {object} userData User data to cache
     */
    async function cacheUserData(userData) {
        return new Promise((resolve) => {
            chrome.storage.local.set({ [USER_DATA_KEY]: userData }, resolve);
        });
    }

    /**
     * Get config from extension storage
     * @returns {Promise<object>} Extension config
     */
    async function getConfig() {
        return new Promise((resolve) => {
            chrome.storage.local.get(['supabaseUrl', 'supabaseAnonKey'], (result) => {
                resolve({
                    supabaseUrl: result.supabaseUrl || (typeof CLARITY_CONFIG !== 'undefined' ? CLARITY_CONFIG.SUPABASE_URL : null),
                    supabaseAnonKey: result.supabaseAnonKey || (typeof CLARITY_CONFIG !== 'undefined' ? CLARITY_CONFIG.SUPABASE_ANON_KEY : null),
                });
            });
        });
    }

    /**
     * Register user with backend and get/update stats
     * @param {boolean} forceRefresh If true, always fetch from server
     * @returns {Promise<object>} User data from server
     */
    async function registerUser(forceRefresh = false) {
        // Check cache first (unless forcing refresh)
        if (!forceRefresh) {
            const cached = await getCachedUserData();
            if (cached && cached.fetchedAt) {
                const cacheAge = Date.now() - cached.fetchedAt;
                // Cache for 5 minutes
                if (cacheAge < 5 * 60 * 1000) {
                    console.log('[Clarity Identity] Using cached user data');
                    return cached;
                }
            }
        }

        const publicId = await getUserId();
        const config = await getConfig();

        if (!config.supabaseUrl) {
            console.warn('[Clarity Identity] Supabase URL not configured');
            return null;
        }

        const url = `${config.supabaseUrl}/functions/v1/user-register`;

        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(config.supabaseAnonKey && { 'apikey': config.supabaseAnonKey }),
                },
                body: JSON.stringify({ public_id: publicId }),
            });

            if (!response.ok) {
                const errorText = await response.text();
                console.error('[Clarity Identity] Registration failed:', response.status, errorText);
                return null;
            }

            const data = await response.json();
            if (data.ok && data.user) {
                const userData = {
                    ...data.user,
                    fetchedAt: Date.now(),
                    isNew: data.is_new,
                };
                await cacheUserData(userData);
                console.log('[Clarity Identity] User registered/refreshed:', userData.id);
                return userData;
            } else {
                console.error('[Clarity Identity] Invalid response:', data);
                return null;
            }
        } catch (error) {
            console.error('[Clarity Identity] Registration error:', error);
            return null;
        }
    }

    /**
     * Get user stats (cached, refreshes if stale)
     * @returns {Promise<object|null>} User stats or null
     */
    async function getUserStats() {
        const userData = await registerUser(false);
        if (!userData) return null;

        return {
            totalVotes: userData.total_votes || 0,
            agreementCount: userData.agreement_count || 0,
            accuracy: userData.accuracy || 0.5,
            status: userData.status || 'active',
            isTrusted: userData.is_trusted || false,
        };
    }

    /**
     * Check if user can vote (not rate limited or shadowbanned)
     * @returns {Promise<boolean>} True if user can vote
     */
    async function canVote() {
        const userData = await registerUser(false);
        if (!userData) return true; // Allow voting if we can't check (offline)
        return userData.status === 'active';
    }

    /**
     * Clear user identity (for testing/reset)
     */
    async function clearIdentity() {
        return new Promise((resolve) => {
            chrome.storage.local.remove([STORAGE_KEY, USER_DATA_KEY], resolve);
        });
    }

    // Export functions
    if (typeof window !== 'undefined') {
        window.ClarityIdentity = {
            getUserId,
            registerUser,
            getUserStats,
            canVote,
            clearIdentity,
            getCachedUserData,
        };
    }

    // For module exports (if using ES modules)
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            getUserId,
            registerUser,
            getUserStats,
            canVote,
            clearIdentity,
            getCachedUserData,
        };
    }

    console.log('[Clarity Identity] Module loaded');
})();
