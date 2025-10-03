import fetch from 'node-fetch';
import { parseString } from 'xml2js';
import { promisify } from 'util';
import fs from 'fs/promises';

const parseXMLPromise = promisify(parseString);

const NCBI_API_KEY = process.env.NCBI_API_KEY || '';
const BATCH_SIZE = 100;
const DELAY_BETWEEN_REQUESTS = 1000;
const MIN_CELLS = 100;  // Allow smaller scRNA-seq datasets

// Cancer types with specific subtypes and their abbreviations
const CANCER_TYPES = {
  'Lung Adenocarcinoma': {
    synonyms: ['Lung Adenocarcinoma', 'LUAD'],
    abbr: 'LUAD'
  },
  'Small Cell Lung Cancer': {
    synonyms: ['Small Cell Lung Cancer', 'SCLC'],
    abbr: 'SCLC'
  },
  'Non-Small Cell Lung Cancer': {
    synonyms: ['Non-Small Cell Lung Cancer', 'NSCLC'],
    abbr: 'NSCLC'
  },
  'Triple Negative Breast Cancer': {
    synonyms: ['Triple Negative Breast Cancer', 'TNBC'],
    abbr: 'TNBC'
  },
  'Breast Carcinoma': {
    synonyms: ['Breast Carcinoma', 'BRCA'],
    abbr: 'BRCA'
  },
  'Colorectal Adenocarcinoma': {
    synonyms: ['Colorectal Adenocarcinoma', 'CRC'],
    abbr: 'CRC'
  },
  'Prostate Adenocarcinoma': {
    synonyms: ['Prostate Adenocarcinoma', 'PRAD'],
    abbr: 'PRAD'
  },
  'Hepatocellular Carcinoma': {
    synonyms: ['Hepatocellular Carcinoma', 'HCC'],
    abbr: 'HCC'
  },
  'Pancreatic Ductal Adenocarcinoma': {
    synonyms: ['Pancreatic Ductal Adenocarcinoma', 'PDAC'],
    abbr: 'PDAC'
  },
  'Ovarian Cancer': {
    synonyms: ['Ovarian Cancer', 'Ovarian Carcinoma', 'OV'],
    abbr: 'OV'
  },
  'Glioblastoma': {
    synonyms: ['Glioblastoma', 'GBM'],
    abbr: 'GBM'
  },
  'Acute Myeloid Leukemia': {
    synonyms: ['Acute Myeloid Leukemia', 'AML'],
    abbr: 'AML'
  },
  'Chronic Lymphocytic Leukemia': {
    synonyms: ['Chronic Lymphocytic Leukemia', 'CLL'],
    abbr: 'CLL'
  },
  'Acute Lymphoblastic Leukemia': {
    synonyms: ['Acute Lymphoblastic Leukemia', 'ALL'],
    abbr: 'ALL'
  },
  'Chronic Myeloid Leukemia': {
    synonyms: ['Chronic Myeloid Leukemia', 'CML'],
    abbr: 'CML'
  },
  'Diffuse Large B-Cell Lymphoma': {
    synonyms: ['Diffuse Large B-Cell Lymphoma', 'DLBCL'],
    abbr: 'DLBCL'
  },
  'Hodgkin Lymphoma': {
    synonyms: ['Hodgkin Lymphoma', 'HL'],
    abbr: 'HL'
  },
  'Non-Hodgkin Lymphoma': {
    synonyms: ['Non-Hodgkin Lymphoma', 'NHL'],
    abbr: 'NHL'
  },
  'Melanoma': {
    synonyms: ['Melanoma', 'MEL'],
    abbr: 'MEL'
  },
  'Bladder Cancer': {
    synonyms: ['Bladder Cancer', 'Bladder Carcinoma', 'BLCA'],
    abbr: 'BLCA'
  },
  'Renal Cell Carcinoma': {
    synonyms: ['Renal Cell Carcinoma', 'RCC'],
    abbr: 'RCC'
  },
  'Head and Neck Squamous Cell Carcinoma': {
    synonyms: ['Head and Neck Squamous Cell Carcinoma', 'HNSC'],
    abbr: 'HNSC'
  },
  'Multiple Myeloma': {
    synonyms: ['Multiple Myeloma', 'MM'],
    abbr: 'MM'
  },
  'Esophageal Cancer': {
    synonyms: ['Esophageal Cancer', 'Esophageal Carcinoma', 'ESCA'],
    abbr: 'ESCA'
  },
  'Thyroid Cancer': {
    synonyms: ['Thyroid Cancer', 'Thyroid Carcinoma', 'THCA'],
    abbr: 'THCA'
  },
  'Gastric Cancer': {
    synonyms: ['Gastric Cancer', 'Stomach Cancer', 'STAD'],
    abbr: 'STAD'
  }
};

