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

// Whitepaper parameters
const N_MIN = 5           // Minimum votes for consensus (Section 5)
const RATE_LIMIT = 50     // Max votes per day per user (Section 5)
const ALPHA_MIN = 0.3     // Minimum accuracy before shadowban (Section 3.2)
const N_CALIBRATION = 20  // Votes required before enforcing α_min (Section 3.2)

interface RequestBody {
    public_id: string           // User's public ID
    youtube_channel_id: string  // Channel being voted on
    vote: boolean               // true = AI content, false = not AI
}

Deno.serve(async (req) => {
    // Handle CORS preflight requests
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    if (req.method !== 'POST') {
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

        // Parse request body
        let body: RequestBody
        try {
            body = await req.json()
        } catch (e) {
            return new Response(
                JSON.stringify({ ok: false, error: 'Invalid JSON in request body' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }

        // Validate required fields
        if (!body.public_id || typeof body.public_id !== 'string') {
            return new Response(
                JSON.stringify({ ok: false, error: 'public_id is required' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }
        if (!body.youtube_channel_id || typeof body.youtube_channel_id !== 'string') {
            return new Response(
                JSON.stringify({ ok: false, error: 'youtube_channel_id is required' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }
        if (typeof body.vote !== 'boolean') {
            return new Response(
                JSON.stringify({ ok: false, error: 'vote must be a boolean' }),
                { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }

        const supabase = createClient(supabaseUrl, supabaseServiceRoleKey)

        // Step 1: Get or create user
        const { data: user, error: userError } = await supabase
            .from('users')
            .select('id, status, total_votes, agreement_count')
            .eq('public_id', body.public_id)
            .maybeSingle()

        if (userError) {
            console.error('[vote-submit] User lookup error:', userError)
            return new Response(
                JSON.stringify({ ok: false, error: 'Failed to lookup user' }),
                { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }

        let userId: string

        if (!user) {
            // Create new user
            const { data: newUser, error: createError } = await supabase
                .from('users')
                .insert({ public_id: body.public_id })
                .select('id')
                .single()

            if (createError || !newUser) {
                return new Response(
                    JSON.stringify({ ok: false, error: 'Failed to create user' }),
                    { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                )
            }
            userId = newUser.id
        } else {
            userId = user.id

            // Check user status (rate_limited or shadowbanned users can't vote)
            if (user.status === 'shadowbanned') {
                // Shadowbanned users get a fake success (per whitepaper design)
                return new Response(
                    JSON.stringify({ ok: true, vote_id: 'shadow', status: 'pending' }),
                    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                )
            }

            // Check accuracy enforcement (Section 3.2: α_min after n_calibration votes)
            if (user.total_votes >= N_CALIBRATION) {
                const accuracy = user.agreement_count / user.total_votes
                if (accuracy < ALPHA_MIN) {
                    // Auto-shadowban users with low accuracy
                    console.log(`[vote-submit] Shadowbanning user ${user.id}: accuracy ${accuracy.toFixed(3)} < ${ALPHA_MIN} after ${user.total_votes} votes`)
                    await supabase
                        .from('users')
                        .update({ status: 'shadowbanned' })
                        .eq('id', user.id)

                    // Return fake success (same as existing shadowban behavior)
                    return new Response(
                        JSON.stringify({ ok: true, vote_id: 'shadow', status: 'pending' }),
                        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                    )
                }
            }

            if (user.status === 'rate_limited') {
                return new Response(
                    JSON.stringify({ ok: false, error: 'rate_limited', message: 'Too many votes, try again later' }),
                    { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                )
            }
        }

        // Step 2: Check rate limit (50 votes per 24 hours)
        const { count: voteCount, error: countError } = await supabase
            .from('votes')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', userId)
            .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())

        if (countError) {
            console.error('[vote-submit] Rate limit check error:', countError)
        } else if ((voteCount ?? 0) >= RATE_LIMIT) {
            return new Response(
                JSON.stringify({ ok: false, error: 'rate_limited', message: `Maximum ${RATE_LIMIT} votes per day` }),
                { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            )
        }

        // Step 3: Check for existing vote (update) or new vote (insert)
        const { data: existingVote, error: existingError } = await supabase
            .from('votes')
            .select('id, vote')
            .eq('user_id', userId)
            .eq('youtube_channel_id', body.youtube_channel_id)
            .maybeSingle()

        if (existingError) {
            console.error('[vote-submit] Existing vote check error:', existingError)
        }

        let voteId: string
        let previousVote: boolean | null = null

        if (existingVote) {
            // Update existing vote
            previousVote = existingVote.vote

            if (previousVote === body.vote) {
                // Same vote, no change needed
                return new Response(
                    JSON.stringify({ ok: true, vote_id: existingVote.id, status: 'unchanged' }),
                    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                )
            }

            const { error: updateError } = await supabase
                .from('votes')
                .update({ vote: body.vote, created_at: new Date().toISOString() })
                .eq('id', existingVote.id)

            if (updateError) {
                return new Response(
                    JSON.stringify({ ok: false, error: 'Failed to update vote' }),
                    { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                )
            }
            voteId = existingVote.id
        } else {
            // Insert new vote
            const { data: newVote, error: insertError } = await supabase
                .from('votes')
                .insert({
                    user_id: userId,
                    youtube_channel_id: body.youtube_channel_id,
                    vote: body.vote,
                })
                .select('id')
                .single()

            if (insertError || !newVote) {
                console.error('[vote-submit] Vote insert error:', insertError)
                return new Response(
                    JSON.stringify({ ok: false, error: 'Failed to record vote' }),
                    { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
                )
            }
            voteId = newVote.id

            // Update user's total_votes count
            await supabase
                .from('users')
                .update({
                    total_votes: (user?.total_votes || 0) + 1,
                    last_vote_at: new Date().toISOString()
                })
                .eq('id', userId)
        }

        // Step 4: Update channel_consensus
        const { data: existingConsensus, error: consensusError } = await supabase
            .from('channel_consensus')
            .select('id, vote_count_ai, vote_count_human, status')
            .eq('youtube_channel_id', body.youtube_channel_id)
            .maybeSingle()

        if (consensusError) {
            console.error('[vote-submit] Consensus lookup error:', consensusError)
        }

        let vote_count_ai = 0
        let vote_count_human = 0
        let consensusStatus = 'pending'

        if (existingConsensus) {
            // Update existing consensus
            vote_count_ai = existingConsensus.vote_count_ai
            vote_count_human = existingConsensus.vote_count_human

            // Adjust counts based on vote change
            if (previousVote !== null) {
                // Vote changed
                if (previousVote) vote_count_ai--
                else vote_count_human--
            }

            if (body.vote) vote_count_ai++
            else vote_count_human++

            const totalVotes = vote_count_ai + vote_count_human

            // Determine consensus status per whitepaper (Section 3.1)
            if (totalVotes >= N_MIN) {
                consensusStatus = vote_count_ai > vote_count_human ? 'blacklisted' : 'cleared'
            } else {
                consensusStatus = 'pending'
            }

            await supabase
                .from('channel_consensus')
                .update({
                    vote_count_ai,
                    vote_count_human,
                    status: consensusStatus,
                    consensus_at: consensusStatus !== 'pending' ? new Date().toISOString() : null,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', existingConsensus.id)
        } else {
            // Create new consensus entry
            vote_count_ai = body.vote ? 1 : 0
            vote_count_human = body.vote ? 0 : 1

            await supabase
                .from('channel_consensus')
                .insert({
                    youtube_channel_id: body.youtube_channel_id,
                    vote_count_ai,
                    vote_count_human,
                    status: 'pending',
                })
        }

        console.log(`[vote-submit] Vote recorded: channel=${body.youtube_channel_id} vote=${body.vote} ai=${vote_count_ai} human=${vote_count_human} status=${consensusStatus}`)

        // Return success with consensus info (show after voting per design decision)
        return new Response(
            JSON.stringify({
                ok: true,
                vote_id: voteId,
                consensus: {
                    vote_count_ai,
                    vote_count_human,
                    total: vote_count_ai + vote_count_human,
                    status: consensusStatus,
                    n_min: N_MIN,
                },
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
    } catch (error) {
        console.error('[vote-submit] Unexpected error:', error)
        return new Response(
            JSON.stringify({ ok: false, error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown'}` }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
    }
})
