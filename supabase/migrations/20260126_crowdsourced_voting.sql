-- Migration: Crowdsourced Voting System
-- Implements the Clarity whitepaper's consensus mechanism
-- Run with: supabase db push

-- =============================================================================
-- USERS TABLE
-- Pseudonymous users (one per browser installation)
-- =============================================================================
create table if not exists public.users (
    id uuid primary key default gen_random_uuid(),
    public_id text unique not null,  -- Client-generated, stored in browser localStorage
    agreement_count int default 0,   -- Votes that matched consensus
    total_votes int default 0,       -- Total votes cast
    created_at timestamptz default now(),
    last_vote_at timestamptz,
    status text default 'active' check (status in ('active', 'rate_limited', 'shadowbanned')),
    is_trusted boolean default false  -- For seeded manual labels
);

-- Index for public_id lookups (most common query)
create index if not exists idx_users_public_id on public.users (public_id);

-- =============================================================================
-- VOTES TABLE
-- Individual votes from users on channels
-- =============================================================================
create table if not exists public.votes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    channel_id uuid references public.channels(id) on delete cascade,
    youtube_channel_id text not null,
    vote boolean not null,  -- true = AI content, false = not AI
    created_at timestamptz default now(),
    
    -- One vote per user per channel
    unique(user_id, youtube_channel_id)
);

-- Indexes for vote queries
create index if not exists idx_votes_user on public.votes (user_id);
create index if not exists idx_votes_channel on public.votes (youtube_channel_id);
create index if not exists idx_votes_created on public.votes (created_at desc);

-- =============================================================================
-- CHANNEL_CONSENSUS TABLE
-- Aggregated vote counts and consensus status per channel
-- =============================================================================
create table if not exists public.channel_consensus (
    id uuid primary key default gen_random_uuid(),
    channel_id uuid unique references public.channels(id) on delete cascade,
    youtube_channel_id text unique not null,
    vote_count_ai int default 0,      -- Votes for "is AI"
    vote_count_human int default 0,   -- Votes for "not AI"
    status text default 'pending' check (status in ('pending', 'blacklisted', 'cleared')),
    consensus_at timestamptz,         -- When consensus was reached
    updated_at timestamptz default now()
);

-- Index for blacklist sync queries
create index if not exists idx_consensus_status on public.channel_consensus (status);
create index if not exists idx_consensus_youtube_id on public.channel_consensus (youtube_channel_id);

-- =============================================================================
-- HELPER FUNCTIONS
-- =============================================================================

-- Function to check rate limit (50 votes per day)
create or replace function check_vote_rate_limit(user_uuid uuid)
returns boolean
language plpgsql
as $$
declare
    vote_count int;
begin
    select count(*) into vote_count
    from public.votes
    where user_id = user_uuid
      and created_at > now() - interval '24 hours';
    
    return vote_count < 50;
end;
$$;

-- Function to calculate user accuracy
create or replace function calculate_user_accuracy(user_uuid uuid)
returns numeric
language plpgsql
as $$
declare
    user_record record;
begin
    select agreement_count, total_votes into user_record
    from public.users
    where id = user_uuid;
    
    if user_record.total_votes = 0 then
        return 0.5;  -- Default neutral accuracy
    end if;
    
    return user_record.agreement_count::numeric / user_record.total_votes::numeric;
end;
$$;

-- Function to update consensus status when votes change
create or replace function update_channel_consensus()
returns trigger
language plpgsql
as $$
declare
    n_min int := 5;  -- Minimum votes for consensus (from whitepaper)
    total_votes int;
    new_status text;
begin
    -- Calculate new totals
    select vote_count_ai + vote_count_human into total_votes
    from public.channel_consensus
    where youtube_channel_id = NEW.youtube_channel_id;
    
    -- Determine status based on whitepaper rules
    if total_votes >= n_min then
        if NEW.vote_count_ai > NEW.vote_count_human then
            new_status := 'blacklisted';
        else
            new_status := 'cleared';
        end if;
        
        -- Update status if changed
        if NEW.status != new_status then
            NEW.status := new_status;
            NEW.consensus_at := now();
        end if;
    end if;
    
    NEW.updated_at := now();
    return NEW;
end;
$$;

-- Trigger to auto-update consensus status
drop trigger if exists trigger_update_consensus on public.channel_consensus;
create trigger trigger_update_consensus
    before update on public.channel_consensus
    for each row
    execute function update_channel_consensus();

-- =============================================================================
-- ROW LEVEL SECURITY (RLS)
-- =============================================================================

-- Enable RLS
alter table public.users enable row level security;
alter table public.votes enable row level security;
alter table public.channel_consensus enable row level security;

-- Users: users can only read their own record
create policy "Users can view own record"
    on public.users for select
    using (true);  -- Edge functions use service role, so this is permissive

-- Votes: anyone can read, only authenticated can insert
create policy "Votes are publicly readable"
    on public.votes for select
    using (true);

-- Consensus: publicly readable
create policy "Consensus is publicly readable"
    on public.channel_consensus for select
    using (true);

-- =============================================================================
-- COMMENTS
-- =============================================================================
comment on table public.users is 'Pseudonymous users for crowdsourced voting (one per browser installation)';
comment on table public.votes is 'Individual votes from users on whether a channel produces AI content';
comment on table public.channel_consensus is 'Aggregated vote counts and consensus status per channel';
comment on column public.users.public_id is 'Client-generated UUID stored in browser localStorage';
comment on column public.users.is_trusted is 'True for seeded votes from existing manual labels';
comment on column public.channel_consensus.status is 'pending = not enough votes, blacklisted = majority AI, cleared = majority not AI';
