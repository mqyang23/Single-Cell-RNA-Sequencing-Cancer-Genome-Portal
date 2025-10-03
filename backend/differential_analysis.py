# differential_analysis.py  —  patched to fix "Reindexing only valid with uniquely valued Index objects"
# Changes are marked with:  # [CHANGED] <why>

from fastapi import APIRouter, Form, File, UploadFile, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from typing import Optional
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
from pathlib import Path

router = APIRouter(prefix="/differential", tags=["differential_analysis"])

# Configuration
UPLOAD_DIR = os.getenv("UPLOAD_DIR", "./uploads")
VIZ_DIR = os.path.join(UPLOAD_DIR, "viz")
DIFF_DIR = os.path.join(UPLOAD_DIR, "diff")
os.makedirs(DIFF_DIR, exist_ok=True)

AUTO_PURGE_MINUTES = int(os.getenv("AUTO_PURGE_MINUTES", "20"))  # NEW

# Helper functions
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

def _read_any_to_adata(path: str) -> ad.AnnData:
    low = path.lower()
    if low.endswith(".h5ad"):
        adata = sc.read_h5ad(path)
        # [CHANGED] ensure uniqueness even for .h5ad inputs — avoid downstream reindex issues
        adata.var_names_make_unique()
        adata.obs_names_make_unique()
        return adata
    if low.endswith(".h5"):
        try:
            adata = sc.read_10x_h5(path)
            adata.var_names_make_unique()
            adata.obs_names_make_unique()  # [CHANGED] unify; obs can be duplicated too
            return adata
        except Exception:
            adata = read_10x_h5_robust(path)
            adata.var_names_make_unique()
            adata.obs_names_make_unique()  # [CHANGED]
            return adata
    if low.endswith(".csv"):
        X, obs_names, var_names = _table_to_sparse_csr_stream(path=path, sep=None)
        adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
        adata.var_names_make_unique(); adata.obs_names_make_unique()  # [CHANGED]
        return adata
    if low.endswith(".txt"):
        X, obs_names, var_names = _table_to_sparse_csr_stream(path=path, sep="\t")
        adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
        adata.var_names_make_unique(); adata.obs_names_make_unique()  # [CHANGED]
        return adata
    raise ValueError("Unsupported file")

def _collect_groupby_columns(adata, max_unique: int = 50):
    """
    Select columns suitable for groupby in differential analysis:
    - Non-numeric with reasonable cardinality (2..max_unique)
    - Or clustering/annotation-like columns, even if numeric-encoded
    """
    cols_all = [str(c) for c in adata.obs.columns]
    bad_names = {"index", "Unnamed: 0", "Unnamed:0"}
    cols_all = [c for c in cols_all if c not in bad_names]
    keep: list[str] = []
    
    # Non-numeric + reasonable cardinality
    for c in cols_all:
        s = adata.obs[c]
        if not pd.api.types.is_numeric_dtype(s):
            nuniq = int(pd.Series(s).nunique(dropna=True))
            if 2 <= nuniq <= int(max_unique):
                keep.append(c)
    
    # Clustering/annotation-like columns (even if numeric)
    cluster_like = []
    for c in cols_all:
        if c in keep:
            continue
        lc = c.lower()
        if any(kw in lc for kw in ["leiden", "louvain", "cluster", "cell_type", "celltype", "annotation"]):
            s = adata.obs[c]
            nuniq = int(pd.Series(s).nunique(dropna=True))
            if 2 <= nuniq <= int(max_unique):
                cluster_like.append(c)
    
    # Priority order: clustering columns first
    ordered = cluster_like + [c for c in keep if c not in cluster_like]
    return ordered

def _rank_to_df(adata: ad.AnnData, key: str = "rank_genes_groups") -> pd.DataFrame:
    rg = adata.uns[key]
    groups = list(rg["names"].dtype.names)

    # 可能不存在的键做兜底
    has_lfc = "logfoldchanges" in rg
    has_p = "pvals" in rg and rg["pvals"] is not None
    has_padj = "pvals_adj" in rg and rg["pvals_adj"] is not None

    rows = []
    for g in groups:
        names = rg["names"][g]
        scores = rg["scores"][g]
        pvals = rg["pvals"][g] if has_p else np.full_like(scores, np.nan, dtype=float)
        pvals_adj = rg["pvals_adj"][g] if has_padj else np.full_like(scores, np.nan, dtype=float)
        logfc = rg["logfoldchanges"][g] if has_lfc else np.full_like(scores, np.nan, dtype=float)

        for i, (gene, score, pval, pval_adj, lfc) in enumerate(zip(names, scores, pvals, pvals_adj, logfc)):
            rows.append({
                "group": g,
                "gene": str(gene),
                "score": float(score),
                "pval": float(pval),
                "pval_adj": float(pval_adj),
                "logfc": float(lfc),
                "rank": i + 1
            })
    df = pd.DataFrame(rows)
    return df.reset_index(drop=True)  # [CHANGED] normalize index early; avoids later alignment surprises

