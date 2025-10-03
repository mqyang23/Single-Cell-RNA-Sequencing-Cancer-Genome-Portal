import React, { useState } from 'react';
import { 
  BeakerIcon,
  CloudArrowUpIcon,
  DocumentArrowUpIcon,
  ChevronDownIcon,
  MinusIcon,
  PlusIcon,
  PlayIcon,
  ArrowPathIcon,
  InformationCircleIcon,
  ArrowTopRightOnSquareIcon
} from '@heroicons/react/24/outline';

type PreviewPayload = {
  n_obs: number;
  n_vars: number;
  file_mb: number;
  cell_names: string[];
  gene_names: string[];
  matrix_head: number[][];
};

// 小而全的 InfoTip 组件
function InfoTip({ text, href }: { text: string; href?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <span className="relative inline-flex items-center ml-2 align-middle">
      <button
        type="button"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => { if (href) window.open(href, '_blank', 'noopener'); }}
        className="p-0.5 rounded hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-300"
        aria-label="More info"
        title={href ? 'Click to open docs' : 'Info'}
      >
        <InformationCircleIcon className="h-4 w-4 text-gray-500" />
      </button>

      {/* Tooltip */}
      {open && (
        <div
          role="tooltip"
          className="absolute z-20 top-6 left-1/2 -translate-x-1/2 w-max max-w-xs rounded-md border border-gray-200 bg-white/95 backdrop-blur px-2.5 py-2 text-xs text-gray-800 shadow-lg"
        >
          <div className="flex items-start gap-2">
            <InformationCircleIcon className="h-4 w-4 mt-0.5 text-gray-500" />
            <div className="leading-5">{text}</div>
            {href && (
              <a
                href={href}
                target="_blank"
                rel="noopener"
                className="ml-2 inline-flex items-center text-[11px] text-blue-600 hover:underline"
                onClick={(e) => e.stopPropagation()}
              >
                Docs <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 ml-0.5" />
              </a>
            )}
          </div>
        </div>
      )}
    </span>
  );
}

