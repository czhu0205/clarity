// @ts-ignore - Deno ESM imports are not recognized by TypeScript but work at runtime
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3'

// Deno type declarations for IDE support
declare const Deno: {
  serve: (handler: (req: Request) => Response | Promise<Response>) => void
  env: {
    get: (key: string) => string | undefined
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'X-Manual-Labeler-Token, apikey, Authorization',
}

interface ClaimResult {
  id: string
  youtube_channel_id: string
  sample_video_id: string | null
  sample_video_url: string | null
  sample_title: string | null
  sample_description: string | null
  sample_thumbnail: string | null
  channel_title: string | null
  handle: string | null
}

Deno.serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  // Only allow GET requests
  if (req.method !== 'GET') {
    return new Response(
      JSON.stringify({ ok: false, error: 'Method not allowed' }),
      {
        status: 405,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }

  try {
    // Validate MANUAL_LABELER_TOKEN environment variable
    const expectedToken = Deno.env.get('MANUAL_LABELER_TOKEN')
    if (!expectedToken) {
      return new Response(
        JSON.stringify({ ok: false, error: 'server_misconfigured' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Validate authentication token header
    const providedToken = req.headers.get('X-Manual-Labeler-Token')
    if (!providedToken || providedToken !== expectedToken) {
      return new Response(
        JSON.stringify({ ok: false, error: 'unauthorized' }),
        {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Validate environment variables
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('CLARITY_SUPABASE_URL')
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('CLARITY_SUPABASE_SERVICE_ROLE_KEY')

    if (!supabaseUrl || !supabaseServiceRoleKey) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Missing Supabase configuration' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Get labeler_id from query parameter
    const url = new URL(req.url)
    const labelerId = url.searchParams.get('labeler_id')

    if (!labelerId) {
      return new Response(
        JSON.stringify({ ok: false, error: 'labeler_id query parameter is required' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Validate UUID format
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!uuidRegex.test(labelerId)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'labeler_id must be a valid UUID' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Initialize Supabase client with service role key (admin access)
    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

    console.log('[Clarity Labeler] Claiming next queue item for labeler:', labelerId)

    // Use the RPC function to atomically claim a queue item with row-level locking
    const { data: claimedItems, error: rpcError } = await supabase
      .rpc('claim_label_queue_channel', { labeler_id: labelerId })

    if (rpcError) {
      console.error('[Clarity Labeler] Error calling claim_label_queue_channel:', rpcError)
      return new Response(
        JSON.stringify({ ok: false, error: `Failed to claim queue item: ${rpcError.message}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // RPC function returns an array - if empty, no items available
    if (!claimedItems || claimedItems.length === 0) {
      console.log('[Clarity Labeler] No queued items available (empty_queue)')
      return new Response(
        JSON.stringify({ ok: false, error: 'empty_queue' }),
        {
          status: 200, // Return 200 so client can handle gracefully
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    const claimedItem = claimedItems[0] as ClaimResult

    // Safety check: Verify the channel doesn't already exist in channels table
    // This prevents already-labeled channels from appearing again
    const { data: existingChannel, error: channelCheckError } = await supabase
      .from('channels')
      .select('id')
      .eq('youtube_channel_id', claimedItem.youtube_channel_id)
      .maybeSingle()

    if (channelCheckError) {
      console.warn('[Clarity Labeler] Warning: Failed to check if channel exists:', channelCheckError)
      // Continue anyway - return the claimed item
    } else if (existingChannel) {
      // Channel already exists in channels table (already labeled) - unlock and mark as labeled
      console.log('[Clarity Labeler] Channel already exists in channels table (already labeled), unlocking and marking queue item as labeled:', claimedItem.youtube_channel_id)
      
      // Unlock and mark as labeled
      await supabase
        .from('label_queue_channels')
        .update({
          status: 'labeled',
          labeled_at: new Date().toISOString(),
          skipped_reason: null,
          locked_by: null,
          locked_at: null,
        })
        .eq('id', claimedItem.id)

      // Return empty_queue so client tries again
      return new Response(
        JSON.stringify({ ok: false, error: 'empty_queue' }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Fetch the full queue item data (including all fields)
    const { data: fullQueueItem, error: fetchError } = await supabase
      .from('label_queue_channels')
      .select('*')
      .eq('id', claimedItem.id)
      .single()

    if (fetchError || !fullQueueItem) {
      console.error('[Clarity Labeler] Error fetching full queue item:', fetchError)
      // Return the claimed item data we have
      const queueItem = {
        id: claimedItem.id,
        youtube_channel_id: claimedItem.youtube_channel_id,
        sample_video_id: claimedItem.sample_video_id,
        sample_video_url: claimedItem.sample_video_url,
        sample_title: claimedItem.sample_title,
        sample_description: claimedItem.sample_description,
        sample_thumbnail: claimedItem.sample_thumbnail,
        channel_title: claimedItem.channel_title,
        handle: claimedItem.handle,
        status: 'queued',
        created_at: new Date().toISOString(),
        locked_by: labelerId,
        locked_at: new Date().toISOString(),
      }

      console.log('[Clarity Labeler] Returning claimed queue item:', queueItem.youtube_channel_id)
      return new Response(
        JSON.stringify({ ok: true, item: queueItem }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    console.log('[Clarity Labeler] Returning claimed queue item:', fullQueueItem.youtube_channel_id, 'id:', fullQueueItem.id)
    // Return the item
    return new Response(
      JSON.stringify({ ok: true, item: fullQueueItem }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('[Clarity Labeler] Unexpected error in labeler-next:', error)
    return new Response(
      JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown error'}` }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }
})
