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
    'Access-Control-Allow-Headers': 'content-type, apikey, Authorization',
}

/**
 * Blacklist Sync Endpoint
 * 
 * Returns all channels that have reached consensus status 'blacklisted'.
 * Used by the Chrome extension to sync the crowdsourced blacklist.
 * 
 * Query params:
 *   - updated_since: ISO timestamp to get only channels updated after that time
 *   - limit: max number of results (default 1000)
 */

Deno.serve(async (req) => {
    // Handle CORS preflight requests
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    if (req.method !== 'GET') {
        return new Response(
            JSON.stringify({ ok: false, error: 'Method not allowed' }),
            { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
    }

    try {
        const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('CLARITY_SUPABASE_URL')
        const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('CLARITY_SUPABASE_SERVICE_ROLE_KEY')

        if (!supabaseUrl || !supabaseServiceRoleKey) {
            return new Response(
                JSON.stringify({ ok: false, error: 'Missing Supabase configuration' }),
                { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }

        // Parse query parameters
        const url = new URL(req.url)
        const updatedSince = url.searchParams.get('updated_since')
        const limit = Math.min(parseInt(url.searchParams.get('limit') || '1000'), 5000)

        const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

        // Query blacklisted channels
        let query = supabase
            .from('channel_consensus')
            .select('youtube_channel_id, vote_count_ai, vote_count_human, status, consensus_at, updated_at')
            .eq('status', 'blacklisted')
            .order('updated_at', { ascending: false })
            .limit(limit)

        if (updatedSince) {
            query = query.gte('updated_at', updatedSince)
        }

        const { data: blacklisted, error } = await query

        if (error) {
            console.error('[blacklist-sync] Query error:', error)
            return new Response(
                JSON.stringify({ ok: false, error: `Query failed: ${error.message}` }),
                { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }

        // Format response
        const channels = (blacklisted || []).map(ch => ({
            channel_id: ch.youtube_channel_id,
            votes_ai: ch.vote_count_ai,
            votes_human: ch.vote_count_human,
            consensus_at: ch.consensus_at,
        }))

        console.log(`[blacklist-sync] Returning ${channels.length} blacklisted channels`)

        return new Response(
            JSON.stringify({
                ok: true,
                count: channels.length,
                channels,
                synced_at: new Date().toISOString(),
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
    } catch (error) {
        console.error('[blacklist-sync] Unexpected error:', error)
        return new Response(
            JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown'}` }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
    }
})
