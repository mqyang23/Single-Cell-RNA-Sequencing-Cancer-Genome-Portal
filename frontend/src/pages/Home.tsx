import React from 'react';
import { Link } from 'react-router-dom';
import { 
  ChartBarIcon, 
  MagnifyingGlassIcon,
  BeakerIcon,
  ArrowRightIcon,
  EyeIcon,
} from '@heroicons/react/24/outline';

const features = [
  {
    name: 'Data Searching',
    description: 'Search and explore comprehensive cancer-related single-cell RNA sequencing datasets with advanced filtering options',
    icon: MagnifyingGlassIcon,
    href: '/data-searching',
    color: 'bg-blue-500'
  },
  {
    name: 'Data Preprocessing',
    description: 'Clean, normalize, and prepare your single-cell RNA-seq data for downstream analysis with automated pipelines',
    icon: BeakerIcon,
    href: '/data-preprocessing',
    color: 'bg-green-500'
  },
  {
    name: 'Data Visualization',
    description: 'Create interactive visualizations using PCA, UMAP, and t-SNE to explore cell populations and gene expression patterns',
    icon: EyeIcon,
    href: '/data-visualization',
    color: 'bg-purple-500'
  },
  {
    name: 'Differential Analysis',
    description: 'Perform comprehensive differential gene expression analysis and identify biomarkers across cell types',
    icon: ChartBarIcon,
    href: '/differential-analysis',
    color: 'bg-orange-500'
  }
];

export default function Home() {
  return (
    <div className="bg-white">
      {/* Hero Section */}
      <div className="relative bg-gradient-to-r from-blue-600 to-purple-700">
        <div className="absolute inset-0 bg-black opacity-20"></div>
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-24">
          <div className="text-center">
            <h1 className="text-4xl md:text-6xl font-bold text-white mb-6">
              Single-Cell RNA-seq
              <span className="block text-blue-200">Analysis Platform</span>
            </h1>
            <p className="text-xl text-blue-100 mb-8 max-w-3xl mx-auto">
              Comprehensive platform for cancer-related single-cell RNA sequencing data analysis, from data discovery to differential expression analysis
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Link
                to="/data-searching"
                className="inline-flex items-center px-8 py-3 border border-transparent text-base font-medium rounded-md text-blue-700 bg-white hover:bg-blue-50 transition-colors duration-200"
              >
                Start Exploring
                <ArrowRightIcon className="ml-2 h-5 w-5" />
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Features Section */}
      <div className="py-16 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-16">
            <h2 className="text-3xl font-bold text-gray-900 mb-4">
              Platform Features
            </h2>
            <p className="text-lg text-gray-600 max-w-2xl mx-auto">
              We provide comprehensive tools and features to help researchers efficiently access, analyze, and utilize cancer single-cell RNA sequencing data
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            {features.map((feature) => (
              <Link
                key={feature.name}
                to={feature.href}
                className="group relative bg-white p-6 rounded-xl shadow-lg hover:shadow-xl transition-all duration-300 border border-gray-100 hover:border-blue-200"
              >
                <div className="flex items-center mb-4">
                  <div className={`${feature.color} p-3 rounded-lg`}>
                    <feature.icon className="h-6 w-6 text-white" />
                  </div>
                  <h3 className="ml-4 text-lg font-semibold text-gray-900 group-hover:text-blue-600 transition-colors duration-200">
                    {feature.name}
                  </h3>
                </div>
                <p className="text-gray-600 mb-4 text-sm">
                  {feature.description}
                </p>
                <div className="flex items-center text-blue-600 group-hover:text-blue-700">
                  <span className="text-sm font-medium">Learn More</span>
                  <ArrowRightIcon className="ml-2 h-4 w-4 group-hover:translate-x-1 transition-transform duration-200" />
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* CTA Section */}
      <div className="bg-blue-600">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="text-center">
            <h2 className="text-3xl font-bold text-white mb-4">
              Ready to Start Your Research?
            </h2>
            <p className="text-xl text-blue-100 mb-8 max-w-2xl mx-auto">
              Access our comprehensive single-cell RNA sequencing analysis tools and start discovering insights from cancer datasets
            </p>
            <Link
              to="/data-searching"
              className="inline-flex items-center px-8 py-3 border border-transparent text-base font-medium rounded-md text-blue-600 bg-white hover:bg-blue-50 transition-colors duration-200"
            >
              Start Data Searching
              <ArrowRightIcon className="ml-2 h-5 w-5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
