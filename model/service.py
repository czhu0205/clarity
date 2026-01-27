"""
Inference helpers for the clarity logistic regression model.

This module exposes a threadsafe, lazily-loaded service that wraps the
serialized scikit-learn pipeline stored in `model/model_best.pkl`
alongside the feature metadata captured in `model/API/model_meta.json`.

Typical usage:

    from model.service import ModelService

    service = ModelService()
    payload = {
        "lam_day_long": 0.5,
        "phi_long": 1.2,
        ...
    }
    result = service.predict(payload)
    score = service.predict_proba(payload)
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Mapping, MutableMapping, Sequence

import joblib
import numpy as np
import pandas as pd
import sklearn

_MIN_SK_VERSION = (1, 7)
_REQUIRED_SK_VERSION = "1.7.2"


def _is_compatible_sklearn() -> bool:
    parts = sklearn.__version__.split(".")
    major, minor = (int(parts[0]), int(parts[1]) if len(parts) > 1 else 0)
    compatible = (major, minor) >= _MIN_SK_VERSION
    
    # Hard fail if exact version doesn't match (model was trained with 1.7.2)
    if sklearn.__version__ != _REQUIRED_SK_VERSION:
        raise RuntimeError(
            f"scikit-learn version mismatch: {sklearn.__version__} != {_REQUIRED_SK_VERSION}. "
            f"Model was trained with {_REQUIRED_SK_VERSION}. Update requirements.txt and rebuild Docker image."
        )
    
    return compatible

REPO_ROOT = Path(__file__).resolve().parent
DEFAULT_MODEL_CANDIDATES: tuple[Path, ...] = (
    REPO_ROOT / "model_best.pkl",
    REPO_ROOT / "API" / "model_best.pkl",
)
DEFAULT_META_CANDIDATES: tuple[Path, ...] = (
    REPO_ROOT / "model_meta.json",
    REPO_ROOT / "API" / "model_meta.json",
)


class ModelArtifactNotFound(FileNotFoundError):
    """Raised when the persisted model or metadata cannot be located."""


def _resolve_first_existing(candidates: Iterable[Path]) -> Path:
    for path in candidates:
        if path.exists():
            return path
    raise ModelArtifactNotFound(
        f"None of the following paths exist: {', '.join(map(str, candidates))}"
    )


def _load_feature_names(meta_path: Path) -> list[str]:
    with meta_path.open("r", encoding="utf-8") as fh:
        meta = json.load(fh)
    features = meta.get("feature_names")
    if not isinstance(features, Sequence) or not all(isinstance(f, str) for f in features):
        raise ValueError(f"Invalid feature metadata in {meta_path}")
    return list(features)


@dataclass(frozen=True)
class ModelInfo:
    model_path: Path
    meta_path: Path
    feature_names: tuple[str, ...]


class ModelService:
    """
    Thread-safe access to the trained logistic regression pipeline.

    The underlying estimator is loaded on first use to keep import time fast and
    to make the module friendlier to environments where `scikit-learn` might be
    missing. Subsequent calls reuse the cached estimator.
    """

    def __init__(
        self,
        *,
        model_path: Path | None = None,
        meta_path: Path | None = None,
    ) -> None:
        self._info = self._resolve_info(model_path=model_path, meta_path=meta_path)
        self._model = None
        self._lock = threading.Lock()

    @staticmethod
    def _resolve_info(
        *,
        model_path: Path | None,
        meta_path: Path | None,
    ) -> ModelInfo:
        model_candidates = (
            (Path(model_path),) if model_path else DEFAULT_MODEL_CANDIDATES
        )
        meta_candidates = (
            (Path(meta_path),) if meta_path else DEFAULT_META_CANDIDATES
        )
        resolved_model = _resolve_first_existing(model_candidates)
        resolved_meta = _resolve_first_existing(meta_candidates)
        feature_names = tuple(_load_feature_names(resolved_meta))
        return ModelInfo(
            model_path=resolved_model,
            meta_path=resolved_meta,
            feature_names=feature_names,
        )

    @property
    def feature_names(self) -> tuple[str, ...]:
        return self._info.feature_names

    @property
    def model_path(self) -> Path:
        return self._info.model_path

    @property
    def meta_path(self) -> Path:
        return self._info.meta_path

    def _load_model(self):
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is None:
                if not _is_compatible_sklearn():
                    raise RuntimeError(
                        "The persisted model requires scikit-learn >= 1.4. "
                        f"Detected version {sklearn.__version__}. "
                        "Please upgrade scikit-learn to run inference."
                    )
                self._model = joblib.load(self._info.model_path)
        return self._model

    def _ensure_frame(self, payload: Mapping[str, object] | pd.Series) -> pd.DataFrame:
        if isinstance(payload, pd.Series):
            data = payload.to_dict()
        else:
            data = dict(payload)
        frame = pd.DataFrame([data])
        missing = [name for name in self.feature_names if name not in frame.columns]
        if missing:
            raise KeyError(f"Missing features in payload: {missing}")
        # Reorder columns and ensure numeric dtype (model pipeline handles coercion if needed)
        frame = frame.loc[:, self.feature_names]
        return frame

    def predict_proba(self, payload: Mapping[str, object] | pd.Series) -> float:
        """
        Return the probability of the positive class for a single observation.
        """
        model = self._load_model()
        frame = self._ensure_frame(payload)
        proba: np.ndarray = model.predict_proba(frame)  # type: ignore[no-untyped-call]
        # Binary classifier -> column 1 is positive class probability
        return float(proba[0, 1])

    def predict(self, payload: Mapping[str, object] | pd.Series) -> int:
        """
        Return the predicted class label (0 or 1) for a single observation.
        """
        model = self._load_model()
        frame = self._ensure_frame(payload)
        pred: np.ndarray = model.predict(frame)  # type: ignore[no-untyped-call]
        return int(pred[0])

    def predict_batch(
        self,
        records: Iterable[Mapping[str, object] | pd.Series],
    ) -> pd.DataFrame:
        """
        Run inference on an iterable of payloads.

        Returns a DataFrame containing the original payload columns (aligned to
        `feature_names`) with two additional columns: `pred` and `proba`.
        """
        rows: list[MutableMapping[str, object]] = []
        for record in records:
            if isinstance(record, pd.Series):
                mapping = record.to_dict()
            else:
                mapping = dict(record)
            rows.append(mapping)
        if not rows:
            return pd.DataFrame(columns=[*self.feature_names, "pred", "proba"])
        frame = pd.DataFrame(rows)
        model = self._load_model()
        
        # Ensure all required columns exist
        missing_cols = [col for col in self.feature_names if col not in frame.columns]
        if missing_cols:
            raise KeyError(f"Missing required columns: {missing_cols}")
        
        ordered = frame.loc[:, list(self.feature_names)]
        preds: np.ndarray = model.predict(ordered)  # type: ignore[no-untyped-call]
        probas: np.ndarray = model.predict_proba(ordered)  # type: ignore[no-untyped-call]
        frame = ordered.copy()
        frame["pred"] = preds.astype(int)
        frame["proba"] = probas[:, 1].astype(float)
        return frame


__all__ = ["ModelService", "ModelInfo", "ModelArtifactNotFound"]

