# Contributing to Clarity

Thank you for your interest in contributing to Clarity! This document provides guidelines and instructions for contributing, building, and developing Clarity.

## Code of Conduct

- Be respectful and inclusive
- Welcome newcomers and help them learn
- Focus on constructive feedback
- Respect different viewpoints and experiences

## How to Contribute

### Reporting Bugs

1. Check if the bug has already been reported in [Issues](https://github.com/icar1an/clarity/issues)
2. If not, create a new issue with:
   - Clear title and description
   - Steps to reproduce
   - Expected vs actual behavior
   - Browser version and extension version
   - Screenshots if applicable

### Suggesting Features

1. Check if the feature has already been suggested
2. Create a new issue with:
   - Clear description of the feature
   - Use case and benefits
   - Potential implementation approach (if you have ideas)

### Contributing Code

1. **Fork the repository**
2. **Create a branch** from `main`:
   ```bash
   git checkout -b feature/your-feature-name
   # or
   git checkout -b fix/your-bug-fix
   ```
3. **Make your changes**:
   - Follow the existing code style
   - Add comments for complex logic
   - Update documentation if needed
   - Test your changes thoroughly
4. **Commit your changes**:
   ```bash
   git commit -m "feat: add feature description"
   # or
   git commit -m "fix: fix bug description"
   ```
   Use conventional commit messages (feat, fix, docs, style, refactor, test, chore)
5. **Push to your fork**:
   ```bash
   git push origin feature/your-feature-name
   ```
6. **Create a Pull Request**:
   - Provide a clear description of changes
   - Reference any related issues
   - Wait for review and feedback

## Development Setup

### Prerequisites

- **Python**: 3.9+ (for server/ML model)
- **Chrome/Chromium**: Version 88+ (Manifest V3 support)
- **Git**: For cloning the repository
- **Docker** (optional): For containerized server deployment

**Note**: Node.js is not required - the extension uses vanilla JavaScript.

### 1. Clone the Repository

```bash
git clone https://github.com/icar1an/clarity.git
cd clarity
```

### 2. Extension Setup

#### Step 1: Copy Configuration File

Copy the example configuration file and update it with your own values:

```bash
cd extension
cp config.example.js config.js
```

#### Step 2: Edit `config.js`

Open `extension/config.js` and update the following values:

- **`DEFAULT_API_URL`**: Your Railway API URL (or localhost for development)
- **`SUPABASE_FUNCTION_URL`**: Your Supabase Edge Function URL
- **`SUPABASE_ENQUEUE_URL`**: Your Supabase enqueue function URL
- **`SUPABASE_LABELER_NEXT_URL`**: Your Supabase labeler-next function URL
- **`SUPABASE_LABELER_MARK_URL`**: Your Supabase labeler-mark function URL
- **`SUPABASE_LABELER_STATS_URL`**: Your Supabase labeler-stats function URL
- **`MANUAL_LABELER_TOKEN`**: Generate a secure token (e.g., `openssl rand -hex 32`)
- **`SUPABASE_ANON_KEY`**: Your Supabase anonymous key

**Important**: `config.js` is gitignored, so each developer can have their own configuration.

#### Step 3: Load Extension in Chrome

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **"Developer mode"** (toggle in top-right corner)
3. Click **"Load unpacked"**
4. Select the `extension` folder (not the root `clarity` folder)
5. The extension should now appear in your extensions list

#### Step 4: Verify Extension Loaded

- Check the extension icon appears in your Chrome toolbar
- Open the extension popup to verify it loads correctly
- Check the browser console for any errors

### 3. Server Setup

#### Step 1: Install Python Dependencies

```bash
cd server
pip install -r requirements.txt
```

**Note**: Make sure you're using Python 3.9 or later. You may want to use a virtual environment:

```bash
python3 -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
pip install -r requirements.txt
```

#### Step 2: Copy Environment File

```bash
cp env.example .env
```

#### Step 3: Edit `.env`

Open `server/.env` and configure the following required variables:

- **`SUPABASE_URL`**: Your Supabase project URL
- **`SUPABASE_SERVICE_ROLE_KEY`**: Your Supabase service role key
- **`SUPABASE_ANON_KEY`**: Your Supabase anonymous key
- **`YOUTUBE_API_KEY`**: Your YouTube Data API v3 key
- **`MODEL_PATH`**: Path to the model file (default: `/app/model/model_best.pkl`)
- **`MODEL_META_PATH`**: Path to model metadata (default: `/app/model/API/model_meta.json`)

Optional variables:
- **`CORS_ORIGINS`**: Comma-separated list of allowed origins
- **`API_PREFIX`**: API path prefix (e.g., `/v1`)
- **`APP_VERSION`**: Application version string

**Important**: `.env` is gitignored, so each developer can have their own configuration.

#### Step 4: Run the Server Locally

For development:

```bash
cd server
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

The server will be available at `http://localhost:8000`.

For production deployment, see [docs/deployment.md](docs/deployment.md).

### 4. Supabase Setup

#### Step 1: Create Supabase Project

1. Go to [supabase.com](https://supabase.com) and create a new project
2. Wait for the project to finish provisioning

#### Step 2: Set Up Database Tables

Run the migrations in `supabase/migrations/`:

```bash
# Using Supabase CLI (recommended)
supabase db push

# Or manually run the SQL files in your Supabase SQL editor
```

Required tables:
- `channels` - Stores channel metadata and feature vectors
- `channel_predictions` - Stores prediction results
- `label_queue_channels` - Queue for manual labeling
- `prediction_feedback` - Stores user votes and feedback

#### Step 3: Deploy Edge Functions

Deploy the Supabase Edge Functions:

```bash
cd supabase/functions

# Deploy each function
supabase functions deploy manual-label
supabase functions deploy enqueue-label-candidate
supabase functions deploy labeler-next
supabase functions deploy labeler-mark
supabase functions deploy labeler-stats
supabase functions deploy labeler-undo
supabase functions deploy vote-submit
supabase functions deploy user-register
```

#### Step 4: Configure Edge Function Secrets

Set the `MANUAL_LABELER_TOKEN` secret for functions that require authentication:

```bash
supabase secrets set MANUAL_LABELER_TOKEN=your-secret-token-here
```

Make sure this matches the `MANUAL_LABELER_TOKEN` in your `extension/config.js`.

### 5. Model Files

The ML model files (`model_best.pkl` and `model_meta.json`) are required for the server to function. These should be included in the repository or provided separately.

**Note**: If you're training your own model, ensure:
- The model is trained with `scikit-learn==1.7.2`
- The model file is saved using `joblib`
- The feature metadata JSON matches the model's expected features

## Development Workflow

### Extension Development

1. Make changes to files in `extension/src/`
2. Reload the extension in Chrome (`chrome://extensions/` → click reload icon)
3. Test your changes on YouTube

**Hot Reloading**: Chrome extensions don't support hot reloading by default. You'll need to manually reload the extension after each change.

### Server Development

1. Make changes to files in `server/`
2. The `--reload` flag in uvicorn will automatically restart the server on file changes
3. Test API endpoints using curl, Postman, or the extension

### Testing

#### Extension Testing

- Test on different YouTube pages (home feed, watch page, channel page)
- Verify blocking works correctly
- Check console for errors
- Test voting and manual labeling features

#### Server Testing

```bash
# Run tests (if available)
pytest tests/

# Or test endpoints manually
curl http://localhost:8000/health
curl -X POST http://localhost:8000/channels/analyze \
  -H "Content-Type: application/json" \
  -d '{"handle": "@example"}'
```

## Code Style

### JavaScript/TypeScript

- Use ES6+ features
- Follow existing code style
- Use meaningful variable names
- Add JSDoc comments for functions
- Keep functions focused and small

### Python

- Follow PEP 8 style guide
- Use type hints where appropriate
- Add docstrings for functions and classes
- Keep functions focused and testable

## Pull Request Guidelines

- Keep PRs focused on a single feature or fix
- Update documentation if needed
- Add tests if applicable
- Ensure code follows style guidelines
- Respond to review feedback promptly

## Docker Deployment

For production deployment using Docker:

```bash
# Build the Docker image
docker build -t clarity-api .

# Run the container
docker run -p 8000:8000 \
  -e SUPABASE_URL=your-url \
  -e SUPABASE_SERVICE_ROLE_KEY=your-key \
  -e YOUTUBE_API_KEY=your-key \
  clarity-api
```

See [docs/deployment.md](docs/deployment.md) for Railway deployment instructions.

## Troubleshooting

### Extension Not Loading

- Check that you selected the `extension` folder, not the root folder
- Verify `manifest.json` is valid JSON
- Check browser console for errors
- Ensure all required files exist

### Server Errors

- Verify all environment variables are set in `.env`
- Check that the model files exist at the specified paths
- Ensure Python dependencies are installed correctly
- Check server logs for detailed error messages

### Supabase Connection Issues

- Verify your Supabase URL and keys are correct
- Check that tables exist and migrations have been run
- Verify Edge Functions are deployed and secrets are set
- Check Supabase dashboard for error logs

### Model Loading Errors

- Ensure `scikit-learn==1.7.2` is installed (version must match training)
- Verify model file path is correct
- Check that `xgboost` is installed if your model uses it
- Verify model metadata JSON is valid

## Additional Resources

- [Chrome Extension Documentation](https://developer.chrome.com/docs/extensions/)
- [FastAPI Documentation](https://fastapi.tiangolo.com/)
- [Supabase Documentation](https://supabase.com/docs)
- [Deployment Guide](docs/deployment.md)

## Questions?

- Open a [Discussion](https://github.com/icar1an/clarity/discussions)
- Check existing [Issues](https://github.com/icar1an/clarity/issues)
- Review the [README](README.md) for more information

Thank you for contributing to Clarity! 🎉