export default function DataPreprocessing() {
  // ===== Input type selection =====
  // 'h5' -> .h5 / .h5ad; 'csv' -> .csv or ZIP-with-CSV; 'mtx_zip' -> 10x mtx ZIP (matrix.mtx + barcodes.tsv + features.tsv/genes.tsv)
  const [inputType, setInputType] = useState<'h5' | 'csv' | 'txt' | 'mtx_zip'>('h5');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [expandedSections, setExpandedSections] = useState<string[]>(['qualityControl']);

  // preview of uploaded temp.h5ad
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // QC + normalized (FULL) preview
  const [fullPreview, setFullPreview] = useState<PreviewPayload | null>(null);
  const [fullPreviewLoading, setFullPreviewLoading] = useState(false);
  const [fullPreviewError, setFullPreviewError] = useState<string | null>(null);

  // runtime timer
  const [elapsed, setElapsed] = React.useState(0);
  const timerRef = React.useRef<number | null>(null);

  const [ttlMinutes, setTtlMinutes] = React.useState<number | null>(null);
  const [showTTLNotice, setShowTTLNotice] = React.useState(true);
  const [sinceLastSec, setSinceLastSec] = React.useState<number | null>(null);
  const [remainSec, setRemainSec] = React.useState<number | null>(null);


  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/health');
        const j = await res.json();
        if (res.ok && typeof j?.ttl_minutes === 'number') {
          setTtlMinutes(j.ttl_minutes);
        } else {
          setTtlMinutes(20); // fallback
        }
      } catch {
        setTtlMinutes(20);   // fallback
      }
    })();
  }, []);

  React.useEffect(() => {
    let tickTimer: number | null = null;
    let pollTimer: number | null = null;

    const pull = async () => {
      try {
        const r = await fetch('/api/preprocess/status');
        const j = await r.json();
        if (r.ok) {
          if (typeof j?.since_last_seconds === 'number') {
            setSinceLastSec(j.since_last_seconds);
          } else {
            setSinceLastSec(null);
          }
          if (typeof j?.remain_seconds === 'number') {
            setRemainSec(j.remain_seconds);
          } else {
            setRemainSec(null);
          }
          if (typeof j?.ttl_minutes === 'number') {
            setTtlMinutes(j.ttl_minutes);
          }
        }
      } catch (e) {
        // 静默失败，保留当前显示
      }
    };

    // 首次拉取 + 轮询
    pull();
    pollTimer = window.setInterval(pull, 30000);

    // 本地每秒走表
    tickTimer = window.setInterval(() => {
      setSinceLastSec(v => (typeof v === 'number' ? v + 1 : v));
      setRemainSec(v => (typeof v === 'number' && v > 0 ? v - 1 : v));
    }, 1000);

    return () => {
      if (pollTimer) clearInterval(pollTimer);
      if (tickTimer) clearInterval(tickTimer);
    };
  }, []);


  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // ===== Parameters (HVG 已移除，因为后端只做 normalize+log) =====
  const [parameters, setParameters] = useState({
    minGenesPerCell: 200,
    minCellsPerGene: 3,
    maxTotalCountsPerCell: 25000,
    maxMitochondrialGenes: 5,
  });
  // CHANGED: 去掉 numHighlyVariableGenes。原因：后端 /api/preprocess/run 不再接收 n_top_hvg，避免误传参与 UI 误导。

  const MAX_MB = 4068;

  // safer JSON fallback (clone the body to avoid "body stream already read")
  const safeJson = async (res: Response) => {
    const copy = res.clone();
    try {
      return await res.json();
    } catch {
      return { error: await copy.text() };
    }
  };

  // summary (only display before/after_qc/after if需要)
  const [procSummary, setProcSummary] = useState<null | {
    before: { n_obs: number; n_vars: number };
    after_qc: { n_obs: number; n_vars: number };
    after?: { n_obs: number; n_vars: number };
  }>(null);

  // file size info (three cards)
  const [fileSizes, setFileSizes] = useState<null | {
    processed_h5ad_mb?: number | null;
    normalized_all_h5ad_mb?: number | null; 
    hvg_only_csv_mb?: number | null;
    normalized_all_mtx_mb?: number | null;
    barcodes_tsv_mb?: number | null;
    features_tsv_mb?: number | null;
  }>(null);

  // run control
  const [isRunning, setIsRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // ===== Helpers derived from input type =====
  const acceptByType = inputType === 'h5'
    ? '.h5,.h5ad'
    : inputType === 'csv'
    ? '.csv,.zip'
    : inputType === 'txt'
    ? '.txt,.zip'
    : '.zip'; // mtx_zip

  const allowExts = inputType === 'h5'
    ? ['.h5', '.h5ad']
    : inputType === 'csv'
    ? ['.csv', '.zip']
    : inputType === 'txt'
    ? ['.txt', '.zip']
    : ['.zip']; // mtx_zip

  const fetchPreview = async () => {
    try {
      setPreviewLoading(true);
      setPreviewError(null);
      const res = await fetch('/api/preprocess/preview?n_obs_head=5&n_vars_head=5');
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data?.error || `Preview failed (${res.status})`);
      setPreview(data as PreviewPayload);
    } catch (e: any) {
      setPreview(null);
      setPreviewError(e?.message || 'Preview failed');
    } finally {
      setPreviewLoading(false);
    }
  };

  const fetchFullPreview = async () => {
    try {
      setFullPreviewLoading(true);
      setFullPreviewError(null);
      // CHANGED: 仍使用后端的预览 normalized_all 接口
      const res = await fetch('/api/preprocess/preview_normalized_all?n_obs_head=5&n_vars_head=5');
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data?.error || `Full preview failed (${res.status})`);
      setFullPreview(data as PreviewPayload);
    } catch (e: any) {
      setFullPreview(null);
      setFullPreviewError(e?.message || 'Full preview failed');
    } finally {
      setFullPreviewLoading(false);
    }
  };

  const handleFileUpload = (file: File) => {
    if (file.size > MAX_MB * 1024 * 1024) {
      alert(`File size exceeds ${MAX_MB}MB limit`);
      return;
    }
    const ext = '.' + (file.name.split('.').pop() || '').toLowerCase();
    if (!allowExts.includes(ext)) {
      alert(`This input type only accepts: ${allowExts.join(', ')}`);
      return;
    }
    setSelectedFile(file);
  };

  const handleResetPreprocess = async () => {
    if (!confirm("Clear preprocess artifacts in uploads/?")) return;
    try {
      const r = await fetch("/api/preprocess/reset", { method: "POST" });
      const js = await r.json().catch(() => ({}));
      alert(`Preprocess reset: removed ${(js.removed || []).length} file(s).`);
    } catch (e:any) {
      alert("Reset failed: " + (e.message || String(e)));
    }
  };


  const toggleSection = (section: string) => {
    setExpandedSections(prev =>
      prev.includes(section) ? prev.filter(s => s !== section) : [...prev, section]
    );
  };

  const updateParameter = (key: keyof typeof parameters, value: number) => {
    setParameters(prev => ({ ...prev, [key]: Math.max(0, value) }));
  };

  // ===== Optional metadata upload =====
  const [metaFile, setMetaFile] = useState<File | null>(null);
  const [metaMsg, setMetaMsg] = useState<string | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);

  // 可选的 ID 列名（默认 "Cell"）
  const [metaIdCol, setMetaIdCol] = useState<string>('Cell');

  // 是否已经 attach 成功（用于避免 Run 时重复 attach）
  const [metaAttached, setMetaAttached] = useState<boolean>(false);

  // === NEW: metadata preview ===
  type MetaPreview = {
    columns: string[];
    n_rows: number;
    n_cols: number;
    id_column_suggested: string;
    head: Record<string, string>[];
    match_rate?: number | null;
    matched_rows?: number | null;
  };
  const [metaPreview, setMetaPreview] = useState<MetaPreview | null>(null);
  const [metaPreviewLoading, setMetaPreviewLoading] = useState(false);
  const [metaPreviewError, setMetaPreviewError] = useState<string | null>(null);

  // === preview adata.obs ===
  type ObsPreview = { columns: string[]; n_rows: number; n_cols: number; head: Record<string,string>[] };
  const [obsPreview, setObsPreview] = useState<ObsPreview | null>(null);
  const [obsPreviewLoading, setObsPreviewLoading] = useState(false);
  const [obsPreviewError, setObsPreviewError] = useState<string | null>(null);

  const handleMetaSelect = (file: File) => {
    const allow = ['.csv', '.tsv'];
    const name = file.name.toLowerCase();
    const ok = allow.some(ext => name.endsWith(ext));
    if (!ok) {
      alert('Metadata must be CSV/TSV (optionally .gz) or a ZIP that contains a single CSV/TSV.');
      return;
    }
    setMetaFile(file);
    setMetaMsg(null);
    setMetaError(null);
    setMetaAttached(false);       // 重新选择文件后视为未 attach
    // 经验：多数注释文件的 ID 列叫 "Cell"，保留默认；用户也可以改
    setMetaIdCol('Cell');
  };

  const attachMetadata = async () => {
    try {
      if (!metaFile) throw new Error('Please choose a metadata file first.');
      setMetaMsg(null); setMetaError(null);

      const fd = new FormData();
      fd.append('file', metaFile);
      if (metaIdCol && metaIdCol.trim()) {
        fd.append('id_col', metaIdCol.trim()); // 传给后端
      }

      const res = await fetch('/api/preprocess/upload-meta', { method: 'POST', body: fd });
      const j = await safeJson(res);
      if (!res.ok) throw new Error(j?.error || 'Upload metadata failed');

      // 以返回的 added_columns 计算列数；兼容老字段 meta_added（若存在）
      const addedCount =
        Array.isArray(j.added_columns) ? j.added_columns.length :
        (typeof j.meta_added === 'number' ? j.meta_added : 0);

      const cols = Array.isArray(j.added_columns) && j.added_columns.length
        ? `: ${j.added_columns.join(', ')}`
        : '';

      const used = j.id_column_used ? ` • id_column=${j.id_column_used}` : '';
      const path = j.path_used ? ` • match=${j.path_used}` : ''; // exact / root（若后端有返回）
      const matchedCells = (typeof j.matched_cells === 'number' && typeof j.total_cells === 'number')
        ? ` • matched ${j.matched_cells}/${j.total_cells}`
        : '';

      setMetaMsg(`✅ Attached ${addedCount} column(s)${cols}${used}${path}${matchedCells}`);
      setMetaAttached(true);

      // 直接刷新 adata.obs 预览，让“Rows/Columns/表头”立刻更新
      await previewObs();

    } catch (e: any) {
      setMetaError(e?.message || 'Upload metadata failed');
      setMetaAttached(false);
    }
  };

  const previewObs = async () => {
    try {
      setObsPreview(null);
      setObsPreviewError(null);
      setObsPreviewLoading(true);

      const res = await fetch('/api/preprocess/preview-obs?n_head=5');
      const j = await safeJson(res);
      if (!res.ok) throw new Error(j?.error || 'Preview obs failed');

      setObsPreview(j as ObsPreview);
    } catch (e:any) {
      setObsPreview(null);
      setObsPreviewError(e?.message || 'Preview obs failed');
    } finally {
      setObsPreviewLoading(false);
    }
  };

  const previewMetadata = async () => {
    try {
      if (!metaFile) throw new Error('Please choose a metadata file first.');
      setMetaPreview(null);
      setMetaPreviewError(null);
      setMetaPreviewLoading(true);

      const fd = new FormData();
      fd.append('file', metaFile);
      if (metaIdCol && metaIdCol.trim()) {
        fd.append('id_col', metaIdCol.trim());
      }
      fd.append('n_head', String(5)); // 预览前 5 行

      const res = await fetch('/api/preprocess/preview-meta', { method: 'POST', body: fd });
      const j = await safeJson(res);
      if (!res.ok) throw new Error(j?.error || 'Preview metadata failed');

      // 回填“建议的 ID 列”（仅当用户还没手填或是默认 Cell）
      if (j?.id_column_suggested && (!metaIdCol || metaIdCol.trim() === '' || metaIdCol === 'Cell')) {
        setMetaIdCol(j.id_column_suggested);
      }
      setMetaPreview(j as MetaPreview);
    } catch (e: any) {
      setMetaPreview(null);
      setMetaPreviewError(e?.message || 'Preview metadata failed');
    } finally {
      setMetaPreviewLoading(false);
    }
  };

  const handleRunPreprocessing = async () => {
    if (isRunning) return;
    setIsRunning(true);
    setRunError(null);

    setElapsed(0);
    const start = Date.now();
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);

    try {
      // 1) Upload expression matrix
      if (!selectedFile) {
        throw new Error('Please upload a file first');
      }
      const uploadForm = new FormData();
      uploadForm.append('file', selectedFile);
      // send input_type to backend
      uploadForm.append('input_type', inputType);

      const uploadRes = await fetch('/api/preprocess/upload', { method: 'POST', body: uploadForm });
      const uploadJson = await safeJson(uploadRes);
      if (!uploadRes.ok) throw new Error(uploadJson?.error || 'File upload failed');

      // 2) Preview original temp.h5ad
      await fetchPreview();

      // 2.1 If metadata is selected, attach it before running
      if (metaFile && !metaAttached) {
        const fdMeta = new FormData();
        fdMeta.append('file', metaFile);
        if (metaIdCol && metaIdCol.trim()) {
          fdMeta.append('id_col', metaIdCol.trim());
        }
        const rMeta = await fetch('/api/preprocess/upload-meta', { method: 'POST', body: fdMeta });
        const jMeta = await safeJson(rMeta);
        if (!rMeta.ok) throw new Error(jMeta?.error || 'Upload metadata failed');

        // 用后端返回的 added_columns 计算新增列数；兼容旧字段 meta_added
        const addedCount =
          Array.isArray(jMeta.added_columns) ? jMeta.added_columns.length :
          (typeof jMeta.meta_added === 'number' ? jMeta.meta_added : 0);

        const cols = Array.isArray(jMeta.added_columns) && jMeta.added_columns.length
          ? `: ${jMeta.added_columns.join(', ')}`
          : '';

        const used = jMeta.id_column_used ? ` • id_column=${jMeta.id_column_used}` : '';
        const pathUsed = jMeta.path_used ? ` • match=${jMeta.path_used}` : '';
        const matchedCells =
          (typeof jMeta.matched_cells === 'number' && typeof jMeta.total_cells === 'number')
            ? ` • matched ${jMeta.matched_cells}/${jMeta.total_cells}`
            : '';

        setMetaMsg(`✅ Attached ${addedCount} column(s)${cols}${used}${pathUsed}${matchedCells}`);
        setMetaAttached(true);

        // 刷新预览（如果你有 previewObs 就用它；没有就用现有的 fetchPreview）
        try {
          // @ts-ignore
          if (typeof previewObs === 'function') { await previewObs(); } else { await fetchPreview(); }
        } catch {
          await fetchPreview();
        }
      }

      // 3) Run preprocessing (backend will generate normalized_all + processed + HVG csv)
      const runForm = new FormData();
      runForm.append('min_genes', parameters.minGenesPerCell.toString());
      runForm.append('min_cells', parameters.minCellsPerGene.toString());
      runForm.append('max_counts', parameters.maxTotalCountsPerCell.toString());
      runForm.append('max_pct_mt', parameters.maxMitochondrialGenes.toString());

      // ⬇️ 就把这行加在这里
      console.log('run form:', [...runForm]);  // 期望输出: [ ['min_genes','200'], ['min_cells','3'], ['max_counts','25000'], ['max_pct_mt','5'] ]

      const runRes = await fetch('/api/preprocess/run', { method: 'POST', body: runForm });
      const runJson = await safeJson(runRes);
      if (!runRes.ok) throw new Error(runJson?.error || 'Preprocessing failed');

      // 4) Save summary and file sizes
      setProcSummary({
        before: runJson.before,
        after_qc: runJson.after_qc,
        after: runJson.after ?? undefined,
      });
      setFileSizes(runJson.file_sizes || null);

      // 5) Fetch FULL preview
      await fetchFullPreview();

      setSuccessMsg('✅ Preprocessing complete.');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: any) {
      setRunError(err?.message || 'Preprocessing failed');
    } finally {
        if (timerRef.current !== null) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setIsRunning(false);
      }
  };

  return (
    <div className="max-w-8xl mx-auto px-6 py-8 bg-gradient-to-br from-gray-50 to-gray-100 min-h-screen">
      <div className="bg-white rounded-xl shadow-xl border border-gray-200 p-8 backdrop-blur-sm">
        {/* Title */}
        <div className="flex items-center gap-4 mb-8 pb-4 border-b border-gray-100">
          <div>
            <h1 className="text-3xl font-bold bg-gradient-to-r from-gray-800 to-gray-600 bg-clip-text text-transparent">
              Data Preprocessing
            </h1>

            {showTTLNotice && (
              <div className="mt-3 mb-6 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                <svg className="h-5 w-5 mt-0.5 flex-none" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M11.001 10h2v5h-2v-5zM11 16h2v2h-2v-2z" />
                  <path d="M1 21h22L12 2 1 21z" />
                </svg>
                <div className="text-sm leading-5">
                  <b>Reminder:</b> Uploaded and generated files are auto-purged after{" "}
                  <b>{ttlMinutes ?? 20}</b> minutes of inactivity.
                  <div className="mt-1 text-[12px]">
                    {typeof sinceLastSec === 'number' ? (
                      <>Last update: <b>{Math.floor(sinceLastSec/60)}m {sinceLastSec%60}s</b> ago</>
                    ) : (
                      <>Last update: <i>n/a</i></>
                    )}
                    {"  •  "}
                    {typeof remainSec === 'number' && ttlMinutes && ttlMinutes > 0 ? (
                      <>Time remaining: <b>{Math.floor(remainSec/60)}m {remainSec%60}s</b></>
                    ) : ttlMinutes === 0 ? (
                      <>Auto-purge: <b>disabled</b></>
                    ) : (
                      <>Time remaining: <i>n/a</i></>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-amber-700">
                    (Use “Reset preprocess” to clear manually.)
                  </div>
                </div>
                <button
                  onClick={() => setShowTTLNotice(false)}
                  className="ml-auto -mr-1 rounded p-1 text-amber-700 hover:bg-amber-100"
                  aria-label="Dismiss reminder"
                  title="Dismiss"
                >
                  ✕
                </button>
              </div>
            )}


            <p className="text-sm text-gray-500 mt-1">
              Upload and preprocess your single-cell RNA-seq expression matrix
            </p>
          </div>
        </div>

        <div className="space-y-8">
          {/* Upload Section */}
          <div className="space-y-6 bg-gradient-to-r from-gray-50 to-blue-50 rounded-xl p-6 border border-gray-100">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <div className="w-2 h-6 bg-gradient-to-b from-blue-500 to-purple-500 rounded-full" />
                <h2 className="text-lg font-semibold text-gray-900">Upload expression matrix</h2>
              </div>

              <button
                onClick={handleResetPreprocess}
                className="px-3 py-2 border rounded-md text-red-600 hover:bg-red-50"
              >
                Reset preprocess
              </button>
            </div>

            {/* Input type selector */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-sm text-gray-700">Select input type:</div>
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { key: 'h5', label: 'H5 / H5AD' },
                  { key: 'csv', label: 'CSV (or ZIP with CSV)' },
                  { key: 'txt', label: 'TXT (tab-delimited)' },
                  { key: 'mtx_zip', label: 'ZIP (10x mtx + barcodes + features)' },
                ].map(opt => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => { setInputType(opt.key as any); setSelectedFile(null); }}
                    className={`text-xs px-3 py-1.5 rounded-md border ${
                      inputType === (opt.key as any)
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs text-gray-500 -mt-1">
              Accepts: <b>{acceptByType}</b> • Max {MAX_MB}MB
            </div>

            {inputType === 'csv' && (
              <p className="text-[11px] text-gray-500">
                CSV option only supports <b>.csv</b> files or ZIP archives containing <b>.csv</b>.  
                If your file is <b>.txt</b> or ZIP with <b>.txt</b>, please switch to the TXT option.
              </p>
            )}
            {inputType === 'txt' && (
              <p className="text-[11px] text-gray-500">
                TXT option supports <b>.txt</b> files or ZIP archives containing <b>.txt</b> (tab-delimited).
              </p>
            )}

            <div
              className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
                isDragOver ? 'border-blue-400 bg-blue-50' : 'border-gray-300 bg-gray-50'
              } py-3 px-4`}
              onDragOver={e => { e.preventDefault(); setIsDragOver(true); }}
              onDragLeave={e => { e.preventDefault(); setIsDragOver(false); }}
              onDrop={e => {
                e.preventDefault(); setIsDragOver(false);
                const files = Array.from(e.dataTransfer.files);
                if (files.length > 0) handleFileUpload(files[0]);
              }}
            >
              <CloudArrowUpIcon className="h-6 w-6 text-gray-400 mx-auto mb-1" />
              <p className="text-sm text-gray-600 mb-1">Drag and drop file here</p>
              <p className="text-xs text-gray-500 mb-2">Allowed: {acceptByType}</p>
              
              <div className="flex justify-center">
                <label className="bg-white border border-gray-300 rounded-md px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 cursor-pointer">
                  Browse files
                  <input
                    type="file"
                    className="hidden"
                    accept={acceptByType}
                    onChange={(e) => {
                      const files = e.target.files;
                      if (files && files.length > 0) handleFileUpload(files[0]);
                    }}
                  />
                </label>
              </div>
              
              {selectedFile && (
                <div className="mt-1 p-1 bg-green-50 border border-green-200 rounded-md">
                  <div className="flex items-center justify-center">
                    <DocumentArrowUpIcon className="h-4 w-4 text-green-600 mr-1" />
                    <span className="text-xs text-green-800">
                      {selectedFile.name} ({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Optional metadata uploader */}
            <div className="mt-4 border-t border-gray-200 pt-4">
              <div className="flex items-center gap-2 mb-2">
                <div className="w-1.5 h-4 bg-gradient-to-b from-emerald-500 to-teal-500 rounded-full" />
                <span className="text-sm font-medium text-gray-800">Optional: Upload metadata (CSV/TSV)</span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <label className="bg-white border border-gray-300 rounded-md px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 cursor-pointer w-fit">
                  Choose file
                  <input
                    type="file"
                    className="hidden"
                    accept=".csv,.tsv" 
                    onChange={(e) => {
                      const f = e.target.files && e.target.files[0];
                      if (f) handleMetaSelect(f);
                    }}
                  />
                </label>
                {metaFile && (
                  <span className="text-xs text-gray-700">
                    {metaFile.name} ({(metaFile.size/1024/1024).toFixed(2)} MB)
                  </span>
                )}
                <button
                  type="button"
                  onClick={attachMetadata}
                  className="inline-flex items-center text-xs px-3 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  disabled={!metaFile}
                  title="Attach metadata to current temp.h5ad"
                >
                  Attach metadata
                </button>
                <button
                  type="button"
                  onClick={previewObs}
                  className="inline-flex items-center text-xs px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                  title="Preview first 5 rows of adata.obs"
                >
                  Preview metadata
                </button>
                <div className="mt-2 flex items-center gap-2">
                  <label className="text-[11px] text-gray-600">ID column (optional):</label>
                  <input
                    type="text"
                    value={metaIdCol}
                    onChange={(e) => setMetaIdCol(e.target.value)}
                    placeholder="e.g., Cell / barcode / cell_id"
                    className="text-xs px-2 py-1 border border-gray-300 rounded-md w-48"
                  />
                  <span className="text-[11px] text-gray-400">
                    If empty, backend will auto-detect.
                  </span>
                </div>
              </div>


              {metaMsg && <div className="mt-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">{metaMsg}</div>}
              {metaError && <div className="mt-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">{metaError}</div>}

              {obsPreviewLoading && <div className="mt-2 text-xs text-gray-500">Loading adata.obs preview…</div>}
              {obsPreviewError && <div className="mt-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">{obsPreviewError}</div>}

              {obsPreview && !obsPreviewLoading && (
                <div className="mt-3 bg-white shadow-sm rounded-lg p-3">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-xs text-gray-700">
                      Rows: <b>{obsPreview.n_rows}</b>
                      <span className="ml-3">Columns: <b>{obsPreview.n_cols}</b></span>
                    </div>
                    <div className="text-[11px] text-gray-500">Showing first 5 rows of <b>adata.obs</b></div>
                  </div>

                  {/* 横向滚动容器 + 限制最大宽度 */}
                  <div className="overflow-x-auto border rounded mx-auto max-w-screen-lg w-full">
                    {/* 如果你想更“保守”一点，直接用固定宽度也可以：
                        <div className="overflow-x-auto border rounded mx-auto w-full" style={{ maxWidth: 1000 }}>
                    */}
                    <table className="min-w-max text-xs">
                      <thead className="bg-gray-50">
                        <tr>
                          {obsPreview.columns.length === 0 ? (
                            <th className="px-2 py-1 text-left text-gray-700 whitespace-nowrap">No columns in obs</th>
                          ) : (
                            obsPreview.columns.map((c) => (
                              <th key={c} className="px-2 py-1 text-left text-gray-700 whitespace-nowrap">
                                {c}
                              </th>
                            ))
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {obsPreview.head.map((row, i) => (
                          <tr key={i} className={i % 2 ? 'bg-white' : 'bg-gray-50'}>
                            {obsPreview.columns.map((c) => (
                              <td key={c} className="px-2 py-1 text-gray-700 whitespace-nowrap">
                                {row[c] ?? ''}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <p className="mt-2 text-[11px] text-gray-500">
                    Preview shows the first 5 rows of <code>adata.obs</code>.
                  </p>
                </div>
              )}

              <p className="mt-1 text-[11px] text-gray-500">
                Tip: The metadata must contain a barcode/cell ID column (e.g., <i>barcode</i>, <i>cell_id</i>). 
              </p>
            </div>

            {/* Preview of uploaded file */}
            <div className="mt-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-gray-800">Preview (uploaded)</span>
                <button
                  type="button"
                  onClick={async () => { await fetchPreview(); }}
                  className="inline-flex items-center text-xs px-2 py-1 rounded-md border border-gray-300 hover:bg-gray-50"
                >
                  <ArrowPathIcon className="h-4 w-4 mr-1" />
                  Refresh
                </button>
              </div>

              {previewLoading && <div className="text-xs text-gray-500">Loading preview…</div>}
              {previewError && <div className="text-xs text-red-600">Preview error: {previewError}</div>}

              {preview && !previewLoading && (
                <div className="border rounded-lg p-4 bg-white shadow-sm">
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-sm text-gray-700">
                      Cells: <b>{preview.n_obs}</b>
                      <span className="ml-3">Genes: <b>{preview.n_vars}</b></span>
                      <span className="ml-3">File: <b>{preview.file_mb} MB</b></span>
                    </div>
                    <div className="text-xs text-gray-500">Showing first 5 × 5</div>
                  </div>

                  {/* 横向滚动 + 限制最大宽度 */}
                  <div className="overflow-x-auto mx-auto max-w-screen-lg w-full rounded border">
                    <table className="min-w-max text-xs">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-2 py-1 text-left text-gray-500 whitespace-nowrap">
                            Cell \\ Gene
                          </th>
                          {preview.gene_names.map((g, idx) => (
                            <th
                              key={idx}
                              className="px-2 py-1 text-left text-gray-700 whitespace-nowrap"
                            >
                              {g}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.matrix_head.map((row, i) => (
                          <tr key={i} className={i % 2 ? 'bg-white' : 'bg-gray-50'}>
                            <td className="px-2 py-1 font-medium text-gray-700 whitespace-nowrap">
                              {preview.cell_names[i]}
                            </td>
                            {row.map((v, j) => (
                              <td
                                key={j}
                                className="px-2 py-1 text-gray-700 whitespace-nowrap"
                              >
                                {v}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <p className="mt-2 text-xs text-gray-500">
                    This is a small preview for sanity check. Click “Run Preprocessing” to continue.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Parameters */}
          <div>
            <div className="flex items-center gap-3 mb-6">
              <BeakerIcon className="h-6 w-6 text-gray-600" />
              <h2 className="text-lg font-medium text-gray-900">Preprocessing Parameters</h2>
            </div>

            <div className="space-y-4">
              <div>
                <h3 className="text-md font-medium text-gray-700 mb-4">Quality Control</h3>
                
                <div className="border border-gray-200 rounded-md">
                  <button
                    onClick={() => toggleSection('qualityControl')}
                    className="w-full flex items-center justify-between p-4 text-left hover:bg-gray-50 rounded-t-md"
                  >
                    <span className="font-medium text-gray-700">QC thresholds</span>
                    <ChevronDownIcon 
                      className={`h-5 w-5 text-gray-400 transition-transform ${
                        expandedSections.includes('qualityControl') ? 'rotate-180' : ''
                      }`} 
                    />
                  </button>
                  
                  {expandedSections.includes('qualityControl') && (
                    <div className="border-t border-gray-200 p-6 space-y-8">
                      {/* Min genes per cell */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-3">
                          Min genes per cell
                          <InfoTip
                            text="Keep cells with at least N detected genes; removes low-quality/empty droplets. Typical range: 200–500."
                          />
                        </label>
                        <div className="flex items-center space-x-3">
                          <button
                            onClick={() => updateParameter('minGenesPerCell', parameters.minGenesPerCell - 10)}
                            className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"
                          >
                            <MinusIcon className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            value={parameters.minGenesPerCell}
                            onChange={(e) => updateParameter('minGenesPerCell', parseInt(e.target.value) || 0)}
                            className="w-24 px-3 py-2 border border-gray-300 rounded-md text-center"
                          />
                          <button
                            onClick={() => updateParameter('minGenesPerCell', parameters.minGenesPerCell + 10)}
                            className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"
                          >
                            <PlusIcon className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Min cells per gene */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-3">
                          Min cells per gene
                          <InfoTip
                            text="Keep genes detected in at least N cells; removes extremely sparse genes. Typical range: 3–10."
                          />
                        </label>
                        <div className="flex items-center space-x-3">
                          <button
                            onClick={() => updateParameter('minCellsPerGene', parameters.minCellsPerGene - 1)}
                            className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"
                          >
                            <MinusIcon className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            value={parameters.minCellsPerGene}
                            onChange={(e) => updateParameter('minCellsPerGene', parseInt(e.target.value) || 0)}
                            className="w-24 px-3 py-2 border border-gray-300 rounded-md text-center"
                          />
                          <button
                            onClick={() => updateParameter('minCellsPerGene', parameters.minCellsPerGene + 1)}
                            className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"
                          >
                            <PlusIcon className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Max total counts per cell */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-3">
                          Max total counts per cell
                          <InfoTip
                            text="Discard cells with total UMI counts above this value; helps remove doublets/outliers. Typical range: 20k–60k (dataset-dependent)."
                          />
                        </label>
                        <div className="flex items-center space-x-3">
                          <button
                            onClick={() => updateParameter('maxTotalCountsPerCell', parameters.maxTotalCountsPerCell - 1000)}
                            className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"
                          >
                            <MinusIcon className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            value={parameters.maxTotalCountsPerCell}
                            onChange={(e) => updateParameter('maxTotalCountsPerCell', parseInt(e.target.value) || 0)}
                            className="w-28 px-3 py-2 border border-gray-300 rounded-md text-center"
                          />
                          <button
                            onClick={() => updateParameter('maxTotalCountsPerCell', parameters.maxTotalCountsPerCell + 1000)}
                            className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"
                          >
                            <PlusIcon className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Max % mitochondrial genes */}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-3">
                          Max % mitochondrial genes (Recommended 5%)
                          <InfoTip
                            text="Discard cells with mitochondrial fraction above this value (poor-quality/stressed cells). Common cutoffs are 5–10%."
                          />
                        </label>
                        <div className="space-y-3">
                          <div className="relative">
                            <input
                              type="range"
                              min="0"
                              max="100"
                              value={parameters.maxMitochondrialGenes}
                              onChange={(e) => updateParameter('maxMitochondrialGenes', parseInt(e.target.value))}
                              className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer slider"
                            />
                          </div>
                          <div className="flex justify-between items-center text-sm text-gray-500 relative">
                            <span>0</span>
                            <div 
                              className="absolute bg-red-500 text-white px-2 py-1 rounded text-xs font-medium transform -translate-x-1/2"
                              style={{ left: `${parameters.maxMitochondrialGenes}%` }}
                            >
                              {parameters.maxMitochondrialGenes}
                            </div>
                            <span>100</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Run Preprocessing */}
              <div className="pt-8 flex justify-center">
                <button
                  onClick={handleRunPreprocessing}
                  disabled={isRunning}
                  aria-busy={isRunning}
                  className={`inline-flex items-center px-8 py-4 border border-transparent text-lg font-semibold rounded-xl text-white 
                    ${isRunning ? 'bg-gray-400 cursor-not-allowed' : 'bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600'}
                    focus:outline-none focus:ring-4 focus:ring-orange-300 transition-all duration-200 shadow-lg hover:shadow-xl`}
                >
                  {isRunning ? (
                    <>
                      <svg className="h-6 w-6 mr-3 animate-spin" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
                      </svg>
                      Running… ({elapsed}s)
                    </>
                  ) : (
                    <>
                      <PlayIcon className="h-6 w-6 mr-3" />
                      Run Preprocessing
                    </>
                  )}
                </button>
              </div>

              {successMsg && (
                <div className="mt-4 rounded-md border border-green-200 bg-green-50 text-green-700 p-3 text-sm">
                  {successMsg}
                </div>
              )}
              {runError && (
                <div className="mt-4 rounded-md border border-red-200 bg-red-50 text-red-700 p-3 text-sm">
                  <div className="font-medium mb-1">Preprocessing failed</div>
                  <div className="break-words">{runError}</div>
                </div>
              )}

              {/* Results - ONLY Full (QC + normalized) preview; downloads keep three cards */}
              {(procSummary || fullPreview || fullPreviewError || fullPreviewLoading) && (
                <div className="mt-8 border rounded-xl p-6 bg-white shadow-sm">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-md font-semibold text-gray-900">Results Preview (FULL: QC + normalized)</h3>
                    
                    {/* Single Download button */}
                    <a href="/api/preprocess/download" className="inline-block text-xs px-3 py-2 rounded-md bg-blue-600 text-white hover:bg-blue-700">
                      Download normalized_all.h5ad
                    </a>
                  </div>

                  {procSummary && (
                    <div className="text-sm text-gray-700 mb-4">
                      <div>Cells: <b>{procSummary.after_qc.n_obs}</b> <span className="text-gray-500">(was {procSummary.before.n_obs})</span></div>
                      <div>Genes: <b>{procSummary.after_qc.n_vars}</b> <span className="text-gray-500">(was {procSummary.before.n_vars})</span></div>
                    </div>
                  )}

                  {fullPreviewLoading && <div className="text-xs text-gray-500">Loading FULL preview…</div>}
                  {fullPreviewError && <div className="text-xs text-red-600">FULL preview error: {fullPreviewError}</div>}

                  {fullPreview && !fullPreviewLoading && (
                    <div className="border rounded-lg p-4 bg-white">
                      <div className="flex items-center justify-between mb-3">
                        <div className="text-sm text-gray-700">
                          Cells: <b>{fullPreview.n_obs}</b>
                          <span className="ml-3">Genes: <b>{fullPreview.n_vars}</b></span>
                          <span className="ml-3">File: <b>{fullPreview.file_mb} MB</b></span>
                        </div>
                        <div className="text-xs text-gray-500">Showing first 5 × 5 (FULL)</div>
                      </div>

                      {/* 横向滚动 + 限制最大宽度 */}
                      <div className="overflow-x-auto mx-auto max-w-screen-lg w-full border rounded">
                        <table className="min-w-max text-xs">
                          <thead className="bg-gray-50">
                            <tr>
                              <th className="px-2 py-1 text-left text-gray-500 whitespace-nowrap">
                                Cell \\ Gene
                              </th>
                              {fullPreview.gene_names.map((g, idx) => (
                                <th key={idx} className="px-2 py-1 text-left text-gray-700 whitespace-nowrap">
                                  {g}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {fullPreview.matrix_head.map((row, i) => (
                              <tr key={i} className={i % 2 ? 'bg-white' : 'bg-gray-50'}>
                                <td className="px-2 py-1 font-medium text-gray-700 whitespace-nowrap">
                                  {fullPreview.cell_names[i]}
                                </td>
                                {row.map((v, j) => (
                                  <td key={j} className="px-2 py-1 text-gray-700 whitespace-nowrap">
                                    {v}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <p className="mt-2 text-xs text-gray-500">
                        This preview shows the QC-filtered & normalized full matrix (all genes).
                      </p>
                    </div>
                  )}
                </div>
              )}

            </div>
          </div>
        </div>
      </div>
    </div>
  );
}