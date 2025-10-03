from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from pathlib import Path
import os
import time
import threading
import shutil

# Import our modular routers
from data_search import router as data_search_router
from preprocessing import router as preprocessing_router
from visualization import router as visualization_router
from differential_analysis import router as differential_analysis_router

# Initialize FastAPI app
app = FastAPI(
    title="scRNA-seq Dataset API",
    description="API for accessing single-cell RNA sequencing cancer datasets",
    version="1.0.0",
    root_path="/api"
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Load environment variables
env_path = Path(__file__).parent / ".env"
load_dotenv(dotenv_path=env_path)

# Configuration
UPLOAD_DIR = os.getenv("UPLOAD_DIR", "./uploads")
VIZ_DIR = os.path.join(UPLOAD_DIR, "viz")
DIFF_DIR = os.path.join(UPLOAD_DIR, "diff")

# Create necessary directories
for directory in [UPLOAD_DIR, VIZ_DIR, DIFF_DIR]:
    os.makedirs(directory, exist_ok=True)

# Include routers
app.include_router(data_search_router, tags=["Data Search"])
app.include_router(preprocessing_router, tags=["Preprocessing"])
app.include_router(visualization_router, tags=["Visualization"])
app.include_router(differential_analysis_router, tags=["Differential Analysis"])

# Utility functions
def _rm(p: str) -> bool:
    """Remove file or directory"""
    try:
        if os.path.isdir(p):
            shutil.rmtree(p, ignore_errors=True)
        else:
            os.remove(p)
        return True
    except FileNotFoundError:
        return False
    except Exception:
        return False

# Global reset endpoint
@app.post("/api/reset/all")
def reset_all():
    """Reset all processing stages"""
    results = {}
    
    # Reset preprocessing files directly
    removed_preprocess = []
    preprocess_files = [
        "temp.h5ad", "processed.h5ad", "normalized_all.h5ad", 
        "hvg_only.csv", "normalized_all.mtx", "barcodes.tsv", "features.tsv"
    ]
    for fn in preprocess_files:
        p = os.path.join(UPLOAD_DIR, fn)
        if os.path.exists(p):
            _rm(p)
            removed_preprocess.append(fn)
    results["preprocess"] = {"removed": removed_preprocess}
    
    # Reset visualization files directly
    removed_viz = []
    viz_files = ["input.h5ad", "pca.csv", "umap.csv", "tsne.csv", "adata_pca.h5ad"]
    for fn in viz_files:
        p = os.path.join(VIZ_DIR, fn)
        if os.path.exists(p):
            _rm(p)
            removed_viz.append(fn)
    results["visualization"] = {"removed": removed_viz, "dir": VIZ_DIR}
    
    # Reset differential analysis files directly
    removed_diff = []
    if os.path.exists(DIFF_DIR):
        for fn in os.listdir(DIFF_DIR):
            p = os.path.join(DIFF_DIR, fn)
            _rm(p)
            removed_diff.append(fn)
    results["differential"] = {"removed": removed_diff, "dir": DIFF_DIR}
    
    return results

# Auto-purge functionality
AUTO_PURGE_MINUTES = int(os.getenv("AUTO_PURGE_MINUTES", "20"))
AUTO_PURGE_SCAN_SECONDS = int(os.getenv("AUTO_PURGE_SCAN_SECONDS", "300"))

def _purge_old_files_once(ttl_min: int = AUTO_PURGE_MINUTES):
    """Delete files older than TTL"""
    if ttl_min <= 0:
        return
    
    cutoff = time.time() - ttl_min * 60
    
    def older(p: str) -> bool:
        try:
            return os.path.getmtime(p) < cutoff
        except Exception:
            return False
    
    # Preprocessing files
    preprocess_files = [
        "temp.h5ad", "processed.h5ad", "normalized_all.h5ad", 
        "hvg_only.csv", "normalized_all.mtx", "barcodes.tsv", "features.tsv"
    ]
    for fn in preprocess_files:
        p = os.path.join(UPLOAD_DIR, fn)
        if os.path.exists(p) and older(p):
            _rm(p)
    
    # Visualization files
    viz_files = ["input.h5ad", "pca.csv", "umap.csv", "tsne.csv", "adata_pca.h5ad"]
    for fn in viz_files:
        p = os.path.join(VIZ_DIR, fn)
        if os.path.exists(p) and older(p):
            _rm(p)
    
    # Differential analysis directory
    if os.path.exists(DIFF_DIR):
        for fn in os.listdir(DIFF_DIR):
            p = os.path.join(DIFF_DIR, fn)
            if older(p):
                _rm(p)
    
    # Clean metadata files
    for root, dirs, files in os.walk(UPLOAD_DIR):
        for fn in files:
            if fn.startswith("__meta"):
                p = os.path.join(root, fn)
                if older(p):
                    _rm(p)

def _auto_purge_worker():
    """Background worker for auto-purging old files"""
    while True:
        try:
            _purge_old_files_once()
        except Exception as e:
            print(f"Auto-purge error: {e}")
        time.sleep(AUTO_PURGE_SCAN_SECONDS)

# Start auto-purge thread if enabled
if AUTO_PURGE_MINUTES > 0:
    purge_thread = threading.Thread(target=_auto_purge_worker, daemon=True)
    purge_thread.start()
    print(f"Auto-purge enabled: {AUTO_PURGE_MINUTES} min TTL, scan every {AUTO_PURGE_SCAN_SECONDS}s")

# Health check
@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "message": "scRNA-seq API is running",
        "ttl_minutes": AUTO_PURGE_MINUTES,
        "scan_seconds": AUTO_PURGE_SCAN_SECONDS,
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)