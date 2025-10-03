# main.py  — scRNA-seq web backend (FULL FILE)

from fastapi import FastAPI, Query, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from typing import List, Optional, Dict
from bson import ObjectId
from fastapi.middleware.cors import CORSMiddleware
from datetime import datetime, timedelta
import re
from dotenv import load_dotenv
from pathlib import Path
import os

import zipfile
import shutil
import json
app = FastAPI(
    title="scRNA-seq Dataset API",
    description="API for accessing single-cell RNA sequencing cancer datasets",
    version="1.0.0",
    root_path="/api"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

#load_dotenv()
env_path = Path(__file__).parent / ".env"
load_dotenv(dotenv_path=env_path)
MONGO_URI = os.getenv("MONGO_URI")
client = AsyncIOMotorClient(MONGO_URI)
db = client["scRNA-DB"]
collection = db["Cancer_datasets"]

def format_dataset(dataset: dict) -> dict:
    if not dataset:
        return {}
    dataset["_id"] = str(dataset["_id"])
    return {
        "_id": dataset["_id"],
        "geoId": dataset.get("geoId", "Unknown"),
        "geoUrl": dataset.get("geoUrl", "No URL available"),
        "title": dataset.get("title", "Untitled"),
        "cancerType": dataset.get("cancerType", "Unknown"),
        "cancerTypeAbbr": dataset.get("cancerTypeAbbr", "Unknown"),
        "primarySite": dataset.get("primarySite", "Unknown"),
        "sampleSize": dataset.get("sampleSize", "N/A"),
        "summary": dataset.get("summary", "No summary available"),
        "publicationDate": dataset.get("publicationDate", "Unknown"),
        "platform": dataset.get("platform", "N/A"),
        "score": dataset.get("score", None)
    }

@app.get("/ping")
def ping():
    return {"status": "ok"}

@app.get("/datasets", response_model=List[dict])
async def get_datasets(
    query: Optional[str] = Query(None),
    cancer_type: Optional[str] = Query(None),
    primary_site: Optional[str] = Query(None),
    min_samples: Optional[int] = Query(None),
    max_samples: Optional[int] = Query(None),
    time_range: Optional[str] = Query(None),
    sort_by: Optional[str] = Query("score"),
    sort_order: Optional[str] = Query("desc"),
    skip: Optional[int] = Query(0),
    limit: Optional[int] = Query(None)
):
    try:
        filter_query = build_filter_query(query, cancer_type, primary_site, min_samples, max_samples, time_range)
        sort_direction = -1 if sort_order == "desc" else 1
        sort_config = [(sort_by, sort_direction)]

        cursor = collection.find(filter_query).sort(sort_config)
        if skip:
            cursor = cursor.skip(skip)
        if limit is not None:
            cursor = cursor.limit(limit)

        datasets = await cursor.to_list(length=None)
        return [format_dataset(dataset) for dataset in datasets]

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/datasets/count")
async def get_dataset_count(
    query: Optional[str] = Query(None),
    cancer_type: Optional[str] = Query(None),
    primary_site: Optional[str] = Query(None),
    min_samples: Optional[int] = Query(None),
    max_samples: Optional[int] = Query(None),
    time_range: Optional[str] = Query(None)
):
    try:
        filter_query = build_filter_query(query, cancer_type, primary_site, min_samples, max_samples, time_range)
        count = await collection.count_documents(filter_query)
        return {"count": count}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

def build_filter_query(query, cancer_type, primary_site, min_samples, max_samples, time_range):
    filter_query = {}

    if query and len(query) == 24 and all(c in '0123456789abcdefABCDEF' for c in query):
        try:
            filter_query["_id"] = ObjectId(query)
        except:
            filter_query["$or"] = build_text_query(query)
    elif query:
        filter_query["$or"] = build_text_query(query)

    if cancer_type:
        cancer_type_list = cancer_type.split(",")
        filter_query["cancerType"] = {"$in": cancer_type_list}

    if primary_site:
        cleaned_site = re.sub(r"\b(cancer|tumor|carcinoma|neoplasm|malignancy|adenocarcinoma)s?\b", "", primary_site, flags=re.IGNORECASE)
        cleaned_site = cleaned_site.strip()
        filter_query["primarySite"] = {"$regex": cleaned_site, "$options": "i"}

    if min_samples is not None or max_samples is not None:
        sample_filter = {}
        if min_samples is not None:
            sample_filter["$gte"] = min_samples
        if max_samples is not None:
            sample_filter["$lte"] = max_samples
        filter_query["sampleSize"] = sample_filter

    if time_range:
        now = datetime.now()
        if time_range == "week":
            date_filter = now - timedelta(days=7)
        elif time_range == "month":
            date_filter = now - timedelta(days=30)
        elif time_range == "year":
            date_filter = now - timedelta(days=365)
        elif time_range == "3years":
            date_filter = now - timedelta(days=365 * 3)
        elif time_range == "5years":
            date_filter = now - timedelta(days=365 * 5)
        else:
            date_filter = None

        if date_filter:
            filter_query["publicationDate"] = {"$gte": date_filter.strftime("%Y/%m/%d")}

    return filter_query

def build_text_query(query):
    return [
        {"title": {"$regex": query, "$options": "i"}},
        {"summary": {"$regex": query, "$options": "i"}},
        {"cancerType": {"$regex": query, "$options": "i"}},
        {"primarySite": {"$regex": query, "$options": "i"}},
        {"geoId": {"$regex": query, "$options": "i"}}
    ]

@app.get("/dataset/{dataset_id}")
async def get_dataset(dataset_id: str):
    try:
        try:
            object_id = ObjectId(dataset_id)
            dataset = await collection.find_one({"_id": object_id})
        except:
            dataset = await collection.find_one({"geoId": dataset_id})

        if not dataset:
            raise HTTPException(status_code=404, detail="Dataset not found")
        return format_dataset(dataset)
    except Exception as e:
        if isinstance(e, HTTPException):
            raise e
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/datasets/statistics")
async def get_filtered_statistics(
    query: Optional[str] = Query(None),
    cancer_type: Optional[str] = Query(None),
    primary_site: Optional[str] = Query(None)
):
    try:
        filter_query = build_filter_query(query, cancer_type, primary_site, None, None, None)

        count = await collection.count_documents(filter_query)

        pipeline_samples = [
            {"$match": filter_query},
            {"$group": {"_id": None, "totalSamples": {"$sum": "$sampleSize"}}}
        ]
        result = await collection.aggregate(pipeline_samples).to_list(length=1)
        total_samples = result[0]["totalSamples"] if result else 0

        pipeline_ct = [
            {"$match": filter_query},
            {"$group": {"_id": "$cancerType", "count": {"$sum": 1}}},
            {"$sort": {"count": -1}},
            {"$limit": 3}
        ]
        top_cancer_types = await collection.aggregate(pipeline_ct).to_list(length=3)

        return {
            "count": count,
            "totalSamples": total_samples,
            "topCancerTypes": top_cancer_types
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/statistics")
async def get_statistics():
    try:
        total_datasets = await collection.count_documents({})

        pipeline_samples = [
            {"$group": {"_id": None, "totalSamples": {"$sum": "$sampleSize"}}}
        ]
        result = await collection.aggregate(pipeline_samples).to_list(length=1)
        total_samples = result[0]["totalSamples"] if result else 0

        thirty_days_ago = (datetime.now() - timedelta(days=30)).strftime("%Y/%m/%d")
        recent_datasets = await collection.count_documents({
            "publicationDate": {"$gte": thirty_days_ago}
        })

        pipeline_ps = [
            {"$match": {"primarySite": {"$exists": True, "$ne": None}}},
            {"$group": {"_id": "$primarySite", "count": {"$sum": 1}}},
            {"$sort": {"count": -1}}
        ]
        primary_site_data = await collection.aggregate(pipeline_ps).to_list(length=None)

        primary_site_distribution = {
            item["_id"]: item["count"]
            for item in primary_site_data if item["_id"]
        }

        return {
            "totalDatasets": total_datasets,
            "totalSamples": total_samples,
            "recentDatasets": recent_datasets,
            "primarySiteDistribution": primary_site_distribution
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/search/suggestions")
async def get_search_suggestions(
    query: str = Query(...),
    field: str = Query(...)
):
    try:
        if field not in ["cancerType", "primarySite"]:
            raise HTTPException(status_code=400, detail="Invalid field for suggestions")
        pipeline = [
            {"$match": {field: {"$regex": query, "$options": "i"}}},
            {"$group": {"_id": f"${field}"}},
            {"$limit": 10}
        ]
        suggestions = await collection.aggregate(pipeline).to_list(length=None)
        return [s["_id"] for s in suggestions if s["_id"]]
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))



# ===== Below: Preprocessing / Visualization / Differential =====
from fastapi import UploadFile, File, Form
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
import scanpy as sc
import pandas as pd
import h5py, zipfile, shutil, os, io, gzip, json
import scipy.sparse as sp
import anndata as ad
import numpy as np
from scipy.io import mmwrite
from pandas.api.types import is_bool_dtype, is_integer_dtype, is_float_dtype, is_numeric_dtype
from typing import Optional, Tuple
import csv  # NEW: for streaming CSV/TXT parsing

UPLOAD_DIR = "uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True)

# ---------- Streaming sparse reader (CSV/TXT -> CSR, zero-copy for zeros) ----------
def _table_to_sparse_csr_stream(
    path: Optional[str] = None,
    *,
    file_like: Optional[io.BufferedReader] = None,
    sep: Optional[str] = None,       # None => comma; "\t" => tab
    float_dtype=np.float32,
):
    """
    Memory-safe streaming reader for dense text tables into sparse CSR.
    Expected layout: rows=genes, columns=cells; first row = header with cell names, first column = gene names.
    Returns: (X, obs_names, var_names), where X is cells x genes (CSR).
    Works with either `path` or `file_like` (e.g., ZipFile.open()).
    """
    if (path is None) == (file_like is None):
        raise ValueError("Provide exactly one of `path` or `file_like`.")

    # Prepare CSV reader
    def _iter_rows():
        if file_like is not None:
            # Wrap binary stream to text stream
            text = io.TextIOWrapper(file_like, encoding="utf-8", errors="ignore", newline="")
            reader = csv.reader(text, delimiter=("\t" if sep == "\t" else ","))
            for row in reader:
                yield row
        else:
            with open(path, "r", encoding="utf-8", errors="ignore", newline="") as fh:
                reader = csv.reader(fh, delimiter=("\t" if sep == "\t" else ","))
                for row in reader:
                    yield row

    it = _iter_rows()
    header = next(it, None)
    if header is None or len(header) < 2:
        raise ValueError("Header is empty or missing barcode columns.")
    obs_names = [str(c) for c in header[1:]]

    rows, cols, data = [], [], []
    var_names = []
    row_idx = 0

    # Fast zero checks for common strings
    ZERO_STR = {"0", "0.0", "0.", ".0", "0e0", "0E0"}

    for fields in it:
        if not fields:
            continue
        gene = fields[0].strip() if fields[0] is not None else ""
        var_names.append(gene if gene != "" else f"gene_{row_idx}")

        # iterate over numeric columns
        for j, val in enumerate(fields[1:]):
            if not val:
                continue
            s = val.strip()
            if s in ZERO_STR:
                continue
            try:
                x = float(s)
            except Exception:
                continue
            if x != 0.0:
                rows.append(row_idx)
                cols.append(j)
                data.append(float_dtype(x))
        row_idx += 1

    n_rows = row_idx
    n_cols = len(obs_names)
    X = sp.coo_matrix(
        (np.asarray(data, dtype=float_dtype),
         (np.asarray(rows, dtype=np.int64), np.asarray(cols, dtype=np.int64))),
        shape=(n_rows, n_cols),
        dtype=float_dtype
    ).tocsr()

    # Return as cells x genes
    return X.T, obs_names, var_names

# ---------- 10x h5 robust reader ----------
def read_10x_h5_robust(path: str) -> ad.AnnData:
    with h5py.File(path, "r") as f:
        grp = f["matrix"]
        data = grp["data"][:]
        indices = grp["indices"][:]
        indptr = grp["indptr"][:]
        shape = grp["shape"][:]
        X = sp.csr_matrix((data, indices, indptr), shape=shape)

        if "features" in grp and "name" in grp["features"]:
            var_names = grp["features"]["name"][:]
        elif "gene_names" in grp:
            var_names = grp["gene_names"][:]
        else:
            raise ValueError("Cannot find gene names in 10x h5")

        barcodes = grp["barcodes"][:]

    var_names = [v.decode() if isinstance(v, (bytes, bytearray)) else str(v) for v in var_names]
    obs_names = [b.decode() if isinstance(b, (bytes, bytearray)) else str(b) for b in barcodes]

    obs = pd.DataFrame(index=obs_names)
    var = pd.DataFrame(index=var_names)

    adata = ad.AnnData(X=X, obs=obs, var=var)
    adata.var_names_make_unique()
    return adata

# ---------- QC + normalize ----------
def qc_normalize_only(adata, min_genes, min_cells, max_counts, max_pct_mt):
    adata = adata.copy()
    adata.var["mt"] = adata.var_names.str.upper().str.startswith("MT-")
    sc.pp.calculate_qc_metrics(adata, qc_vars=["mt"], inplace=True)
    adata = adata[adata.obs["n_genes_by_counts"] >= min_genes, :]
    adata = adata[adata.obs["total_counts"] <= max_counts, :]
    adata = adata[adata.obs["pct_counts_mt"] < max_pct_mt, :]
    adata = adata[:, adata.var["n_cells_by_counts"] >= min_cells]
    sc.pp.normalize_total(adata, target_sum=1e4)
    sc.pp.log1p(adata)
    adata.X = (adata.X.astype(np.float32) if sp.issparse(adata.X) else adata.X.astype(np.float32))
    return adata

# ---------- H5AD write-safety ----------
RESERVED_COL_NAMES = {"_index", "__index__"}

def sanitize_adata_for_h5ad(adata: ad.AnnData) -> ad.AnnData:
    def _is_scalar(x):
        return (x is None) or np.isscalar(x)

    def _stringify_non_scalar(x):
        if _is_scalar(x):
            return x
        try:
            # 序列/数组 -> 逗号拼接；字典 -> JSON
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
    adata.obs.index   = adata.obs.index.map(str)
    adata.var.index   = adata.var.index.map(str)

    obs_ren = {c: f"{c}_meta" for c in adata.obs.columns if c in RESERVED_COL_NAMES}
    var_ren = {c: f"{c}_meta" for c in adata.var.columns if c in RESERVED_COL_NAMES}
    if obs_ren: adata.obs.rename(columns=obs_ren, inplace=True)
    if var_ren: adata.var.rename(columns=var_ren, inplace=True)

    for c in list(adata.obs.columns):
        s = adata.obs[c]
        if is_bool_dtype(s) or is_integer_dtype(s) or is_float_dtype(s) or is_numeric_dtype(s):
            continue
        s2 = s.apply(_stringify_non_scalar).astype(object)
        s2[pd.isna(s2)] = None
        adata.obs[c] = s2

    for c in list(adata.var.columns):
        s = adata.var[c]
        if is_bool_dtype(s) or is_integer_dtype(s) or is_float_dtype(s) or is_numeric_dtype(s):
            continue
        s2 = s.apply(_stringify_non_scalar).astype(object)
        s2[pd.isna(s2)] = None
        adata.var[c] = s2

    return adata

# ---------- 10x-in-zip helpers ----------
def _is_10x_file_set(files: list[str]) -> bool:
    names = [n.lower() for n in files]
    has_mtx = any(n.endswith(("matrix.mtx", "matrix.mtx.gz")) for n in names)
    has_barcodes = any(n.endswith(("barcodes.tsv", "barcodes.tsv.gz")) for n in names)
    has_features = any(n.endswith(("features.tsv", "features.tsv.gz", "genes.tsv", "genes.tsv.gz")) for n in names)
    return has_mtx and has_barcodes and has_features

def _fix_and_pick_10x_from_zip(zip_path: str, work_root: str) -> str:
    if os.path.exists(work_root):
        shutil.rmtree(work_root)
    os.makedirs(work_root, exist_ok=True)

    with zipfile.ZipFile(zip_path, "r") as z:
        z.extractall(work_root)

    def is_gz(p: str) -> bool:
        return p.lower().endswith(".gz")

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

        mtx = pick(["matrix"], [".mtx", ".mtx.gz"])
        bar = pick(["barcode"], [".tsv", ".tsv.gz"])
        feat = pick(["feature", "genes"], [".tsv", ".tsv.gz"])
        if mtx and bar and feat:
            candidates.append((root, mtx, bar, feat))

    if not candidates:
        raise ValueError("ZIP does not contain a 10x file set.")

    _root, mtx, bar, feat = candidates[0]

    fixed = os.path.join(work_root, "fixed_10x")
    os.makedirs(fixed, exist_ok=True)

    mtx_dst = os.path.join(fixed, "matrix.mtx" + (".gz" if is_gz(mtx) else ""))
    bar_dst = os.path.join(fixed, "barcodes.tsv" + (".gz" if is_gz(bar) else ""))
    feat_dst = os.path.join(fixed, "features.tsv" + (".gz" if is_gz(feat) else ""))

    shutil.copy2(mtx, mtx_dst)
    shutil.copy2(bar, bar_dst)
    shutil.copy2(feat, feat_dst)

    return fixed

# ---------- Upload expression ----------
@app.post("/preprocess/upload")
async def upload_expression_matrix(
    input_type: str = Form("auto"),  # auto | h5 | csv | mtx_zip | txt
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

        # 10x ZIP (first try as 10x; if auto+zip且非10x，则尝试 CSV/TXT 稀疏读)
        if input_type == "mtx_zip" or (input_type == "auto" and low.endswith(".zip")):
            work_root = os.path.join(UPLOAD_DIR, f"tmp_zip_{os.path.splitext(os.path.basename(filename))[0]}")
            try:
                fixed_dir = _fix_and_pick_10x_from_zip(filepath, work_root)
                adata = sc.read_10x_mtx(fixed_dir)
                adata.var_names_make_unique()
                return write_temp(adata)
            except Exception:
                # auto 模式：不是 10x，就尝试 zip 内 CSV/TXT 稀疏读（流式）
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

        # H5/H5AD
        if low.endswith(".h5ad"):
            adata = sc.read_h5ad(filepath)
            return write_temp(adata)

        if low.endswith(".h5") or input_type == "h5":
            try:
                adata = sc.read_h5ad(filepath)
            except Exception:
                try:
                    adata = sc.read_10x_h5(filepath); adata.var_names_make_unique()
                except Exception:
                    adata = read_10x_h5_robust(filepath)
            return write_temp(adata)

        # CSV（流式稀疏）
        if low.endswith(".csv") or input_type == "csv":
            X, obs_names, var_names = _table_to_sparse_csr_stream(path=filepath, sep=None)
            adata = ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
            adata.var_names_make_unique()
            return write_temp(adata)

        # TXT（流式稀疏）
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

# ---------- Metadata upload & join ----------
def _normalize_barcode(x: str) -> str:
    s = str(x).strip()
    return s if "-" in s else (s + "-1")

def _read_metadata_to_df(path: str) -> pd.DataFrame:
    low = path.lower()
    if low.endswith(".zip"):
        with zipfile.ZipFile(path, "r") as z:
            names = [n for n in z.namelist()
                     if n.lower().endswith((".csv", ".tsv", ".txt", ".csv.gz", ".tsv.gz", ".txt.gz"))
                     and "__macosx" not in n.lower()]
            if not names:
                raise ValueError("No CSV/TSV/TXT found in ZIP")
            with z.open(names[0]) as f:
                return pd.read_csv(f, sep=None, engine="python")
    return pd.read_csv(path, sep=None, engine="python")

@app.post("/preprocess/upload-meta")
async def upload_metadata(file: UploadFile = File(...), id_col: str | None = Form(None)):
    try:
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        if not os.path.exists(h5ad_path):
            return JSONResponse(status_code=400, content={"error": "Please upload expression matrix first (no temp.h5ad found)."})

        # 保存上传的 metadata
        meta_fn = file.filename or "metadata.csv"
        meta_path = os.path.join(UPLOAD_DIR, f"__meta_{meta_fn}")
        with open(meta_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        df0 = _read_metadata_to_df(meta_path)
        if df0.shape[1] < 1:
            return JSONResponse(status_code=400, content={"error": "Empty metadata file"})

        # 读取 adata
        adata = sc.read_h5ad(h5ad_path)
        obs_full = pd.Index([str(x).strip() for x in adata.obs_names], name="cell_id")

        # 提取“根条形码”
        def _extract_root_series(s: pd.Series) -> pd.Series:
            s = s.astype(str).str.strip()
            cand = s.str.findall(r"[ACGTN]{8,}").str[-1]
            cand = cand.fillna(s)
            return cand.str.replace(r"-\d+$", "", regex=True)

        # root -> full 映射
        root_to_full = {}
        _obs_series = pd.Series(list(obs_full))
        obs_root = _extract_root_series(_obs_series)
        for r, fb in zip(obs_root, obs_full):
            if r not in root_to_full:
                root_to_full[r] = fb

        # 选择/推断 ID 列
        cols_lower = [str(c).lower() for c in df0.columns]
        key = None
        if id_col and id_col in df0.columns:
            key = id_col
        if key is None:
            for p in ["barcode", "barcodes", "cell", "cell_id", "cellid"]:
                if p in cols_lower:
                    key = df0.columns[cols_lower.index(p)]
                    break
        if key is None:
            key = df0.columns[0]

        # —— 在“重排之前”完成匹配与非空列判断（避免索引不对齐）——
        df_pre = df0.copy()
        meta_root = _extract_root_series(df_pre[key])
        idx_pre = meta_root.map(root_to_full)
        matched_pre = idx_pre.notna()
        matched = int(matched_pre.sum())
        total_rows = int(len(idx_pre))
        match_rate = round((matched / total_rows), 4) if total_rows else 0.0

        # 兜底：根条形码 0 命中时，尝试全名精确匹配（同样在“重排前”完成）
        if matched == 0:
            exact = df_pre[key].astype(str).str.strip()
            idx_pre = exact.where(exact.isin(obs_full), np.nan)
            matched_pre = idx_pre.notna()
            matched = int(matched_pre.sum())
            total_rows = int(len(idx_pre))
            match_rate = round((matched / total_rows), 4) if total_rows else 0.0

        # 候选列：去掉 ID 列
        candidate_cols = [c for c in df_pre.columns if str(c) != str(key)]

        # 把空字符串/纯空白也视为缺失，只在“匹配成功的行”里检测是否有值
        def _is_effective(series: pd.Series) -> bool:
            if not matched_pre.any():
                return False
            s = series.loc[matched_pre.values]  # 这里用同长度布尔数组，避免索引对齐问题
            if s.empty:
                return False
            s = s.astype(str).str.strip().replace({"nan": "", "None": ""})
            return (s != "").any()

        non_empty_cols = [c for c in candidate_cols if _is_effective(df_pre[c])]

        # —— 真正按 obs 排序对齐后再 join（只选择上面判定的列）——
        df = df0.copy()
        meta_root2 = _extract_root_series(df[key])
        idx2 = meta_root2.map(root_to_full)
        if matched == 0:
            exact2 = df[key].astype(str).str.strip()
            idx2 = exact2.where(exact2.isin(obs_full), np.nan)

        df.index = idx2
        df = df[~df.index.duplicated(keep="first")]
        df = df.reindex(obs_full)

        before_cols = set(map(str, adata.obs.columns))
        meta_cols = [c for c in non_empty_cols if str(c) not in before_cols]

        # 将非标量安全字符串化
        def _is_scalar(x): return (x is None) or pd.isna(x) or np.isscalar(x)
        def _stringify_non_scalar(x):
            if _is_scalar(x): return x
            try:
                if isinstance(x, (list, dict, np.ndarray, set, tuple)):
                    if isinstance(x, np.ndarray): return ",".join(map(str, x.tolist()))
                    return ",".join(map(str, list(x))) if not isinstance(x, dict) else json.dumps(x)
            except Exception:
                return str(x)
            return x

        safe = df.copy()
        for c in meta_cols:
            if not all(_is_scalar(v) for v in safe[c].values):
                safe[c] = safe[c].map(_stringify_non_scalar)

        if meta_cols:
            adata.obs = adata.obs.join(safe[meta_cols])
            # 避免保留字冲突
            RESERVED = {"_index", "__index__"}
            for col in list(adata.obs.columns):
                if str(col) in RESERVED:
                    new_c = f"meta_{col}"; i = 1
                    while new_c in adata.obs.columns:
                        i += 1; new_c = f"meta_{col}_{i}"
                    adata.obs.rename(columns={col: new_c}, inplace=True)

        adata.write_h5ad(h5ad_path)

        return {
            "message": ("Metadata attached" if meta_cols else "No new columns to add (all duplicate or empty after matching)"),
            "n_obs": int(adata.n_obs),
            "n_vars": int(adata.n_vars),
            "meta_added": len(meta_cols),
            "added_columns": list(map(str, meta_cols)),
            "id_column_used": str(key),
            "matched_rows_in_meta": matched,
            "total_rows_in_meta": total_rows,
            "match_rate": match_rate
        }

    except Exception as e:
        import traceback
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})

# ---------- Metadata preview (NEW ENDPOINT) ----------
@app.get("/preprocess/preview-obs")
def preview_obs(n_head: int = 5):
    """
    返回 adata.obs 的列名 + 前 n_head 行（字符串化，便于前端表格展示）
    """
    try:
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        if not os.path.exists(h5ad_path):
            return JSONResponse(status_code=404, content={"error": "No uploaded file to preview (temp.h5ad not found)"})
        adata = sc.read_h5ad(h5ad_path)

        cols = list(map(str, adata.obs.columns))
        n_rows = int(adata.n_obs)
        head = adata.obs.head(max(1, n_head)).copy()
        # 字符串化，避免 dtype 引起的前端渲染问题
        head = head.astype(str)
        return {
            "columns": cols,
            "n_rows": n_rows,
            "n_cols": len(cols),
            "head": head.to_dict(orient="records")
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.post("/preprocess/preview-meta")
async def preview_metadata(file: UploadFile = File(...), id_col: str | None = Form(None), n_head: int = Form(5)):
    """
    只做“读取 + 预览”，不写入 adata：
      - 返回所有列名
      - 返回前 n_head 行（全部列）
      - 推断/回显 ID 列名
      - 若已存在 temp.h5ad，则给出与 obs 的匹配率
    """
    try:
        # 将上传的 meta 存入内存/临时文件读
        meta_fn = file.filename or "metadata.csv"
        meta_path = os.path.join(UPLOAD_DIR, f"__meta_preview_{meta_fn}")
        with open(meta_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        df = _read_metadata_to_df(meta_path)
        cols = list(map(str, df.columns))
        n_rows, n_cols = int(df.shape[0]), int(df.shape[1])

        # 推断/确认 ID 列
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

        # 预览前 n 行
        head_df = df.head(max(1, n_head)).copy()
        # 全部转字符串，避免前端渲染 dtype 问题
        head_df = head_df.astype(str)
        head_rows = head_df.to_dict(orient="records")

        # 计算匹配率（如果有 temp.h5ad）
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        match_rate = None
        matched_rows = None
        if os.path.exists(h5ad_path) and chosen in df.columns:
            adata = sc.read_h5ad(h5ad_path)
            obs_full = pd.Index([str(x).strip() for x in adata.obs_names], name="cell_id")

            def _extract_root_series(s: pd.Series) -> pd.Series:
                s = s.astype(str).str.strip()
                cand = s.str.findall(r"[ACGTN]{8,}").str[-1]
                cand = cand.fillna(s)
                root = cand.str.replace(r"-\d+$", "", regex=True)
                return root

            # root -> full
            root_map = {}
            _obs_series = pd.Series(list(obs_full))
            obs_root = _extract_root_series(_obs_series)
            for r, fb in zip(obs_root, obs_full):
                if r not in root_map:
                    root_map[r] = fb

            meta_root = _extract_root_series(df[chosen])
            idx_pre = meta_root.map(root_map)
            matched_rows = int(idx_pre.notna().sum())
            total_rows = int(len(idx_pre))
            match_rate = round(matched_rows / total_rows, 4) if total_rows else 0.0

        return {
            "columns": cols,
            "n_rows": n_rows,
            "n_cols": n_cols,
            "id_column_suggested": str(chosen),
            "head": head_rows,          # list[dict], 每项是该行的 {col:value}
            "match_rate": match_rate,   # 可能为 None（当还没上传表达矩阵时）
            "matched_rows": matched_rows
        }
    except Exception as e:
        import traceback
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})

# ---------- Preview / Run preprocessing ----------
@app.get("/preprocess/preview")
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
            "matrix_head": matrix_head
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.post("/preprocess/run")
def run_preprocessing(
    min_genes: int = Form(...),
    min_cells: int = Form(...),
    max_counts: int = Form(...),
    max_pct_mt: int = Form(...),
    n_top_hvg: int = Form(...)
):
    try:
        h5ad_path = os.path.join(UPLOAD_DIR, "temp.h5ad")
        adata0 = sc.read_h5ad(h5ad_path)
        sanitize_adata_for_h5ad(adata0)

        before = {"n_obs": int(adata0.n_obs), "n_vars": int(adata0.n_vars)}

        adata_norm_all = qc_normalize_only(
            adata0, min_genes=min_genes, min_cells=min_cells,
            max_counts=max_counts, max_pct_mt=max_pct_mt
        )
        after_qc = {"n_obs": int(adata_norm_all.n_obs), "n_vars": int(adata_norm_all.n_vars)}
        path_norm_all_h5ad = os.path.join(UPLOAD_DIR, "normalized_all.h5ad")
        sanitize_adata_for_h5ad(adata_norm_all).write_h5ad(path_norm_all_h5ad)

        from preprocess import preprocess_adata, zip_normalized_all  # keep your existing module
        adata_proc = preprocess_adata(
            adata0,
            min_genes=min_genes,
            min_cells=min_cells,
            max_counts=max_counts,
            max_pct_mt=max_pct_mt,
            n_top_hvg=n_top_hvg
        )
        after = {"n_obs": int(adata_proc.n_obs), "n_vars": int(adata_proc.n_vars)}
        hvg_count = int(adata_proc.n_vars)

        path_h5ad = os.path.join(UPLOAD_DIR, "processed.h5ad")
        sanitize_adata_for_h5ad(adata_proc).write_h5ad(path_h5ad)

        # HVG CSV（小矩阵才转 dense）
        path_hvg_csv = os.path.join(UPLOAD_DIR, "hvg_only.csv")
        Xh = adata_proc.X
        n_cells, n_genes = adata_proc.n_obs, adata_proc.n_vars
        if (n_cells * n_genes) <= 2e7:
            if sp.issparse(Xh):
                Xh = Xh.astype(np.float32).toarray()
            else:
                Xh = Xh.astype(np.float32)
            pd.DataFrame(Xh, index=adata_proc.obs_names, columns=adata_proc.var_names).to_csv(path_hvg_csv)
        else:
            path_hvg_csv = None

        # 全基因归一化矩阵 MTX + barcodes/features
        X_all = adata_norm_all.X
        if not sp.issparse(X_all):
            X_all = sp.csr_matrix(X_all)
        path_mtx = os.path.join(UPLOAD_DIR, "normalized_all.mtx")
        mmwrite(path_mtx, X_all)
        path_barcodes = os.path.join(UPLOAD_DIR, "barcodes.tsv")
        path_features = os.path.join(UPLOAD_DIR, "features.tsv")
        pd.Series(adata_norm_all.obs_names).to_csv(path_barcodes, index=False, header=False)
        pd.Series(adata_norm_all.var_names).to_csv(path_features, index=False, header=False)

        def mb(p): return round(os.path.getsize(p)/(1024*1024), 2) if os.path.exists(p) else None
        file_sizes = {
            "processed_h5ad_mb": mb(path_h5ad),
            "normalized_all_h5ad_mb": mb(path_norm_all_h5ad),
            "hvg_only_csv_mb": mb(path_hvg_csv),
            "normalized_all_mtx_mb": mb(path_mtx),
            "barcodes_tsv_mb": mb(path_barcodes),
            "features_tsv_mb": mb(path_features),
        }

        return {
            "message": "Preprocessing complete",
            "before": before,
            "after_qc": after_qc,
            "after": after,
            "params": {
                "min_genes": min_genes,
                "min_cells": min_cells,
                "max_counts": max_counts,
                "max_pct_mt": max_pct_mt,
                "n_top_hvg": n_top_hvg
            },
            "hvg_count": hvg_count,
            "file_sizes": file_sizes
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.get("/preprocess/preview_processed")
def preview_processed(n_obs_head: int = 5, n_vars_head: int = 5):
    try:
        path = os.path.join(UPLOAD_DIR, "processed.h5ad")
        if not os.path.exists(path):
            return JSONResponse(status_code=404, content={"error": "No processed file found"})
        adata = sc.read_h5ad(path)
        n_obs = int(adata.n_obs); n_vars = int(adata.n_vars)
        file_mb = round(os.path.getsize(path) / (1024*1024), 2)

        r = min(n_obs_head, n_obs); c = min(n_vars_head, n_vars)
        sub = adata[:r, :c].X
        if sp.issparse(sub): sub = sub.toarray()
        matrix_head = np.round(sub.astype(float), 3).tolist()

        cell_names = [str(x) for x in adata.obs_names[:r].tolist()]
        gene_names = [str(x) for x in adata.var_names[:c].tolist()]

        return {"n_obs": n_obs, "n_vars": n_vars, "file_mb": file_mb,
                "cell_names": cell_names, "gene_names": gene_names, "matrix_head": matrix_head}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.get("/preprocess/preview_normalized_all")
def preview_normalized_all(n_obs_head: int = 5, n_vars_head: int = 5):
    try:
        path = os.path.join(UPLOAD_DIR, "normalized_all.h5ad")
        if not os.path.exists(path):
            return JSONResponse(status_code=404, content={"error": "No normalized_all file found"})
        adata = sc.read_h5ad(path)
        n_obs = int(adata.n_obs); n_vars = int(adata.n_vars)
        file_mb = round(os.path.getsize(path) / (1024*1024), 2)

        r = min(n_obs_head, n_obs); c = min(n_vars_head, n_vars)
        sub = adata[:r, :c].X
        if sp.issparse(sub): sub = sub.toarray()
        matrix_head = np.round(sub.astype(float), 3).tolist()

        cell_names = [str(x) for x in adata.obs_names[:r].tolist()]
        gene_names = [str(x) for x in adata.var_names[:c].tolist()]

        return {"n_obs": n_obs, "n_vars": n_vars, "file_mb": file_mb,
                "cell_names": cell_names, "gene_names": gene_names, "matrix_head": matrix_head}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.get("/preprocess/download_full")
def download_normalized_all_h5ad():
    path = os.path.join(UPLOAD_DIR, "normalized_all.h5ad")
    if os.path.exists(path):
        return FileResponse(path, media_type="application/octet-stream", filename="normalized_all.h5ad")
    return JSONResponse(status_code=404, content={"error": "No normalized_all.h5ad found"})

@app.get("/preprocess/download")
def download_processed_file():
    path = os.path.join(UPLOAD_DIR, "processed.h5ad")
    if os.path.exists(path):
        return FileResponse(path, media_type="application/octet-stream", filename="processed.h5ad")
    return JSONResponse(status_code=404, content={"error": "No processed file found"})

@app.get("/preprocess/export/hvg_csv")
def export_hvg_csv():
    path = os.path.join(UPLOAD_DIR, "hvg_only.csv")
    if os.path.exists(path):
        return FileResponse(path, media_type="text/csv", filename="hvg_only.csv")
    return JSONResponse(status_code=404, content={"error": "No HVG CSV found"})

@app.post("/preprocess/reset")
def reset_uploaded():
    removed = []
    for fn in ["temp.h5ad","processed.h5ad","normalized_all.h5ad",
               "hvg_only.csv","normalized_all.mtx","barcodes.tsv","features.tsv"]:
        p = os.path.join(UPLOAD_DIR, fn)
        if os.path.exists(p):
            os.remove(p); removed.append(fn)
    return {"removed": removed}

@app.get("/preprocess/export/normalized_all_mtx")
def export_normalized_all_mtx():
    try:
        from preprocess import zip_normalized_all
        mem = zip_normalized_all(UPLOAD_DIR)
        mem.seek(0)
        return StreamingResponse(
            mem,
            media_type="application/zip",
            headers={"Content-Disposition": "attachment; filename=normalized_all_mtx.zip"}
        )
    except FileNotFoundError:
        return JSONResponse(status_code=404, content={"error": "No normalized-all files found"})
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

# ===== Visualization =====
from fastapi import Query as FQuery
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import cm
from matplotlib.lines import Line2D

VIZ_DIR = os.path.join(UPLOAD_DIR, "viz")
os.makedirs(VIZ_DIR, exist_ok=True)

def _save_embeddings_csv(adata: ad.AnnData, key: str, out_csv: str, col_prefix: str):
    if key not in adata.obsm:
        raise ValueError(f"{key} not found in adata.obsm")
    emb = adata.obsm[key]
    df = pd.DataFrame(emb, index=adata.obs_names)
    df.columns = [f"{col_prefix}{i+1}" for i in range(df.shape[1])]
    df.to_csv(out_csv)

@app.post("/visualization/use-processed")
def viz_use_processed():
    try:
        src = os.path.join(UPLOAD_DIR, "processed.h5ad")
        if not os.path.exists(src):
            return JSONResponse(status_code=404, content={"error": "No processed.h5ad found. Please run preprocessing first."})
        dst = os.path.join(VIZ_DIR, "input.h5ad")
        shutil.copyfile(src, dst)
        adata = sc.read_h5ad(dst)
        return {"n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars), "file_mb": round(os.path.getsize(dst)/(1024*1024), 2)}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

# ---------- Visualization: list obs columns for "color by" ----------
@app.get("/visualization/obs-columns")
def viz_obs_columns(
    max_unique: int = 50,
    include_module_scores: int = 1,  # 1=保留 module_score_* 数值列；0=完全不返回数值列
):
    """
    返回可用于“Color by obs / module score”的列：
      - 默认：仅非数值列，且基数 <= max_unique
      - 如果一个都没有，再回退到“聚类相关列”（leiden/louvain/cluster/...），
        即使是数字编码，只要类别数 2..max_unique 也放行
      - module_score_* / score_* 数值列作为例外可保留（方便着色模块分数）
      - 不再回退到“所有列”（避免把 QC 数值列暴露出来）
    """
    try:
        # 优先使用可视化页面的 h5ad
        candidates = [
            os.path.join(VIZ_DIR, "adata_pca.h5ad"),
            os.path.join(VIZ_DIR, "input.h5ad"),
            os.path.join(UPLOAD_DIR, "processed.h5ad"),
            os.path.join(UPLOAD_DIR, "temp.h5ad"),
        ]
        path = next((p for p in candidates if os.path.exists(p)), None)
        if not path:
            return JSONResponse(status_code=404, content={"columns": [], "error": "No h5ad found"})

        adata = sc.read_h5ad(path)
        cols_all = list(map(str, adata.obs.columns))

        keep: list[str] = []

        # 1) 非数值 + 基数限制
        for c in cols_all:
            s = adata.obs[c]
            if not pd.api.types.is_numeric_dtype(s):
                nuniq = int(pd.Series(s).nunique(dropna=True))
                if nuniq <= int(max_unique):
                    keep.append(c)

        # 例外：module score 数值列（允许在下拉里出现，以便着色）
        if include_module_scores:
            import re
            mod_rx = re.compile(r"^(module_score_|score_)", re.I)
            for c in cols_all:
                if mod_rx.match(c):
                    keep.append(c)

        # 2) 如果仍然没有可用列，回退到“聚类相关列”（即使是数值编码，只要类别数合适）
        if not keep:
            import re
            cluster_rx = re.compile(
                r"(leiden|louvain|cluster|clusters|seurat_clusters|cell_?type|celltype|annotation|anno|group|batch|sample)",
                re.I,
            )
            for c in cols_all:
                if cluster_rx.search(c):
                    s = adata.obs[c]
                    nuniq = int(pd.Series(s).nunique(dropna=True))
                    if 2 <= nuniq <= int(max_unique):
                        keep.append(c)

        # 去重并做“常用列优先”
        keep = list(dict.fromkeys(keep))  # 去重且保留原顺序
        preferred = [
            "leiden", "louvain", "cell_type", "cluster", "clusters", "seurat_clusters",
            "batch", "sample",
        ]
        ordered = [c for c in preferred if c in keep] + [c for c in keep if c not in preferred]

        return {"columns": ordered}
    except Exception as e:
        return JSONResponse(status_code=500, content={"columns": [], "error": str(e)})

@app.post("/visualization/upload")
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
                adata = sc.read_10x_h5(raw_path); adata.var_names_make_unique()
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

@app.post("/visualization/pca")
def viz_pca(n_components: int = Form(50), random_state: int = Form(42)):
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

@app.post("/visualization/run")
def viz_run(
    method: str = Form(...),                 # "umap" | "tsne"
    n_neighbors: int = Form(15),
    min_dist: float = Form(0.1),
    n_components: int = Form(2),
    metric: str = Form("euclidean"),
    perplexity: float = Form(30),
    learning_rate: float = Form(200),
    n_iter: int = Form(1000),
    random_state: int = Form(42),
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

        try:
            sc.tl.leiden(adata, resolution=float(cluster_resolution), random_state=random_state)
        except Exception as e:
            print("Leiden failed:", e)

        try:
            import igraph, louvain  # noqa: F401
            sc.tl.louvain(adata, resolution=float(cluster_resolution), random_state=random_state)
        except ImportError:
            if "leiden" in adata.obs:
                adata.obs["louvain"] = adata.obs["leiden"].copy()
                print("louvain package not installed, copied leiden result.")
        except Exception as e:
            print("Louvain failed:", e)
            if "leiden" in adata.obs:
                adata.obs["louvain"] = adata.obs["leiden"].copy()

        adata.write_h5ad(pca_h5ad)
        return {"message": f"{which.upper()} done", "clusters": {"leiden": "ok", "louvain": "ok or fallback"}}

    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

# ---------- helpers for plotting ----------
def _plot_embedding(adata, obsm_key: str, point_size: float = 2.0, color_key: str | None = None, show_legend: bool = False):
    if obsm_key not in adata.obsm:
        raise ValueError(f"{obsm_key} not found in adata.obsm")
    emb = np.asarray(adata.obsm[obsm_key])
    fig = plt.figure(figsize=(6, 4.2), dpi=150); ax = fig.add_subplot(111)
    scatter_kwargs = dict(s=point_size, linewidths=0, alpha=0.9)
    if color_key and (color_key in adata.obs.columns):
        col = adata.obs[color_key]
        if pd.api.types.is_numeric_dtype(col):
            sc_ = ax.scatter(emb[:,0], emb[:,1], c=col.values, cmap="viridis", **scatter_kwargs)
            cb = plt.colorbar(sc_, ax=ax, fraction=0.046, pad=0.04); cb.set_label(color_key, fontsize=8)
        else:
            cats = pd.Categorical(col.astype("string")); categories = list(cats.categories)
            n = max(1, len(categories)); cmap = cm.get_cmap("tab20", n if n <= 20 else 20)
            color_map = {cat: cmap(i % 20) for i, cat in enumerate(categories)}
            colors = [color_map.get(v, (0.6,0.6,0.6,1.0)) for v in cats]
            ax.scatter(emb[:,0], emb[:,1], c=colors, **scatter_kwargs)
            if show_legend:
                handles = []; max_legend = 20
                for i, cat in enumerate(categories[:max_legend]):
                    handles.append(Line2D([0],[0], marker='o', linestyle='', markerfacecolor=color_map[cat],
                                   markeredgecolor='none', markersize=6, label=str(cat)))
                if len(categories) > max_legend:
                    handles.append(Line2D([0],[0], marker='o', linestyle='', markerfacecolor=(0.6,0.6,0.6,1.0),
                                   markeredgecolor='none', markersize=6, label=f"... +{len(categories)-max_legend} more"))
                lgd = ax.legend(handles=handles, title=color_key, fontsize=7, title_fontsize=8, loc="best", frameon=False)
                lgd._legend_box.align = "left"
    else:
        ax.scatter(emb[:,0], emb[:,1], **scatter_kwargs)
    ax.set_xlabel(""); ax.set_ylabel(""); ax.set_xticks([]); ax.set_yticks([])
    ax.set_title(obsm_key.replace("X_", "").upper()); fig.tight_layout()
    return fig

# ---------- NEW: gene utilities (exists / module score) ----------
from fastapi import Body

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

@app.get("/visualization/genes/exists")
def viz_genes_exists(names: str):
    """
    大小写不敏感基因存在性检查：
    /api/visualization/genes/exists?names=MS4A1,PTPRC,CD3D
    """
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

@app.post("/visualization/genes/score")
def viz_genes_score(payload: dict = Body(...)):
    """
    对一组基因计算模块分数，写入 adata.obs[score_column] 并保存回 adata_pca.h5ad
    body: {"genes": ["GATA3", "KRT8", ...]}
    """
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

# ---------- MODIFIED: /visualization/image now supports ?gene= ----------
@app.get("/visualization/image")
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

        # map Leiden/Louvain fallback
        if color and color not in adata.obs.columns:
            if color == "louvain" and "leiden" in adata.obs.columns:
                color = "leiden"
            elif color == "leiden" and "louvain" in adata.obs.columns:
                color = "louvain"

        # pick embedding
        if name.lower() == "pca":
            if "X_pca" not in adata.obsm:
                return JSONResponse(status_code=404, content={"error": "PCA not available"})
            adata = adata.copy()
            adata.obsm["X_pca12"] = adata.obsm["X_pca"][:, :2]
            key = "X_pca12"
        elif name.lower() == "umap":
            key = "X_umap"
        elif name.lower() == "tsne":
            key = "X_tsne"
        else:
            return JSONResponse(status_code=400, content={"error": "name must be pca|umap|tsne"})

        # --- NEW: single-gene expression coloring ---
        color_key = None
        if gene:
            var_up = pd.Index(adata.var_names.str.upper())
            pos = var_up.get_indexer([gene.upper()])[0]
            if pos == -1:
                return JSONResponse(status_code=404, content={"error": f"Gene '{gene}' not found in var_names"})
            real = adata.var_names[pos]
            tmp_col = "__tmp_gene_expr__"
            xg = adata[:, real].X
            if sp.issparse(xg):
                xg = xg.toarray()
            adata.obs[tmp_col] = np.asarray(xg).reshape(-1).astype(float)
            color_key = tmp_col
            legend = False
        else:
            color_key = color or None

        fig = _plot_embedding(adata, key, point_size=float(point), color_key=color_key, show_legend=bool(legend))
        buf = io.BytesIO()
        fmt = (format or "png").lower()
        if fmt not in {"png", "jpg", "jpeg", "pdf"}: fmt = "png"
        if fmt == "jpeg": fmt = "jpg"
        fig.savefig(buf, format=fmt, dpi=int(dpi), bbox_inches="tight")
        plt.close(fig)
        buf.seek(0)
        media = "application/pdf" if fmt == "pdf" else ("image/png" if fmt == "png" else "image/jpeg")
        return StreamingResponse(buf, media_type=media, headers={"Content-Disposition": f"inline; filename={name}.{fmt}"})
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

# ---------- NEW: multi-gene grid image (like sc.pl.umap(..., color=[...])) ----------
@app.get("/visualization/image-genes")
def viz_image_genes(
    name: str = FQuery(..., description="umap|tsne|pca"),
    genes: str = FQuery(..., description="comma/space/newline separated gene names"),
    ncols: int = FQuery(3),
    dpi: int = FQuery(150),
    point: float = FQuery(2.0),
    use_raw: bool = FQuery(False),
):
    """
    生成“多基因表达着色”网格图：
    /api/visualization/image-genes?name=umap&genes=MS4A1,CD3D,PTPRC&ncols=3
    """
    try:
        path_h5ad = os.path.join(VIZ_DIR, "adata_pca.h5ad")
        if not os.path.exists(path_h5ad):
            return JSONResponse(status_code=404, content={"error": "Run PCA/UMAP/tSNE first"})
        adata = sc.read_h5ad(path_h5ad)

        # choose embedding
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
            return JSONResponse(status_code=400, content={"error": "name must be umap|tsne|pca"})
        if obsm_key not in adata.obsm:
            return JSONResponse(status_code=400, content={"error": f"{obsm_key} not found"})

        emb = np.asarray(adata.obsm[obsm_key])

        raw_list = [g for g in re.split(r"[, \n\t]+", genes) if g.strip()]
        if not raw_list:
            return JSONResponse(status_code=400, content={"error": "No gene names provided"})
        MAX_G = 12
        if len(raw_list) > MAX_G:
            raw_list = raw_list[:MAX_G]

        found, missing = _map_gene_names_case_insensitive(adata, raw_list)
        if not found:
            return JSONResponse(status_code=404, content={"error": f"None of the genes were found: {', '.join(missing[:5])}..."})

        base = adata.raw.to_adata() if (bool(use_raw) and adata.raw is not None) else adata

        import matplotlib.pyplot as plt
        n = len(found)
        ncols = max(1, int(ncols))
        nrows = int(np.ceil(n / ncols))
        fig, axes = plt.subplots(nrows, ncols, figsize=(4.2 * ncols, 4.0 * nrows), dpi=int(dpi))
        if nrows == 1 and ncols == 1:
            axes = np.array([[axes]])
        elif nrows == 1:
            axes = np.array([axes])
        elif ncols == 1:
            axes = axes.reshape(-1, 1)

        for k, gene in enumerate(found):
            r, c = divmod(k, ncols)
            ax = axes[r, c]
            xg = base[:, gene].X
            if sp.issparse(xg): xg = xg.toarray()
            vals = np.asarray(xg).reshape(-1).astype(float)
            sc_ = ax.scatter(emb[:, 0], emb[:, 1], c=vals, s=float(point), cmap="viridis", linewidths=0, alpha=0.9)
            ax.set_title(gene, fontsize=10)
            ax.set_xticks([]); ax.set_yticks([]); ax.set_xlabel(""); ax.set_ylabel("")
            cb = plt.colorbar(sc_, ax=ax, fraction=0.046, pad=0.04)
            cb.ax.tick_params(labelsize=8)

        for k in range(n, nrows * ncols):
            r, c = divmod(k, ncols)
            axes[r, c].axis("off")

        fig.tight_layout()
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=int(dpi), bbox_inches="tight")
        plt.close(fig); buf.seek(0)
        return StreamingResponse(buf, media_type="image/png",
                                 headers={"Content-Disposition": "inline; filename=gene_panels.png",
                                          "X-Genes-Missing": ",".join(missing)})
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.get("/visualization/export")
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

# ===== Differential Analysis =====
DIFF_DIR = os.path.join(UPLOAD_DIR, "diff")
os.makedirs(DIFF_DIR, exist_ok=True)

def _read_any_to_adata(path: str) -> ad.AnnData:
    low = path.lower()
    if low.endswith(".h5ad"):
        return sc.read_h5ad(path)
    if low.endswith(".h5"):
        try:
            adata = sc.read_10x_h5(path); adata.var_names_make_unique(); return adata
        except Exception:
            return read_10x_h5_robust(path)
    if low.endswith(".csv"):
        X, obs_names, var_names = _table_to_sparse_csr_stream(path=path, sep=None)
        return ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
    if low.endswith(".txt"):
        X, obs_names, var_names = _table_to_sparse_csr_stream(path=path, sep="\t")
        return ad.AnnData(X=X, obs=pd.DataFrame(index=obs_names), var=pd.DataFrame(index=var_names))
    raise ValueError("Unsupported file")

@app.post("/differential/use-processed")
def diff_use_processed():
    try:
        src = os.path.join(UPLOAD_DIR, "processed.h5ad")
        if not os.path.exists(src):
            return JSONResponse(status_code=404, content={"error":"No processed.h5ad found. Run preprocessing first."})
        dst = os.path.join(DIFF_DIR, "input.h5ad")
        shutil.copyfile(src, dst)
        adata = sc.read_h5ad(dst)
        return {"n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars)}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})
    
@app.post("/differential/upload")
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
        else:
            adata = _read_any_to_adata(raw_path)

        adata.write_h5ad(os.path.join(DIFF_DIR, "input.h5ad"))
        return {"n_obs": int(adata.n_obs), "n_vars": int(adata.n_vars)}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.get("/differential/obs-columns")
def diff_obs_columns(max_unique: int = 50):
    """
    返回可用于 Differential 分析分组（groupby）的 obs 列：
    - 非数值、低基数；
    - 或已存在的聚类/注释列（名称匹配），允许数值编码；
    - 不做任何自动聚类/补列。
    """
    try:
        candidates = [
            os.path.join(DIFF_DIR, "input.h5ad"),
            os.path.join(VIZ_DIR, "adata_pca.h5ad"),
            os.path.join(UPLOAD_DIR, "processed.h5ad"),
            os.path.join(UPLOAD_DIR, "temp.h5ad"),
        ]
        path = next((p for p in candidates if os.path.exists(p)), None)
        if not path:
            return {"columns": []}

        adata = sc.read_h5ad(path)
        ordered = _collect_groupby_columns(adata, max_unique=max_unique)

        out = []
        for c in ordered:
            s = adata.obs[c]
            ncat = int(pd.Series(s).nunique(dropna=True))
            out.append({"name": c, "n_categories": ncat})
        return {"columns": out}
    except Exception as e:
        return JSONResponse(status_code=500, content={"columns": [], "error": str(e)})

def _rank_to_df(adata: ad.AnnData, key: str = "rank_genes_groups") -> pd.DataFrame:
    rg = adata.uns[key]
    groups = list(rg["names"].dtype.names)
    rows = []
    for g in groups:
        names = rg["names"][g]
        scores = rg["scores"][g]
        pvals = rg["pvals"][g]
        pvals_adj = rg["pvals_adj"][g]
        logfc = rg["logfoldchanges"][g] if "logfoldchanges" in rg else np.full_like(scores, np.nan, dtype=float)
        pts = rg["pts"][g] if "pts" in rg else np.full_like(scores, np.nan, dtype=float)
        pts_rest = rg["pts_rest"][g] if "pts_rest" in rg else np.full_like(scores, np.nan, dtype=float)
        for i in range(len(names)):
            rows.append({
                "group": g,
                "gene": str(names[i]),
                "score": float(scores[i]),
                "log2FC": float(logfc[i]) if not np.isnan(logfc[i]) else np.nan,
                "pval": float(pvals[i]),
                "pval_adj": float(pvals_adj[i]),
                "pct_in": float(pts[i]) if not np.isnan(pts[i]) else np.nan,
                "pct_out": float(pts_rest[i]) if not np.isnan(pts_rest[i]) else np.nan
            })
    return pd.DataFrame(rows)

def _collect_groupby_columns(adata, max_unique: int = 50):
    """
    只挑可用于分组的列：
    - 非数值，类别数 2..max_unique
    - 或者名字像聚类/注释（leiden/louvain/cluster/cell_type/...），
      即使是数值编码，只要类别数 2..max_unique 也放行
    """
    import re
    cols_all = [str(c) for c in adata.obs.columns]
    bad_names = {"index", "Unnamed: 0", "Unnamed:0"}
    cols_all = [c for c in cols_all if c not in bad_names]

    keep: list[str] = []

    # 非数值 + 合理基数
    for c in cols_all:
        s = adata.obs[c]
        if not pd.api.types.is_numeric_dtype(s):
            nuniq = int(pd.Series(s).nunique(dropna=True))
            if 2 <= nuniq <= int(max_unique):
                keep.append(c)

    # 聚类/注释风格的列，允许数值编码
    cluster_rx = re.compile(
        r"(leiden|louvain|cluster|clusters|seurat_clusters|cell_?type|celltype|annotation|anno|group|batch|sample)",
        re.I,
    )
    for c in cols_all:
        if c in keep:
            continue
        if cluster_rx.search(c):
            s = adata.obs[c]
            nuniq = int(pd.Series(s).nunique(dropna=True))
            if 2 <= nuniq <= int(max_unique):
                keep.append(c)

    # 常用列优先
    keep = list(dict.fromkeys(keep))
    preferred = ["leiden", "louvain", "cell_type", "cluster", "clusters", "seurat_clusters", "batch", "sample"]
    ordered = [c for c in preferred if c in keep] + sorted([c for c in keep if c not in preferred])
    return ordered

@app.post("/differential/use-visualization")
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

@app.post("/differential/findmarker")
def diff_findmarker(
    groupby: str = Form(...),
    mode: str = Form("one-vs-rest"),
    groups: str = Form(""),
    reference: str = Form(""),
    testUse: str = Form("wilcox"),
    onlyPos: bool = Form(False),
    logfcThreshold: float = Form(0.25),
    minPct: float = Form(0.10),
    topN: int = Form(200),
    pAdjCutoff: float = Form(0.05),
    use_raw: bool = Form(False)
):
    try:
        path = os.path.join(DIFF_DIR, "input.h5ad")
        if not os.path.exists(path):
            return JSONResponse(status_code=404, content={"error": "No input found. Upload or use processed first."})
        adata = sc.read_h5ad(path)

        if groupby not in adata.obs:
            return JSONResponse(status_code=400, content={"error": f"'{groupby}' not in obs"})

        method = testUse.lower()
        kwargs = dict(groupby=groupby, method=method, use_raw=bool(use_raw), n_genes=int(topN), key_added="rank_genes_groups")
        if mode == "pairwise":
            gs = [g.strip() for g in groups.split(",") if g.strip()]
            if len(gs) != 1 or not reference:
                return JSONResponse(status_code=400, content={"error": "For pairwise mode, provide groups=OneGroup and reference=OtherGroup"})
            kwargs["groups"] = gs
            kwargs["reference"] = reference

        sc.tl.rank_genes_groups(adata, **kwargs)
        df = _rank_to_df(adata)

        has_pct = df["pct_in"].notna().any() or df["pct_out"].notna().any()
        if has_pct:
            df = df[(df["pct_in"].fillna(0) >= float(minPct)) | (df["pct_out"].fillna(0) >= float(minPct))]

        df = df[df["log2FC"].abs() >= float(logfcThreshold)]
        if bool(onlyPos):
            df = df[df["log2FC"] > 0]
        df = df[df["pval_adj"] <= float(pAdjCutoff)]

        if not df.empty:
            df = (
                df.sort_values(["group", "pval_adj", "score"], ascending=[True, True, False])
                  .groupby("group", as_index=False, group_keys=False)
                  .head(int(topN))
            )

        out_csv = os.path.join(DIFF_DIR, "markers_combined.csv")
        df.to_csv(out_csv, index=False)

        by_group_zip = os.path.join(DIFF_DIR, "markers_by_group.zip")
        with zipfile.ZipFile(by_group_zip, "w", zipfile.ZIP_DEFLATED) as z:
            if df.empty:
                z.writestr("README.txt", "No markers passed the current filters.")
            else:
                for g, sub in df.groupby("group"):
                    buf = io.StringIO()
                    sub.to_csv(buf, index=False)
                    z.writestr(f"markers_{g}.csv", buf.getvalue())

        return {
            "message": "FindMarker done",
            "n_genes_total": int(df.shape[0]),
            "n_groups": int(df["group"].nunique()) if not df.empty else 0,
            "files": {
                "combined_csv": "/api/differential/download?name=markers_combined.csv",
                "by_group_zip": "/api/differential/download?name=markers_by_group.zip",
            },
            "note": (None if has_pct else "pct_in/pct_out were not available; minPct was skipped.")
        }

    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.get("/differential/download")
def diff_download(name: str):
    path = os.path.join(DIFF_DIR, name)
    if not os.path.exists(path):
        return JSONResponse(status_code=404, content={"error":"File not found"})
    mt = "application/zip" if name.endswith(".zip") else "text/csv"
    return FileResponse(path, media_type=mt, filename=name)

# --- Reset endpoints + 20min auto purge ---
import threading, time

# 环境变量可覆盖，单位：分钟 / 秒
AUTO_PURGE_MINUTES = int(os.getenv("AUTO_PURGE_MINUTES", "20"))
AUTO_PURGE_SCAN_SECONDS = int(os.getenv("AUTO_PURGE_SCAN_SECONDS", "300"))

def _rm(p: str) -> bool:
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

@app.post("/visualization/reset")
def visualization_reset():
    """清理可视化阶段产物"""
    removed = []
    for fn in ["input.h5ad", "pca.csv", "umap.csv", "tsne.csv", "adata_pca.h5ad"]:
        p = os.path.join(VIZ_DIR, fn)
        if os.path.exists(p):
            _rm(p); removed.append(fn)
    return {"removed": removed, "dir": VIZ_DIR}

@app.post("/differential/reset")
def differential_reset():
    """清理差异分析阶段产物"""
    removed = []
    if os.path.exists(DIFF_DIR):
        for fn in os.listdir(DIFF_DIR):
            p = os.path.join(DIFF_DIR, fn)
            _rm(p); removed.append(fn)
    return {"removed": removed, "dir": DIFF_DIR}

@app.post("/reset/all")
def reset_all():
    """一键清理三个阶段"""
    r1 = reset_uploaded()           # 已有：/preprocess/reset 
    r2 = visualization_reset()
    r3 = differential_reset()
    return {"preprocess": r1, "visualization": r2, "differential": r3}

def _purge_old_files_once(ttl_min: int = AUTO_PURGE_MINUTES):
    """删除超过 TTL 的临时/产物文件"""
    if ttl_min <= 0:
        return
    cutoff = time.time() - ttl_min * 60

    def older(p: str) -> bool:
        try:
            return os.path.getmtime(p) < cutoff
        except Exception:
            return False

    # 预处理目录里的常见产物
    for fn in ["temp.h5ad", "processed.h5ad", "normalized_all.h5ad",
               "hvg_only.csv", "normalized_all.mtx", "barcodes.tsv", "features.tsv"]:
        p = os.path.join(UPLOAD_DIR, fn)
        if os.path.exists(p) and older(p):
            _rm(p)

    # 可视化目录（VIZ_DIR）
    if os.path.exists(VIZ_DIR):
        for fn in os.listdir(VIZ_DIR):
            p = os.path.join(VIZ_DIR, fn)
            if older(p):
                _rm(p)

    # 差异分析目录（DIFF_DIR）
    if os.path.exists(DIFF_DIR):
        for fn in os.listdir(DIFF_DIR):
            p = os.path.join(DIFF_DIR, fn)
            if older(p):
                _rm(p)

@app.on_event("startup")
def _start_auto_purge_worker():
    """后台清理守护线程：每 5 分钟扫一遍，删掉超过 TTL 的文件"""
    if AUTO_PURGE_MINUTES <= 0:
        print("[purger] disabled")
        return

    def worker():
        while True:
            try:
                _purge_old_files_once(AUTO_PURGE_MINUTES)
            except Exception as e:
                print("[purger] error:", e)
            time.sleep(AUTO_PURGE_SCAN_SECONDS)

    threading.Thread(target=worker, daemon=True).start()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
