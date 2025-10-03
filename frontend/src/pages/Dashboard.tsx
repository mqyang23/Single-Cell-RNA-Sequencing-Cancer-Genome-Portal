import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  Tooltip, 
  ResponsiveContainer, 
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend
} from "recharts";
import { 
  ArchiveBoxIcon, 
  MapPinIcon, 
  MagnifyingGlassIcon,
  BeakerIcon,
  CalendarIcon,
  ArrowTrendingUpIcon,
  ChartPieIcon,
  ClockIcon,
  UserGroupIcon
} from "@heroicons/react/24/outline";

interface Dataset {
  _id: string;
  geoId: string;
  geoUrl: string;
  title: string;
  summary: string;
  cancerType: string | string[];
  primarySite: string;
  sampleSize: number;
  publicationDate: string;
}

interface Statistics {
  totalDatasets: number;
  totalSamples: number;
  recentDatasets: number;
  cancerTypeDistribution: Record<string, number>;
  primarySiteDistribution: Record<string, number>;
}

const COLORS = [
  '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', 
  '#6366f1', '#14b8a6', '#f97316', '#dc2626', '#a855f7', '#db2777',
  '#0ea5e9', '#84cc16', '#eab308', '#ef4444', '#a855f7', '#ec4899',
  '#6366f1', '#14b8a6', '#f97316', '#dc2626', '#a855f7', '#db2777',
  '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'
];

const renderCustomizedLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent }: any) => {
  const RADIAN = Math.PI / 180;
  const radius = innerRadius + (outerRadius - innerRadius) * 0.6;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);

  if (percent < 0.02) return null;

  return (
    <text 
      x={x} 
      y={y} 
      fill="white" 
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={14}
    >
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  );
};

