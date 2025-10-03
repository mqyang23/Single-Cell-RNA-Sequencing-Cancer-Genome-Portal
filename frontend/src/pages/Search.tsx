
import { useState, useEffect } from "react";
import axios from "axios";
import { Link } from "react-router-dom";
import {
  ArrowDownTrayIcon,
  MapPinIcon,
  DocumentTextIcon,
  BeakerIcon,
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@heroicons/react/24/outline";

interface Dataset {
  _id: string;
  geoId: string;
  geoUrl: string;
  title: string;
  cancerType: string | string[];
  cancerTypeAbbr: string;
  primarySite: string;
  sampleSize: number;
  summary: string;
  publicationDate: string;
  platform: string;
  score: number;
}

interface Stats {
  count: number;
  totalSamples: number;
  topCancerTypes: { _id: string; count: number }[];
}

export default function SearchPage() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [query, setQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const itemsPerPage =9;
  const apiBase = import.meta.env.VITE_API_URL;
  const [sortBy, setSortBy] = useState("score");

  useEffect(() => {
    fetchData();
  }, [currentPage]);

  const fetchData = async () => {
    try {
      setLoading(true);
      setError(null);

      const skip = (currentPage - 1) * itemsPerPage;

      // Get datasets
      const datasetRes = await axios.get(`${apiBase}/datasets`, {
        params: {
          primary_site: query || undefined,
          skip,
          limit: itemsPerPage,
          sort_by: sortBy,
          sort_order: "desc",
        },
      });
      setDatasets(datasetRes.data);

      // Get count for pagination
      const countRes = await axios.get(`${apiBase}/datasets/count`, {
        params: { primary_site: query || undefined },
      });
      const count = countRes.data.count || 0;
      setTotalPages(Math.ceil(count / itemsPerPage));

      // Get stats
      const statsRes = await axios.get(`${apiBase}/datasets/statistics`, {
        params: { primary_site: query || undefined },
      });
      setStats(statsRes.data);
    } catch (err) {
      console.error("Fetch error:", err);
      setError("Failed to fetch datasets.");
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = () => {
    setCurrentPage(1);
    fetchData();
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") handleSearch();
  };

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages) setCurrentPage(newPage);
  };

  const getPageNumbers = () => {
    const delta = 2;
    const range: number[] = [];
    const rangeWithDots: (number | string)[] = [];
    let l: number;

    for (let i = 1; i <= totalPages; i++) {
      if (
        i === 1 ||
        i === totalPages ||
        (i >= currentPage - delta && i <= currentPage + delta)
      ) {
        range.push(i);
      }
    }

    range.forEach((i) => {
      if (l) {
        if (i - l === 2) rangeWithDots.push(l + 1);
        else if (i - l !== 1) rangeWithDots.push("...");
      }
      rangeWithDots.push(i);
      l = i;
    });

    return rangeWithDots;
  };

  const renderCancerTypes = (types: string | string[]) => {
    if (Array.isArray(types)) {
      return types.map((type, index) => (
        <span
          key={index}
          className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full text-xs mr-1 mb-1 inline-block"
        >
          {type}
        </span>
      ));
    }
    return (
      <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full text-xs">
        {types || "Unknown"}
      </span>
    );
  };

  return (
    <main className="max-w-8xl mx-auto px-4 py-8">
      <div className="flex flex-col items-center mb-8">
        <div className="flex items-center gap-2 mb-6 w-full max-w-3xl">
          <input
            type="text"
            placeholder="Search datasets by primary sites."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyPress={handleKeyPress}
            className="flex-1 border border-gray-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value);
              setCurrentPage(1);
              fetchData();
            }}
            className="border border-gray-300 rounded-lg px-2 py-2 text-sm"
          >
            <option value="publicationDate">Sort by Date</option>
            <option value="sampleSize">Sort by Sample Size</option>
          </select>
          <button
            onClick={handleSearch}
            disabled={loading}
            className={`bg-blue-500 hover:bg-blue-600 text-white px-6 py-2 rounded-md transition-colors ${
              loading ? "opacity-50 cursor-not-allowed" : ""
            }`}
          >
            {loading ? "Searching..." : "Search"}
          </button>
        </div>

        {stats && (
          <div className="w-full max-w-5xl mb-6 bg-gray-50 border border-gray-200 p-4 rounded-md shadow-sm">
            <h2 className="text-md font-semibold mb-2 text-gray-700">
              Search Summary
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm text-gray-600">
              <div>
                <strong>Matched Datasets:</strong> {stats.count}
              </div>
              <div>
                <strong>Total Samples:</strong>{" "}
                {stats.totalSamples.toLocaleString()}
              </div>
              <div>
                <strong>Top Cancer Types:</strong>{" "}
                {stats.topCancerTypes.length > 0
                  ? stats.topCancerTypes.map((ct, idx) => (
                      <span key={idx} className="inline-block mr-2">
                        {ct._id} ({ct.count})
                      </span>
                    ))
                  : "N/A"}
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="w-full max-w-3xl mb-6 p-4 bg-red-50 border border-red-200 rounded-md text-red-600">
            {error}
          </div>
        )}

        {loading && (
          <div className="flex justify-center w-full my-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
          </div>
        )}

        {!loading && (
         <div className="grid grid-cols-1 lg:grid-cols-2 [@media(min-width:1750px)]:grid-cols-3 gap-3 w-full">
            {datasets.length > 0 ? (
              datasets.map((dataset) => (
                <Link
                  key={dataset._id}
                  to={`/dataset/${dataset._id}`}
                  className="w-full max-w-[700px] mx-auto bg-white shadow-lg rounded-lg p-6 space-y-4 hover:shadow-xl transition-shadow min-h-[280px]"
                >
                  <div className="flex justify-between items-start">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex flex-wrap gap-1">
                        {renderCancerTypes(dataset.cancerType)}
                      </div>
                    </div>
                    {dataset.geoUrl && (
                      <a
                        href={dataset.geoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:text-blue-800 flex items-center gap-1 text-sm"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <ArrowDownTrayIcon className="h-4 w-4" />
                        Download
                      </a>
                    )}
                  </div>

                  <h3 className="text-lg font-medium text-gray-900 line-clamp-2 min-h-[3rem]">
                    {dataset.title}
                  </h3>
                  <p className="text-sm text-gray-600 line-clamp-2">
                    {dataset.summary}
                  </p>

                  <div className="grid grid-cols-2 gap-4 text-sm text-gray-500">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <MapPinIcon className="h-4 w-4" />
                        <span>{dataset.primarySite || "Not specified"}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <BeakerIcon className="h-4 w-4" />
                        <span>
                          {dataset.sampleSize
                            ? dataset.sampleSize.toLocaleString()
                            : "N/A"}{" "}
                          samples
                        </span>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <DocumentTextIcon className="h-4 w-4" />
                        <span>{dataset.geoId}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <CalendarIcon className="h-4 w-4" />
                        <span className="text-xs text-gray-500">score: {dataset.score}</span>
                        //<span>{dataset.publicationDate}</span>
                      </div>
                    </div>
                  </div>
                </Link>
              ))
            ) : (
              <div className="col-span-full text-center text-gray-500 py-8">
                No datasets found. Try adjusting your search terms.
              </div>
            )}
          </div>
        )}

        {!loading && datasets.length > 0 && (
          <div className="flex items-center justify-center space-x-4 mt-8">
            <button
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage === 1}
              className={`flex items-center px-3 py-1 rounded-md ${
                currentPage === 1
                  ? "text-gray-400 cursor-not-allowed"
                  : "text-blue-600 hover:bg-blue-50"
              }`}
            >
              <ChevronLeftIcon className="h-5 w-5" />
              Previous
            </button>

            <div className="flex items-center space-x-2">
              {getPageNumbers().map((page, index) =>
                typeof page === "number" ? (
                  <button
                    key={index}
                    onClick={() => handlePageChange(page)}
                    className={`px-3 py-1 rounded-md ${
                      currentPage === page
                        ? "bg-blue-600 text-white"
                        : "text-gray-600 hover:bg-blue-50"
                    }`}
                  >
                    {page}
                  </button>
                ) : (
                  <span key={index} className="px-2">
                    {page}
                  </span>
                )
              )}
            </div>

            <button
              onClick={() => handlePageChange(currentPage + 1)}
              disabled={currentPage === totalPages}
              className={`flex items-center px-3 py-1 rounded-md ${
                currentPage === totalPages
                  ? "text-gray-400 cursor-not-allowed"
                  : "text-blue-600 hover:bg-blue-50"
              }`}
            >
              Next
              <ChevronRightIcon className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
