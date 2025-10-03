import React, { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { 
  HomeIcon, 
  ChartBarIcon, 
  MagnifyingGlassIcon,
  BeakerIcon,
  EyeIcon,
  Bars3Icon,
  XMarkIcon
} from '@heroicons/react/24/outline';

const navigation = [
  { name: 'Home', href: '/', icon: HomeIcon },
  { name: 'Data Searching', href: '/data-searching', icon: MagnifyingGlassIcon },
  { name: 'Data Preprocessing', href: '/data-preprocessing', icon: BeakerIcon },
  { name: 'Data Visualization', href: '/data-visualization', icon: EyeIcon },
  { name: 'Differential Analysis', href: '/differential-analysis', icon: ChartBarIcon },
];


export default function Layout() {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <div className="min-h-screen bg-gray-50 flex">
      {/* 移动端侧边栏遮罩 */}
      {sidebarOpen && (
        <div 
          className="fixed inset-0 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        >
          <div className="absolute inset-0 bg-gray-600 opacity-75"></div>
        </div>
      )}

      {/* 侧边栏 */}
      <div className={`
        fixed inset-y-0 left-0 z-50 flex flex-col bg-white shadow-lg transition-all duration-300 ease-in-out
        lg:static lg:translate-x-0
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
        ${sidebarCollapsed ? 'w-16' : 'w-64'}
      `}>
        {/* Logo区域 */}
        <div className="flex items-center justify-between h-20 px-4 border-b border-gray-200">
          <div className="flex justify-center w-full">
            {!sidebarCollapsed && (
              <span className="text-lg font-semibold text-gray-800">Navigation</span>
            )}
          </div>
          
          {/* 桌面端收缩按钮 */}
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="hidden lg:block p-1 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100"
          >
            <Bars3Icon className="h-5 w-5" />
          </button>
          
          {/* 移动端关闭按钮 */}
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        {/* 导航菜单 */}
        <nav className="flex-1 px-2 py-4 space-y-1">
          {navigation.map((item) => {
            const isActive = location.pathname === item.href;
            return (
              <Link
                key={item.name}
                to={item.href}
                onClick={() => setSidebarOpen(false)}
                className={`
                  group flex items-center px-2 py-2 text-sm font-medium rounded-md transition-colors duration-200
                  ${isActive
                    ? 'bg-blue-100 text-blue-700'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                  }
                `}
                title={sidebarCollapsed ? item.name : ''}
              >
                <item.icon className={`
                  flex-shrink-0 h-6 w-6
                  ${isActive ? 'text-blue-500' : 'text-gray-400 group-hover:text-gray-500'}
                  ${sidebarCollapsed ? 'mx-auto' : 'mr-3'}
                `} />
                {!sidebarCollapsed && (
                  <span>{item.name}</span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* 主内容区域 */}
      <div className="flex-1 flex flex-col">
        {/* 主标题栏 */}
        <div className="bg-white shadow-sm border-b border-gray-200 h-20 flex items-center">
          <div className="px-4 sm:px-6 lg:px-8 py-4">
            <Link to="/" className="block hover:opacity-80 transition-opacity duration-200">
              <h1 className="text-2xl font-bold text-gray-900">
                Single-Cell RNA Sequencing Cancer Genome Portal
              </h1>
              <p className="text-sm text-gray-600 mt-1">
                Comprehensive platform for cancer-related scRNA-seq data analysis
              </p>
            </Link>
          </div>
        </div>

        {/* 顶部栏（仅移动端显示） */}
        <div className="lg:hidden bg-white shadow-sm border-b border-gray-200">
          <div className="flex items-center justify-between h-16 px-4">
            <button
              onClick={() => setSidebarOpen(true)}
              className="p-2 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100"
            >
              <Bars3Icon className="h-6 w-6" />
            </button>
            <div className="flex items-center">
              <BeakerIcon className="h-6 w-6 text-blue-600" />
              <span className="ml-2 text-lg font-bold text-gray-900">
                scRNA-seq Platform
              </span>
            </div>
            <div className="w-10"></div> {/* 占位符保持居中 */}
          </div>
        </div>

        {/* 主内容 */}
        <main className="flex-1 overflow-auto">
          <Outlet />
        </main>

        {/* 页脚 */}
        <footer className="bg-white border-t border-gray-200">
          <div className="px-4 py-4">
            <div className="flex justify-center items-center">
              <span className="text-sm text-gray-500">
                © 2025 scRNA-seq Analysis Platform. All rights reserved.
              </span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
