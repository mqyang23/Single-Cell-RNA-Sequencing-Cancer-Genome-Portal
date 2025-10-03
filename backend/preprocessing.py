# preprocessing.py  (Normalization-only, single H5AD download)
# --------------------------------------------------------------------------------------
# 仅做：QC -> normalize_total -> log1p
# - 归一化前保存原始计数到 adata.layers['counts']（日后若需可用）                 # [NOTE]
# - 归一化+log 后设置 adata.raw = adata.copy() 供下游（PCA/UMAP/DE）使用           # [NOTE]
# - 只导出 1 个文件：normalized_all.h5ad                                           # [CHANGED]
#
# 本次清理与调整：
#   1) 移除 HVG/scale 相关逻辑与参数（不再需要 n_top_hvg 等）                       # [REMOVED]
#   2) 移除 HVG CSV 与 MTX 三件套导出端点与实现                                     # [REMOVED]
#   3) 不再生成 processed.h5ad，仅保留 normalized_all.h5ad                         # [CHANGED]
#   4) /download 端点统一下载 normalized_all.h5ad                                   # [CHANGED]
#   5) /reset 仍清理历史残留（含旧文件名），但不会再产出这些文件                    # [NOTE]
# --------------------------------------------------------------------------------------

from fastapi import APIRouter, Form, File, UploadFile, Request
from fastapi.responses import FileResponse, JSONResponse  # [CHANGED] 移除 StreamingResponse
from typing import Optional
import os
import time
import shutil
import zipfile
import json
import io
import csv
import pandas as pd
import numpy as np
import scipy.sparse as sp
import scanpy as sc
import anndata as ad
from pathlib import Path

router = APIRouter(prefix="/preprocess", tags=["preprocessing"])

