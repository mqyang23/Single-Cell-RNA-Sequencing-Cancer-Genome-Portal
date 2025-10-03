import { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import {
  BeakerIcon,
  CalendarIcon,
  ArrowDownTrayIcon,
  MapPinIcon,
  DocumentTextIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FunnelIcon,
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

interface CancerClassification {
  PrimarySite: string;
  CancerType: string[];
}

export default function AdvancedSearch() {
  const location = useLocation();
  const navigate = useNavigate();  

  const [sortBy, setSortBy] = useState("score");
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedSections, setExpandedSections] = useState<string[]>([
    "cancerTypes",
    "sampleSizes",
    "publicationDate",
  ]);
  const [expandedTypes, setExpandedTypes] = useState<string[]>([]);
  const [selectedFilters, setSelectedFilters] = useState<{
    cancerTypes: string[];
    sampleSizes: string[];
    dateRange: string;
  }>({
    cancerTypes: [],
    sampleSizes: [],
    dateRange: "all",
  });
  const apiBase = import.meta.env.VITE_API_URL;

  const [cancerClassification, setCancerClassification] = useState<CancerClassification[]>([]);

  const [availableFilters, setAvailableFilters] = useState<{
    sampleSizes: string[];
    dateRanges: { value: string; label: string }[];
  }>({
    sampleSizes: ["1-10", "11-50", "51-100", ">100"],
    dateRanges: [
      { value: "all", label: "All Time" },
      { value: "last_week", label: "Last Week" },
      { value: "last_month", label: "Last Month" },
      { value: "last_year", label: "Last Year" },
      { value: "last_3_years", label: "Last 3 Years" },
      { value: "last_5_years", label: "Last 5 Years" },
    ],
  });

  useEffect(() => {
    if (location.pathname === "/advanced-search") {
      setSelectedFilters({
        cancerTypes: [],
        sampleSizes: [],
        dateRange: "all",
      });
      setExpandedTypes([]);
      fetchCancerClassification();
      fetchDatasets();
      setLoading(false);
    }
  }, [location.key]);

  useEffect(() => {
    fetchDatasets();
  }, [sortBy]);

  const fetchCancerClassification = async () => {
    try {
      const response = await fetch("/data/CancerType_classification.json");
      const data = await response.json();
      setCancerClassification(data);
    } catch (error) {
      console.error("Error fetching cancer classification:", error);
    }
  };

  const fetchDatasets = async () => {
    try {
      const params = new URLSearchParams();
      
      if (selectedFilters.cancerTypes.length > 0) {
        params.append("cancer_type", selectedFilters.cancerTypes.join(","));
      }

      if (selectedFilters.sampleSizes.length > 0) {
        const sampleSizeRanges = selectedFilters.sampleSizes
          .map((range) => {
            if (range === "1-10") return { min: 1, max: 10 };
            if (range === "11-50") return { min: 11, max: 50 };
            if (range === "51-100") return { min: 51, max: 100 };
            if (range === ">100") return { min: 101, max: 1000 };
            return null;
          })
          .filter(Boolean);

        if (sampleSizeRanges.length > 0) {
          const minSample = Math.min(...sampleSizeRanges.map((range) => range!.min));
          const maxSamples = sampleSizeRanges
            .map((range) => range!.max)
            .filter((max) => max !== null);

          if (maxSamples.length > 0) {
            params.append("max_samples", Math.max(...maxSamples).toString());
          }
          params.append("min_samples", minSample.toString());
        }
      }

      if (selectedFilters.dateRange && selectedFilters.dateRange !== "all") {
        const timeRangeMap: { [key: string]: string } = {
          last_week: "week",
          last_month: "month",
          last_year: "year",
          last_3_years: "3years",
          last_5_years: "5years",
        };
        const timeRange = timeRangeMap[selectedFilters.dateRange];
        if (timeRange) {
          params.append("time_range", timeRange);
        }
      }

      params.append("sort_by", sortBy);
      params.append("sort_order", "desc");
      
      const response = await axios.get(`${apiBase}/datasets?${params.toString()}`);
      setDatasets(response.data || []);
    } catch (error) {
      console.error("Error fetching datasets:", error);
    }
  };

  const toggleSection = (section: string) => {
    setExpandedSections((prev) =>
      prev.includes(section) ? prev.filter((s) => s !== section) : [...prev, section]
    );
  };

  const toggleCancerType = (type: string) => {
    setSelectedFilters((prev) => ({
      ...prev,
      cancerTypes: prev.cancerTypes.includes(type)
        ? prev.cancerTypes.filter((t) => t !== type)
        : [...prev.cancerTypes, type],
    }));
  };

  const toggleExpandType = (type: string) => {
    setExpandedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  };

  const toggleFilter = (category: "sampleSizes", value: string) => {
    setSelectedFilters((prev) => {
      const current = prev[category];
      const updated = current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value];
      return {
        ...prev,
        [category]: updated,
      };
    });
  };

  const applyFilters = () => fetchDatasets();

  const resetFilters = () => {
    setSelectedFilters({
      cancerTypes: [],
      sampleSizes: [],
      dateRange: "all",
    });
    setExpandedTypes([]);
  };

  const FilterSection = ({
    title,
    section,
    children,
    maxHeight = "300px",
  }: {
    title: string;
    section: string;
    children: React.ReactNode;
    maxHeight?: string;
  }) => (
    <div className="border-b border-gray-200 last:border-b-0 pb-4">
      <button
        onClick={() => toggleSection(section)}
        className="w-full flex items-center justify-between p-2 hover:bg-gray-50 rounded-md group"
      >
        <div className="flex items-center gap-2">
          <FunnelIcon className="h-4 w-4 text-gray-400 group-hover:text-gray-600" />
          <span className="font-medium text-gray-900">{title}</span>
        </div>
        {expandedSections.includes(section) ? (
          <ChevronDownIcon className="h-4 w-4 text-gray-400" />
        ) : (
          <ChevronRightIcon className="h-4 w-4 text-gray-400" />
        )}
      </button>
      {expandedSections.includes(section) && (
        <div className="mt-2 pl-8">
          <div className={`overflow-y-auto custom-scrollbar pr-2`} style={{ maxHeight }}>
            {children}
          </div>
        </div>
      )}
    </div>
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  return (
    <div className="w-full px-4 py-8 bg-gradient-to-br from-gray-50 to-gray-100 min-h-screen">

      <div className="flex gap-2">
        <div className="w-1/3 sticky top-8 self-start">
          <div className="max-h-[100vh] overflow-y-auto custom-scrollbar bg-white rounded-lg shadow-lg p-6">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-lg font-semibold">Filters</h2>
              <div className="space-x-2">
                <button
                  onClick={applyFilters}
                  className="px-4 py-1.5 bg-blue-500 text-white text-sm rounded-md hover:bg-blue-600 transition-colors"
                >
                  Apply
                </button>
                <button
                  onClick={resetFilters}
                  className="px-4 py-1.5 bg-gray-100 text-gray-600 text-sm rounded-md hover:bg-gray-200 transition-colors"
                >
                  Reset
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <FilterSection title="Cancer Types by Site" section="cancerTypes" maxHeight="600px">
                <div className="space-y-1">
                  {cancerClassification.map(({ PrimarySite, CancerType }) => (
                    <div key={PrimarySite} className="border-b border-gray-100 last:border-b-0">
                      <button
                        onClick={() => toggleExpandType(PrimarySite)}
                        className="w-full flex items-center justify-between p-2 hover:bg-gray-50 rounded-md"
                      >
                        <span className="text-sm font-medium text-gray-700">{PrimarySite}</span>
                        {expandedTypes.includes(PrimarySite) ? (
                          <ChevronDownIcon className="h-4 w-4 text-gray-400" />
                        ) : (
                          <ChevronRightIcon className="h-4 w-4 text-gray-400" />
                        )}
                      </button>
                      {expandedTypes.includes(PrimarySite) && (
                        <div className="ml-4 space-y-1 mb-2">
                          {CancerType.map((type) => (
                            <label key={type} className="flex items-center p-1.5 hover:bg-gray-50 rounded-md cursor-pointer">
                              <input
                                type="checkbox"
                                checked={selectedFilters.cancerTypes.includes(type)}
                                onChange={() => toggleCancerType(type)}
                                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                              />
                              <span className="ml-2 text-sm text-gray-600">{type}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </FilterSection>
              <FilterSection title="Sample Size" section="sampleSizes">
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center hover:bg-gray-50 p-1.5 rounded-md cursor-pointer col-span-2">
                    <input
                      type="checkbox"
                      checked={selectedFilters.sampleSizes.length === availableFilters.sampleSizes.length}
                      onChange={() => {
                        const allSelected = selectedFilters.sampleSizes.length === availableFilters.sampleSizes.length;
                        setSelectedFilters((prev) => ({
                          ...prev,
                          sampleSizes: allSelected ? [] : [...availableFilters.sampleSizes],
                        }));
                      }}
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="ml-2 text-sm font-medium text-gray-900">All</span>
                  </label>
                  {availableFilters.sampleSizes.map((range) => (
                    <label key={range} className="flex items-center hover:bg-gray-50 p-1.5 rounded-md cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedFilters.sampleSizes.includes(range)}
                        onChange={() => toggleFilter("sampleSizes", range)}
                        className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="ml-2 text-sm text-gray-700">{range}</span>
                    </label>
                  ))}
                </div>
              </FilterSection>

              <FilterSection title="Publication Date" section="publicationDate">
                <div className="space-y-2">
                  {availableFilters.dateRanges.map(({ value, label }) => (
                    <label key={value} className="flex items-center hover:bg-gray-50 p-1.5 rounded-md cursor-pointer">
                      <input
                        type="radio"
                        checked={selectedFilters.dateRange === value}
                        onChange={() => setSelectedFilters((prev) => ({ ...prev, dateRange: value }))}
                        className="rounded-full border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="ml-2 text-sm text-gray-700">{label}</span>
                    </label>
                  ))}
                </div>
              </FilterSection>
            </div>
          </div>
        </div>
        <div className="w-2/3">
          <div className="bg-white rounded-lg shadow-lg p-6">
            
            <div className="mb-6 flex justify-between items-center">
              <h2 className="text-lg font-semibold">
                {datasets.length} Dataset{datasets.length !== 1 ? "s" : ""} Found
              </h2>
              <div className="flex items-center">
                <label className="mr-2 text-sm text-gray-700">Sort by:</label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)} 
                  className="border border-gray-300 rounded-md px-2 py-1 text-sm"
                >
                  <option value="publicationDate">Date</option>
                  <option value="sampleSize">Sample Size</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              {datasets.map((dataset) => (
                <Link
                  key={dataset._id}
                  to={`/dataset/${dataset._id}`}
                  className="flex items-center justify-between border-b pb-3 last:border-b-0 hover:bg-gray-50 -mx-6 px-6 transition-colors text-sm text-gray-700 whitespace-nowrap overflow-x-auto"
                >
                  <div className="flex items-center gap-6">
                    {(Array.isArray(dataset.cancerType) ? dataset.cancerType : [dataset.cancerType]).map((type, index) => (
                      <span
                        key={index}
                        className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full text-xs"
                      >
                        {type}
                      </span>
                    ))}
                    <div className="flex items-center gap-1">
                      <MapPinIcon className="h-4 w-4" />
                      {dataset.primarySite}
                    </div>
                    <div className="flex items-center gap-1">
                      <BeakerIcon className="h-4 w-4" />
                      {dataset.sampleSize} samples
                    </div>
                    <div className="flex items-center gap-1">
                      <DocumentTextIcon className="h-4 w-4" />
                      {dataset.geoId}
                    </div>
                    <div className="flex items-center gap-1" title={dataset.publicationDate}>
                      <CalendarIcon className="h-4 w-4" />
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-gray-500">score: {dataset.score}</span>
                    </div>
                  </div>
                  <a
                    href={dataset.geoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center text-blue-600 hover:text-blue-800 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <ArrowDownTrayIcon className="h-5 w-5 mr-1" />
                  </a>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}