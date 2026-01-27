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
  status: 'labeled' | 'skipped'
  skipped_reason?: string | null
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

    if (!body.status || (body.status !== 'labeled' && body.status !== 'skipped')) {
      return new Response(
        JSON.stringify({ ok: false, error: 'status is required and must be either "labeled" or "skipped"' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // If status is 'skipped', skipped_reason is required
    if (body.status === 'skipped' && (!body.skipped_reason || body.skipped_reason.trim() === '')) {
      return new Response(
        JSON.stringify({ ok: false, error: 'skipped_reason is required when status is "skipped"' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Initialize Supabase client with service role key (admin access)
    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

    console.log('[Clarity Labeler] Marking queue item:', body.youtube_channel_id, 'status:', body.status, body.status === 'skipped' ? `reason: ${body.skipped_reason}` : '')

    // Build update payload
    const updatePayload: {
      status: 'labeled' | 'skipped'
      labeled_at: string
      skipped_reason?: string | null
      locked_by?: null
      locked_at?: null
    } = {
      status: body.status,
      labeled_at: new Date().toISOString(),
      locked_by: null, // Unlock the item
      locked_at: null, // Clear lock timestamp
    }

    // Include skipped_reason if status is 'skipped'
    if (body.status === 'skipped') {
      updatePayload.skipped_reason = body.skipped_reason || null
    } else {
      // If labeled, clear skipped_reason if it exists
      updatePayload.skipped_reason = null
    }

    // Update the queue entry (unlock it)
    const { error: updateError } = await supabase
      .from('label_queue_channels')
      .update(updatePayload)
      .eq('youtube_channel_id', body.youtube_channel_id)

    if (updateError) {
      console.error('[Clarity Labeler] Error updating label_queue_channels:', updateError)
      return new Response(
        JSON.stringify({ ok: false, error: `Failed to update: ${updateError.message}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    console.log('[Clarity Labeler] Successfully marked queue item:', body.youtube_channel_id, 'as', body.status)
    
    // Note: We do NOT delete rows after labeling/skipping - they're kept for history/audit
    // Old labeled/skipped items are cleaned up by enqueue-label-candidate (deletes items older than 7 days)
    // This keeps the queue size manageable while preserving recent history
    
    // Return success response
    return new Response(
      JSON.stringify({ ok: true }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('[Clarity Labeler] Unexpected error in labeler-mark:', error)
    return new Response(
      JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown error'}` }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }
})