# API Endpoints
@router.post("/use-processed")
def diff_use_processed():
    try:
        src = os.path.join(UPLOAD_DIR, "normalized_all.h5ad")
        if not os.path.exists(src):
            return JSONResponse(status_code=404, content={"error":"No processed.h5ad found. Run preprocessing first."})
        
        dst = os.path.join(DIFF_DIR, "input.h5ad")
        shutil.copyfile(src, dst)
        adata = sc.read_h5ad(dst)
        adata.var_names_make_unique(); adata.obs_names_make_unique()  # [CHANGED] ensure unique after loading
        
        return {"n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars)}
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/upload")
async def diff_upload(file: UploadFile = File(...)):
    try:
        raw_path = os.path.join(DIFF_DIR, file.filename)
        with open(raw_path, "wb") as f:
            shutil.copyfileobj(file.file, f)
        
        low = raw_path.lower()
        if low.endswith(".zip"):
            with zipfile.ZipFile(raw_path, "r") as z:
                names = [n for n in z.namelist() if n.lower().endswith((".csv", ".txt"))]
                if not names:
                    return JSONResponse(status_code=400, content={"error":"No .csv/.txt found in ZIP"})
                name = names[0]
                with z.open(name) as f_like:
                    sep = "\t" if name.lower().endswith(".txt") else None
                    X, obs_names, var_names = _table_to_sparse_csr_stream(file_like=f_like, sep=sep)
            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
            adata.var_names_make_unique()
            adata.obs_names_make_unique()  # [CHANGED] also make obs unique
        else:
            adata = _read_any_to_adata(raw_path)  # already makes unique in helper

        # [CHANGED] final safeguard before write
        adata.var_names_make_unique(); adata.obs_names_make_unique()
        
        adata.write_h5ad(os.path.join(DIFF_DIR, "input.h5ad"))
        return {"n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars)}
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/obs-columns")
def diff_obs_columns(max_unique: int = 50):
    """
    Returns obs columns suitable for differential analysis grouping:
    - Non-numeric with low cardinality
    - Or existing clustering/annotation columns, even if numeric-encoded
    - No automatic clustering/column addition
    """
    try:
        candidates = [
            os.path.join(DIFF_DIR, "input.h5ad"),
            os.path.join(VIZ_DIR, "adata_pca.h5ad"),
            os.path.join(UPLOAD_DIR, "normalized_all.h5ad"),
            os.path.join(UPLOAD_DIR, "temp.h5ad"),
        ]
        path = next((p for p in candidates if os.path.exists(p)), None)
        if not path:
            return {"columns": []}
        
        adata = sc.read_h5ad(path)
        adata.var_names_make_unique(); adata.obs_names_make_unique()  # [CHANGED]
        ordered = _collect_groupby_columns(adata, max_unique=max_unique)
        
        out = []
        for c in ordered:
            s = adata.obs[c]
            ncat = int(pd.Series(s).nunique(dropna=True))
            out.append({"name": c, "n_categories": ncat})
        
        return {"columns": out}
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"columns": [], "error": str(e)})

