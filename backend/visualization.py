from fastapi import APIRouter, Form, File, UploadFile, HTTPException, Query as FQuery, Body
from fastapi.responses import FileResponse, StreamingResponse, JSONResponse
from typing import List, Optional
import os
import shutil
import zipfile
import io
import csv
import time
import pandas as pd
import numpy as np
import scipy.sparse as sp
import scanpy as sc
import anndata as ad
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import cm
from matplotlib.lines import Line2D
from pathlib import Path

router = APIRouter(prefix="/visualization", tags=["visualization"])

AUTO_PURGE_MINUTES = int(os.getenv("AUTO_PURGE_MINUTES", "20"))  # NEW

# Configuration
UPLOAD_DIR = os.getenv("UPLOAD_DIR", "./uploads")
VIZ_DIR = os.path.join(UPLOAD_DIR, "viz")
os.makedirs(VIZ_DIR, exist_ok=True)

# Helper functions
def sanitize_adata_for_h5ad(adata: ad.AnnData) -> ad.AnnData:
    """Import from preprocessing module if needed"""
    import json
    RESERVED_COL_NAMES = {"_index", "__index__"}
    
    def _is_scalar(x):
        return (x is None) or np.isscalar(x)
    
    def _stringify_non_scalar(x):
        if _is_scalar(x):
            return x
        try:
            if isinstance(x, dict):
                return json.dumps(x)
            if isinstance(x, np.ndarray):
                return ",".join(map(str, x.tolist()))
            if isinstance(x, (list, tuple, set)):
                return ",".join(map(str, list(x)))
            return str(x)
        except Exception:
            return str(x)
    
    adata.obs.columns = adata.obs.columns.map(str)
    adata.var.columns = adata.var.columns.map(str)
    
    for col in adata.obs.columns:
        if col in RESERVED_COL_NAMES:
            adata.obs.drop(columns=[col], inplace=True)
            continue
        adata.obs[col] = adata.obs[col].apply(_stringify_non_scalar)
    
    for col in adata.var.columns:
        if col in RESERVED_COL_NAMES:
            adata.var.drop(columns=[col], inplace=True)
            continue
        adata.var[col] = adata.var[col].apply(_stringify_non_scalar)
    
    return adata

def _table_to_sparse_csr_stream(
    path: Optional[str] = None,
    *,
    file_like: Optional[io.BufferedReader] = None,
    sep: Optional[str] = None,
    float_dtype=np.float32,
):
    """Memory-safe streaming reader for dense text tables into sparse CSR"""
    if (path is None) == (file_like is None):
        raise ValueError("Provide exactly one of `path` or `file_like`.")
    
    def _iter_rows():
        if file_like is not None:
            text = io.TextIOWrapper(file_like, encoding="utf-8", errors="ignore", newline="")
            reader = csv.reader(text, delimiter="," if sep is None else sep)
            for row in reader:
                yield row
        else:
            import csv
            with open(path, "r", encoding="utf-8") as f:
                reader = csv.reader(f, delimiter="," if sep is None else sep)
                for row in reader:
                    yield row
    
    row_iter = _iter_rows()
    header_row = next(row_iter)
    obs_names = [str(c).strip() for c in header_row[1:]]
    n_obs = len(obs_names)
    
    var_names = []
    data_list = []
    row_indices = []
    col_indices = []
    
    for gene_idx, row in enumerate(row_iter):
        if not row:
            continue
        gene_name = str(row[0]).strip()
        var_names.append(gene_name)
        
        for cell_idx, val_str in enumerate(row[1:]):
            if cell_idx >= n_obs:
                break
            try:
                val = float(val_str)
                if val != 0.0:
                    data_list.append(float_dtype(val))
                    row_indices.append(cell_idx)
                    col_indices.append(gene_idx)
            except ValueError:
                continue
    
    n_vars = len(var_names)
    if not data_list:
        data_array = np.array([], dtype=float_dtype)
        row_indices = np.array([], dtype=np.int32)
        col_indices = np.array([], dtype=np.int32)
    else:
        data_array = np.array(data_list, dtype=float_dtype)
        row_indices = np.array(row_indices, dtype=np.int32)
        col_indices = np.array(col_indices, dtype=np.int32)
    
    X = sp.csr_matrix((data_array, (row_indices, col_indices)), shape=(n_obs, n_vars))
    return X, obs_names, var_names