export default function Dashboard() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [statistics, setStatistics] = useState<Statistics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      fetchDatasets(),
      fetchStatistics()
    ]).finally(() => setLoading(false));
  }, []);

  const apiBase = import.meta.env.VITE_API_URL;

  const fetchDatasets = async () => {
    try {
      const response = await axios.get(`${apiBase}/datasets`, {
        params: {
          sort_by: "publicationDate",
          sort_order: "desc",
          limit: 6
        }
      });
      setDatasets(response.data || []);
    } catch (err) {
      setError("Failed to load datasets");
      console.error("Error fetching datasets:", err);
    }
  };

  const fetchStatistics = async () => {
    try {
      const response = await axios.get(`${apiBase}/statistics`);
      const processedStats = { ...response.data };
      
      if (processedStats.cancerTypeDistribution) {
        const newDistribution: Record<string, number> = {};
        Object.entries(processedStats.cancerTypeDistribution).forEach(([type, count]) => {
          if (type.includes(",")) {
            type.split(",").forEach((t) => {
              const trimmedType = t.trim();
              newDistribution[trimmedType] = (newDistribution[trimmedType] || 0) + (count as number);
            });
          } else {
            newDistribution[type] = (newDistribution[type] || 0) + (count as number);
          }
        });
        processedStats.cancerTypeDistribution = newDistribution;
      }

      setStatistics(processedStats);
    } catch (err) {
      console.error("Error fetching statistics:", err);
    }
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

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center text-red-500 p-4">
        <p>{error}</p>
        <button 
          onClick={() => {
            setLoading(true);
            Promise.all([fetchDatasets(), fetchStatistics()])
              .finally(() => setLoading(false));
          }}
          className="mt-4 px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600"
        >
          Retry
        </button>
      </div>
    );
  }

  const siteDistribution = Object.entries(statistics?.primarySiteDistribution || {})
    .map(([site, count]) => ({
      primarySite: site,
      count: count as number,
    }))
    .sort((a, b) => b.count - a.count);

  const rawCancerTypeData = Object.entries(statistics?.cancerTypeDistribution || {})
    .map(([type, count]) => ({
      name: type,
      value: count as number,
    }))
    .sort((a, b) => b.value - a.value);

  const total = rawCancerTypeData.reduce((sum, item) => sum + item.value, 0);
  
  const topCancerTypes = rawCancerTypeData.slice(0, 50);
  const otherTypes = rawCancerTypeData.slice(50);
  
  const cancerTypeData = otherTypes.length > 0 
    ? [...topCancerTypes, {
        name: 'Remaining Types',
        value: otherTypes.reduce((sum, item) => sum + item.value, 0)
      }]
    : topCancerTypes;

  const top10CancerTypes = cancerTypeData.slice(0, 10);

  const recentTrend = {
    total: statistics?.totalDatasets || 0,
    recent: statistics?.recentDatasets || 0,
    percentage: ((statistics?.recentDatasets || 0) / (statistics?.totalDatasets || 1) * 100).toFixed(1)
  };

  return (
    <div className="max-w-full mx-auto px-2 sm:px-4 lg:px-6 py-8">

      {/* Search Features Section */}
      <div className="mb-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-4">
          <h2 className="text-2xl font-bold text-gray-900">Data Search & Discovery</h2>
          <div className="flex gap-3">
            <Link
              to="/search"
              className="group bg-white rounded-lg shadow-sm px-4 py-2 hover:shadow-md transition-all duration-200 border border-gray-100 hover:border-blue-200 flex items-center gap-2"
            >
              <div className="bg-blue-500 p-1.5 rounded-md">
                <MagnifyingGlassIcon className="h-4 w-4 text-white" />
              </div>
              <span className="text-sm font-medium text-gray-900 group-hover:text-blue-600 transition-colors duration-200">
                Quick Search
              </span>
            </Link>

            <Link
              to="/advanced-search"
              className="group bg-white rounded-lg shadow-sm px-4 py-2 hover:shadow-md transition-all duration-200 border border-gray-100 hover:border-purple-200 flex items-center gap-2"
            >
              <div className="bg-purple-500 p-1.5 rounded-md">
                <ChartPieIcon className="h-4 w-4 text-white" />
              </div>
              <span className="text-sm font-medium text-gray-900 group-hover:text-purple-600 transition-colors duration-200">
                Advanced Search
              </span>
            </Link>
          </div>
        </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-6 justify-center">
        <div className="bg-white rounded-lg shadow-lg p-6 transform hover:scale-105 transition-transform duration-200">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-lg font-medium text-gray-600">Total Datasets</p>
              <p className="text-3xl font-bold text-gray-900 mt-2">{statistics?.totalDatasets || 0}</p>
              <p className="text-sm text-green-600 mt-1">
                <ArrowTrendingUpIcon className="inline h-4 w-4 mr-1" />
                +{recentTrend.recent} in 30 days
              </p>
            </div>
            <ArchiveBoxIcon className="h-10 w-10 text-blue-600" />
          </div>
        </div>

        <div className="bg-white rounded-lg shadow-lg p-6 transform hover:scale-105 transition-transform duration-200">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-lg font-medium text-gray-600">Total Samples</p>
              <p className="text-3xl font-bold text-gray-900 mt-2">
                {(statistics?.totalSamples || 0).toLocaleString()}
              </p>
              <p className="text-sm text-gray-500 mt-1">Across all datasets</p>
            </div>
            <BeakerIcon className="h-10 w-10 text-green-600" />
          </div>
        </div>

        <div className="bg-white rounded-lg shadow-lg p-6 transform hover:scale-105 transition-transform duration-200">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-lg font-medium text-gray-600">Growth Rate</p>
              <p className="text-3xl font-bold text-gray-900 mt-2">{recentTrend.percentage}%</p>
              <p className="text-sm text-gray-500 mt-1">30-day increase</p>
            </div>
            <ClockIcon className="h-10 w-10 text-orange-600 ml-4" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-6 mb-6">
        <div className="col-span-12 lg:col-span-6 bg-white shadow-lg rounded-lg p-6">
          <h3 className="text-lg font-medium text-gray-900 mb-4">Dataset Distribution by Primary Site</h3>
          <div className="h-[730px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart 
                layout="vertical" 
                data={siteDistribution}
                margin={{ top: 5, right: 30, left: 1, bottom: 5 }}
              >
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" />
                <YAxis 
                  dataKey="primarySite" 
                  type="category"
                  tick={{ fontSize: 14 }}
                  width={200}
                  interval={0}
                />
                <Tooltip 
                  formatter={(value: number) => [
                    `${value} dataset${value > 1 ? 's' : ''}`
                  ]}
                />
                <Bar 
                  dataKey="count" 
                  fill="#3b82f6" 
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="col-span-12 lg:col-span-6 bg-white shadow-lg rounded-lg p-6">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-lg font-medium text-gray-900">Most Recently Published Datasets</h3>
            <Link 
              to="/advanced-search" 
              className="text-blue-600 hover:text-blue-800 flex items-center gap-1"
            >
              <span>View All</span>
              <MagnifyingGlassIcon className="h-4 w-4" />
            </Link>
          </div>
        
          <div className="grid grid-cols-1  gap-4">
              {datasets.slice(0, 5).map((dataset) => (
                <Link 
                  key={dataset.geoId} 
                  to={`/dataset/${dataset._id}`}
                  className="border rounded-lg p-4 hover:shadow-md transition-shadow bg-gray-50 block"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <h4 className="text-md font-medium text-gray-900">
                        {dataset.geoId}
                      </h4>
                      <p className="text-sm text-gray-500 mt-1 line-clamp-2">
                        {dataset.summary}
                      </p>
                    </div>
                    <span className="text-sm text-gray-500 whitespace-nowrap">
                      <CalendarIcon className="inline h-4 w-4 mr-1" />
                      {new Date(dataset.publicationDate).toLocaleDateString()} 
                    </span>
                  </div>
    
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <div className="flex flex-wrap gap-1">
                      {renderCancerTypes(dataset.cancerType)}
                    </div>
                    <span className="flex items-center gap-1 text-sm text-gray-600">
                      <MapPinIcon className="h-3 w-3" />
                      {dataset.primarySite || "Unknown"}
                    </span>
                    <span className="flex items-center gap-1 text-sm text-gray-600">
                      <UserGroupIcon className="h-3 w-3" />
                      {dataset.sampleSize.toLocaleString()} samples
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
      </div>
    </div>
  );
}