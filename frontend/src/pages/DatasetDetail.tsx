import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  BeakerIcon,
  CalendarIcon,
  MapPinIcon,
  DocumentTextIcon,
  ArrowDownTrayIcon,
  ArrowLeftIcon,
  LinkIcon,
  ChartBarIcon,
  TagIcon
} from '@heroicons/react/24/outline';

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
}

export default function DatasetDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const apiBase = import.meta.env.VITE_API_URL;


  useEffect(() => {
    const fetchDataset = async () => {
      if (!id) {
        setError('Invalid dataset ID');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);
        console.log("Fetching dataset with ID:", id);

        const response = await axios.get(`${apiBase}/dataset/${id}`);
        console.log("API Response:", response.data);

        setDataset(response.data);
      } catch (err) {
        console.error('Error fetching dataset:', err);
        setError('Failed to load dataset details');
      } finally {
        setLoading(false);
      }
    };

    fetchDataset();
  }, [id]);

  const handleBack = () => {
    navigate(-1);
  };

  const renderCancerTypes = (types: string | string[]) => {
    if (Array.isArray(types)) {
      return types.map((type, index) => (
        <span 
          key={index} 
          className="bg-blue-100 text-blue-700 px-3 py-1 rounded-full text-sm mr-2 mb-2 inline-block"
        >
          {type}
        </span>
      ));
    }
    return (
      <span className="bg-blue-100 text-blue-700 px-3 py-1 rounded-full text-sm">
        {types || 'Unknown Cancer Type'}
      </span>
    );
  };

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-200px)] flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (error || !dataset) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-red-700">
          {error || 'Dataset not found'}
        </div>
        <button
          onClick={handleBack}
          className="mt-4 inline-flex items-center text-blue-600 hover:text-blue-800"
        >
          <ArrowLeftIcon className="h-4 w-4 mr-2" />
          Go Back
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={handleBack}
          className="inline-flex items-center text-blue-600 hover:text-blue-800"
        >
          <ArrowLeftIcon className="h-4 w-4 mr-2" />
          Go Back
        </button>
        
        {dataset.geoUrl && (
          <a
            href={dataset.geoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 bg-blue-500 text-white px-4 py-2 rounded-lg hover:bg-blue-600 transition-colors"
          >
            <ArrowDownTrayIcon className="h-5 w-5" />
            Download Dataset
          </a>
        )}
      </div>

      <div className="bg-white rounded-lg shadow-lg">
        <div className="p-8">
          <div className="mb-8">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {renderCancerTypes(dataset.cancerType)}
              <span className="bg-gray-100 text-gray-700 px-3 py-1 rounded-full text-sm">
                {dataset.primarySite || 'Unknown Site'}
              </span>
            </div>
            <h1 className="text-2xl font-bold text-gray-900 mb-4">{dataset.title || 'Untitled Dataset'}</h1>
            <div className="flex items-center text-gray-500 text-sm">
              <DocumentTextIcon className="h-4 w-4 mr-1" />
              {dataset.geoUrl ? (
                <a
                  href={dataset.geoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:text-blue-800 flex items-center gap-1"
                >
                  {dataset.geoId}
                  <LinkIcon className="h-3 w-3" />
                </a>
              ) : (
                <span>{dataset.geoId || 'No ID Available'}</span>
              )}
            </div>
          </div>

          <div className="mb-8">
            <h2 className="text-lg font-semibold mb-3 text-gray-900">Summary</h2>
            <p className="text-gray-600 leading-relaxed whitespace-pre-wrap">
              {dataset.summary || 'No summary available'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-gray-50 rounded-lg p-6">
              <h3 className="text-sm font-medium text-gray-500 mb-4">Dataset Information</h3>
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <BeakerIcon className="h-5 w-5 text-gray-400" />
                  <div>
                    <p className="text-sm text-gray-500">Sample Size</p>
                    <p className="font-medium text-gray-900">
                      {typeof dataset.sampleSize === 'number' ? `${dataset.sampleSize.toLocaleString()} samples` : 'N/A'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-gray-50 rounded-lg p-6">
              <h3 className="text-sm font-medium text-gray-500 mb-4">Classification</h3>
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <MapPinIcon className="h-5 w-5 text-gray-400" />
                  <div>
                    <p className="text-sm text-gray-500">Primary Site</p>
                    <p className="font-medium text-gray-900">{dataset.primarySite || 'Unknown'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <TagIcon className="h-5 w-5 text-gray-400" />
                  <div>
                    <p className="text-sm text-gray-500">Cancer Types</p>
                    <div className="flex flex-wrap mt-1">
                      {renderCancerTypes(dataset.cancerType)}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}