# Configuration
UPLOAD_DIR = os.getenv("UPLOAD_DIR", "./uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

# Helper
RESERVED_COL_NAMES = {"_index", "__index__"}

AUTO_PURGE_MINUTES = int(os.getenv("AUTO_PURGE_MINUTES", "20"))

# =============================
# Core preprocessing functions
# =============================

def sanitize_adata_for_h5ad(adata: ad.AnnData) -> ad.AnnData:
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
    if (path is None) == (file_like is None):
        raise ValueError("Provide exactly one of `path` or `file_like`.")

    def _iter_rows():
        if file_like is not None:
            text = io.TextIOWrapper(file_like, encoding="utf-8", errors="ignore", newline="")
            reader = csv.reader(text, delimiter="," if sep is None else sep)
            for row in reader:
                yield row
        else:
            with open(path, "r", encoding="utf-8") as f:
                reader = csv.reader(f, delimiter="," if sep is None else sep)
                for row in reader:
                    yield row

    row_iter = _iter_rows()
    header_row = next(row_iter)
    obs_names = [str(c).strip() for c in header_row[1:]]
    n_obs = len(obs_names)

    var_names = []
    data_list, row_indices, col_indices = [], [], []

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

def _fix_and_pick_10x_from_zip(zip_path: str, work_root: str) -> str:
    """
    解压 zip 并寻找标准 10x 三件套（支持 .gz 或未压缩）：
      - matrix.mtx(.gz), barcodes.tsv(.gz/.txt(.gz)), features.tsv(.gz/.txt(.gz))
    统一产出两套文件（为兼容不同 scanpy 版本的后缀推断）：
      1) 非压缩：matrix.mtx / barcodes.tsv / features.tsv
      2) 压缩版镜像：matrix.mtx.gz / barcodes.tsv.gz / features.tsv.gz
    返回包含这些文件的目录。
    """
    import gzip

    if os.path.exists(work_root):
        shutil.rmtree(work_root)
    os.makedirs(work_root, exist_ok=True)

    with zipfile.ZipFile(zip_path, "r") as z:
        z.extractall(work_root)

    candidates = []
    for root, _dirs, files in os.walk(work_root):
        if "__MACOSX" in root:
            continue

        def pick(patterns, suffixes):
            for f in files:
                lf = f.lower()
                if any(p in lf for p in patterns) and any(lf.endswith(s) for s in suffixes):
                    return os.path.join(root, f)
            return None

        mtx_file = pick(["matrix"], [".mtx", ".mtx.gz"])
        bar_file = pick(["barcode", "barcodes"], [".tsv", ".tsv.gz", ".txt", ".txt.gz"])
        feat_file = pick(["feature", "features", "gene", "genes"], [".tsv", ".tsv.gz", ".txt", ".txt.gz"])

        if mtx_file and bar_file and feat_file:
            candidates.append((root, mtx_file, bar_file, feat_file))

    if not candidates:
        raise ValueError("No valid 10x structure found in ZIP")

    base_dir, mtx_src, bar_src, feat_src = candidates[0]

    def ensure_plain(src_path: str) -> str:
        if src_path.endswith(".gz"):
            out_path = src_path[:-3]
            with gzip.open(src_path, "rb") as f_in, open(out_path, "wb") as f_out:
                shutil.copyfileobj(f_in, f_out)
            return out_path
        return src_path

    # 先得到非压缩版本
    mtx_plain  = ensure_plain(mtx_src)
    bar_plain  = ensure_plain(bar_src)
    feat_plain = ensure_plain(feat_src)

    # 复制为标准命名（非压缩）
    canon_mtx  = os.path.join(base_dir, "matrix.mtx")
    canon_bar  = os.path.join(base_dir, "barcodes.tsv")
    canon_feat = os.path.join(base_dir, "features.tsv")
    shutil.copyfile(mtx_plain,  canon_mtx)
    shutil.copyfile(bar_plain,  canon_bar)
    shutil.copyfile(feat_plain, canon_feat)

    # 再额外写一套 .gz 镜像，给某些 scanpy 版本使用
    def to_gz(src: str, dst_gz: str):
        with open(src, "rb") as f_in, gzip.open(dst_gz, "wb") as f_out:
            shutil.copyfileobj(f_in, f_out)

    to_gz(canon_mtx,  os.path.join(base_dir, "matrix.mtx.gz"))
    to_gz(canon_bar,  os.path.join(base_dir, "barcodes.tsv.gz"))
    to_gz(canon_feat, os.path.join(base_dir, "features.tsv.gz"))

    # 调试：列出目录
    try:
        print("[zip] listing", base_dir, "->", sorted(os.listdir(base_dir)), flush=True)
    except Exception:
        pass

    return base_dir

def qc_normalize_only(adata, min_genes, min_cells, max_counts, max_pct_mt):
    """
    只做：QC + normalize_total + log1p；不做 HVG/scale/PCA。
    """
    adata = adata.copy()

    # 计算 QC 指标并筛选
    adata.var["mt"] = adata.var_names.str.upper().str.startswith("MT-")
    sc.pp.calculate_qc_metrics(adata, qc_vars=["mt"], inplace=True)

    adata = adata[adata.obs["n_genes_by_counts"] >= min_genes, :]
    adata = adata[adata.obs["total_counts"] <= max_counts, :]
    adata = adata[adata.obs["pct_counts_mt"] < max_pct_mt, :]
    adata = adata[:, adata.var["n_cells_by_counts"] >= min_cells]

    # 保存原始计数（归一化前）
    if sp.issparse(adata.X):
        adata.layers["counts"] = adata.X.copy()
    else:
        adata.layers["counts"] = adata.X.astype(np.float32).copy()

    # 归一化 + log1p
    sc.pp.normalize_total(adata, target_sum=1e4)
    sc.pp.log1p(adata)

    # 统一 dtype
    adata.X = (adata.X.astype(np.float32) if sp.issparse(adata.X) else adata.X.astype(np.float32))

    return adata

def _read_metadata_to_df(path: str) -> pd.DataFrame:
    import os
    low = path.lower()
    ext = os.path.splitext(low)[1]
    if ext not in {".csv", ".tsv"}:
        raise ValueError("Only .csv or .tsv metadata is supported (ZIP/TXT not allowed).")

    sep = "," if ext == ".csv" else "\t"

    # 尝试多种常见编码，避免 UnicodeDecodeError
    encodings = ["utf-8-sig", "utf-8", "latin-1"]
    last_err = None
    for enc in encodings:
        try:
            df = pd.read_csv(
                path,
                sep=sep,
                engine="python",        # 容忍少量不规则
                dtype=str,              # 全列统一为字符串
                keep_default_na=False,  # 空串不当 NaN
                skip_blank_lines=True,  # 跳过空行
                quoting=csv.QUOTE_MINIMAL,
                encoding=enc,
            )
            return df
        except Exception as e:
            last_err = e
    # 全部失败再抛
    raise last_err


def _extract_root_series(s: pd.Series) -> pd.Series:
    s = s.astype(str).str.strip()
    cand = s.str.findall(r"[ACGTN]{8,}").str[-1]
    cand = cand.fillna(s)
    return cand.str.replace(r"-\d+$", "", regex=True)


# =============================
# API Endpoints
# =============================

@router.post("/upload")
async def upload_expression_matrix(
    input_type: str = Form("auto"),
    file: UploadFile = File(...),
):
    
    filename = file.filename or "upload.bin"
    filepath = os.path.join(UPLOAD_DIR, filename)
    with open(filepath, "wb") as f:
        shutil.copyfileobj(file.file, f)

    def write_temp(adata: ad.AnnData):
        out = os.path.join(UPLOAD_DIR, "temp.h5ad")
        sanitize_adata_for_h5ad(adata).write_h5ad(out)
        return {"n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars)}

    try:
        print(f"[upload] input_type={input_type}, filename={filename}", flush=True)
        low = filename.lower()

        if input_type == "mtx_zip" or (input_type == "auto" and low.endswith(".zip")):
            work_root = os.path.join(UPLOAD_DIR, f"tmp_zip_{os.path.splitext(os.path.basename(filename))[0]}")
            try:
                fixed_dir = _fix_and_pick_10x_from_zip(filepath, work_root)
                adata = sc.read_10x_mtx(fixed_dir)
                adata.var_names_make_unique()
                return write_temp(adata)
            except Exception:
                # 兼容：ZIP 中若是 CSV/TXT，改走稀疏流式构建
                try:
                    with zipfile.ZipFile(filepath, "r") as z:
                        names = [n for n in z.namelist() if n.lower().endswith((".csv", ".txt")) and "__macosx" not in n.lower()]
                        if names:
                            name = names[0]
                            with z.open(name) as f_like:
                                sep = "\t" if name.lower().endswith(".txt") else None
                                X, obs_names, var_names = _table_to_sparse_csr_stream(file_like=f_like, sep=sep)
                            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
                            adata.var_names_make_unique()
                            return write_temp(adata)
                except Exception:
                    pass
                raise
            finally:
                try:
                    shutil.rmtree(work_root)
                except Exception:
                    pass

        if low.endswith(".h5ad"):
            adata = sc.read_h5ad(filepath)
            return write_temp(adata)

        if low.endswith(".h5") or input_type == "h5":
            try:
                adata = sc.read_h5ad(filepath)
            except:
                adata = sc.read_10x_h5(filepath)
            return write_temp(adata)

        if low.endswith(".csv") or input_type == "csv":
            X, obs_names, var_names = _table_to_sparse_csr_stream(path=filepath, sep=None)
            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
            adata.var_names_make_unique()
            return write_temp(adata)

        if low.endswith(".txt") or input_type == "txt":
            X, obs_names, var_names = _table_to_sparse_csr_stream(path=filepath, sep="\t")
            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
            adata.var_names_make_unique()
            return write_temp(adata)

        return JSONResponse(status_code=400, content={"error": "Only .zip (10x/CSV/TXT), .h5, .h5ad, .csv, .txt are supported."})

    except Exception as e:
        import traceback
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@router.post("/upload-meta")
async def upload_metadata(file: UploadFile = File(...), id_col: str | None = Form(None)):
    stage = "start"
    try:
        print("[UPLOAD-META] exact-only mode", flush=True)

        # 1) 确认有 temp.h5ad
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        if not os.path.exists(h5ad_path):
            return JSONResponse(status_code=400, content={"error": "Please upload expression matrix first (no temp.h5ad found)."})

        # 2) 保存 metadata 文件
        meta_fn = file.filename or "metadata.csv"
        meta_path = os.path.join(UPLOAD_DIR, f"__meta_{meta_fn}")
        with open(meta_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        # 只允许 csv/tsv
        ext = os.path.splitext(meta_fn.lower())[1]
        if ext not in {".csv", ".tsv"}:
            return JSONResponse(status_code=400, content={"error": "Only .csv or .tsv metadata is supported."})

        # 3) 读 metadata
        df0 = _read_metadata_to_df(meta_path)
        df0.columns = df0.columns.map(lambda x: str(x).strip())
        print(f"[UPLOAD-META] meta shape={df0.shape}, cols={list(df0.columns)}", flush=True)
        if df0.shape[1] < 1:
            return JSONResponse(status_code=400, content={"error": "Empty metadata file"})

        # 4) 读 h5ad
        adata = sc.read_h5ad(h5ad_path)
        obs_full = pd.Index([str(x).strip() for x in adata.obs_names], name="cell_id")
        print(f"[UPLOAD-META] adata.n_obs={len(obs_full)}", flush=True)

        # 5) 选择 ID 列
        key = None
        if id_col and id_col in df0.columns:
            key = id_col
        if key is None:
            lowers = [c.lower() for c in df0.columns]
            for p in ["cell", "cell_id", "cellid", "barcode", "barcodes"]:
                if p in lowers:
                    key = df0.columns[lowers.index(p)]
                    break
        if key is None:
            key = df0.columns[0]
        print(f"[UPLOAD-META] using id_column={key}", flush=True)

        # 6) 精确匹配
        df_pre = df0.copy()
        df_pre[key] = df_pre[key].astype(str).str.strip()
        exact_mask = df_pre[key].isin(obs_full)
        matched_count = int(exact_mask.sum())
        print(f"[UPLOAD-META] exact matches = {matched_count} / {len(df_pre)}", flush=True)

        if matched_count == 0:
            return JSONResponse(status_code=400, content={"error": f"No exact matching cells found using column '{key}'"})

        df_matched = df_pre.loc[exact_mask].copy()
        df_matched.index = df_matched[key].values  # 用精确 cell ID 作为 index

        # 7) 选择非空列
        non_empty_cols = [c for c in df_matched.columns if c != key and not df_matched[c].isna().all()]
        if not non_empty_cols:
            return JSONResponse(status_code=400, content={"error": "No non-empty metadata columns found"})

        # 8) 去重 index（防止重复）
        dup_cnt = int(df_matched.index.duplicated(keep="first").sum())
        if dup_cnt > 0:
            print(f"[UPLOAD-META] WARNING: duplicate index={dup_cnt}; keeping first", flush=True)
            df_matched = df_matched[~df_matched.index.duplicated(keep="first")]

        # 9) join 到 obs
        adata.obs = adata.obs.join(df_matched[non_empty_cols], how="left")
        sanitize_adata_for_h5ad(adata).write_h5ad(h5ad_path)

        return {
            "path_used": "exact",
            "id_column_used": key,
            "matched_cells": matched_count,
            "total_cells": int(adata.n_obs),
            "added_columns": non_empty_cols,
            "note": "metadata joined into adata.obs (exact match only)"
        }

    except Exception as e:
        import traceback
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": f"[{stage}] {type(e).__name__}: {str(e)}"})

@router.get("/preview-obs")
def preview_obs(n_head: int = 5):
    try:
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        if not os.path.exists(h5ad_path):
            return JSONResponse(status_code=404, content={"error": "No uploaded file to preview (temp.h5ad not found)"})

        adata = sc.read_h5ad(h5ad_path)
        cols = list(map(str, adata.obs.columns))
        n_rows = int(adata.n_obs)
        head = adata.obs.head(max(1, n_head)).copy()
        head = head.astype(str)

        return {
            "columns": cols,
            "n_rows": n_rows,
            "n_cols": len(cols),
            "head": head.to_dict(orient="records"),
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/preview-meta")
async def preview_metadata(file: UploadFile = File(...), id_col: str | None = Form(None), n_head: int = Form(5)):
    try:
        meta_fn = file.filename or "metadata.csv"
        meta_path = os.path.join(UPLOAD_DIR, f"__meta_preview_{meta_fn}")
        with open(meta_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        # CHANGED: 只允许 .csv / .tsv
        ext = os.path.splitext(meta_fn.lower())[1]
        if ext not in {".csv", ".tsv"}:
            return JSONResponse(status_code=400, content={"error": "Only .csv or .tsv metadata is supported."})

        df = _read_metadata_to_df(meta_path)
        df.columns = df.columns.map(lambda x: str(x).strip())
        cols = list(map(str, df.columns))
        n_rows, n_cols = int(df.shape[0]), int(df.shape[1])

        chosen = None
        if id_col and id_col in df.columns:
            chosen = id_col
        if chosen is None:
            lowers = [c.lower() for c in df.columns]
            for p in ["barcode", "barcodes", "cell", "cell_id", "cellid"]:
                if p in lowers:
                    chosen = df.columns[lowers.index(p)]
                    break
        if chosen is None:
            chosen = df.columns[0]

        head_df = df.head(max(1, n_head)).copy()
        head_df = head_df.astype(str)
        head_rows = head_df.to_dict(orient="records")

        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        match_rate = None
        matched_rows = None

        if os.path.exists(h5ad_path) and chosen in df.columns:
            adata = sc.read_h5ad(h5ad_path)
            obs_full = pd.Index([str(x).strip() for x in adata.obs_names], name="cell_id")

            root_to_full = {}
            _obs_series = pd.Series(list(obs_full))
            obs_root = _extract_root_series(_obs_series)
            for r, fb in zip(obs_root, obs_full):
                if r not in root_to_full:
                    rtf = root_to_full.setdefault(r, fb)

            df_temp = df.copy()
            df_temp[chosen] = df_temp[chosen].astype(str).str.strip()
            meta_root = _extract_root_series(df_temp[chosen])

            matched_count = sum(1 for mr in meta_root if mr in root_to_full)
            match_rate = round(matched_count / len(df) * 100, 1)
            matched_rows = matched_count

        return {
            "columns": cols,
            "n_rows": n_rows,
            "n_cols": n_cols,
            "head": head_rows,
            "inferred_id_column": chosen,
            "match_rate": match_rate,
            "matched_rows": matched_rows,
        }

    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})


@router.get("/preview")
def preview_uploaded(n_obs_head: int = 5, n_vars_head: int = 5):
    try:
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        if not os.path.exists(h5ad_path):
            return JSONResponse(status_code=404, content={"error": "No uploaded file to preview"})

        adata = sc.read_h5ad(h5ad_path)
        n_obs = int(adata.n_obs)
        n_vars = int(adata.n_vars)
        file_mb = round(os.path.getsize(h5ad_path) / (1024 * 1024), 2)

        r = min(n_obs_head, n_obs)
        c = min(n_vars_head, n_vars)
        sub = adata[:r, :c].X
        if sp.issparse(sub):
            sub = sub.toarray()
        matrix_head = np.round(sub.astype(float), 3).tolist()

        cell_names = [str(x) for x in adata.obs_names[:r].tolist()]
        gene_names = [str(x) for x in adata.var_names[:c].tolist()]

        return {
            "n_obs": n_obs,
            "n_vars": n_vars,
            "file_mb": file_mb,
            "cell_names": cell_names,
            "gene_names": gene_names,
            "matrix_head": matrix_head,
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/run")
async def run_preprocessing(request: Request):
    stage = "start"

    def coerce_int(name, v, default):
        # v 可能是 None / "" / "undefined" / "null" / "5" / "5.0"
        if v is None:
            return int(default)
        s = str(v).strip().lower()
        if s == "" or s in {"undefined", "null", "nan"}:
            return int(default)
        try:
            return int(float(s))
        except Exception:
            raise ValueError(f"Invalid value for '{name}': {v!r}")

    try:
        stage = "read_body"
        form = {}
        # 既兼容 multipart/form-data，也兼容 application/json
        ct = (request.headers.get("content-type") or "").lower()
        if "multipart/form-data" in ct or "application/x-www-form-urlencoded" in ct:
            form = dict((await request.form()).items())
        else:
            try:
                form = await request.json()
            except Exception:
                form = {}

        # 打印你传了什么键，方便你在 pm2 logs 里确认
        print("[/run] received keys:", list(form.keys()), flush=True)

        # 兼容多种别名（防止前端键名拼写不一致）
        def pick(d, names, default):
            for k in names:
                if k in d:
                    return coerce_int(k, d[k], default)
            return int(default)

        mg  = pick(form, ["min_genes", "minGenes", "min_genes_per_cell", "minGenesPerCell"], 200)
        mnc = pick(form, ["min_cells", "minCells", "min_cells_per_gene", "minCellsPerGene"], 3)
        mxc = pick(form, ["max_counts", "maxCounts", "max_total_counts", "maxTotalCountsPerCell"], 25000)
        mmt = pick(form, ["max_pct_mt", "maxPctMt", "max_mito", "maxMitochondrialGenes"], 5)

        stage = "load_temp_h5ad"
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        if not os.path.exists(h5ad_path):
            raise FileNotFoundError("temp.h5ad not found (please upload first)")
        adata0 = sc.read_h5ad(h5ad_path)

        stage = "sanitize_input"
        adata0 = sanitize_adata_for_h5ad(adata0)

        stage = "qc_normalize_log"
        before = {"n_obs": int(adata0.n_obs), "n_vars": int(adata0.n_vars)}
        adata_norm_all = qc_normalize_only(
            adata0, min_genes=mg, min_cells=mnc, max_counts=mxc, max_pct_mt=mmt
        )
        after_qc = {"n_obs": int(adata_norm_all.n_obs), "n_vars": int(adata_norm_all.n_vars)}

        stage = "set_raw"
        adata_norm_all.raw = adata_norm_all.copy()

        stage = "write_normalized_all"
        outp = os.path.join(UPLOAD_DIR, "normalized_all.h5ad")
        sanitize_adata_for_h5ad(adata_norm_all).write_h5ad(outp)

        return {
            "before": before,
            "after_qc": after_qc,
            "after": {"n_obs": int(adata_norm_all.n_obs), "n_vars": int(adata_norm_all.n_vars)},
        }

    except Exception as e:
        import traceback
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": f"[{stage}] {type(e).__name__}: {str(e)}"})

@router.get("/preview_normalized_all")
def preview_normalized_all(n_obs_head: int = 5, n_vars_head: int = 5):
    try:
        path = os.path.join(UPLOAD_DIR, "normalized_all.h5ad")
        if not os.path.exists(path):
            return JSONResponse(status_code=404, content={"error": "No normalized_all file found"})

        adata = sc.read_h5ad(path)
        n_obs = int(adata.n_obs)
        n_vars = int(adata.n_vars)
        file_mb = round(os.path.getsize(path) / (1024 * 1024), 2)

        r = min(n_obs_head, n_obs)
        c = min(n_vars_head, n_vars)
        sub = adata[:r, :c].X
        if sp.issparse(sub):
            sub = sub.toarray()
        matrix_head = np.round(sub.astype(float), 3).tolist()

        cell_names = [str(x) for x in adata.obs_names[:r].tolist()]
        gene_names = [str(x) for x in adata.var_names[:c].tolist()]

        return {
            "n_obs": n_obs,
            "n_vars": n_vars,
            "file_mb": file_mb,
            "cell_names": cell_names,
            "gene_names": gene_names,
            "matrix_head": matrix_head,
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})


@router.get("/download")
def download_normalized_all_h5ad():  # [CHANGED] 统一 /download 为 normalized_all.h5ad
    path = os.path.join(UPLOAD_DIR, "normalized_all.h5ad")
    if os.path.exists(path):
        return FileResponse(path, media_type="application/octet-stream", filename="normalized_all.h5ad")
    return JSONResponse(status_code=404, content={"error": "No normalized_all.h5ad found"})


@router.post("/reset")
def reset_uploaded():
    removed = []
    for fn in [
        "temp.h5ad",
        "normalized_all.h5ad",
    ]:
        p = os.path.join(UPLOAD_DIR, fn)
        if os.path.exists(p):
            os.remove(p)
            removed.append(fn)
    return {"removed": removed}

@router.get("/status")
def preprocess_status():
    """
    返回 preprocess 相关文件的最后更新时间（秒级 epoch）以及 TTL。
    """
    try:
        paths = [
            os.path.join(UPLOAD_DIR, "temp.h5ad"),
            os.path.join(UPLOAD_DIR, "normalized_all.h5ad"),
        ]
        # metadata 临时文件
        for fn in os.listdir(UPLOAD_DIR):
            if fn.startswith("__meta"):
                paths.append(os.path.join(UPLOAD_DIR, fn))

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

