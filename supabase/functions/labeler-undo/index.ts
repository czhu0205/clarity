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
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, X-Manual-Labeler-Token, apikey, Authorization',
}

interface RequestBody {
  youtube_channel_id: string
  prediction_id?: string // Optional: if provided, only delete this specific prediction
}

Deno.serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  // Only allow POST requests
  if (req.method !== 'POST') {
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

    // Parse request body
    let body: RequestBody
    try {
      body = await req.json()
    } catch (e) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Invalid JSON in request body' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Validate required fields
    if (!body.youtube_channel_id || typeof body.youtube_channel_id !== 'string') {
      return new Response(
        JSON.stringify({ ok: false, error: 'youtube_channel_id is required and must be a string' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Initialize Supabase client with service role key (admin access)
    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

    console.log('[Clarity Labeler] Undoing label for channel:', body.youtube_channel_id)

    // Step 1: Find the channel by youtube_channel_id to get the channel.id
    const { data: channel, error: channelError } = await supabase
      .from('channels')
      .select('id')
      .eq('youtube_channel_id', body.youtube_channel_id)
      .maybeSingle()

    if (channelError) {
      console.error('[Clarity Labeler] Error fetching channel:', channelError)
      return new Response(
        JSON.stringify({ ok: false, error: `Failed to fetch channel: ${channelError.message}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Step 2: Delete the specific prediction (if prediction_id provided) or all predictions for this channel
    if (channel?.id) {
      if (body.prediction_id) {
        // Delete the specific prediction that was just created
        const { error: predictionDeleteError } = await supabase
          .from('channel_predictions')
          .delete()
          .eq('id', body.prediction_id)
          .eq('channel_id', channel.id) // Safety check: ensure it belongs to this channel

        if (predictionDeleteError) {
          console.error('[Clarity Labeler] Error deleting prediction:', predictionDeleteError)
          return new Response(
            JSON.stringify({ ok: false, error: `Failed to delete prediction: ${predictionDeleteError.message}` }),
            {
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
          )
        }

        console.log('[Clarity Labeler] Deleted prediction:', body.prediction_id)

        // Step 3: Delete all remaining predictions for this channel (if any)
        // This ensures we can delete the channel without foreign key constraint issues
        const { error: remainingPredictionsDeleteError } = await supabase
          .from('channel_predictions')
          .delete()
          .eq('channel_id', channel.id)

        if (remainingPredictionsDeleteError) {
          console.error('[Clarity Labeler] Error deleting remaining predictions:', remainingPredictionsDeleteError)
          // Continue anyway - try to delete the channel
        } else {
          console.log('[Clarity Labeler] Deleted all remaining predictions for channel:', channel.id)
        }

        // Step 4: Always delete the channel when undoing a label
        // This ensures complete removal of the label
        const { error: channelDeleteError } = await supabase
          .from('channels')
          .delete()
          .eq('id', channel.id)

        if (channelDeleteError) {
          console.error('[Clarity Labeler] Error deleting channel:', channelDeleteError)
          return new Response(
            JSON.stringify({ ok: false, error: `Failed to delete channel: ${channelDeleteError.message}` }),
            {
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
          )
        }

        console.log('[Clarity Labeler] Deleted channel:', channel.id)
      } else {
        // Fallback: if no prediction_id provided, delete all predictions and the channel
        // (This shouldn't happen in normal flow, but keeping for safety)
        const { error: predictionsDeleteError } = await supabase
          .from('channel_predictions')
          .delete()
          .eq('channel_id', channel.id)

        if (predictionsDeleteError) {
          console.error('[Clarity Labeler] Error deleting predictions:', predictionsDeleteError)
          return new Response(
            JSON.stringify({ ok: false, error: `Failed to delete predictions: ${predictionsDeleteError.message}` }),
            {
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
          )
        }

        console.log('[Clarity Labeler] Deleted all predictions for channel:', channel.id)

        const { error: channelDeleteError } = await supabase
          .from('channels')
          .delete()
          .eq('id', channel.id)

        if (channelDeleteError) {
          console.error('[Clarity Labeler] Error deleting channel:', channelDeleteError)
          return new Response(
            JSON.stringify({ ok: false, error: `Failed to delete channel: ${channelDeleteError.message}` }),
            {
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
          )
        }

        console.log('[Clarity Labeler] Deleted channel:', channel.id)
      }
    } else {
      console.log('[Clarity Labeler] Channel not found in channels table, skipping deletion')
    }

    // Step 4: Update label_queue_channels to set status back to 'queued' and unlock
    const { error: queueUpdateError } = await supabase
      .from('label_queue_channels')
      .update({
        status: 'queued',
        labeled_at: null,
        skipped_reason: null,
        locked_by: null, // Unlock the item
        locked_at: null, // Clear lock timestamp
      })
      .eq('youtube_channel_id', body.youtube_channel_id)

    if (queueUpdateError) {
      console.error('[Clarity Labeler] Error updating queue:', queueUpdateError)
      return new Response(
        JSON.stringify({ ok: false, error: `Failed to update queue: ${queueUpdateError.message}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    console.log('[Clarity Labeler] Successfully re-queued channel:', body.youtube_channel_id)

    // Step 5: Fetch the queue item to return it
    const { data: queueItem, error: queueFetchError } = await supabase
      .from('label_queue_channels')
      .select('*')
      .eq('youtube_channel_id', body.youtube_channel_id)
      .maybeSingle()

    if (queueFetchError) {
      console.error('[Clarity Labeler] Error fetching queue item:', queueFetchError)
      // Still return success since we updated the queue
    }

    // Return success response with the queue item
    return new Response(
      JSON.stringify({
        ok: true,
        item: queueItem || null,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('[Clarity Labeler] Unexpected error in labeler-undo:', error)
    return new Response(
      JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown error'}` }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }
})