@router.post("/use-visualization")
def diff_use_visualization():
    try:
        src = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        if not os.path.exists(src):
            return JSONResponse(
                status_code=404,
                content={"error": "No adata_pca.h5ad found. Please run the Visualization pipeline first."}
            )
        
        dst = os.path.join(DIFF_DIR, "input.h5ad")
        os.makedirs(DIFF_DIR, exist_ok=True)
        shutil.copyfile(src, dst)
        adata = sc.read_h5ad(dst)
        adata.var_names_make_unique(); adata.obs_names_make_unique()  # [CHANGED]
        
        cols = _collect_groupby_columns(adata, max_unique=50)
        has_clusters = int(("louvain" in adata.obs.columns) or ("leiden" in adata.obs.columns))
        
        return {
            "n_obs": int(adata.n_obs),
            "n_vars": int(adata.n_vars),
            "has_clusters": has_clusters,
            "n_groupby_cols": len(cols),
        }
        
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/findmarker")
def diff_findmarker(
    groupby: str = Form(...),
    mode: str = Form("one-vs-rest"),
    groups: str = Form(""),
    reference: str = Form(""),
    testUse: str = Form("wilcoxon"),
    onlyPos: bool = Form(False),
    logfcThreshold: float = Form(0.25),  # 这里是“log2 阈值”（前端文案如此）
    minPct: float = Form(0.10),
    topN: int = Form(200),
    pAdjCutoff: float = Form(0.05),
    use_raw: bool = Form(False),
):
    try:
        path = os.path.join(DIFF_DIR, "input.h5ad")
        if not os.path.exists(path):
            return JSONResponse(status_code=404, content={"error": "No input found. Upload or use processed first."})

        adata = sc.read_h5ad(path)
        adata.var_names_make_unique(); adata.obs_names_make_unique()  # [CHANGED] safeguard at entry

        if groupby not in adata.obs:
            return JSONResponse(status_code=400, content={"error": f"'{groupby}' not in obs"})

        # [CHANGED] normalize dtype to category — avoids mixed-type grouping & hidden reindex
        adata.obs[groupby] = adata.obs[groupby].astype("category")

        # 1) 别名映射（兜底一次）
        aliases = {
            "wilcox": "wilcoxon",
            "wilcoxon": "wilcoxon",
            "t": "t-test",
            "ttest": "t-test",
            "t_test": "t-test",
            "t-test": "t-test",
            "logreg": "logreg",
        }
        method = aliases.get(testUse.lower(), testUse.lower())

        # 2) use_raw / layer 兼容
        kwargs = dict(groupby=groupby, method=method, key_added="rank_genes_groups")
        # 为了让后续阈值过滤更合理，这里取“全量基因”再做过滤与 topN
        kwargs["n_genes"] = None

        if bool(use_raw):
            if adata.raw is not None:
                kwargs["use_raw"] = True
            elif "counts" in (adata.layers.keys() if hasattr(adata, "layers") else []):
                kwargs["use_raw"] = False
                kwargs["layer"] = "counts"
            else:
                kwargs["use_raw"] = False
        else:
            kwargs["use_raw"] = False

        # 3) pairwise / one-vs-rest
        if mode == "pairwise":
            gs = [g.strip() for g in groups.split(",") if g.strip()]
            if len(gs) != 1 or not reference:
                return JSONResponse(status_code=400, content={
                    "error": "For pairwise mode, provide groups=OneGroup and reference=OtherGroup"
                })
            kwargs["groups"] = gs
            kwargs["reference"] = reference
        elif mode == "one-vs-rest" and groups:
            gs = [g.strip() for g in groups.split(",") if g.strip()]
            if gs:
                kwargs["groups"] = gs

        # 4) 运行
        try:
            sc.tl.rank_genes_groups(adata, **kwargs)
        except Exception as e:
            return JSONResponse(status_code=500, content={"error": f"Differential analysis failed: {str(e)}"})

        # 5) 转 DataFrame
        df = _rank_to_df(adata, key="rank_genes_groups")

        # 6) minPct 过滤（按表达>0的占比；在组内/组外任一 >= minPct）
        if float(minPct) > 0 and not df.empty:
            # 选择用于“是否表达”的矩阵：counts layer > raw > X
            if "counts" in (adata.layers.keys() if hasattr(adata, "layers") else []):
                X0 = adata.layers["counts"]
            elif adata.raw is not None:
                X0 = adata.raw.X
            else:
                X0 = adata.X

            Xnz = (X0 > 0).astype(np.int8) if sp.issparse(X0) else (X0 > 0).astype(np.int8)
            obs_groups = adata.obs[groupby].astype(str).values

            keep_chunks = []
            var_index = pd.Index(adata.var_names)
            for g in sorted(df["group"].unique()):
                mask_in = (obs_groups == g)
                mask_out = ~mask_in
                n_in, n_out = int(mask_in.sum()), int(mask_out.sum())
                if n_in == 0 or n_out == 0:
                    continue

                if sp.issparse(Xnz):
                    in_pct = np.asarray(Xnz[mask_in, :].sum(axis=0)).ravel() / n_in
                    out_pct = np.asarray(Xnz[mask_out, :].sum(axis=0)).ravel() / n_out
                else:
                    in_pct = Xnz[mask_in, :].sum(axis=0) / n_in
                    out_pct = Xnz[mask_out, :].sum(axis=0) / n_out

                sub = df[df["group"] == g].copy()
                idx = var_index.get_indexer(sub["gene"].astype(str))
                valid = idx >= 0
                sub = sub[valid].copy()
                idx = idx[valid]
                sub["in_pct"] = in_pct[idx]
                sub["out_pct"] = out_pct[idx]
                sub = sub[(sub["in_pct"] >= float(minPct)) | (sub["out_pct"] >= float(minPct))]
                keep_chunks.append(sub)

            df = pd.concat(keep_chunks, ignore_index=True) if keep_chunks else pd.DataFrame()

        # 7) 过滤：onlyPos、logFC、FDR
        if onlyPos:
            df = df[df["logfc"] > 0]

        # 前端是“Log2 阈值”文案；Scanpy 返回的是自然对数 => 把 log2 阈值转成 ln
        lfc_cut = float(logfcThreshold) * np.log(2.0)
        df = df[df["logfc"].abs() >= lfc_cut]

        # [CHANGED] robust p-adjusted filtering without index alignment/reindex
        if "pval_adj" in df.columns:
            pvals = df["pval_adj"].to_numpy()
        else:
            pvals = np.ones(len(df), dtype=float)
        pvals = np.nan_to_num(pvals, nan=1.0)
        df = df[pvals <= float(pAdjCutoff)]

        # 排序 & 每组取 topN
        if not df.empty:
            df = df.sort_values(["group", "pval_adj", "logfc"], ascending=[True, True, False], na_position="last")
            if int(topN) > 0:
                df = df.groupby("group", as_index=False, group_keys=False).head(int(topN))

        # 8) 保存输出 + 打包前端需要的链接
        os.makedirs(DIFF_DIR, exist_ok=True)
        csv_name = f"differential_markers_{groupby}.csv"
        csv_path = os.path.join(DIFF_DIR, csv_name)
        df.to_csv(csv_path, index=False)

        # 每组一个 CSV 打包 ZIP（前端有这个按钮）
        zip_name = f"markers_by_group_{groupby}.zip"
        zip_path = os.path.join(DIFF_DIR, zip_name)
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for g, sub in df.groupby("group"):
                g_csv = f"markers_{groupby}_{str(g)}.csv"
                buf = io.StringIO()
                sub.to_csv(buf, index=False)
                zf.writestr(g_csv, buf.getvalue())

        preview = df.head(50).to_dict(orient="records") if not df.empty else []

        return {
            "message": "Differential analysis completed",
            "files": {
                "combined_csv": f"/api/differential/download?name={csv_name}",
                "by_group_zip": f"/api/differential/download?name={zip_name}",
            },
            "preview": preview,
            "n_genes_total": int(len(df)),
            "n_groups": int(df["group"].nunique()) if not df.empty else 0,
        }

    except Exception as e:
        import traceback
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.get("/download")
def diff_download(name: str):
    safe_name = os.path.basename(name)
    path = os.path.join(DIFF_DIR, name)
    if not os.path.exists(path):
        return JSONResponse(status_code=404, content={"error":"File not found"})
    
    mt = "application/zip" if name.endswith(".zip") else "text/csv"
    return FileResponse(path, media_type=mt, filename=name)

@router.post("/reset")
def differential_reset():
    """Clean up differential analysis artifacts"""
    removed = []
    if os.path.exists(DIFF_DIR):
        for fn in os.listdir(DIFF_DIR):
            p = os.path.join(DIFF_DIR, fn)
            try:
                if os.path.isdir(p):
                    shutil.rmtree(p, ignore_errors=True)
                else:
                    os.remove(p)
                removed.append(fn)
            except Exception:
                pass
    return {"removed": removed, "dir": DIFF_DIR}

@router.get("/status")
def diff_status():
    """
    Report last update time for differential-analysis artifacts + TTL.
    """
    try:
        paths = [
            os.path.join(DIFF_DIR, "input.h5ad"),
        ]
        if os.path.exists(DIFF_DIR):
            for fn in os.listdir(DIFF_DIR):
                paths.append(os.path.join(DIFF_DIR, fn))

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