// Primary sites with synonyms
const PRIMARY_SITES = {
  'Lung': ['Lung', 'Bronchus', 'Pulmonary', 'Bronchial', 'Respiratory'],
  'Breast': ['Breast', 'Mammary'],
  'Colon': ['Colon', 'Colorectal', 'Rectal', 'Intestinal'],
  'Prostate': ['Prostate', 'Prostatic'],
  'Liver': ['Liver', 'Hepatic', 'Hepatocellular'],
  'Pancreas': ['Pancreas', 'Pancreatic'],
  'Ovary': ['Ovary', 'Ovarian'],
  'Brain': ['Brain', 'Cerebral', 'Neural', 'CNS', 'Central Nervous System'],
  'Blood': ['Blood', 'Bone Marrow', 'Hematopoietic'],
  'Skin': ['Skin', 'Dermal', 'Cutaneous', 'Melanoma'],
  'Bladder': ['Bladder', 'Urinary'],
  'Kidney': ['Kidney', 'Renal'],
  'Head and Neck': ['Head', 'Neck', 'Oral', 'Throat', 'Pharynx', 'Larynx'],
  'Bone Marrow': ['Bone Marrow', 'Marrow'],
  'Esophagus': ['Esophagus', 'Esophageal'],
  'Thyroid': ['Thyroid'],
  'Stomach': ['Stomach', 'Gastric']
};

// ✅ Step 1: More Accurate Search Query
const searchTerm = `("scRNA-seq" OR "single-cell RNA-seq" OR "single nucleus RNA-seq" OR "10X Genomics" OR "Smart-seq" OR "Drop-seq") 
                    AND "Homo sapiens"[Organism] 
                    AND "Expression profiling by high throughput sequencing"[DataSet Type] 
                    NOT ("bulk RNA-seq" OR "microarray" OR "spatial transcriptomics" OR "ATAC-seq" OR "ChIP-seq")`;

// ✅ Step 2: Cancer Filtering (Fixed to Allow Missing Cancer Types)
function detectCancerType(text) {
    if (!text) return { name: 'Not specified', abbr: 'NS' };
    text = text.toLowerCase();
    for (const [cancerType, info] of Object.entries(CANCER_TYPES)) {
        if (info.synonyms.some(synonym => text.includes(synonym.toLowerCase()))) {
            return { name: cancerType, abbr: info.abbr };
        }
    }
    return { name: 'Not specified', abbr: 'NS' };
}

// ✅ Step 3: Extract Cell Count (Fixed to Allow "Unknown")
function extractCellCount(summary) {
    if (!summary) return "Unknown";
    const match = summary.match(/(\d{3,7})\s*(cells|single cells|nuclei)/i);
    return match ? parseInt(match[1]) : "Unknown";
}

// Delay function to avoid overloading NCBI API
async function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Main function to fetch GEO datasets
async function fetchGeoDatasets() {
    try {
        const baseUrl = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
        const searchUrl = `${baseUrl}/esearch.fcgi?db=gds&term=${encodeURIComponent(searchTerm)}&retmax=0&usehistory=y${NCBI_API_KEY ? `&api_key=${NCBI_API_KEY}` : ''}`;
        const searchResponse = await fetch(searchUrl);
        const searchData = await searchResponse.text();
        const searchResult = await parseXMLPromise(searchData);

        const count = parseInt(searchResult.eSearchResult.Count[0]);
        const queryKey = searchResult.eSearchResult.QueryKey[0];
        const webEnv = searchResult.eSearchResult.WebEnv[0];

        console.log(`Found ${count} scRNA-seq datasets`);

        const datasets = [];

        for (let start = 0; start < count; start += BATCH_SIZE) {
            const fetchUrl = `${baseUrl}/esummary.fcgi?db=gds&query_key=${queryKey}&WebEnv=${webEnv}&retstart=${start}&retmax=${BATCH_SIZE}${NCBI_API_KEY ? `&api_key=${NCBI_API_KEY}` : ''}`;
            const response = await fetch(fetchUrl);
            const data = await response.text();
            const result = await parseXMLPromise(data);

            if (result.eSummaryResult && result.eSummaryResult.DocSum) {
                for (const doc of result.eSummaryResult.DocSum) {
                    const items = doc.Item.reduce((acc, item) => {
                        acc[item.$.Name] = item._;
                        return acc;
                    }, {});

                    const summary = items.summary || "";
                    const cellCount = extractCellCount(summary);
                    const cancerType = detectCancerType(summary);

                    const dataset = {
                        geoId: items.Accession,
                        geoUrl: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${items.Accession}`,
                        title: items.title,
                        publicationDate: items.PDAT,
                        organism: 'Homo sapiens',
                        sampleSize: parseInt(items.n_samples) || 0,
                        cellCount: cellCount,
                        cancerType: cancerType.name,
                        cancerTypeAbbr: cancerType.abbr,
                        summary: summary,
                        platform: items.GPL ? `GPL${items.GPL}` : '',
                        pubmedId: items.PubMedIds || ''
                    };

                    if (dataset.sampleSize > MIN_CELLS || dataset.cellCount !== "Unknown") {
                        datasets.push(dataset);
                    }
                }
            }

            await delay(DELAY_BETWEEN_REQUESTS);
        }

        await fs.writeFile('geo_scrnaseq_datasets.json', JSON.stringify(datasets, null, 2));
        console.log(`Saved ${datasets.length} datasets!`);
    } catch (error) {
        console.error('Error:', error);
    }
}

fetchGeoDatasets();
