FROM python:3.11-slim AS base

# Version: 2026-01-07 - Force sklearn 1.7.2 to match model training version
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=on \
    PIP_DEFAULT_TIMEOUT=100

WORKDIR /app

# System deps required for numpy/scikit-learn wheels
RUN apt-get update && \
    apt-get install -y --no-install-recommends build-essential && \
    rm -rf /var/lib/apt/lists/*

# Install Python dependencies (no cache to ensure fresh install)
COPY server/requirements.txt /tmp/requirements.txt
RUN pip install --upgrade pip && \
    pip install --no-cache-dir -r /tmp/requirements.txt && \
    pip show scikit-learn joblib isodate | grep -E "^Version|^Name"

# Copy application code
COPY server /app/server

# Copy model package code and artifacts required for inference
RUN mkdir -p /app/model/API
COPY model/__init__.py /app/model/__init__.py
COPY model/service.py /app/model/service.py
COPY model/util.py /app/model/util.py
COPY model/yt_data.py /app/model/yt_data.py
COPY model/model_best.pkl /app/model/model_best.pkl
COPY model/API/__init__.py /app/model/API/__init__.py
COPY model/API/*.py /app/model/API/
COPY model/API/model_meta.json /app/model/API/model_meta.json

ENV MODEL_PATH=/app/model/model_best.pkl \
    MODEL_META_PATH=/app/model/API/model_meta.json \
    APP_VERSION=0.1.0

EXPOSE 8000

CMD ["sh", "-c", "uvicorn server.main:app --host 0.0.0.0 --port ${PORT:-8000}"]

