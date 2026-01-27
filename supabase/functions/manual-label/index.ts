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
  handle?: string | null
  tags?: string[]
  channel_metadata?: object | null
  feature_vector?: object | null
  is_ai: boolean
  // Video preview fields are allowed but will be filtered out from channel_metadata
}

// Helper: Merge two objects (shallow merge, incoming wins on conflicts)
function mergeObjects(existing: any, incoming: any): any {
  if (!existing || typeof existing !== 'object') {
    return incoming || {}
  }
  if (!incoming || typeof incoming !== 'object') {
    return existing
  }
  return { ...existing, ...incoming }
}

// Helper: Merge and dedupe tags arrays
function mergeTags(existingTags: string[] | null | undefined, incomingTags: string[] | null | undefined): string[] {
  const existing = existingTags || []
  const incoming = incomingTags || []
  const combined = [...existing, ...incoming]
  // Dedupe: keep first occurrence
  return Array.from(new Set(combined))
}

// Helper: Remove video preview fields from channel_metadata (these should not be stored)
function cleanChannelMetadata(metadata: any): any {
  if (!metadata || typeof metadata !== 'object') {
    return metadata
  }
  // Create a copy and remove video-specific fields
  const cleaned = { ...metadata }
  delete cleaned.videoId
  delete cleaned.videoUrl
  delete cleaned.thumbnail
  delete cleaned.title
  delete cleaned.description
  delete cleaned.source // Also remove 'source' if present (that belongs in context)
  return cleaned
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
    // Validate MANUAL_LABELER_TOKEN environment variable (fail closed if not set)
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

    // Validate authentication token header (headers.get is case-insensitive)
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

    // Validate environment variables (support both SUPABASE_* and alternative names for local dev)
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

    if (typeof body.is_ai !== 'boolean') {
      return new Response(
        JSON.stringify({ ok: false, error: 'is_ai is required and must be a boolean' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Initialize Supabase client with service role key (admin access)
    const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

    // Step A: Upsert channel with merge logic
    // First, check if channel exists
    const { data: existingChannel, error: fetchError } = await supabase
      .from('channels')
      .select('id, handle, tags, channel_metadata, feature_vector')
      .eq('youtube_channel_id', body.youtube_channel_id)
      .maybeSingle()

    if (fetchError) {
      console.error('Channel fetch error:', fetchError)
      return new Response(
        JSON.stringify({ ok: false, error: `Failed to fetch channel: ${fetchError.message}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    let channelId: string
    let channelPayload: any

    if (!existingChannel) {
      // Channel doesn't exist: INSERT new row
      const cleanedMetadata = cleanChannelMetadata(body.channel_metadata)
      
      channelPayload = {
        youtube_channel_id: body.youtube_channel_id,
        handle: body.handle ?? null,
        tags: body.tags ?? [],
        channel_metadata: cleanedMetadata || null,
        feature_vector: body.feature_vector || null,
      }

      const { data: newChannel, error: insertError } = await supabase
        .from('channels')
        .insert(channelPayload)
        .select('id')
        .single()

      if (insertError || !newChannel?.id) {
        console.error('Channel insert error:', insertError)
        return new Response(
          JSON.stringify({ ok: false, error: `Failed to insert channel: ${insertError?.message || 'Unknown error'}` }),
          {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        )
      }

      channelId = newChannel.id
    } else {
      // Channel exists: UPDATE with merge logic
      channelId = existingChannel.id

      // Merge handle: update if incoming is non-null and existing is null/empty
      const mergedHandle = (existingChannel.handle && existingChannel.handle.trim() !== '')
        ? existingChannel.handle
        : (body.handle || existingChannel.handle || null)

      // Merge tags: combine and dedupe
      const mergedTags = mergeTags(existingChannel.tags, body.tags)

      // Merge channel_metadata: shallow merge (incoming wins on conflicts)
      const cleanedIncomingMetadata = cleanChannelMetadata(body.channel_metadata)
      const mergedMetadata = mergeObjects(existingChannel.channel_metadata, cleanedIncomingMetadata)

      // Merge feature_vector: shallow merge (incoming wins)
      const mergedFeatureVector = mergeObjects(existingChannel.feature_vector, body.feature_vector)

      channelPayload = {
        handle: mergedHandle,
        tags: mergedTags,
        channel_metadata: mergedMetadata,
        feature_vector: mergedFeatureVector,
      }

      const { error: updateError } = await supabase
        .from('channels')
        .update(channelPayload)
        .eq('id', channelId)

      if (updateError) {
        console.error('Channel update error:', updateError)
        return new Response(
          JSON.stringify({ ok: false, error: `Failed to update channel: ${updateError.message}` }),
          {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        )
      }
    }

    // Step B: Insert prediction (always append, never overwrite)
    const confidence = body.is_ai ? 1 : 0
    const context = {
      source: 'manual_labeler',
      genuine_label: body.is_ai,
    }

    const { data: prediction, error: predictionError } = await supabase
      .from('channel_predictions')
      .insert({
        channel_id: channelId,
        is_ai: body.is_ai,
        confidence: confidence,
        model_version: 'manual_v1',
        context: context,
      })
      .select('id')
      .single()

    if (predictionError || !prediction?.id) {
      console.error('Prediction insert error:', predictionError)
      return new Response(
        JSON.stringify({ ok: false, error: `Failed to insert prediction: ${predictionError?.message || 'Unknown error'}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      )
    }

    // Step C: Return success response
    return new Response(
      JSON.stringify({
        ok: true,
        channel_id: channelId,
        prediction_id: prediction.id,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('Unexpected error:', error)
    return new Response(
      JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown error'}` }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }
})