def _save_embeddings_csv(adata: ad.AnnData, key: str, out_csv: str, col_prefix: str):
    if key not in adata.obsm:
        raise ValueError(f"{key} not found in adata.obsm")
    emb = adata.obsm[key]
    df = pd.DataFrame(emb, index=adata.obs_names)
    df.columns = [f"{col_prefix}{i+1}" for i in range(df.shape[1])]
    df.to_csv(out_csv)

def _load_viz_adata() -> ad.AnnData:
    path_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
    if not os.path.exists(path_h5ad):
        raise FileNotFoundError("Run PCA/UMAP/tSNE first (adata_pca.h5ad not found).")
    return sc.read_h5ad(path_h5ad)

def _map_gene_names_case_insensitive(adata: ad.AnnData, genes: List[str]):
    var_up = pd.Index(adata.var_names.str.upper())
    found, missing = [], []
    for g in genes:
        s = str(g).strip()
        if not s:
            continue
        pos = var_up.get_indexer([s.upper()])[0]
        if pos == -1:
            missing.append(s)
        else:
            found.append(adata.var_names[pos])
    return found, missing

def read_10x_h5_robust(path: str):
    """Robust 10x H5 reader with fallbacks"""
    try:
        return sc.read_10x_h5(path)
    except Exception as e:
        print(f"Standard 10x H5 read failed: {e}")
        try:
            import h5py
            with h5py.File(path, 'r') as f:
                if 'matrix' in f:
                    return sc.read_10x_h5(path, genome=None)
                else:
                    raise ValueError("Not a valid 10x H5 format")
        except Exception:
            raise ValueError(f"Could not read H5 file: {path}")

# API Endpoints
# visualization.py
@router.post("/use-processed")
def viz_use_processed():
    try:
        src = os.path.join(UPLOAD_DIR, "normalized_all.h5ad") 
        if not os.path.exists(src):
            return JSONResponse(
                status_code=404,
                content={"error": "No normalized_all.h5ad found. Please run preprocessing first."}
            )

        os.makedirs(VIZ_DIR, exist_ok=True)
        dst = os.path.join(VIZ_DIR, "input.h5ad")
        shutil.copyfile(src, dst)

        adata = sc.read_h5ad(dst)
        return {
            "n_obs": int(adata.n_obs),
            "n_vars": int(adata.n_vars),
            "file_mb": round(os.path.getsize(dst) / (1024 * 1024), 2),
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/obs-columns")
def viz_obs_columns(
    max_unique: int = 50,
    include_module_scores: int = 1,
):
    """Returns columns available for coloring by obs/module score"""
    try:
        candidates = [
            os.path.join(VIZ_DIR, "adata_pca.h5ad"),
            os.path.join(VIZ_DIR, "input.h5ad"),
            os.path.join(UPLOAD_DIR, "normalized_all.h5ad"),
            os.path.join(UPLOAD_DIR, "temp.h5ad"),
        ]
        path = next((p for p in candidates if os.path.exists(p)), None)
        if not path:
            return JSONResponse(status_code=404, content={"columns": [], "error": "No h5ad found"})
        
        adata = sc.read_h5ad(path)
        cols_all = list(map(str, adata.obs.columns))
        keep: list[str] = []
        
        # Non-numeric columns with cardinality limits
        for col in cols_all:
            try:
                s = adata.obs[col]
                if s.isna().all():
                    continue
                
                if not pd.api.types.is_numeric_dtype(s):
                    u = s.nunique()
                    if 2 <= u <= max_unique:
                        keep.append(col)
                elif include_module_scores and (col.startswith(("module_score_", "score_"))):
                    keep.append(col)
            except Exception:
                continue
        
        # Fallback for clustering columns if nothing found
        if not keep:
            for col in cols_all:
                lc = col.lower()
                if any(kw in lc for kw in ["leiden", "louvain", "cluster", "cell_type", "celltype"]):
                    try:
                        s = adata.obs[col]
                        u = s.nunique()
                        if 2 <= u <= max_unique:
                            keep.append(col)
                    except Exception:
                        continue
        
        return {"columns": keep[:20]}
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e), "columns": []})

