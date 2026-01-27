// Clarity Extension Configuration
// Copy this file to config.js and update with your values
// config.js is gitignored so each developer can have their own config

// Global config object - loaded before background.js
var CLARITY_CONFIG = {
  // Your Railway API URL - update this with your deployment URL
  DEFAULT_API_URL: 'https://your-api-url.up.railway.app',
  
  // Optional: Default threshold for blocking (0.0 to 1.0)
  DEFAULT_THRESHOLD: 0.5,

  // Supabase Edge Function URLs
  // Replace 'your-project-id' with your Supabase project ID
  // You can find this in your Supabase dashboard: Settings → API → Project URL
  SUPABASE_FUNCTION_URL: 'https://your-project-id.supabase.co/functions/v1/manual-label',
  SUPABASE_ENQUEUE_URL: 'https://your-project-id.supabase.co/functions/v1/enqueue-label-candidate',
  SUPABASE_LABELER_NEXT_URL: 'https://your-project-id.supabase.co/functions/v1/labeler-next',
  SUPABASE_LABELER_MARK_URL: 'https://your-project-id.supabase.co/functions/v1/labeler-mark',
  SUPABASE_LABELER_STATS_URL: 'https://your-project-id.supabase.co/functions/v1/labeler-stats',

  // Manual labeler authentication token
  // Generate a secure random token (e.g., `openssl rand -hex 32`)
  // This token should match MANUAL_LABELER_TOKEN in your Supabase Edge Function secrets
  MANUAL_LABELER_TOKEN: 'your-secret-token-here',

  // Supabase anon key (for JWT bypass at gateway level)
  // Find this in your Supabase dashboard: Settings → API → Project API keys → anon public
  SUPABASE_ANON_KEY: 'your-anon-key-here',
};
