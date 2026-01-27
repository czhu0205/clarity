let enabled = false; // Start in OFF state (pale foggy)

document.addEventListener('DOMContentLoaded', () => {

  function detectColorScheme() {
    chrome.storage.local.get("storageData", (result) => {
      let uiTheme = "light";
      let storageTheme = result.storageData?.uiTheme;

      if (storageTheme) {
        uiTheme = storageTheme;
      } else if (!window.matchMedia) {
        uiTheme = "light";
      } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
        uiTheme = "dark";
      }

      document.documentElement.setAttribute("data-theme", uiTheme);
    });
  }

  detectColorScheme();

  const checkbox = document.getElementById("toggle-extension");
  const circlePlaceholder = document.getElementById("circle-placeholder");
  const blockedCount = document.getElementById("blocked-count");
  const blockedChannelsCount = document.getElementById("blocked-channels-count");

  // Update UI based on enabled state (without animation)
  function updateUI(isEnabled, animate = false) {
    enabled = isEnabled;
    checkbox.checked = isEnabled;

    // Remove all transition classes first
    circlePlaceholder.classList.remove("active", "turning-on", "turning-off");

    if (isEnabled) {
      // ON State = Bright blue, clear, filled shield
      if (animate) {
        // Start ON transition
        // Sequence: Fog fade (200ms) → Ripple (200ms) → Liquid fill (250ms starting at 200ms)
        circlePlaceholder.classList.add("turning-on");
        setTimeout(() => {
          circlePlaceholder.classList.remove("turning-on");
          circlePlaceholder.classList.add("active");
        }, 450); // Total: 200ms fog + 250ms liquid fill = 450ms
      } else {
        circlePlaceholder.classList.add("active");
      }
    } else {
      // OFF State = Pale foggy, dim shield
      if (animate) {
        // Start OFF transition
        circlePlaceholder.classList.add("turning-off");
        setTimeout(() => {
          circlePlaceholder.classList.remove("turning-off");
        }, 500); // Wait for all animations (300ms liquid + 300ms fog)
      } else {
      }
    }
  }

  // Load blocked count
  function loadBlockedCount() {
    chrome.storage.local.get("blockedCount", (result) => {
      const count = result.blockedCount || 0;
      blockedCount.textContent = count.toLocaleString();
    });
  }

  // Load blocked channels count
  function loadBlockedChannelsCount() {
    if (!blockedChannelsCount) return; // Element may be commented out in HTML
    chrome.storage.local.get("blockedChannels", (result) => {
      const channels = result.blockedChannels || {};
      const count = Object.keys(channels).length;
      blockedChannelsCount.textContent = count.toLocaleString();
    });
  }

  // Listen for storage changes
  chrome.storage.onChanged.addListener((changes) => {
    if (Object.hasOwn(changes, 'enabled')) {
      // Don't animate on external changes (only on user clicks)
      updateUI(!!changes.enabled.newValue, false);
    }
    if (Object.hasOwn(changes, 'blockedCount')) {
      console.log('[Popup] blockedCount changed', changes.blockedCount);
      blockedCount.textContent = (changes.blockedCount.newValue || 0).toLocaleString();
    }
    if (Object.hasOwn(changes, 'blockedChannels') && blockedChannelsCount) {
      const channels = changes.blockedChannels.newValue || {};
      const count = Object.keys(channels).length;
      console.log('[Popup] blockedChannels changed', { channelCount: count });
      blockedChannelsCount.textContent = count.toLocaleString();
    }
  });

  // Restore the switch state from storage
  chrome.storage.local.get("enabled", (result) => {
    if (result.enabled === undefined) {
      result.enabled = false; // Default to OFF state (pale foggy)
    }
    updateUI(!!result.enabled, false);
  });

  // Load initial blocked counts
  loadBlockedCount();
  loadBlockedChannelsCount();

  // Toggle function
  function toggleExtension() {
    const newState = !enabled;
    console.log({ enabled: newState });

    // Update UI with animation
    updateUI(newState, true);

    // Save to storage
    chrome.storage.local.set({ enabled: newState });

    // Reload page to apply the new state via content script message
    chrome.runtime.sendMessage({ type: 'RELOAD_PAGE' });
  }

  // Listen for changes to the checkbox (if changed programmatically)
  checkbox.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement) {
      const isChecked = !!event.target.checked;
      if (isChecked !== enabled) {
        toggleExtension();
      }
    }
  });

  // Make circle placeholder clickable
  circlePlaceholder.addEventListener("click", () => {
    toggleExtension();
  });

  // Review link - opens Chrome Web Store
  const reviewLink = document.getElementById("review-link");
  if (reviewLink) {
    reviewLink.addEventListener("click", (e) => {
      e.preventDefault();
      // Get extension ID and open Chrome Web Store review page
      window.open(`https://chrome.google.com/webstore/detail/${chrome.runtime.id}/reviews`, '_blank');
    });
  }

  // Ko-fi link - already has href, but we can add target handling if needed
  const kofiLink = document.getElementById("kofi-link");
  if (kofiLink) {
    kofiLink.addEventListener("click", (e) => {
      // Allow default behavior (opens in new tab via target="_blank")
    });
  }

  // Labeler button - opens the manual labeler page
  const labelerButton = document.getElementById("labeler-button");
  if (labelerButton) {
    labelerButton.addEventListener("click", () => {
      const labelerUrl = chrome.runtime.getURL("src/pages/labeler/labeler.html");
      window.open(labelerUrl, '_blank');
    });
  }

  // Initialize voting UI if available
  if (typeof ClarityVoting !== 'undefined' && ClarityVoting.initVotingUI) {
    ClarityVoting.initVotingUI().catch(err => {
      console.log('[Popup] Voting UI init error (may be expected if not on YouTube):', err.message);
    });
  }
});