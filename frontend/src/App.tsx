import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';

import Layout from './pages/Layout';
import Home from './pages/Home';
import Dashboard from './pages/Dashboard';
import Search from './pages/Search';
import AdvancedSearch from './pages/AdvancedSearch';
import DatasetDetail from './pages/DatasetDetail';
import DataPreprocessing from './pages/DataPreprocessing';
import DataVisualization from './pages/DataVisualization';
import DifferentialAnalysis from './pages/DifferentialAnalysis';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* 所有页面都包裹在 Layout 中 */}
        <Route path="/" element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="data-searching" element={<Dashboard />} />
          <Route path="search" element={<Search />} />
          <Route path="advanced-search" element={<AdvancedSearch />} />
          <Route path="dataset/:id" element={<DatasetDetail />} />
          <Route path="data-preprocessing" element={<DataPreprocessing />} />
          <Route path="data-visualization" element={<DataVisualization />} />
          <Route path="differential-analysis" element={<DifferentialAnalysis />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
