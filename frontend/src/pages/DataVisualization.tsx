import React, { useEffect, useMemo, useState } from 'react';
import {
  CloudArrowUpIcon,
  DocumentArrowUpIcon,
  MinusIcon,
  PlusIcon,
  PlayIcon,
  CpuChipIcon,
  ArchiveBoxArrowDownIcon,
  InformationCircleIcon,
  ArrowTopRightOnSquareIcon,
  ChevronDownIcon,
  ChartBarIcon,
} from '@heroicons/react/24/outline';

type Method = 'umap' | 'tsne';

type UploadPreview = {
  n_obs: number;
  n_vars: number;
  file_mb?: number;
};

type GeneExistsResp = { found: string[]; missing: string[]; n_found: number; n_missing: number };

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

export default function DataVisualization() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // [CHANGED] 合并 Step1：展开 key 改为 'step1Parameters' + 'visualizationParameters'
  const [expandedSections, setExpandedSections] = useState<string[]>(['step1Parameters']);
  const [selectedMethod, setSelectedMethod] = useState<Method>('umap');

  // 顶部状态区
  const [hasStep1, setHasStep1] = useState(false);

  // Run status + error
  const [isRunning, setIsRunning] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [errorText, setErrorText] = useState('');

  // Result / preview control
  const [hasResult, setHasResult] = useState(false);
  const [lastMethod, setLastMethod] = useState<Method | null>(null);
  const [imgKey, setImgKey] = useState<number>(Date.now()); // force <img> refresh

  // Summary after upload/use-processed
  const [dataInfo, setDataInfo] = useState<UploadPreview | null>(null);

  // Whether to reuse processed.h5ad from Preprocessing page
  const [useProcessed, setUseProcessed] = useState<boolean>(false);

  // Render params for preview/download
  const [pointSize, setPointSize] = useState<number>(2);
  const [dpiPreview, setDpiPreview] = useState<number>(150);
  const [dpiDownload, setDpiDownload] = useState<number>(200);

  // Color-by + legend (Tab 1)
  const [colorBy, setColorBy] = useState<string>(''); // '', 'leiden', 'louvain', 'cell_type'
  const [showLegend, setShowLegend] = useState<boolean>(true);

  // Tabs: 'obs' | 'gene'
  const [activeTab, setActiveTab] = useState<'obs' | 'gene'>('obs');

  // Tab 1: module score
  const [moduleGenes, setModuleGenes] = useState<string>('');
  const [makingScore, setMakingScore] = useState<boolean>(false);

  // Tab 2: single gene
  const [geneInput, setGeneInput] = useState<string>('');
  const [geneChecked, setGeneChecked] = useState<GeneExistsResp | null>(null);
  const [geneForPlot, setGeneForPlot] = useState<string>(''); // actually plotted gene (after click Plot)

  // Tab 2: multi-gene grid
  const [genePanelText, setGenePanelText] = useState<string>('');
  const [genePanelCols, setGenePanelCols] = useState<number>(3);
  const [useRawForPanel, setUseRawForPanel] = useState<boolean>(false);
  const [previewKind, setPreviewKind] = useState<'obs' | 'gene' | 'panel'>('obs');

  const [elapsed, setElapsed] = React.useState(0);
  const timerRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // [NEW] HVG & PCA 唯一参数入口（去掉了 HVG 面板里的 neighbors，避免与 UMAP 重复）
  const [hvgParams, setHvgParams] = useState({
    flavor: 'seurat_v3',     // 'seurat_v3' | 'cell_ranger' | 'seurat'
    nTopGenes: 2000,
    scaleMax: 10,
    nPCs: 40,                // PCA 维数（真正生效，传给 /hvg-pca）
  });

  // Visualization parameters（含 UMAP/t-SNE；随机种子也被 Step1 复用传给 /hvg-pca）
  const [visualizationParameters, setVisualizationParameters] = useState({
    // UMAP
    nNeighbors: 15,         // 最终生效的 k（/run 使用）
    minDist: 0.5,
    nComponents: 2,
    metric: 'euclidean',
    randomState: 0,        // 也作为 /hvg-pca 的 PCA 随机种子
    // t-SNE
    perplexity: 30,
    learningRate: 200,
    nIter: 1000,
  });

  const [ttlMinutes, setTtlMinutes] = useState<number | null>(null);
  const [showTTLNotice, setShowTTLNotice] = useState(true);
  const [sinceLastSec, setSinceLastSec] = useState<number | null>(null);
  const [remainSec, setRemainSec] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/health');
        const j = await r.json();
        if (r.ok && typeof j?.ttl_minutes === 'number') setTtlMinutes(j.ttl_minutes);
        else setTtlMinutes(20);
      } catch { setTtlMinutes(20); }
    })();
  }, []);

  useEffect(() => {
    let pollTimer: number | null = null;
    let tickTimer: number | null = null;

    const pull = async () => {
      try {
        const r = await fetch('/api/visualization/status');
        const j = await r.json();
        if (r.ok) {
          if (typeof j?.since_last_seconds === 'number') setSinceLastSec(j.since_last_seconds); else setSinceLastSec(null);
          if (typeof j?.remain_seconds === 'number') setRemainSec(j.remain_seconds); else setRemainSec(null);
          if (typeof j?.ttl_minutes === 'number') setTtlMinutes(j.ttl_minutes);
        }
      } catch {/* ignore */}
    };

    pull();
    pollTimer = window.setInterval(pull, 30000);

    tickTimer = window.setInterval(() => {
      setSinceLastSec(v => (typeof v === 'number' ? v + 1 : v));
      setRemainSec(v => (typeof v === 'number' && v > 0 ? v - 1 : v));
    }, 1000);

    return () => { if (pollTimer) clearInterval(pollTimer); if (tickTimer) clearInterval(tickTimer); };
  }, []);


  const [colorOptions, setColorOptions] = useState<string[]>([]);
  const [previewSize, setPreviewSize] = useState<'sm' | 'md' | 'lg'>('md');
  const previewWidth = { sm: 640, md: 880, lg: 1100 }[previewSize];
  

  useEffect(() => {
    fetch('/api/visualization/obs-columns')
      .then((res) => res.json())
      .then((data) => {
        if (data.columns) {
          setColorOptions(data.columns);
        }
      });
  }, []);

  // [CHANGED] localStorage 读写：去掉 pcaParameters 的存取
  useEffect(() => {
    try {
      const saved = localStorage.getItem('dv_state_v1');
      if (saved) {
        const s = JSON.parse(saved);
        if (s.selectedMethod) setSelectedMethod(s.selectedMethod);
        if (s.visualizationParameters) setVisualizationParameters(s.visualizationParameters);
        if (s.pointSize) setPointSize(Number(s.pointSize));
        if (s.dpiPreview) setDpiPreview(Number(s.dpiPreview));
        if (s.dpiDownload) setDpiDownload(Number(s.dpiDownload));
        if (typeof s.useProcessed === 'boolean') setUseProcessed(s.useProcessed);
        if (typeof s.colorBy === 'string') setColorBy(s.colorBy);
        if (typeof s.showLegend === 'boolean') setShowLegend(s.showLegend);
        if (s.activeTab === 'gene' || s.activeTab === 'obs') setActiveTab(s.activeTab);
        // [REMOVED] if (s.pcaParameters) setPcaParameters(s.pcaParameters);
      }
    } catch {}
  }, []);

  useEffect(() => {
    const payload = {
      selectedMethod,
      // [REMOVED] pcaParameters,
      visualizationParameters,
      pointSize,
      dpiPreview,
      dpiDownload,
      useProcessed,
      colorBy,
      showLegend,
      activeTab,
    };
    try {
      localStorage.setItem('dv_state_v1', JSON.stringify(payload));
    } catch {}
  }, [
    selectedMethod,
    visualizationParameters,
    pointSize,
    dpiPreview,
    dpiDownload,
    useProcessed,
    colorBy,
    showLegend,
    activeTab,
  ]);

  // 参数检查
  const paramWarnings = useMemo(() => {
    const warns: string[] = [];
    if (selectedMethod === 'tsne') {
      const p = visualizationParameters.perplexity;
      if (p < 5 || p > 50) warns.push('Perplexity is usually in the range 5–50.');
      if (dataInfo && p >= Math.max(5, Math.floor(dataInfo.n_obs / 3))) {
        warns.push(`Perplexity (${p}) should be < n_obs / 3 (≈ ${Math.floor(dataInfo.n_obs / 3)}).`);
      }
    } else {
      const k = visualizationParameters.nNeighbors;
      if (k < 2 || k > 100) warns.push('n_neighbors is usually in the range 2–100.');
      if (dataInfo && k >= dataInfo.n_obs) {
        warns.push(`n_neighbors (${k}) should be < n_obs (${dataInfo.n_obs}).`);
      }
    }
    return warns;
  }, [selectedMethod, visualizationParameters, dataInfo]);

  // Helpers
  const toggleSection = (section: string) => {
    setExpandedSections((prev) => (prev.includes(section) ? prev.filter((s) => s !== section) : [...prev, section]));
  };

  const updateVisualizationParameter = (key: keyof typeof visualizationParameters, value: number | string) => {
    setVisualizationParameters((prev) => ({
      ...prev,
      [key]: typeof value === 'number' ? Math.max(0.01, value) : value,
    }));
  };

  async function readErr(res: Response) {
    try {
      const j = await res.json();
      return (j && (j.error || j.message)) || JSON.stringify(j);
    } catch {
      const t = await res.text();
      return t.slice(0, 200);
    }
  }

  const handleFileUpload = (file: File) => {
    if (file.size > 500 * 1024 * 1024) {
      alert('File size exceeds 500MB limit');
      return;
    }
    const allowedTypes = ['.h5', '.h5ad', '.csv', '.zip'];
    const fileExtension = '.' + file.name.split('.').pop()?.toLowerCase();
    if (!allowedTypes.includes(fileExtension)) {
      alert('Only H5, H5AD, CSV and ZIP files are allowed');
      return;
    }
    setSelectedFile(file);
    setUseProcessed(false); // picking a file disables "use processed"
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) handleFileUpload(files[0]);
  };
  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) handleFileUpload(files[0]);
  };

  // Use processed.h5ad from the server
  async function useProcessedOnServer(): Promise<UploadPreview | null> {
    const res = await fetch('/api/visualization/use-processed', { method: 'POST' });
    if (!res.ok) throw new Error(await readErr(res));
    try {
      return await res.json();
    } catch {
      return null;
    }
  }

  // 主流程：Upload/UseProcessed -> HVG+PCA -> UMAP/t-SNE
  const handleRunVisualization = async () => {
    if (!useProcessed && !selectedFile) {
      alert('Please upload a preprocessed file first, or enable "Use processed from Preprocess".');
      return;
    }
    if (paramWarnings.length > 0 && !confirm(`Parameter warnings:\n- ${paramWarnings.join('\n- ')}\n\nContinue?`)) return;

    setIsRunning(true);
    setStatusText(useProcessed ? 'Loading preprocessed file...' : 'Uploading...');
    setErrorText('');
    setHasResult(false);
    setHasStep1(true);

    setElapsed(0);
    const start = Date.now();
    if (timerRef.current !== null) clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);

    try {
      if (useProcessed) {
        const info = await useProcessedOnServer();
        if (info && (info.n_obs || info.n_vars)) setDataInfo(info);
        await loadColorOptions();
      } else {
        const uploadForm = new FormData();
        uploadForm.append('file', selectedFile as File);
        const uploadRes = await fetch('/api/visualization/upload', { method: 'POST', body: uploadForm });
        if (!uploadRes.ok) throw new Error(await readErr(uploadRes));
        try {
          const j = await uploadRes.json();
          if (j && (j.n_obs || j.n_vars)) setDataInfo(j);
          await loadColorOptions();
        } catch {}
      }

      // HVG + PCA（替代原 /pca；不再传 n_neighbors，避免与 UMAP 的 k 重复）
      setStatusText('Running HVG + PCA...');
      const hvgForm = new FormData();
      hvgForm.append('flavor', hvgParams.flavor);
      hvgForm.append('n_top_genes', String(hvgParams.nTopGenes));
      hvgForm.append('scale_max_value', String(hvgParams.scaleMax));
      hvgForm.append('n_pcs', String(hvgParams.nPCs));
      // [NEW] 与 UMAP/tSNE 共用同一随机种子
      hvgForm.append('random_state', String(visualizationParameters.randomState));

      const hvgRes = await fetch('/api/visualization/hvg-pca', { method: 'POST', body: hvgForm });
      if (!hvgRes.ok) throw new Error(await readErr(hvgRes));

      // 读取回执，便于快速确认 flavor/layer/HVG 数
      try {
        const info = await hvgRes.json();
        if (info && typeof info === 'object') {
          setStatusText(
            `HVG done: ${info.n_hvg ?? '-'} genes • flavor=${info.flavor_used ?? 'NA'} • layer=${info.used_layer ?? 'X'}`
          );
        }
      } catch {
        /* ignore */
      }

      // UMAP/t-SNE
      setStatusText(`Running ${selectedMethod.toUpperCase()}...`);
      const vizForm = new FormData();
      vizForm.append('method', selectedMethod);
      if (selectedMethod === 'umap') {
        vizForm.append('n_neighbors', String(visualizationParameters.nNeighbors)); // 唯一生效的 k
        vizForm.append('min_dist', String(visualizationParameters.minDist));
        vizForm.append('n_components', String(visualizationParameters.nComponents));
        vizForm.append('metric', visualizationParameters.metric);
        vizForm.append('random_state', String(visualizationParameters.randomState));
      } else {
        vizForm.append('perplexity', String(visualizationParameters.perplexity));
        vizForm.append('learning_rate', String(visualizationParameters.learningRate));
        vizForm.append('n_iter', String(visualizationParameters.nIter));
        vizForm.append('random_state', String(visualizationParameters.randomState));
      }
      const vizRes = await fetch('/api/visualization/run', { method: 'POST', body: vizForm });
      if (!vizRes.ok) throw new Error(await readErr(vizRes));

      // Success
      setStatusText('Rendering image...');
      setImgKey(Date.now());
      setLastMethod(selectedMethod);
      setHasResult(true);
      await loadColorOptions();
      setStatusText('Done.');
    } catch (e: any) {
      setErrorText(e.message || String(e));
      setStatusText('Failed.');
    } finally {
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setIsRunning(false);
    }
  };

  const loadColorOptions = async () => {
    try {
      const res = await fetch('/api/visualization/obs-columns');
      if (!res.ok) {
        setColorOptions([]);
        return;
      }
      const j = await res.json();
      setColorOptions(Array.isArray(j?.columns) ? j.columns : []);
    } catch {
      setColorOptions([]);
    }
  };

  // Build image URL (OBS/module-score OR single-gene)
  const imgUrl = (name: Method, fmt: 'png' | 'pdf' | 'jpg', dpi: number) => {
    const q = new URLSearchParams({
      name,
      format: fmt,
      dpi: String(dpi),
      point: String(pointSize),
      legend: String(showLegend),
    });
    if (activeTab === 'gene' && geneForPlot) {
      q.set('gene', geneForPlot);
      q.delete('color');
    } else {
      if (colorBy) q.set('color', colorBy);
    }
    return `/api/visualization/image?${q.toString()}&_=${imgKey}`;
  };

  // Build multi-gene panel URL
  const panelUrl = (name: Method, dpi: number) => {
    const genes = genePanelText.trim().replace(/\s+/g, ' ');
    const q = new URLSearchParams({
      name,
      genes,
      ncols: String(genePanelCols),
      dpi: String(dpi),
      point: String(pointSize),
      use_raw: String(useRawForPanel),
    });
    return `/api/visualization/image-genes?${q.toString()}&_=${imgKey}`;
  };

  // ---- Tab 1: make module score ----
  const handleMakeModuleScore = async () => {
    const genes = moduleGenes.split(/[\s,]+/).filter(Boolean);
    if (genes.length === 0) {
      alert('Please input at least one gene.');
      return;
    }
    setMakingScore(true);
    try {
      const res = await fetch('/api/visualization/genes/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ genes }),
      });
      if (!res.ok) throw new Error(await readErr(res));
      const j = await res.json();
      await loadColorOptions();
      setColorBy(j.score_column);
      setActiveTab('obs'); // stay on obs tab
      setPreviewKind('obs');
      setImgKey(Date.now());
      setHasResult(true);
    } catch (e: any) {
      alert(e.message || String(e));
    } finally {
      setMakingScore(false);
    }
  };

  // ---- Tab 2: single gene ----
  const handleCheckGene = async () => {
    const g = geneInput.trim();
    if (!g) {
      alert('Enter a gene symbol');
      return;
    }
    try {
      const res = await fetch(`/api/visualization/genes/exists?names=${encodeURIComponent(g)}`);
      if (!res.ok) throw new Error(await readErr(res));
      const j = (await res.json()) as GeneExistsResp;
      setGeneChecked(j);
      if (j.n_found === 0) alert(`Not found: ${j.missing?.join(', ')}`);
    } catch (e: any) {
      alert(e.message || String(e));
    }
  };

  const handlePlotGene = () => {
    const g = geneInput.trim();
    if (!g) {
      alert('Enter a gene symbol');
      return;
    }
    setGeneForPlot(g); // actual plotted gene
    setActiveTab('gene');
    setPreviewKind('gene');
    setImgKey(Date.now());
    setHasResult(true);
  };

  // ---- Tab 2: multi-gene panel ----
  const handlePlotPanel = () => {
    const genes = genePanelText.split(/[\s,]+/).filter(Boolean);
    if (genes.length === 0) {
      alert('Enter at least one gene');
      return;
    }
    if (genes.length > 12) {
      alert('Please limit to ≤ 12 genes per panel');
      return;
    }
    setPreviewKind('panel');
    setActiveTab('gene');
    setImgKey(Date.now());
    setHasResult(true);
  };

  const handleResetVisualization = async () => {
    if (!confirm('Clear uploads/viz/* (this will remove input.h5ad / adata_pca.h5ad / *.csv)')) return;
    try {
      const r = await fetch('/api/visualization/reset', { method: 'POST' });
      const js = await r.json().catch(() => ({}));
      alert(`Visualization reset: removed ${Array.isArray(js.removed) ? js.removed.length : 0} item(s).`);
    } catch (e: any) {
      alert('Reset failed: ' + (e.message || String(e)));
    }
  };

