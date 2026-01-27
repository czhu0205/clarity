"""
Compare ML models for Clarity AI detection.

Compares Logistic Regression vs XGBoost using cross-validation.
Exports the best model if XGBoost outperforms.

Usage:
    python compare_models.py
"""

import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import cross_val_predict, cross_val_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

try:
    from xgboost import XGBClassifier
    HAS_XGBOOST = True
except ImportError:
    HAS_XGBOOST = False
    print("⚠️  XGBoost not installed. Run: pip install xgboost")

# Feature columns (must match train_and_export.py)
FEATURE_NAMES = [
    "sub_count", "video_count", "view_count", "description_len",
    "uploads_per_month", "channel_age_days", "topic_count",
    "avg_video_duration", "avg_view_count_recent", "avg_like_count_recent",
    "avg_comment_count_recent", "engagement_rate", "hd_ratio", "caption_ratio",
    "views_to_comments", "views_to_likes", "comments_to_likes",
    "videos_per_day", "views_per_video", "subs_per_video", "views_per_sub"
]

# Columns to log-transform
LOG_COLS = [
    "sub_count", "video_count", "view_count",
    "avg_view_count_recent", "avg_like_count_recent", "avg_comment_count_recent"
]


def load_and_preprocess(data_path: Path) -> tuple[pd.DataFrame, pd.Series]:
    """Load data and apply preprocessing."""
    df = pd.read_csv(data_path)
    
    # Compute derived features if missing
    if "views_to_comments" not in df.columns:
        df["views_to_comments"] = df["avg_view_count_recent"] / (df["avg_comment_count_recent"] + 1)
        df["views_to_likes"] = df["avg_view_count_recent"] / (df["avg_like_count_recent"] + 1)
        df["comments_to_likes"] = df["avg_comment_count_recent"] / (df["avg_like_count_recent"] + 1)
        df["videos_per_day"] = df["video_count"] / (df["channel_age_days"] + 1)
        df["views_per_video"] = df["view_count"] / (df["video_count"] + 1)
        df["subs_per_video"] = df["sub_count"] / (df["video_count"] + 1)
        df["views_per_sub"] = df["view_count"] / (df["sub_count"] + 1)
    
    X = df[FEATURE_NAMES].copy().fillna(0)
    y = df["is_ai"].astype(int)
    
    # Apply log transforms
    for col in LOG_COLS:
        X[col] = np.log1p(X[col])
    
    return X, y


def evaluate_model(name: str, pipeline, X: pd.DataFrame, y: pd.Series, cv: int = 5):
    """Evaluate model with cross-validation."""
    print(f"\n{'='*50}")
    print(f"Evaluating: {name}")
    print(f"{'='*50}")
    
    # Cross-validation scores
    cv_accuracy = cross_val_score(pipeline, X, y, cv=cv, scoring='accuracy')
    cv_roc_auc = cross_val_score(pipeline, X, y, cv=cv, scoring='roc_auc')
    cv_f1 = cross_val_score(pipeline, X, y, cv=cv, scoring='f1')
    
    # Get predictions for detailed report
    y_pred = cross_val_predict(pipeline, X, y, cv=cv)
    
    results = {
        'accuracy': cv_accuracy.mean(),
        'accuracy_std': cv_accuracy.std(),
        'roc_auc': cv_roc_auc.mean(),
        'roc_auc_std': cv_roc_auc.std(),
        'f1': cv_f1.mean(),
        'f1_std': cv_f1.std(),
        'precision': precision_score(y, y_pred),
        'recall': recall_score(y, y_pred),
    }
    
    print(f"Accuracy:  {results['accuracy']:.4f} (+/- {results['accuracy_std']:.4f})")
    print(f"ROC-AUC:   {results['roc_auc']:.4f} (+/- {results['roc_auc_std']:.4f})")
    print(f"F1 Score:  {results['f1']:.4f} (+/- {results['f1_std']:.4f})")
    print(f"Precision: {results['precision']:.4f}")
    print(f"Recall:    {results['recall']:.4f}")
    
    return results


def main():
    script_dir = Path(__file__).resolve().parent
    data_path = script_dir / "features_df.csv"
    
    # Output paths
    model_output = script_dir.parent / "model" / "model_best.pkl"
    meta_output = script_dir.parent / "model" / "model_meta.json"
    api_model_output = script_dir.parent / "model" / "API" / "model_best.pkl"
    api_meta_output = script_dir.parent / "model" / "API" / "model_meta.json"
    
    print("🔄 Loading data...")
    X, y = load_and_preprocess(data_path)
    print(f"✅ Loaded {len(X)} samples with {len(FEATURE_NAMES)} features")
    print(f"   Class distribution: AI={y.sum()}, Not AI={len(y) - y.sum()}")
    
    # Define models
    models = {
        "Logistic Regression": Pipeline([
            ("scaler", StandardScaler()),
            ("classifier", LogisticRegression(max_iter=1000)),
        ]),
    }
    
    if HAS_XGBOOST:
        models["XGBoost"] = Pipeline([
            ("scaler", StandardScaler()),
            ("classifier", XGBClassifier(
                n_estimators=100,
                max_depth=5,
                learning_rate=0.1,
                random_state=42,
                use_label_encoder=False,
                eval_metric='logloss',
            )),
        ])
    
    # Evaluate all models
    results = {}
    for name, pipeline in models.items():
        results[name] = evaluate_model(name, pipeline, X, y)
    
    # Determine winner
    print("\n" + "="*50)
    print("📊 COMPARISON SUMMARY")
    print("="*50)
    
    print(f"\n{'Model':<25} {'Accuracy':<12} {'ROC-AUC':<12} {'F1':<12}")
    print("-" * 60)
    for name, r in results.items():
        print(f"{name:<25} {r['accuracy']:.4f}       {r['roc_auc']:.4f}       {r['f1']:.4f}")
    
    # Find best model by ROC-AUC (most robust metric)
    best_name = max(results.keys(), key=lambda k: results[k]['roc_auc'])
    best_result = results[best_name]
    
    print(f"\n🏆 WINNER: {best_name}")
    print(f"   ROC-AUC: {best_result['roc_auc']:.4f}")
    
    # Calculate improvement if XGBoost wins
    if best_name == "XGBoost" and "Logistic Regression" in results:
        lr_auc = results["Logistic Regression"]["roc_auc"]
        xgb_auc = results["XGBoost"]["roc_auc"]
        improvement = (xgb_auc - lr_auc) / lr_auc * 100
        print(f"   Improvement over Logistic Regression: {improvement:+.2f}%")
    
    # Export best model
    print(f"\n📦 Exporting {best_name} model...")
    best_pipeline = models[best_name]
    best_pipeline.fit(X, y)
    
    # Determine model name for metadata
    model_name_map = {
        "Logistic Regression": "logistic_regression",
        "XGBoost": "xgboost",
    }
    
    # Save model
    joblib.dump(best_pipeline, model_output)
    print(f"   Saved to: {model_output}")
    
    # Save metadata
    meta = {
        "best_model_name": model_name_map.get(best_name, "unknown"),
        "feature_names": FEATURE_NAMES
    }
    with open(meta_output, "w") as f:
        json.dump(meta, f, indent=2)
    print(f"   Saved to: {meta_output}")
    
    # Copy to API directory
    api_model_output.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(best_pipeline, api_model_output)
    with open(api_meta_output, "w") as f:
        json.dump(meta, f, indent=2)
    print(f"   Copied to API directory")
    
    print("\n✅ Done!")


if __name__ == "__main__":
    main()
