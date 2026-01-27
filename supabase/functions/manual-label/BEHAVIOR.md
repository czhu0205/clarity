# Manual Labeler Edge Function Behavior

## Overview

The `manual-label` Edge Function stores manual labels for YouTube channels. It intelligently merges channel data and always appends new predictions (never overwrites).

## Request Payload

```json
{
  "youtube_channel_id": "UCGyEnju4WJyvzTOTEDnH5cA",  // Required
  "handle": "@example",                              // Optional (string | null)
  "tags": ["tag1", "tag2"],                         // Optional (string[], defaults to [])
  "channel_metadata": {                             // Optional (object | null)
    "title": "Channel Title",
    "description": "Channel description...",
    "viewCount": "1000000",
    "subscriberCount": "50000",
    // ... other channel-level metadata
    // NOTE: Video preview fields (videoId, videoUrl, thumbnail, title, description) 
    //       are filtered out server-side and NOT stored in channel_metadata
  },
  "feature_vector": {                               // Optional (object | null)
    "phi_long": 0.5,
    "phi_short": 0.3,
    // ... numeric feature values
  },
  "is_ai": true                                     // Required (boolean)
}
```

## Database Behavior

### A) Channel Upsert (by `youtube_channel_id`)

#### If channel does NOT exist:
- **INSERT** a new row with:
  - `youtube_channel_id` (from payload)
  - `handle` (from payload, can be null)
  - `tags` (from payload, defaults to `[]`)
  - `channel_metadata` (cleaned: video preview fields removed)
  - `feature_vector` (from payload, can be null)
- Return `channels.id` as `channel_id`

#### If channel already exists:
- **UPDATE** with smart merge logic:
  - **handle**: Update only if incoming is non-null AND existing is null/empty
  - **tags**: Merge arrays and dedupe (incoming + existing, keep unique values)
  - **channel_metadata**: Shallow merge (incoming wins on key conflicts, video fields filtered out)
  - **feature_vector**: Shallow merge (incoming wins on key conflicts)
- Return existing `channels.id` as `channel_id`

### B) Prediction Insert (always append)

- **INSERT** a NEW row every time (never overwrite old predictions):
  - `channel_id` = UUID from step A
  - `is_ai` = boolean from payload
  - `confidence` = 1 if `is_ai=true`, else 0
  - `model_version` = "manual_v1"
  - `context` = `{"source": "manual_labeler", "genuine_label": <same as is_ai>}`
  - `created_at` = now() (via default)

### C) Response

```json
{
  "ok": true,
  "channel_id": "b669f604-95cc-47db-9732-c24fcd304e9c",
  "prediction_id": "fdb2eabf-12c6-4db4-b91e-dcfa6c0ab757"
}
```

## Example Data Structures

### Example `channels` row after labeling:

| Column | Value |
|--------|-------|
| `id` | `b669f604-95cc-47db-9732-c24fcd304e9c` |
| `created_at` | `2025-01-02T10:30:00Z` |
| `youtube_channel_id` | `UCGyEnju4WJyvzTOTEDnH5cA` |
| `handle` | `@example` |
| `tags` | `[]` |
| `channel_metadata` | `{"title":"Channel Title","description":"...","viewCount":"1000000","subscriberCount":"50000","country":"US",...}` |
| `feature_vector` | `{"phi_long":0.5,"phi_short":0.3,"lam_day_long":2.1,...}` |

### Example `channel_predictions` row after labeling:

| Column | Value |
|--------|-------|
| `id` | `fdb2eabf-12c6-4db4-b91e-dcfa6c0ab757` |
| `created_at` | `2025-01-02T10:30:05Z` |
| `channel_id` | `b669f604-95cc-47db-9732-c24fcd304e9c` (FK → channels.id) |
| `is_ai` | `true` |
| `confidence` | `1.0` |
| `model_version` | `manual_v1` |
| `context` | `{"source":"manual_labeler","genuine_label":true}` |

## Important Constraints

1. **Channel predictions are append-only**: Each label creates a NEW prediction row. Never overwrites.
2. **Context is minimal**: Only `source` and `genuine_label` are stored in `channel_predictions.context`.
3. **Rich data in channels**: All channel metadata and features go into `channels.channel_metadata` and `channels.feature_vector`.
4. **Video fields filtered**: Video preview fields (videoId, videoUrl, thumbnail, title, description) are removed from `channel_metadata` before storage.
5. **Smart merging**: Updates to existing channels merge data intelligently (handle updates only if missing, tags deduped, metadata/features merged).
6. **Atomicity**: Channel upsert and prediction insert happen sequentially (Supabase client handles transaction-like behavior with service role key).

## Indexes

The following indexes should exist for performance:

- `channel_predictions(channel_id)` - for joins and filtering
- `channel_predictions(context->>'source')` - for finding manual labels (GIN index on JSONB)
- `channels(youtube_channel_id)` - unique constraint handles this



