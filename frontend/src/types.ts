export interface Dataset {
  id: string;
  cancerTypes: string[];  // Changed from cancerType to cancerTypes array
  name: string;
  description: string;
  downloadUrl: string;
  publication?: string;
  sampleCount: number;
  cellCount: number;
  platform: string;
  year: number;
  tags: string[];
  primarySite: string;  // Now required, not optional
}

export type CancerType = {
  id: string;
  name: string;
  abbreviation: string;
  primarySite: string;
};

export type DatasetSource = {
  name: string;
  pattern: RegExp;
  baseUrl: string;
};