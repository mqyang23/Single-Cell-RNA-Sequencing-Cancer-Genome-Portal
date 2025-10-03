import React, { useEffect, useMemo, useState } from "react";
import {
  ChartBarIcon,
  CloudArrowUpIcon,
  DocumentArrowUpIcon,
  ChevronDownIcon,
  MinusIcon,
  PlusIcon,
  PlayIcon,
  CpuChipIcon,
  BeakerIcon,
  BoltIcon,
  ArrowDownTrayIcon,
  AdjustmentsHorizontalIcon,
  ArrowsRightLeftIcon,
  InformationCircleIcon,
  ArrowTopRightOnSquareIcon,
} from "@heroicons/react/24/outline";

type ObsCol = { name: string; n_categories?: number; categories?: string[] };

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

export default function DifferentialAnalysis() {
  // --- Upload / prepared input ---
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [prepared, setPrepared] = useState<null | { n_obs: number; n_vars: number }>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string>("");

  // NEW: choose how to load data
  const [inputMode, setInputMode] = useState<"viz" | "upload">("viz");

  // --- UI panels ---
  const [expandedSections, setExpandedSections] = useState<string[]>(["data", "params"]);

  // --- Grouping / mode ---
  const [obsColumns, setObsColumns] = useState<ObsCol[]>([]);
  const [groupby, setGroupby] = useState<string>("");
  const [mode, setMode] = useState<"one-vs-rest" | "pairwise">("one-vs-rest");
  const [pairGroup, setPairGroup] = useState<string>("");
  const [pairRef, setPairRef] = useState<string>("");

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
        const r = await fetch('/api/differential/status');
        const j = await r.json();
        if (r.ok) {
          setSinceLastSec(typeof j?.since_last_seconds === 'number' ? j.since_last_seconds : null);
          setRemainSec(typeof j?.remain_seconds === 'number' ? j.remain_seconds : null);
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


  const [elapsed, setElapsed] = useState(0);
  const timerRef = React.useRef<number | null>(null);

  // 卸载时清理计时器
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // --- FindMarker parameters ---
  const [findMarkerParameters, setFindMarkerParameters] = useState({
    logfcThreshold: 0.25,
    minPct: 0.1,
    testUse: "wilcoxon", 
    onlyPos: false,
    topN: 200,
    pAdjCutoff: 0.05,
  });

  // --- Results ---
  const [resultLinks, setResultLinks] = useState<{ combined_csv?: string; by_group_zip?: string } | null>(null);
  const [previewRows, setPreviewRows] = useState<any[] | null>(null);

  const updateParameter = (
    key: keyof typeof findMarkerParameters,
    value: number | string | boolean
  ) => {
    setFindMarkerParameters((prev) => ({ ...prev, [key]: value }));
  };

  const toggleSection = (section: string) => {
    setExpandedSections((prev) =>
      prev.includes(section) ? prev.filter((s) => s !== section) : [...prev, section]
    );
  };

  const allowedExt = useMemo(() => [".h5", ".h5ad", ".csv", ".zip"], []);

  const handleFileUpload = (file: File) => {
    if (file.size > 500 * 1024 * 1024) {
      alert("File size exceeds 500MB limit");
      return;
    }
    const ext = "." + (file.name.split(".").pop() || "").toLowerCase();
    if (!allowedExt.includes(ext)) {
      alert("Only H5, H5AD, CSV and ZIP files are allowed");
    }
    setSelectedFile(file);
    setPrepared(null);
    setObsColumns([]);
    setGroupby("");
    setResultLinks(null);
    setPreviewRows(null);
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

  // 放在组件里任意函数前部位置
  async function readErr(res: Response) {
    try {
      const j = await res.json();
      return (j && (j.error || j.message)) || JSON.stringify(j);
    } catch {
      const t = await res.text();
      return t.slice(0, 200);
    }
  }

  // --- NEW: Use adata_pca.h5ad produced by Visualization page ---
  const useFromVisualization = async () => {
    setLoading(true);
    setMsg("Using adata_pca.h5ad from Visualization …");
    try {
      const res = await fetch("/api/differential/use-visualization", { method: "POST" });
      if (!res.ok) throw new Error(await readErr(res));
      const js = await res.json();
      setPrepared({ n_obs: js.n_obs, n_vars: js.n_vars });
      await loadObsColumns();
      setMsg(
        `Loaded visualization.h5ad (${js.n_obs} cells × ${js.n_vars} genes)${
          js.has_clusters ? "" : " — no clustering columns found"
        }`
      );
    } catch (e: any) {
      alert("❌ " + e.message);
      setMsg("");
    } finally {
      setLoading(false);
    }
  };

  // --- Prepare dataset by upload (no analysis yet) ---
  const prepareByUpload = async () => {
    if (!selectedFile) {
      alert("Please choose a file first");
      return;
    }
    setLoading(true);
    setMsg("Uploading and preparing dataset …");
    try {
      const form = new FormData();
      form.append("file", selectedFile);
      const up = await fetch("/api/differential/upload", { method: "POST", body: form });
      if (!up.ok) throw new Error(await readErr(up));
      const js = await up.json();
      setPrepared({ n_obs: js.n_obs, n_vars: js.n_vars });
      await loadObsColumns();
      setMsg(`Prepared input (${js.n_obs} cells × ${js.n_vars} genes)`);
    } catch (e: any) {
      alert("❌ " + e.message);
      setMsg("");
    } finally {
      setLoading(false);
    }
  };

  const loadObsColumns = async () => {
    try {
      const r = await fetch("/api/differential/obs-columns");
      const js = await r.json();
      if (!r.ok) throw new Error(js.error || "Failed to load obs columns");
      setObsColumns(js.columns || []);
      if (!groupby && js.columns && js.columns.length > 0) {
        setGroupby(js.columns[0].name);
      }
    } catch (e: any) {
      console.error(e);
      setObsColumns([]);
    }
  };

  // --- Run FindMarker ---
  const handleRunFindMarker = async () => {
    if (!prepared) {
      alert('Please click “Use visualization” or “Prepare dataset” first.');
      return;
    }
    if (!groupby) {
      alert("Please choose a Group by column.");
      return;
    }
    if (mode === "pairwise" && (!pairGroup || !pairRef)) {
      alert("Pairwise mode requires both Group and Reference.");
      return;
    }

    setLoading(true);
    setMsg("Running FindMarker …");
    setResultLinks(null);
    setPreviewRows(null);

    setElapsed(0);
    const start = Date.now();
    if (timerRef.current !== null) clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);

    try {
      const analysisForm = new FormData();
      analysisForm.append("groupby", groupby);
      analysisForm.append("mode", mode);
      if (mode === "pairwise") {
        analysisForm.append("groups", pairGroup);
        analysisForm.append("reference", pairRef);
      }
      const testUse =
        findMarkerParameters.testUse.toLowerCase() === "wilcox"
          ? "wilcoxon"
          : findMarkerParameters.testUse.toLowerCase();
      analysisForm.append("testUse", testUse);
      analysisForm.append("onlyPos", String(findMarkerParameters.onlyPos));
      analysisForm.append("logfcThreshold", String(findMarkerParameters.logfcThreshold));
      analysisForm.append("minPct", String(findMarkerParameters.minPct));
      analysisForm.append("topN", String(findMarkerParameters.topN));
      analysisForm.append("pAdjCutoff", String(findMarkerParameters.pAdjCutoff));
      analysisForm.append("use_raw", String(false));

      const res = await fetch("/api/differential/findmarker", { method: "POST", body: analysisForm });
      const js = await res.json();
      if (!res.ok) throw new Error(js.error || "FindMarker analysis failed");

      if (js.files) {
        // 兼容返回 { files: { combined_csv, by_group_zip } }
        setResultLinks(js.files);
      } else if (js.results_file) {
        // 兼容返回 { results_file: "differential_markers_*.csv" }
        setResultLinks({ combined_csv: `/api/differential/download?name=${js.results_file}` });
      } else {
        setResultLinks(null);
      }

      if (Array.isArray(js.preview)) setPreviewRows(js.preview);
      setMsg(`✅ Done. ${js.n_genes_total ?? ""} markers across ${js.n_groups ?? ""} groups.`);
    } catch (e: any) {
      alert("❌ " + e.message);
      setMsg("");
    } finally {
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setLoading(false);
    }
  };

  const handleResetDifferential = async () => {
    if (!confirm("Clear uploads/diff/* (keeps input.h5ad by default)?")) return;
    try {
      const r = await fetch("/api/differential/reset", { method: "POST" });
      await r.json().catch(() => ({}));
      // 可选：清理本页 UI 状态
      // setPrepared(null); setSelectedFile(null); setObsColumns([]); setGroupby("");
      // setMode("one-vs-rest"); setPairGroup(""); setPairRef("");
      // setResultLinks(null); setPreviewRows(null); setMsg("Differential workspace cleared.");
      alert("Differential reset done.");
    } catch (e:any) {
      alert("Reset failed: " + (e.message || String(e)));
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
                Differential Analysis
              </h1>

              {showTTLNotice && (
                <div className="mt-3 mb-6 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                  <svg className="h-5 w-5 mt-0.5 flex-none" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M11.001 10h2v5h-2v-5zM11 16h2v2h-2v-2z" />
                    <path d="M1 21h22L12 2 1 21z" />
                  </svg>
                  <div className="text-sm leading-5">
                    <b>Reminder:</b> Differential analysis files are auto-purged after{" "}
                    <b>{ttlMinutes ?? 20}</b> minutes of inactivity.
                    <div className="mt-1 text-[12px]">
                      {typeof sinceLastSec === 'number'
                        ? <>Last update: <b>{Math.floor(sinceLastSec/60)}m {sinceLastSec%60}s</b></>
                        : <>Last update: <i>n/a</i></>}
                      {"  •  "}
                      {ttlMinutes === 0
                        ? <>Auto-purge: <b>disabled</b></>
                        : typeof remainSec === 'number'
                          ? <>Time remaining: <b>{Math.floor(remainSec/60)}m {remainSec%60}s</b></>
                          : <>Time remaining: <i>n/a</i></>}
                    </div>
                    <div className="mt-1 text-[11px] text-amber-700">
                      (Use “Reset differential” to clear manually.)
                    </div>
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
                Find cluster markers with Scanpy rank_genes_groups (one-vs-rest or pairwise)
              </p>
            </div>

            <button
              onClick={handleResetDifferential}
              className="shrink-0 self-start md:self-auto px-3 py-2 border rounded-md text-red-600 hover:bg-red-50"
              title="Clear uploads/diff/*"
            >
              Reset differential
            </button>
          </div>
        </div>

        {msg && (
          <div className="mb-6 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
            {loading ? `⏳ ${msg} (${elapsed}s)` : msg}
          </div>
        )}

        <div className="space-y-8">
          {/* Data section */}
          <div className="space-y-6 bg-gradient-to-r from-gray-50 to-orange-50 rounded-xl p-6 border border-gray-100">
            <button
              onClick={() => toggleSection("data")}
              className="w-full flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <BeakerIcon className="h-5 w-5 text-orange-600" />
                <h2 className="text-lg font-semibold text-gray-900">Data</h2>
              </div>
              <ChevronDownIcon
                className={`h-5 w-5 text-gray-400 transition-transform ${
                  expandedSections.includes("data") ? "rotate-180" : ""
                }`}
              />
            </button>

            {expandedSections.includes("data") && (
              <div className="space-y-4">
                {/* === NEW: 轻浅分组框 + 单选开关 === */}
                <div className="rounded-lg border border-orange-200/60 bg-white/70 p-4">
                  <div className="flex flex-wrap items-center gap-6 mb-3">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        className="accent-orange-600"
                        checked={inputMode === "viz"}
                        onChange={() => { setInputMode("viz"); setSelectedFile(null); }}
                      />
                      Use visualization.h5ad
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        className="accent-orange-600"
                        checked={inputMode === "upload"}
                        onChange={() => setInputMode("upload")}
                      />
                      Upload & prepare
                    </label>
                  </div>

                  {/* 两种方式的内容区：根据选项显示/置灰 */}
                  <div className="grid gap-4 md:grid-cols-2">
                    {/* Option A: Use visualization.h5ad */}
                    <div className={`rounded-md border p-4 ${inputMode === "viz" ? "bg-white" : "bg-gray-50 opacity-60 pointer-events-none"}`}>
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="text-sm font-medium text-gray-900 mb-1">Use visualization.h5ad</div>
                          <p className="text-xs text-gray-500">
                            Load <code>uploads/viz/adata_pca.h5ad</code> produced in the Visualization page.
                          </p>
                        </div>
                        <BoltIcon className="h-5 w-5 text-orange-600" />
                      </div>
                      <button
                        onClick={useFromVisualization}
                        disabled={loading || inputMode !== "viz"}
                        className="mt-3 inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium bg-white hover:bg-gray-50"
                        title="Use uploads/viz/adata_pca.h5ad (contains louvain/leiden)"
                      >
                        <BoltIcon className="h-4 w-4 text-orange-600" />
                        Use visualization.h5ad
                      </button>
                    </div>

                    {/* Option B: Upload & Prepare */}
                    <div className={`rounded-md border p-4 ${inputMode === "upload" ? "bg-white" : "bg-gray-50 opacity-60 pointer-events-none"}`}>
                      <div className="text-sm font-medium text-gray-900 mb-1">Upload & prepare</div>
                      <div
                        className={`mt-1 border-2 border-dashed rounded-md px-4 py-3 ${
                          isDragOver ? "border-orange-400 bg-orange-50" : "border-gray-300 bg-gray-50"
                        }`}
                        onDragOver={inputMode === "upload" ? handleDragOver : undefined}
                        onDragLeave={inputMode === "upload" ? handleDragLeave : undefined}
                        onDrop={inputMode === "upload" ? handleDrop : undefined}
                      >
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                          <CloudArrowUpIcon className="h-5 w-5 text-gray-400" />
                          Drag file here or
                          <label className="bg-white border border-gray-300 rounded-md px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 cursor-pointer">
                            Browse
                            <input
                              type="file"
                              className="hidden"
                              accept=".h5,.h5ad,.csv,.zip"
                              onChange={handleFileInputChange}
                              disabled={inputMode !== "upload"}
                            />
                          </label>
                        </div>
                        <p className="mt-1 text-xs text-gray-500">H5AD / 10x-HDF5 (.h5)</p>
                      </div>

                      <button
                        onClick={prepareByUpload}
                        disabled={inputMode !== "upload" || !selectedFile || loading}
                        className="mt-3 inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium bg-white hover:bg-gray-50"
                      >
                        <AdjustmentsHorizontalIcon className="h-4 w-4 text-orange-600" />
                        Prepare dataset
                      </button>

                      {selectedFile && inputMode === "upload" && (
                        <div className="mt-2 text-xs text-orange-800 bg-orange-50 border border-orange-200 rounded-md px-2 py-1 inline-flex items-center gap-1">
                          <DocumentArrowUpIcon className="h-4 w-4" />
                          {selectedFile.name} ({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Prepared summary */}
                {prepared && (
                  <div className="text-xs text-gray-700 bg-white border rounded-md px-2 py-1 inline-flex items-center gap-2">
                    <span className="font-medium">Prepared:</span>
                    <span>{prepared.n_obs} cells × {prepared.n_vars} genes</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Parameters */}
          <div className="space-y-6 bg-gradient-to-r from-blue-50 to-indigo-50 rounded-xl p-6 border border-gray-100">
            <button
              onClick={() => toggleSection("params")}
              className="w-full flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <CpuChipIcon className="h-5 w-5 text-blue-600" />
                <h2 className="text-lg font-semibold text-gray-900">FindMarker Parameters</h2>
              </div>
              <ChevronDownIcon
                className={`h-5 w-5 text-gray-400 transition-transform ${
                  expandedSections.includes("params") ? "rotate-180" : ""
                }`}
              />
            </button>

            {expandedSections.includes("params") && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Group by */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Group by (obs column)
                    <InfoTip 
                    text="The key of the observations grouping to consider." 
                    href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.tl.rank_genes_groups.html" />
                  </label>
                  <select
                    value={groupby}
                    onChange={(e) => setGroupby(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md bg-white"
                    disabled={!prepared || obsColumns.length === 0}
                  >
                    {obsColumns.length === 0 && <option value="">— Load columns first —</option>}
                    {obsColumns.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name} {typeof c.n_categories === "number" ? `(${c.n_categories})` : ""}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-gray-500">
                    Click “Use visualization” or “Prepare dataset” to load available columns.
                  </p>
                </div>

                {/* Compare mode */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Compare mode
                    <InfoTip 
                    text="The comparison mode, either one-vs-rest or pairwise."
                    href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.tl.rank_genes_groups.html" />
                  </label>
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        className="accent-indigo-600"
                        checked={mode === "one-vs-rest"}
                        onChange={() => setMode("one-vs-rest")}
                      />
                      one-vs-rest
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        className="accent-indigo-600"
                        checked={mode === "pairwise"}
                        onChange={() => setMode("pairwise")}
                      />
                      pairwise
                    </label>
                  </div>

                  {mode === "pairwise" && (
                    <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-gray-600 mb-1">Group</label>
                        <input
                          value={pairGroup}
                          onChange={(e) => setPairGroup(e.target.value)}
                          placeholder="e.g., B_cell"
                          className="w-full px-3 py-2 border rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-600 mb-1">Reference</label>
                        <input
                          value={pairRef}
                          onChange={(e) => setPairRef(e.target.value)}
                          placeholder="e.g., T_cell"
                          className="w-full px-3 py-2 border rounded-md"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* LogFC thresh */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Absolute Log2 Fold Change Threshold
                  </label>
                  <input
                    type="range"
                    min={0.1}
                    max={2}
                    step={0.05}
                    value={findMarkerParameters.logfcThreshold}
                    onChange={(e) => updateParameter("logfcThreshold", parseFloat(e.target.value))}
                    className="w-full"
                  />
                  <div className="text-xs text-gray-600 mt-1">
                    {findMarkerParameters.logfcThreshold.toFixed(2)}
                  </div>
                </div>

                {/* minPct */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Minimum Percentage of Cells
                  </label>
                  <input
                    type="range"
                    min={0.01}
                    max={0.5}
                    step={0.01}
                    value={findMarkerParameters.minPct}
                    onChange={(e) => updateParameter("minPct", parseFloat(e.target.value))}
                    className="w-full"
                  />
                  <div className="text-xs text-gray-600 mt-1">
                    {findMarkerParameters.minPct.toFixed(2)}
                  </div>
                </div>

                {/* testUse */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Statistical Test
                    <InfoTip 
                    text="The statistical test to use."
                    href="https://scanpy.readthedocs.io/en/stable/generated/scanpy.tl.rank_genes_groups.html" />
                  </label>
                  <select
                    value={findMarkerParameters.testUse}
                    onChange={(e) => updateParameter("testUse", e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  >
                    <option value="wilcox">Wilcoxon Rank Sum</option>
                    <option value="t">Student's t-test</option>
                    <option value="logreg">Logistic Regression</option>
                  </select>
                </div>

                {/* onlyPos */}
                <div>
                  <label className="flex items-center gap-2 mt-1">
                    <input
                      type="checkbox"
                      className="accent-indigo-600"
                      checked={findMarkerParameters.onlyPos}
                      onChange={(e) => updateParameter("onlyPos", e.target.checked)}
                    />
                    <span className="text-sm text-gray-700">Only return positive markers</span>
                  </label>
                </div>

                {/* Top N */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Top N per group</label>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() =>
                        updateParameter(
                          "topN",
                          Math.max(10, Number(findMarkerParameters.topN) - 10) as number
                        )
                      }
                      className="p-2 rounded-md border hover:bg-gray-50"
                    >
                      <MinusIcon className="h-4 w-4" />
                    </button>
                    <input
                      type="number"
                      value={findMarkerParameters.topN}
                      onChange={(e) => updateParameter("topN", parseInt(e.target.value) || 10)}
                      className="w-28 px-3 py-2 border rounded-md text-center"
                    />
                    <button
                      onClick={() =>
                        updateParameter("topN", (Number(findMarkerParameters.topN) + 10) as number)
                      }
                      className="p-2 rounded-md border hover:bg-gray-50"
                    >
                      <PlusIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* FDR cutoff */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Adjusted p-value cutoff (FDR)</label>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.001}
                    value={findMarkerParameters.pAdjCutoff}
                    onChange={(e) => updateParameter("pAdjCutoff", parseFloat(e.target.value) || 0.05)}
                    className="w-28 px-3 py-2 border rounded-md"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Run */}
          <div className="pt-2 flex flex-wrap gap-3 justify-center">
            <button
              onClick={handleRunFindMarker}
              disabled={loading || !prepared}
              className={`inline-flex items-center px-6 py-3 text-base font-semibold rounded-xl text-white transition-all duration-200 shadow-lg ${
                loading
                  ? "bg-gray-400 cursor-not-allowed"
                  : "bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 focus:outline-none focus:ring-4 focus:ring-orange-300 hover:shadow-xl"
              }`}
            >
              {loading ? (
                <span className="mr-2 inline-flex items-center">
                  <span className="h-5 w-5 border-2 border-white/70 border-t-transparent rounded-full animate-spin" />
                </span>
              ) : (
                <PlayIcon className="h-5 w-5 mr-2" />
              )}
              {loading ? `Running... (${elapsed}s)` : "Run FindMarker"}
            </button>

            
            {/*}
            <button
              onClick={loadObsColumns}
              disabled={loading || !prepared}
              className="inline-flex items-center px-4 py-3 border rounded-xl bg-white hover:bg-gray-50"
              title="Reload obs columns"
            >
              <ArrowsRightLeftIcon className="h-5 w-5 mr-2 text-gray-600" />
              Reload columns
            </button>*/}
          </div> 

          {/* Results */}
          {resultLinks && (
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 rounded-xl p-6 border border-emerald-100">
              <div className="flex items-center gap-2 mb-3">
                <div className="w-2 h-6 bg-gradient-to-b from-emerald-500 to-teal-500 rounded-full" />
                <h3 className="text-lg font-semibold text-gray-900">Results</h3>
              </div>
              <div className="flex flex-wrap gap-3">
                {resultLinks.combined_csv && (
                  <a
                    href={resultLinks.combined_csv}
                    className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium bg-white hover:bg-gray-50"
                  >
                    <ArrowDownTrayIcon className="h-4 w-4 text-emerald-600" />
                    Download combined CSV
                  </a>
                )}
                {resultLinks.by_group_zip && (
                  <a
                    href={resultLinks.by_group_zip}
                    className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium bg-white hover:bg-gray-50"
                  >
                    <ArrowDownTrayIcon className="h-4 w-4 text-emerald-600" />
                    Download per-group ZIP
                  </a>
                )}
              </div>

              {previewRows && previewRows.length > 0 && (
                <div className="mt-5 overflow-auto border rounded-md bg-white">
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        {Object.keys(previewRows[0]).map((k) => (
                          <th key={k} className="px-3 py-2 text-left font-medium text-gray-700 border-b">
                            {k}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.map((row, i) => (
                        <tr key={i} className="odd:bg-white even:bg-gray-50">
                          {Object.keys(previewRows[0]).map((k) => (
                            <td key={k} className="px-3 py-2 border-b text-gray-800">
                              {String(row[k])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
