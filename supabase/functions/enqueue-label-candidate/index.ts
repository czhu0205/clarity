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
  sample_video_id: string
  sample_video_url: string
  sample_title?: string | null
  sample_description?: string | null
  sample_thumbnail?: string | null
  channel_title?: string | null
  handle?: string | null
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

    if (!body.sample_video_id || typeof body.sample_video_id !== 'string') {
      return new Response(
        JSON.stringify({ ok: false, error: 'sample_video_id is required and must be a string' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    if (!body.sample_video_url || typeof body.sample_video_url !== 'string') {
      return new Response(
        JSON.stringify({ ok: false, error: 'sample_video_url is required and must be a string' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Initialize Supabase client with service role key (admin access)
    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

    console.log('[Clarity Enqueue] Enqueue request for channel:', body.youtube_channel_id)

    // Cleanup: Delete old labeled items (older than 7 days) to keep queue size manageable
    // This helps stay within Supabase free tier limits
    const sevenDaysAgo = new Date()
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)
    
    const { error: cleanupError } = await supabase
      .from('label_queue_channels')
      .delete()
      .eq('status', 'labeled')
      .lt('labeled_at', sevenDaysAgo.toISOString())
    
    if (cleanupError) {
      console.warn('[Clarity Enqueue] Warning: Failed to cleanup old items:', cleanupError)
      // Don't fail the request, just log the warning
    } else {
      console.log('[Clarity Enqueue] Cleaned up old labeled items')
    }

    // Check if channel already exists in channels table (already labeled)
    // This uses an index on youtube_channel_id for efficient lookup even with 100k+ rows
    const { data: existingChannel, error: channelCheckError } = await supabase
      .from('channels')
      .select('id')
      .eq('youtube_channel_id', body.youtube_channel_id)
      .maybeSingle()
    
    if (channelCheckError) {
      console.warn('[Clarity Enqueue] Warning: Failed to check if channel exists:', channelCheckError)
      // Don't fail the request, but log the warning (might indicate database issue)
    } else if (existingChannel) {
      console.log('[Clarity Enqueue] Channel already exists in channels table, skipping enqueue:', body.youtube_channel_id)
      return new Response(
        JSON.stringify({ ok: true, action: 'ignored', reason: 'channel_already_exists' }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Check queue size limit (max 1000 queued items for free tier)
    const MAX_QUEUE_SIZE = 1000
    const { count: queuedCount, error: countError } = await supabase
      .from('label_queue_channels')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'queued')
    
    if (countError) {
      console.warn('[Clarity Enqueue] Warning: Failed to count queue size:', countError)
    } else if (queuedCount !== null && queuedCount >= MAX_QUEUE_SIZE) {
      console.log(`[Clarity Enqueue] Queue is full (${queuedCount} items), skipping enqueue`)
      return new Response(
        JSON.stringify({ ok: false, error: 'queue_full', message: `Queue is full (${queuedCount} items). Please label some items first.` }),
        {
          status: 200, // Return 200 so client can handle gracefully
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Check if row already exists in queue
    const { data: existingRow, error: fetchError } = await supabase
      .from('label_queue_channels')
      .select('id, status')
      .eq('youtube_channel_id', body.youtube_channel_id)
      .maybeSingle()

    if (fetchError) {
      console.error('[Clarity Labeler] Error fetching existing queue entry:', fetchError)
      return new Response(
        JSON.stringify({ ok: false, error: `Database query failed: ${fetchError.message}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    let action: 'inserted' | 'refreshed' | 'ignored'

    if (!existingRow) {
      // Insert new row with status='queued'
      const insertPayload = {
        youtube_channel_id: body.youtube_channel_id,
        sample_video_id: body.sample_video_id,
        sample_video_url: body.sample_video_url,
        sample_title: body.sample_title || null,
        sample_description: body.sample_description || null,
        sample_thumbnail: body.sample_thumbnail || null,
        channel_title: body.channel_title || null,
        handle: body.handle || null,
        status: 'queued' as const,
        source: 'extension_browse' as const,
        last_seen_at: new Date().toISOString(),
      }

      const { error: insertError } = await supabase
        .from('label_queue_channels')
        .insert(insertPayload)

      if (insertError) {
        console.error('[Clarity Labeler] Error inserting queue entry:', insertError)
        return new Response(
          JSON.stringify({ ok: false, error: `Failed to insert: ${insertError.message}` }),
          {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        )
      }

      console.log('[Clarity Labeler] Inserted new queue entry for channel:', body.youtube_channel_id)
      action = 'inserted'
    } else {
      // Row exists - update based on status
      if (existingRow.status === 'queued') {
        // Refresh sample fields and update last_seen_at
        const updatePayload = {
          sample_video_id: body.sample_video_id,
          sample_video_url: body.sample_video_url,
          sample_title: body.sample_title || null,
          sample_description: body.sample_description || null,
          sample_thumbnail: body.sample_thumbnail || null,
          channel_title: body.channel_title || null,
          handle: body.handle || null,
          last_seen_at: new Date().toISOString(),
        }

        const { error: updateError } = await supabase
          .from('label_queue_channels')
          .update(updatePayload)
          .eq('youtube_channel_id', body.youtube_channel_id)

        if (updateError) {
          console.error('[Clarity Labeler] Error updating queue entry:', updateError)
          return new Response(
            JSON.stringify({ ok: false, error: `Failed to update: ${updateError.message}` }),
            {
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
          )
        }

        console.log('[Clarity Labeler] Refreshed queue entry for channel:', body.youtube_channel_id)
        action = 'refreshed'
      } else {
        // Status is 'labeled' - only update last_seen_at, do NOT overwrite sample fields
        const { error: updateError } = await supabase
          .from('label_queue_channels')
          .update({ last_seen_at: new Date().toISOString() })
          .eq('youtube_channel_id', body.youtube_channel_id)

        if (updateError) {
          console.error('[Clarity Labeler] Error updating last_seen_at:', updateError)
          return new Response(
            JSON.stringify({ ok: false, error: `Failed to update last_seen_at: ${updateError.message}` }),
            {
              status: 500,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
          )
        }

        console.log('[Clarity Labeler] Ignored enqueue for already-labeled channel:', body.youtube_channel_id, 'status:', existingRow.status)
        action = 'ignored'
      }
    }

    // Return success response
    return new Response(
      JSON.stringify({ ok: true, action }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('[Clarity Labeler] Unexpected error in enqueue-label-candidate:', error)
    return new Response(
      JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown error'}` }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }
})

