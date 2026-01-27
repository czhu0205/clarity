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
    'Access-Control-Allow-Headers': 'content-type, apikey, Authorization',
}

interface RequestBody {
    public_id: string  // Client-generated UUID stored in browser localStorage
}

interface UserRecord {
    id: string
    public_id: string
    agreement_count: number
    total_votes: number
    created_at: string
    last_vote_at: string | null
    status: string
    is_trusted: boolean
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
        if (!body.public_id || typeof body.public_id !== 'string') {
            return new Response(
                JSON.stringify({ ok: false, error: 'public_id is required and must be a string' }),
                {
                    status: 400,
                    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
                }
            )
        }

        // Validate public_id format (should be a UUID-like string)
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        if (!uuidRegex.test(body.public_id)) {
            return new Response(
                JSON.stringify({ ok: false, error: 'public_id must be a valid UUID format' }),
                {
                    status: 400,
                    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
                }
            )
        }

        // Initialize Supabase client with service role key (admin access)
        const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

        // Try to find existing user
        const { data: existingUser, error: fetchError } = await supabase
            .from('users')
            .select('id, public_id, agreement_count, total_votes, created_at, last_vote_at, status, is_trusted')
            .eq('public_id', body.public_id)
            .maybeSingle()

        if (fetchError) {
            console.error('[user-register] User fetch error:', fetchError)
            return new Response(
                JSON.stringify({ ok: false, error: `Failed to fetch user: ${fetchError.message}` }),
                {
                    status: 500,
                    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
                }
            )
        }

        let user: UserRecord

        if (existingUser) {
            // User exists, return their record
            user = existingUser as UserRecord
            console.log('[user-register] Existing user found:', user.id)
        } else {
            // Create new user
            const { data: newUser, error: insertError } = await supabase
                .from('users')
                .insert({
                    public_id: body.public_id,
                    agreement_count: 0,
                    total_votes: 0,
                    status: 'active',
                    is_trusted: false,
                })
                .select('id, public_id, agreement_count, total_votes, created_at, last_vote_at, status, is_trusted')
                .single()

            if (insertError || !newUser) {
                console.error('[user-register] User insert error:', insertError)
                return new Response(
                    JSON.stringify({ ok: false, error: `Failed to create user: ${insertError?.message || 'Unknown error'}` }),
                    {
                        status: 500,
                        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
                    }
                )
            }

            user = newUser as UserRecord
            console.log('[user-register] New user created:', user.id)
        }

        // Calculate accuracy (agreement_count / total_votes, default 0.5 if no votes)
        const accuracy = user.total_votes > 0
            ? user.agreement_count / user.total_votes
            : 0.5

        // Return user info
        return new Response(
            JSON.stringify({
                ok: true,
                user: {
                    id: user.id,
                    public_id: user.public_id,
                    agreement_count: user.agreement_count,
                    total_votes: user.total_votes,
                    accuracy: accuracy,
                    status: user.status,
                    is_trusted: user.is_trusted,
                    created_at: user.created_at,
                    last_vote_at: user.last_vote_at,
                },
                is_new: !existingUser,
            }),
            {
                status: 200,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
        )
    } catch (error) {
        console.error('[user-register] Unexpected error:', error)
        return new Response(
            JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown error'}` }),
            {
                status: 500,
                headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            }
        )
    }
})