return (
  <div className="max-w-8xl mx-auto px-6 py-8 bg-gradient-to-br from-gray-50 to-gray-100 min-h-screen">
    <div className="bg-white rounded-xl shadow-xl border border-gray-200 p-8 backdrop-blur-sm">
      {/* Title */}
      <div className="mb-8 pb-4 border-b border-gray-100">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold bg-gradient-to-r from-gray-800 to-gray-600 bg-clip-text text-transparent">
              Data Visualization
            </h1>

            {showTTLNotice && (
              <div className="mt-3 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                <svg className="h-5 w-5 mt-0.5 flex-none" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M11.001 10h2v5h-2v-5zM11 16h2v2h-2v-2z" />
                  <path d="M1 21h22L12 2 1 21z" />
                </svg>
                <div className="text-sm leading-5">
                  <b>Reminder:</b> Visualization files are auto-purged after <b>{ttlMinutes ?? 20}</b> minutes of inactivity.
                  <div className="mt-1 text-[12px]">
                    {typeof sinceLastSec === 'number' ? (
                      <>Last update: <b>{Math.floor(sinceLastSec/60)}m {sinceLastSec%60}s</b></>
                    ) : <>Last update: <i>n/a</i></>}
                    {"  •  "}
                    {ttlMinutes === 0 ? (
                      <>Auto-purge: <b>disabled</b></>
                    ) : typeof remainSec === 'number' ? (
                      <>Time remaining: <b>{Math.floor(remainSec/60)}m {remainSec%60}s</b></>
                    ) : <>Time remaining: <i>n/a</i></>}
                  </div>
                  <div className="mt-1 text-[11px] text-amber-700">(Use “Reset visualization” to clear manually.)</div>
                </div>
                <button
                  onClick={() => setShowTTLNotice(false)}
                  className="ml-auto -mr-1 rounded p-1 text-amber-700 hover:bg-amber-100"
                  aria-label="Dismiss reminder"
                  title="Dismiss"
                >✕</button>
              </div>
            )}

            <p className="text-sm text-gray-500 mt-1">
              Upload or reuse processed data and create PCA + UMAP/t-SNE visualizations
            </p>
          </div>

          {/* 清理服务器端可视化产物：与“Reset parameters”不同 */}
          <button
            onClick={handleResetVisualization}
            className="shrink-0 self-start md:self-auto px-3 py-2 border rounded-md text-red-600 hover:bg-red-50"
            title="Clear uploads/viz/*"
          >
            Reset visualization
          </button>
        </div>

        {/* Status badge */}
        {isRunning && (
          <div className="ml-auto flex items-center gap-3 px-3 py-1 rounded-full bg-purple-50 border border-purple-200 mt-3">
            <div className="h-2 w-2 rounded-full bg-purple-500 animate-pulse"></div>
            <span className="text-sm text-purple-700 font-medium">
              Running: {statusText} • {elapsed}s
            </span>
          </div>
        )}
        {!isRunning && statusText && !errorText && (
          <div className="ml-auto mt-3 px-3 py-1 rounded-full bg-green-50 border border-green-200 text-green-700 text-sm">
            {statusText}
          </div>
        )}
        {!isRunning && errorText && (
          <div className="ml-auto mt-3 px-3 py-1 rounded-full bg-red-50 border border-red-200 text-red-700 text-sm">
            {errorText}
          </div>
        )}
      </div>

      <div className="space-y-8">
        {/* Data Source */}
        <div className="space-y-6 bg-gradient-to-r from-gray-50 to-green-50 rounded-xl p-6 border border-gray-100">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <div className="w-2 h-6 bg-gradient-to-b from-green-500 to-emerald-500 rounded-full"></div>
              <h2 className="text-lg font-semibold text-gray-900">Data Source</h2>
            </div>
          </div>

          {/* Use-processed toggle */}
          <div className="flex items-center gap-3">
            <input
              id="useProcessed"
              type="checkbox"
              checked={useProcessed}
              onChange={(e) => { setUseProcessed(e.target.checked); if (e.target.checked) setSelectedFile(null); }}
              className="h-4 w-4 text-emerald-600 border-gray-300 rounded focus:ring-emerald-500"
            />
            <label htmlFor="useProcessed" className="text-sm text-gray-700">
              Use preprocessed <code>.h5ad</code> from Data Preprocessing page
            </label>
          </div>

          {!useProcessed && (
            <div>
              <h3 className="text-md font-medium text-gray-900 mb-3">Upload your preprocessed file</h3>
              <div
                className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
                  isDragOver ? 'border-green-400 bg-green-50' : 'border-gray-300 bg-gray-50'
                } py-3 px-4`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
              >
                <CloudArrowUpIcon className="h-6 w-6 text-gray-400 mx-auto mb-1" />
                <p className="text-sm text-gray-600 mb-1">Drag and drop preprocessed file here</p>
                <p className="text-xs text-gray-500 mb-2">Limit 500MB per file • H5, H5AD, CSV, ZIP</p>

                <div className="flex justify-center">
                  <label className="bg-white border border-gray-300 rounded-md px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 cursor-pointer">
                    Browse files
                    <input type="file" className="hidden" accept=".h5,.h5ad,.csv,.zip" onChange={handleFileInputChange} />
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
            </div>
          )}

          {/* Info after upload/use-processed */}
          {dataInfo && (
            <div className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
              Loaded data: <b>{dataInfo.n_obs?.toLocaleString?.() ?? '-'}</b> cells × <b>{dataInfo.n_vars?.toLocaleString?.() ?? '-'}</b> genes
              {typeof dataInfo.file_mb === 'number' ? <> • file size {dataInfo.file_mb} MB</> : null}
            </div>
          )}
        </div>

        {/* Step 1: HVG & PCA —— 已移除三个开关 */}
        <div className="space-y-6 bg-gradient-to-r from-blue-50 to-indigo-50 rounded-xl p-6 border border-gray-100">
          <div className="flex items-centered gap-2 mb-4">
            <div className="w-2 h-6 bg-gradient-to-b from-blue-500 to-indigo-500 rounded-full"></div>
            <h2 className="text-lg font-semibold text-gray-900">Step 1: Highly Variable Genes & PCA</h2>
          </div>

          <div className="border border-gray-200 rounded-md">
            <button
              onClick={() => toggleSection('step1Parameters')}
              className="w-full flex items-center justify-between p-4 text-left hover:bg-gray-50 rounded-t-md"
            >
              <div className="flex items-center gap-2">
                <CpuChipIcon className="h-5 w-5 text-blue-600" />
                <span className="font-medium text-gray-700">HVG + PCA Parameters</span>
              </div>
              <ChevronDownIcon className={`h-5 w-5 text-gray-400 transition-transform ${expandedSections.includes('step1Parameters') ? 'rotate-180' : ''}`} />
            </button>

            {expandedSections.includes('step1Parameters') && (
              <div className="border-t border-gray-200 p-6 grid gap-6 md:grid-cols-3">
                <label className="flex flex-col text-sm">
                  <span className="text-gray-700">Flavor
                  <InfoTip
                    text="Choose the flavor for identifying highly variable genes."
                    href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.pp.highly_variable_genes.html"
                  />
                  </span>
                  <select
                    value={hvgParams.flavor}
                    onChange={(e) => setHvgParams((p) => ({ ...p, flavor: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  >
                    <option value="seurat_v3">seurat_v3</option>
                    <option value="cell_ranger">cell_ranger</option>
                    <option value="seurat">seurat</option>
                  </select>
                  <span className="text-xs text-gray-500 mt-1">
                    seurat_v3 expects integer counts.
                  </span>
                </label>

                <label className="flex flex-col text-sm">
                  <span className="text-gray-700">n_top_genes
                  <InfoTip
                    text="Number of highly-variable genes to keep. Mandatory if flavor='seurat_v3'."
                    href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.pp.highly_variable_genes.html"
                  /></span>
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={hvgParams.nTopGenes}
                    onChange={(e) => setHvgParams((p) => ({ ...p, nTopGenes: +e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  />
                </label>

                <label className="flex flex-col text-sm">
                  <span className="text-gray-700">scale max_value
                  <InfoTip
                    text="Clip (truncate) to this value after scaling."
                    href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.pp.scale.html"
                  /></span>
                  <input
                    type="number"
                    step={1}
                    value={hvgParams.scaleMax}
                    onChange={(e) => setHvgParams((p) => ({ ...p, scaleMax: +e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  />
                </label>

                <label className="flex flex-col text-sm">
                  <span className="text-gray-700">n_pcs
                  <InfoTip
                    text="Use this many PCs."
                    href="https://scanpy.readthedocs.io/en/stable/api/generated/scanpy.pp.neighbors.html"
                  /></span>
                  <input
                    type="number"
                    min={2}
                    value={hvgParams.nPCs}
                    onChange={(e) => setHvgParams((p) => ({ ...p, nPCs: +e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  />
                </label>

                <label className="flex flex-col text-sm">
                  <span className="text-gray-700">Random seed
                  <InfoTip
                    text="A numpy random seed. (default 0.)"
                  /></span>
                  <input
                    type="number"
                    value={visualizationParameters.randomState}
                    onChange={(e) => setVisualizationParameters((p) => ({ ...p, randomState: +e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  />
                  <span className="text-xs text-gray-500 mt-1">
                    Used for PCA and UMAP/t-SNE to keep runs reproducible.
                  </span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Step 2: Visualization */}
        <div className="space-y-6 bg-gradient-to-r from-purple-50 to-pink-50 rounded-xl p-6 border border-gray-100">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-2 h-6 bg-gradient-to-b from-purple-500 to-pink-500 rounded-full"></div>
            <h2 className="text-lg font-semibold text-gray-900">Step 2: Visualization Method</h2>
          </div>

          <div className="space-y-3 mb-6">
            <label className="flex items-center">
              <input
                type="radio"
                name="visualizationMethod"
                value="umap"
                checked={selectedMethod === 'umap'}
                onChange={(e) => setSelectedMethod(e.target.value as Method)}
                className="h-5 w-5 text-purple-600 focus:ring-purple-500 border-gray-300 focus:ring-2"
              />
              <span className="ml-3 text-gray-700 font-medium">UMAP (Uniform Manifold Approximation and Projection)</span>
            </label>
            <label className="flex items-center">
              <input
                type="radio"
                name="visualizationMethod"
                value="tsne"
                checked={selectedMethod === 'tsne'}
                onChange={(e) => setSelectedMethod(e.target.value as Method)}
                className="h-5 w-5 text-purple-600 focus:ring-purple-500 border-gray-300 focus:ring-2"
              />
              <span className="ml-3 text-gray-700 font-medium">t-SNE (t-Distributed Stochastic Neighbor Embedding)</span>
            </label>
          </div>

          <div className="border border-gray-200 rounded-md">
            <button
              onClick={() => toggleSection('visualizationParameters')}
              className="w-full flex items-center justify-between p-4 text-left hover:bg-gray-50 rounded-t-md"
            >
              <div className="flex items-center gap-2">
                <ChartBarIcon className="h-5 w-5 text-purple-600" />
                <span className="font-medium text-gray-700">
                  {selectedMethod === 'umap' ? 'UMAP Parameters' : 't-SNE Parameters'}
                </span>
              </div>
              <ChevronDownIcon className={`h-5 w-5 text-gray-400 transition-transform ${expandedSections.includes('visualizationParameters') ? 'rotate-180' : ''}`} />
            </button>

            {expandedSections.includes('visualizationParameters') && (
              <div className="border-t border-gray-200 p-6 space-y-6">
                {selectedMethod === 'umap' ? (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-3">Number of Neighbors
                        <InfoTip
                          text="The size of local neighborhood (in terms of number of neighboring data points) used for manifold approximation. (default: 15)"
                          href="https://scanpy.readthedocs.io/en/stable/api/generated/scanpy.pp.neighbors.html"/>
                      </label>
                      <div className="flex items-center space-x-3">
                        <button onClick={() => updateVisualizationParameter('nNeighbors', Math.max(2, visualizationParameters.nNeighbors - 1))} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><MinusIcon className="h-4 w-4" /></button>
                        <input type="number" value={visualizationParameters.nNeighbors} onChange={(e) => updateVisualizationParameter('nNeighbors', parseInt(e.target.value) || 2)} className="w-24 px-3 py-2 border border-gray-300 rounded-md text-center" />
                        <button onClick={() => updateVisualizationParameter('nNeighbors', visualizationParameters.nNeighbors + 1)} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><PlusIcon className="h-4 w-4" /></button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-3">Minimum Distance
                        <InfoTip
                          text="The effective minimum distance between embedded points. (default: 0.5)"
                          href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.tl.umap.html"/>
                      </label>
                      <div className="space-y-3">
                        <div className="relative">
                          <input type="range" min="0.01" max="1" step="0.01" value={visualizationParameters.minDist} onChange={(e) => updateVisualizationParameter('minDist', parseFloat(e.target.value))} className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer slider" />
                        </div>
                        <div className="flex justify-between items-center text-sm text-gray-500 relative">
                          <span>0.01</span>
                          <div className="absolute bg-purple-500 text-white px-2 py-1 rounded text-xs font-medium transform -translate-x-1/2" style={{ left: `${((visualizationParameters.minDist - 0.01) / 0.99) * 100}%` }}>
                            {visualizationParameters.minDist}
                          </div>
                          <span>1.0</span>
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-3">Metric
                         <InfoTip
                          text="A known metric’s name or a callable that returns a distance. (default: 'euclidean')"
                          href="https://scanpy.readthedocs.io/en/stable/api/generated/scanpy.pp.neighbors.html"/>
                      </label>
                      <select value={visualizationParameters.metric} onChange={(e) => updateVisualizationParameter('metric', e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md">
                        <option value="euclidean">Euclidean</option>
                        <option value="manhattan">Manhattan</option>
                        <option value="cosine">Cosine</option>
                        <option value="correlation">Correlation</option>
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-3">Perplexity
                        <InfoTip
                          text="The perplexity is related to the number of nearest neighbors that is used in other manifold learning algorithms. (default: 30)"
                          href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.tl.tsne.html"/>
                      </label>
                      <div className="flex items-center space-x-3">
                        <button onClick={() => updateVisualizationParameter('perplexity', Math.max(5, visualizationParameters.perplexity - 1))} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><MinusIcon className="h-4 w-4" /></button>
                        <input type="number" value={visualizationParameters.perplexity} onChange={(e) => updateVisualizationParameter('perplexity', parseInt(e.target.value) || 5)} className="w-24 px-3 py-2 border border-gray-300 rounded-md text-center" />
                        <button onClick={() => updateVisualizationParameter('perplexity', Math.min(50, visualizationParameters.perplexity + 1))} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><PlusIcon className="h-4 w-4" /></button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-3">Learning Rate
                        <InfoTip
                          text="The learning rate can be a critical parameter. It should be between 100 and 1000. (default: 200)"
                          href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.tl.tsne.html"/>
                      </label>
                      <div className="flex items-center space-x-3">
                        <button onClick={() => updateVisualizationParameter('learningRate', Math.max(10, visualizationParameters.learningRate - 10))} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><MinusIcon className="h-4 w-4" /></button>
                        <input type="number" value={visualizationParameters.learningRate} onChange={(e) => updateVisualizationParameter('learningRate', parseInt(e.target.value) || 10)} className="w-24 px-3 py-2 border border-gray-300 rounded-md text-center" />
                        <button onClick={() => updateVisualizationParameter('learningRate', visualizationParameters.learningRate + 10)} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><PlusIcon className="h-4 w-4" /></button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-3">Number of Iterations
                        <InfoTip
                          text="Controls the maximum number of iterations for the t-SNE optimization process."/>
                      </label>
                      <div className="flex items-center space-x-3">
                        <button onClick={() => updateVisualizationParameter('nIter', Math.max(200, visualizationParameters.nIter - 100))} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><MinusIcon className="h-4 w-4" /></button>
                        <input type="number" value={visualizationParameters.nIter} onChange={(e) => updateVisualizationParameter('nIter', parseInt(e.target.value) || 100)} className="w-28 px-3 py-2 border border-gray-300 rounded-md text-center" />
                        <button onClick={() => updateVisualizationParameter('nIter', visualizationParameters.nIter + 100)} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><PlusIcon className="h-4 w-4" /></button>
                      </div>
                    </div>
                  </>
                )}

                {/* Parameter warnings */}
                {paramWarnings.length > 0 && (
                  <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    <ul className="list-disc ml-5">
                      {paramWarnings.map((w, i) => (<li key={i}>{w}</li>))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Preview Settings */}
        <div className="bg-white border rounded-xl p-6">
          <h3 className="text-md font-semibold text-gray-900 mb-4">Preview Settings</h3>

          {/* 顶部 4 列：Point / Preview DPI / Download DPI / Preview size（移到 Download DPI 右侧，外观一致） */}
          <div className="grid gap-6 md:grid-cols-4 mb-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Point Size</label>
              <div className="flex items-center space-x-3">
                <button onClick={() => setPointSize(Math.max(0.5, pointSize - 0.5))} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><MinusIcon className="h-4 w-4" /></button>
                <input type="number" step="0.5" min={0.5} value={pointSize} onChange={(e) => setPointSize(Math.max(0.5, parseFloat(e.target.value) || 0.5))} className="w-24 px-3 py-2 border border-gray-300 rounded-md text-center" />
                <button onClick={() => setPointSize(pointSize + 0.5)} className="p-2 rounded-md border border-gray-300 hover:bg-gray-50"><PlusIcon className="h-4 w-4" /></button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Preview DPI (Dots per inch)</label>
              <input type="number" min={72} value={dpiPreview} onChange={(e) => setDpiPreview(Math.max(72, parseInt(e.target.value) || 72))} className="w-32 px-3 py-2 border border-gray-300 rounded-md" />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Download DPI</label>
              <input type="number" min={72} value={dpiDownload} onChange={(e) => setDpiDownload(Math.max(72, parseInt(e.target.value) || 72))} className="w-32 px-3 py-2 border border-gray-300 rounded-md" />
            </div>

            {/* 新位置：Preview size，外观与 Download DPI 一致 */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Preview size</label>
              <select
                value={previewSize}
                onChange={(e) => setPreviewSize(e.target.value as any)}
                className="w-32 px-3 py-2 border border-gray-300 rounded-md"
              >
                <option value="sm">S</option>
                <option value="md">M</option>
                <option value="lg">L</option>
              </select>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex gap-2 mb-4">
            <button
              onClick={() => { setActiveTab('obs'); setPreviewKind('obs'); }}
              className={`px-3 py-1.5 rounded-lg border text-sm ${activeTab==='obs' ? 'bg-gray-900 text-white border-gray-900' : 'bg-gray-100 text-gray-800 border-gray-300 hover:bg-gray-200'}`}
            >
              Color by obs / module score
            </button>
            <button
              onClick={() => { setActiveTab('gene'); }}
              className={`px-3 py-1.5 rounded-lg border text-sm ${activeTab==='gene' ? 'bg-gray-900 text-white border-gray-900' : 'bg-gray-100 text-gray-800 border-gray-300 hover:bg-gray-200'}`}
            >
              Color by gene expression level
            </button>
          </div>

          {/* Tab content */}
          {activeTab === 'obs' ? (
            <div className="grid gap-6 md:grid-cols-2">
              {/* Color-by (obs) */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Color by (obs column)</label>
                <div className="flex items-center gap-2">
                  <select
                    value={colorBy}
                    onChange={(e) => { setColorBy(e.target.value); setPreviewKind('obs'); setGeneForPlot(''); }}
                    className="w-64 px-2 py-1.5 text-sm border border-gray-300 rounded-md"
                  >
                    <option value="">— None —</option>
                    {colorOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  {colorBy && (
                    <button
                      type="button"
                      onClick={() => { setColorBy(''); setPreviewKind('obs'); }}
                      className="text-xs px-2 py-1 rounded-md border border-gray-300 hover:bg-gray-50"
                      title="Clear coloring"
                    >
                      Clear
                    </button>
                    )}
                </div>
                <label className="inline-flex items-center gap-2 text-sm text-gray-700 mt-3">
                  <input
                    type="checkbox"
                    checked={showLegend}
                    onChange={(e) => setShowLegend(e.target.checked)}
                    className="h-4 w-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
                  />
                  Show legend
                </label>
                <p className="mt-1 text-[11px] text-gray-500">
                  Options are read from <code>adata.obs</code>. Pick any column (e.g., clusters, cell_type, batch…).
                </p>
              </div>

              {/* Module score maker */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Gene set (for module score)</label>
                <textarea
                  value={moduleGenes}
                  onChange={(e) => setModuleGenes(e.target.value)}
                  placeholder="GATA3, KRT8, KRT18  (comma or newline separated)"
                  rows={4}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                />
                <div className="mt-2 flex items-center gap-2">
                  <button
                    onClick={handleMakeModuleScore}
                    disabled={makingScore}
                    className={`px-3 py-1.5 text-sm rounded-md text-white ${makingScore ? 'bg-gray-400' : 'bg-indigo-600 hover:bg-indigo-700'}`}
                  >
                    {makingScore ? 'Making…' : 'Make module score & use as color'}
                  </button>
                  <span className="text-xs text-gray-500">Will call /api/visualization/genes/score and add a numeric column to obs</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Single gene */}
              <div className="grid gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-2">Single gene</label>
                  <input
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                    value={geneInput}
                    onChange={(e) => setGeneInput(e.target.value)}
                    placeholder="e.g., MS4A1"
                  />
                  {geneChecked && (
                    <div className="mt-2 text-xs">
                      {geneChecked.n_found > 0 ? (
                        <span className="text-green-700">Found: {geneChecked.found.join(', ')} {geneChecked.n_missing>0 ? <span className="text-gray-500">• Missing: {geneChecked.missing.join(', ')}</span> : null}</span>
                      ) : (
                        <span className="text-red-700">Missing: {geneChecked.missing.join(', ')}</span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-end gap-2">
                  <button onClick={handleCheckGene} className="px-3 py-2 text-sm rounded-md border border-gray-300 hover:bg-gray-50">Check</button>
                  <button
                    onClick={handlePlotGene}
                    className="px-3 py-2 text-sm rounded-md text-white bg-indigo-600 hover:bg-indigo-700"
                  >
                    Plot expression
                  </button>
                </div>
              </div>

              {/* Multi-gene panel */}
              <div className="grid gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-2">Multi-gene grid (max 12)</label>
                  <textarea
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                    rows={4}
                    value={genePanelText}
                    onChange={(e) => setGenePanelText(e.target.value)}
                    placeholder="MS4A1, CD3D, PTPRC"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">Separated by comma or whitespace. Produces a single PNG panel via /visualization/image-genes.</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Grid options</label>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs text-gray-600">Columns</span>
                    <input type="number" min={1} max={6} value={genePanelCols} onChange={(e)=>setGenePanelCols(Math.max(1, Math.min(6, parseInt(e.target.value)||3)))} className="w-20 px-2 py-1 border border-gray-300 rounded-md text-sm" />
                  </div>
                  <label className="inline-flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" className="h-4 w-4" checked={useRawForPanel} onChange={(e)=>setUseRawForPanel(e.target.checked)} />
                    Use <code>adata.raw</code> matrix (if available)
                  </label>

                  <div className="mt-3">
                    <button onClick={handlePlotPanel} className="px-3 py-2 text-sm rounded-md text-white bg-indigo-600 hover:bg-indigo-700">
                      Plot grid
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Run 行：中间 Run（带 spinner），右侧 Reset parameters */}
        <div className="pt-4 flex items-center">
          <div className="flex-1" />
          <div className="flex items-center justify-center">
            <button
              onClick={handleRunVisualization}
              disabled={isRunning}
              className={`inline-flex items-center px-8 py-4 text-lg font-semibold rounded-xl text-white transition-all shadow-lg ${
                isRunning ? 'bg-gray-400 cursor-not-allowed' : 'bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600'
              }`}
            >
              <span className={`mr-3 inline-flex items-center justify-center ${isRunning ? '' : 'hidden'}`}>
                <span className="h-5 w-5 border-2 border-white/70 border-t-transparent rounded-full animate-spin" />
              </span>
              {!isRunning && <PlayIcon className="h-6 w-6 mr-3" />}
              {isRunning ? `Running... (${elapsed}s)` : 'Run Visualization Pipeline'}
            </button>
          </div>
          <div className="flex-1 flex justify-end">
            <button
              onClick={() => {
                // 仅重置前端参数
                setHvgParams({ ...hvgParams, nTopGenes: 2000, scaleMax: 10, nPCs: 40, flavor: 'seurat_v3' });
                setVisualizationParameters({ ...visualizationParameters, nNeighbors: 15, minDist: 0.1, metric: 'euclidean', perplexity: 30, learningRate: 200, nIter: 1000, randomState: 42 });
                setPointSize(2); setDpiPreview(150); setDpiDownload(200); setPreviewSize('md');
                setColorBy(''); setShowLegend(true); setActiveTab('obs'); setPreviewKind('obs');
                setGeneInput(''); setGeneForPlot(''); setGenePanelText(''); setGenePanelCols(3);
              }}
              className="ml-4 rounded-lg border px-4 py-2 hover:bg-gray-50"
              title="Reset front-end parameters only"
            >
              Reset parameters
            </button>
          </div>
        </div>

        {/* 预览 + 下载（把 ZIP 改成 h5ad 下载） */}
        {hasResult && lastMethod && (
          <div className="mt-6 bg-white border rounded-xl p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-md font-semibold text-gray-900">Visualization Preview</h3>

              <div className="flex items-center gap-2">
                <a className="px-3 py-1 text-sm border rounded hover:bg-gray-50"
                   href={previewKind==='panel' ? panelUrl(lastMethod, dpiDownload) : imgUrl(lastMethod, 'png', dpiDownload)}
                   download>
                  Download {previewKind==='panel' ? 'Panel' : lastMethod.toUpperCase()} (PNG)
                </a>
                {previewKind!=='panel' && (
                  <a className="px-3 py-1 text-sm border rounded hover:bg-gray-50"
                     href={imgUrl(lastMethod, 'pdf', dpiDownload)} download>
                    Download {lastMethod.toUpperCase()} (PDF)
                  </a>
                )}
                {/* 仅提供 h5ad（由前端直链后端生成的当前 AnnData） */}
                <a className="inline-flex items-center gap-2 px-3 py-1 text-sm border rounded-md hover:bg-gray-50"
                   href="/api/visualization/download-h5ad">
                  Download .h5ad
                </a>
              </div>
            </div>

            <div className="mx-auto" style={{ width: previewWidth }}>
              <div className="border rounded-md p-2">
                <div className="text-sm text-gray-600 mb-2">
                  {lastMethod.toUpperCase()}
                  {previewKind==='obs' && (colorBy ? ` • colored by ${colorBy}` : '')}
                  {previewKind==='gene' && geneForPlot ? ` • colored by gene ${geneForPlot}` : ''}
                  {previewKind==='panel' ? ' • multi-gene expression panel' : ''}
                </div>
                <img
                  className="w-full h-auto rounded block"
                  src={previewKind==='panel' ? panelUrl(lastMethod, dpiPreview) : imgUrl(lastMethod, 'png', dpiPreview)}
                  alt="preview"
                  onError={() => { setErrorText('Preview image failed to load. It may not have been generated yet or may have expired. Please rerun or refresh the preview.'); }}
                />
                {errorText && !isRunning && (
                  <div className="mt-3 flex items-center gap-3">
                    <button className="px-3 py-1 text-sm border rounded hover:bg-gray-50" onClick={() => { setErrorText(''); setImgKey(Date.now()); }}>
                      Refresh Preview
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  </div>
);
}