@router.post("/upload")
async def viz_upload(file: UploadFile = File(...)):
    try:
        raw_path = os.path.join(VIZ_DIR, file.filename)
        with open(raw_path, "wb") as f:
            shutil.copyfileobj(file.file, f)
        
        low = raw_path.lower()
        if low.endswith(".h5ad"):
            adata = sc.read_h5ad(raw_path)
        elif low.endswith(".h5"):
            try:
                adata = sc.read_10x_h5(raw_path)
                adata.var_names_make_unique()
            except Exception:
                adata = read_10x_h5_robust(raw_path)
        elif low.endswith(".csv"):
            X, obs_names, var_names = _table_to_sparse_csr_stream(path=raw_path, sep=None)
            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
            adata.var_names_make_unique()
        elif low.endswith(".txt"):
            X, obs_names, var_names = _table_to_sparse_csr_stream(path=raw_path, sep="\t")
            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
            adata.var_names_make_unique()
        elif low.endswith(".zip"):
            with zipfile.ZipFile(raw_path, "r") as z:
                names = [n for n in z.namelist() if n.lower().endswith((".csv", ".txt"))]
                if not names:
                    return JSONResponse(status_code=400, content={"error": "No .csv/.txt found in ZIP"})
                name = names[0]
                with z.open(name) as f_like:
                    sep = "\t" if name.lower().endswith(".txt") else None
                    X, obs_names, var_names = _table_to_sparse_csr_stream(file_like=f_like, sep=sep)
            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
            adata.var_names_make_unique()
        else:
            return JSONResponse(status_code=400, content={"error": "Only .h5ad, .h5, .csv, .txt, .zip allowed"})
        
        input_h5ad = os.path.join(VIZ_DIR, "input.h5ad")
        adata.write_h5ad(input_h5ad)
        return {"n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars)}
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

# 放在 visualization.py，替换原来的 /hvg-pca
@router.post("/hvg-pca")
def viz_hvg_pca(
    flavor: str = Form("seurat_v3"),
    n_top_genes: int = Form(2000),
    use_counts_layer: int = Form(1),
    regress_total_counts: int = Form(0),  # 0
    regress_pct_mt: int = Form(0),        # 0
    scale_max_value: float = Form(10.0),
    n_neighbors: int = Form(10),
    n_pcs: int = Form(40),
    random_state: int = Form(0),
):
    """
    HVG（优先 counts；若无或非整数则自动降级 flavor） -> 回归/scale（仅 HVG）
    -> PCA + 邻居 -> 同步嵌入/标签回全基因 adata -> 写 adata_pca.h5ad（全基因）
    """
    try:
        inp = os.path.join(VIZ_DIR, "input.h5ad")
        if not os.path.exists(inp):
            return JSONResponse(status_code=404, content={"error": "No uploaded visualization input"})
        adata = sc.read_h5ad(inp)

        # 判断某个矩阵是否“近似整数”（抽样检查，避免占用内存）
        def _integerish_layer(mat, sample=200000):
            if mat is None:
                return False
            if sp.issparse(mat):
                data = mat.data
            else:
                data = np.asarray(mat).ravel()
            if data.size == 0:
                return False
            if np.issubdtype(data.dtype, np.integer):
                return True
            n = min(sample, data.size)
            s = data[:n]
            return np.allclose(s, np.round(s))

        # 选择 layer 与 flavor
        layer = "counts" if (use_counts_layer and hasattr(adata, "layers") and "counts" in adata.layers) else None
        chosen_flavor = flavor
        if chosen_flavor == "seurat_v3":
            if not (layer == "counts" and _integerish_layer(adata.layers["counts"])):
                # 自动降级：seurat_v3 需要整数 counts；否则退回 seurat
                print("[/hvg-pca] counts missing or non-integer -> fallback to flavor='seurat' on X", flush=True)
                chosen_flavor = "seurat"
                layer = None

        # HVG
        sc.pp.highly_variable_genes(
            adata,
            flavor=str(chosen_flavor),
            n_top_genes=int(n_top_genes),
            layer=layer
        )
        adata_hvg = adata[:, adata.var["highly_variable"]].copy()

        # 回归 + scale（仅 HVG）
        covars = []
        if regress_total_counts and "total_counts" in adata_hvg.obs:
            covars.append("total_counts")
        if regress_pct_mt and "pct_counts_mt" in adata_hvg.obs:
            covars.append("pct_counts_mt")
        if covars:
            try:
                sc.pp.regress_out(adata_hvg, covars)
            except Exception as e:
                print("regress_out failed:", e)
        try:
            sc.pp.scale(adata_hvg, max_value=float(scale_max_value))
        except Exception as e:
            print("scale failed:", e)

        # PCA + 邻居（在 HVG 上）
        sc.tl.pca(adata_hvg, n_comps=int(n_pcs), random_state=int(random_state))
        sc.pp.neighbors(adata_hvg, n_neighbors=int(n_neighbors), use_rep="X_pca")

        # 同步回“全基因”对象：嵌入/邻接与常见标签列
        for key in list(adata_hvg.obsm.keys()):
            if key.startswith(("X_pca", "X_umap", "X_tsne")):
                adata.obsm[key] = adata_hvg.obsm[key]
        for key in ("distances", "connectivities"):
            if key in adata_hvg.obsp:
                adata.obsp[key] = adata_hvg.obsp[key]
        for col in ["leiden", "louvain", "cluster", "cell_type", "celltype"]:
            if col in adata_hvg.obs:
                adata.obs[col] = adata_hvg.obs[col]

        # 写盘（全基因）+ 导出 PCA CSV（基于 HVG 的 X_pca）
        out_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        sanitize_adata_for_h5ad(adata).write_h5ad(out_h5ad)
        _save_embeddings_csv(adata_hvg, "X_pca", os.path.join(VIZ_DIR, "pca.csv"), "PC")

        return {
            "message": "HVG + PCA + neighbors done (copied to FULL genes object)",
            "flavor_used": chosen_flavor,
            "used_layer": layer or "X",
            "n_obs": int(adata.n_obs),
            "n_vars_full": int(adata.n_vars),
            "n_hvg": int(adata_hvg.n_vars),
            "n_pcs": int(adata_hvg.obsm["X_pca"].shape[1]),
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/pca")
def viz_pca(n_components: int = Form(50), random_state: int = Form(0)):
    """保留原有“只做 PCA”的端点，便于兼容老流程或调试"""
    try:
        inp = os.path.join(VIZ_DIR, "input.h5ad")
        if not os.path.exists(inp):
            return JSONResponse(status_code=404, content={"error": "No uploaded visualization input"})
        adata = sc.read_h5ad(inp)
        sc.tl.pca(adata, n_comps=n_components, random_state=random_state)
        out_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        adata.write_h5ad(out_h5ad)
        _save_embeddings_csv(adata, "X_pca", os.path.join(VIZ_DIR, "pca.csv"), "PC")
        return {"message": "PCA done", "n_components": int(adata.obsm['X_pca'].shape[1])}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/run")
def viz_run(
    method: str = Form(...),
    n_neighbors: int = Form(15),
    min_dist: float = Form(0.5),
    n_components: int = Form(2),
    metric: str = Form("euclidean"),
    perplexity: float = Form(30),
    learning_rate: float = Form(200),
    n_iter: int = Form(1000),
    random_state: int = Form(0),
    cluster_resolution: float = Form(1.0),
):
    try:
        pca_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        if not os.path.exists(pca_h5ad):
            return JSONResponse(status_code=400, content={"error": "Run PCA first"})
        
        adata = sc.read_h5ad(pca_h5ad)
        which = None
        
        if method.lower() == "umap":
            sc.pp.neighbors(adata, n_neighbors=int(n_neighbors), use_rep="X_pca", metric=metric)
            sc.tl.umap(adata, min_dist=float(min_dist), n_components=int(n_components), random_state=random_state)
            _save_embeddings_csv(adata, "X_umap", os.path.join(VIZ_DIR, "umap.csv"), "UMAP")
            which = "umap"
        elif method.lower() == "tsne":
            sc.pp.neighbors(adata, n_neighbors=int(n_neighbors), use_rep="X_pca", metric=metric)
            try:
                sc.tl.tsne(
                    adata, use_rep="X_pca",
                    perplexity=float(perplexity),
                    learning_rate=float(learning_rate),
                    n_iter=int(n_iter),
                    random_state=random_state,
                )
            except TypeError as e:
                if "unexpected keyword argument 'n_iter'" in str(e):
                    sc.tl.tsne(
                        adata, use_rep="X_pca",
                        perplexity=float(perplexity),
                        learning_rate=float(learning_rate),
                        random_state=random_state,
                    )
                else:
                    raise
            _save_embeddings_csv(adata, "X_tsne", os.path.join(VIZ_DIR, "tsne.csv"), "tSNE")
            which = "tsne"
        else:
            return JSONResponse(status_code=400, content={"error": "method must be 'umap' or 'tsne'"})
        
        # Clustering
        try:
            sc.tl.leiden(adata, resolution=float(cluster_resolution), random_state=random_state)
        except Exception as e:
            print("Leiden failed:", e)
        
        try:
            import igraph, louvain
            sc.tl.louvain(adata, resolution=float(cluster_resolution), random_state=random_state)
        except ImportError:
            if "leiden" in adata.obs:
                adata.obs["louvain"] = adata.obs["leiden"].copy()
            else:
                print("Neither Leiden nor Louvain clustering available")
        except Exception as e:
            print("Louvain failed:", e)
        
        out_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        sanitize_adata_for_h5ad(adata).write_h5ad(out_h5ad)
        
        return {"message": f"{which.upper()} done", "method": which}
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/genes/exists")
def viz_genes_exists(names: str):
    """Case-insensitive gene existence check"""
    try:
        adata = _load_viz_adata()
        raw = [x for x in (names or "").split(",") if x.strip()]
        if not raw:
            raise HTTPException(400, "No gene names provided.")
        
        found, missing = _map_gene_names_case_insensitive(adata, raw)
        return {"found": found, "missing": missing, "n_found": len(found), "n_missing": len(missing)}
        
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/genes/score")
def viz_genes_score(payload: dict = Body(...)):
    """Calculate module score for a group of genes"""
    try:
        genes = payload.get("genes") or []
        if not isinstance(genes, list) or not any(str(g).strip() for g in genes):
            raise HTTPException(400, "No genes provided.")
        
        adata = _load_viz_adata()
        found, _missing = _map_gene_names_case_insensitive(adata, [str(g) for g in genes])
        if not found:
            raise HTTPException(404, "None of the genes were found in var_names.")
        
        score_col = f"module_score_{abs(hash(tuple(sorted(found)))) % 100000}"
        sc.tl.score_genes(adata, gene_list=found, score_name=score_col, use_raw=False)
        sanitize_adata_for_h5ad(adata).write_h5ad(os.path.join(VIZ_DIR, "adata_pca.h5ad"))
        
        return {"score_column": score_col, "n_genes_used": len(found)}
        
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    except HTTPException:
        raise
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/image")
def viz_image(
    name: str = FQuery(..., description="pca|umap|tsne"),
    format: str = FQuery("png", description="png|jpg|pdf"),
    dpi: int = FQuery(150),
    point: float = FQuery(2.0),
    color: str | None = FQuery(None, description="obs column to color by"),
    legend: bool = FQuery(False, description="show legend for categorical color"),
    gene: str | None = FQuery(None, description="color by expression of this gene (overrides 'color')"),
):
    try:
        path_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        if not os.path.exists(path_h5ad):
            return JSONResponse(status_code=404, content={"error": "Run PCA/UMAP/tSNE first"})
        
        adata = sc.read_h5ad(path_h5ad)
        
        # Map Leiden/Louvain fallback
        if color and color not in adata.obs.columns:
            if color == "louvain" and "leiden" in adata.obs.columns:
                color = "leiden"
            elif color == "leiden" and "louvain" in adata.obs.columns:
                color = "louvain"
        
        # Pick embedding
        if name.lower() == "pca":
            if "X_pca" not in adata.obsm:
                return JSONResponse(status_code=404, content={"error": "PCA not available"})
            adata = adata.copy()
            adata.obsm["X_pca12"] = adata.obsm["X_pca"][:, :2]
            key = "X_pca12"
        elif name.lower() == "umap":
            if "X_umap" not in adata.obsm:
                return JSONResponse(status_code=404, content={"error": "UMAP not available"})
            key = "X_umap"
        elif name.lower() == "tsne":
            if "X_tsne" not in adata.obsm:
                return JSONResponse(status_code=404, content={"error": "t-SNE not available"})
            key = "X_tsne"
        else:
            return JSONResponse(status_code=400, content={"error": "name must be pca/umap/tsne"})
        
        # Handle gene expression coloring
        if gene:
            found, missing = _map_gene_names_case_insensitive(adata, [gene])
            if not found:
                return JSONResponse(status_code=404, content={"error": f"Gene '{gene}' not found"})
            color = found[0]  # Use the actual gene name found in var_names
        
        # Create plot
        sc.settings.set_figure_params(dpi=dpi, dpi_save=dpi)
        
        if color and color in adata.var_names:
            # Gene expression plot
            sc.pl.embedding(adata, basis=key, color=color, size=point, show=False, frameon=False)
        elif color and color in adata.obs.columns:
            # Obs column plot
            if legend:
                sc.pl.embedding(adata, basis=key, color=color, size=point, show=False, frameon=False, legend_loc="right margin")
            else:
                sc.pl.embedding(adata, basis=key, color=color, size=point, show=False, frameon=False, legend_loc=None)
        else:
            # Default plot without coloring
            sc.pl.embedding(adata, basis=key, size=point, show=False, frameon=False)
        
        # Save to memory buffer
        buf = io.BytesIO()
        if format.lower() == "pdf":
            plt.savefig(buf, format="pdf", bbox_inches="tight")
            media_type = "application/pdf"
        elif format.lower() == "jpg":
            plt.savefig(buf, format="jpeg", bbox_inches="tight")
            media_type = "image/jpeg"
        else:
            plt.savefig(buf, format="png", bbox_inches="tight")
            media_type = "image/png"
        
        plt.close()
        buf.seek(0)
        
        return StreamingResponse(buf, media_type=media_type)
        
    except Exception as e:
        plt.close('all')
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/image-genes")
def viz_image_genes(
    name: str = FQuery(..., description="umap|tsne|pca"),
    genes: str = FQuery(..., description="comma/space/newline separated gene names"),
    ncols: int = FQuery(3),
    dpi: int = FQuery(150),
    point: float = FQuery(2.0),
    use_raw: bool = FQuery(False),
):
    """Generate multi-gene expression grid plot"""
    try:
        path_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        if not os.path.exists(path_h5ad):
            return JSONResponse(status_code=404, content={"error": "Run PCA/UMAP/tSNE first"})
        
        adata = sc.read_h5ad(path_h5ad)
        
        # Choose embedding
        if name.lower() == "umap":
            obsm_key = "X_umap"
        elif name.lower() == "tsne":
            obsm_key = "X_tsne"
        elif name.lower() == "pca":
            if "X_pca" not in adata.obsm:
                return JSONResponse(status_code=404, content={"error": "PCA not available"})
            adata = adata.copy()
            adata.obsm["X_pca12"] = adata.obsm["X_pca"][:, :2]
            obsm_key = "X_pca12"
        else:
            return JSONResponse(status_code=400, content={"error": "name must be umap/tsne/pca"})
        
        if obsm_key not in adata.obsm:
            return JSONResponse(status_code=404, content={"error": f"{name.upper()} not available"})
        
        # Parse genes
        import re
        raw_list = re.split(r"[,\s\n]+", genes.strip())
        raw_list = [x.strip() for x in raw_list if x.strip()]
        if not raw_list:
            return JSONResponse(status_code=400, content={"error": "No genes provided"})
        
        found, missing = _map_gene_names_case_insensitive(adata, raw_list)
        if not found:
            return JSONResponse(status_code=404, content={"error": f"None of the genes were found: {', '.join(missing[:5])}..."})
        
        base = adata.raw.to_adata() if (bool(use_raw) and adata.raw is not None) else adata
        
        # Create grid plot
        n = len(found)
        ncols = max(1, int(ncols))
        nrows = int(np.ceil(n / ncols))
        
        fig, axes = plt.subplots(nrows, ncols, figsize=(4.2 * ncols, 4.0 * nrows), dpi=int(dpi))
        if nrows == 1 and ncols == 1:
            axes = np.array([[axes]])
        elif nrows == 1:
            axes = np.array([axes])
        elif ncols == 1:
            axes = axes.reshape(nrows, 1)
        
        for i, gene in enumerate(found):
            row, col = divmod(i, ncols)
            ax = axes[row, col]
            
            if gene in base.var_names:
                expr = base[:, gene].X
                if sp.issparse(expr):
                    expr = expr.toarray().flatten()
                else:
                    expr = expr.flatten()
                
                emb = adata.obsm[obsm_key]
                scatter = ax.scatter(emb[:, 0], emb[:, 1], c=expr, s=point, cmap="viridis", alpha=0.8)
                ax.set_title(gene, fontsize=12)
                ax.set_xlabel(f"{name.upper()}1" if name.lower() != "pca" else "PC1")
                ax.set_ylabel(f"{name.upper()}2" if name.lower() != "pca" else "PC2")
                plt.colorbar(scatter, ax=ax)
            else:
                ax.text(0.5, 0.5, f"{gene}\n(not found)", ha="center", va="center", transform=ax.transAxes)
                ax.set_title(gene, fontsize=12)
        
        # Hide unused subplots
        for i in range(n, nrows * ncols):
            row, col = divmod(i, ncols)
            axes[row, col].axis('off')
        
        plt.tight_layout()
        
        # Save to buffer
        buf = io.BytesIO()
        plt.savefig(buf, format="png", bbox_inches="tight", dpi=dpi)
        plt.close()
        buf.seek(0)
        
        return StreamingResponse(buf, media_type="image/png")
        
    except Exception as e:
        plt.close('all')
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/export")
def viz_export():
    try:
        h5ad_path = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        pca_csv = os.path.join(VIZ_DIR, "pca.csv")
        
        if not (os.path.exists(h5ad_path) and os.path.exists(pca_csv)):
            return JSONResponse(
                status_code=404,
                content={"error": "No visualization results found. Please run PCA and UMAP/tSNE first."}
            )
        
        mem = io.BytesIO()
        with zipfile.ZipFile(mem, "w", zipfile.ZIP_DEFLATED) as z:
            for fn in ["pca.csv", "umap.csv", "tsne.csv", "adata_pca.h5ad"]:
                p = os.path.join(VIZ_DIR, fn)
                if os.path.exists(p):
                    z.write(p, arcname=fn)
        
        mem.seek(0)
        return StreamingResponse(
            mem,
            media_type="application/zip",
            headers={"Content-Disposition": "attachment; filename=visualization_results.zip"}
        )
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/download-h5ad")
def viz_download_full_h5ad():
    path = os.path.join(VIZ_DIR, "adata_pca.h5ad")
    if not os.path.exists(path):
        return JSONResponse(status_code=404, content={"error": "Run HVG+PCA first (file not found)."})
    return FileResponse(path, media_type="application/octet-stream", filename="normalized_all.h5ad")

@router.post("/reset")
def visualization_reset():
    """Clean up visualization artifacts"""
    removed = []
    for fn in ["input.h5ad", "pca.csv", "umap.csv", "tsne.csv", "adata_pca.h5ad"]:
        p = os.path.join(VIZ_DIR, fn)
        if os.path.exists(p):
            try:
                os.remove(p)
                removed.append(fn)
            except Exception:
                pass
    return {"removed": removed, "dir": VIZ_DIR}

@router.get("/status")
def viz_status():
    """
    Report last update time for visualization artifacts + TTL.
    """
    try:
        paths = [
            os.path.join(VIZ_DIR, "input.h5ad"),
            os.path.join(VIZ_DIR, "adata_pca.h5ad"),
            os.path.join(VIZ_DIR, "pca.csv"),
            os.path.join(VIZ_DIR, "umap.csv"),
            os.path.join(VIZ_DIR, "tsne.csv"),
        ]
        mtimes = []
        for p in paths:
            if os.path.exists(p):
                try:
                    mtimes.append(os.path.getmtime(p))
                except Exception:
                    pass

        last_update_ts = max(mtimes) if mtimes else None
        now_ts = time.time()

        ttl_minutes = AUTO_PURGE_MINUTES
        ttl_seconds = ttl_minutes * 60 if ttl_minutes > 0 else None
        since_last = (now_ts - last_update_ts) if last_update_ts else None
        remain = (ttl_seconds - since_last) if (ttl_seconds is not None and since_last is not None) else None
        if remain is not None:
            remain = max(0, int(remain))

        return {
            "server_now_ts": int(now_ts),
            "last_update_ts": int(last_update_ts) if last_update_ts else None,
            "ttl_minutes": ttl_minutes,
            "since_last_seconds": int(since_last) if since_last is not None else None,
            "remain_seconds": remain,
            "files_considered": [p for p in paths if os.path.exists(p)],
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})
