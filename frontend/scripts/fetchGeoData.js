import fetch from 'node-fetch';
import { parseString } from 'xml2js';
import { promisify } from 'util';
import fs from 'fs/promises';

const parseXMLPromise = promisify(parseString);
const NCBI_API_KEY = process.env.NCBI_API_KEY || '';
const BATCH_SIZE = 200;             // Number of records per eSummary batch
const CONCURRENT_REQUESTS = 5;      // Max concurrent detail-fetch requests
const DELAY_BETWEEN_REQUESTS = 1000; // ms delay between each batch

async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * processBatch() fetches the full text for each GSE in 'docs',
 * extracting multi-line overallDesign, multiple platform IDs, etc.
 */
async function processBatch(docs, startIndex) {
  const results = [];
  const batchPromises = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];

    // Wrap each item in an async function for concurrency control
    const promise = (async () => {
      try {
        // 1) Basic fields from eSummary
        const items = doc.Item.reduce((acc, item) => {
          acc[item.$.Name] = item._;
          return acc;
        }, {});
        const geoId = items.Accession;

        // eSummary might provide a PubMedIds string (e.g. "12345;67890")
        let pubmedId = null;
        if (items.PubMedIds) {
          const ids = items.PubMedIds.split(';').map(x => x.trim()).filter(Boolean);
          pubmedId = ids.length > 0 ? ids[0] : null;
        }

        // 2) Prepare to fetch the GEO full text record
        let organism = null;
        let experimentType = null;
        let libraryStrategy = null;
        let overallDesign = null;
        
        // Additional fields: multiple platform IDs, explicit pubmed lines
        let seriesPubmedId = null;
        const platformIds = [];
        
        let platformTitle = null;
        let platformTechnology = null;

        try {
          // e.g., https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSEXXXXX&form=text&view=full
          const geoDetailsUrl = `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${geoId}&form=text&view=full${
            NCBI_API_KEY ? `&api_key=${NCBI_API_KEY}` : ''
          }`;
          const geoDetailsResponse = await fetch(geoDetailsUrl);
          const geoDetailsText = await geoDetailsResponse.text();
          const lines = geoDetailsText.split('\n');

          // Parse line by line
          for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
            const trimmedLine = lines[lineIndex].trim();

            if (trimmedLine.startsWith('!Sample_organism_ch') || trimmedLine.startsWith('!Series_sample_organism')) {
              const orgValue = trimmedLine.split('=')[1].trim();

              // Ensure 'organism' is an array
              if (!organism) {
                organism = [orgValue]; // Start an array
              } else if (!organism.includes(orgValue)) {
                organism.push(orgValue); // Add unique organism values
              }
            }

            // 2.2) Experiment type / library strategy
            if (trimmedLine.startsWith('!Series_type =')) {
              experimentType = trimmedLine.split('=')[1].trim();
              continue;
            }
            if (trimmedLine.startsWith('!Sample_library_strategy =')) {
              libraryStrategy = trimmedLine.split('=')[1].trim();
              continue;
            }

            // 2.3) Multi-line overallDesign, merging repeated lines
            if (trimmedLine.startsWith('!Series_overall_design =')) {
              let designLine = trimmedLine.replace('!Series_overall_design =', '').trim();
              // If we already have some overallDesign, append a newline
              if (!overallDesign) {
                overallDesign = designLine;
              } else {
                overallDesign += '\n' + designLine;
              }

              // Continue reading subsequent lines until next !Series_ / !Sample_ / !Platform_
              let j = lineIndex + 1;
              while (
                j < lines.length &&
                !lines[j].startsWith('!Series_') &&
                !lines[j].startsWith('!Sample_') &&
                !lines[j].startsWith('!Platform_')
              ) {
                overallDesign += ' ' + lines[j].trim();
                j++;
              }
              lineIndex = j - 1; // skip ahead
              continue;
            }

            // 2.4) Series_pubmed_id
            if (trimmedLine.startsWith('!Series_pubmed_id =')) {
              // e.g., "!Series_pubmed_id = 32385277"
              seriesPubmedId = trimmedLine.replace('!Series_pubmed_id =', '').trim();
              continue;
            }

            // 2.5) Multiple platform IDs
            if (trimmedLine.startsWith('!Series_platform_id =')) {
              // e.g., "!Series_platform_id = GPL20795"
              const pfVal = trimmedLine.replace('!Series_platform_id =', '').trim();
              platformIds.push(pfVal);
              continue;
            }

            // 2.6) Other platform fields
            if (trimmedLine.startsWith('!Platform_title =')) {
              platformTitle = trimmedLine.split('=')[1].trim();
              continue;
            }
            if (trimmedLine.startsWith('!Platform_technology =')) {
              platformTechnology = trimmedLine.split('=')[1].trim();
              continue;
            }

            // 2.7) If no pubmedId yet, look for "PMID: 123456"
            if (!pubmedId) {
              const pmidMatch = trimmedLine.match(/PMID:\s*(\d+)/);
              if (pmidMatch) {
                pubmedId = pmidMatch[1];
              }
            }
          }
        } catch (err) {
          console.error(`Error fetching detailed GEO info for ${geoId}:`, err);
        }

        // If we never got pubmedId from eSummary or from "PMID:", use the explicit !Series_pubmed_id
        if (!pubmedId && seriesPubmedId) {
          pubmedId = seriesPubmedId;
        }

        // Final experiment type fallback
        const finalExperimentType = experimentType || libraryStrategy || null;

        // 3) Sample size from eSummary
        let sampleSize = null;
        if (items.n_samples) {
          const parsedSize = parseInt(items.n_samples, 10);
          sampleSize = !isNaN(parsedSize) ? parsedSize : null;
        }

        // 4) Build final object
        results[i] = {
          geoId: geoId || null,
          geoUrl: geoId ? `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${geoId}` : null,
          title: items.title || null,
          submissionDate: items.PDAT || null,
          lastUpdateDate: items.LUPD || null,
          organism: organism || null,
          experimentType: finalExperimentType,
          summary: items.summary || null,
          overallDesign: overallDesign || null,
          platform: {
            // multiple platform IDs
            ids: platformIds.length > 0 ? platformIds : null,
            title: platformTitle || items.GPL_title || null,
            technology: platformTechnology || null
          },
          sampleSize,
          pubmedId
        };

        console.log(`Processed dataset ${startIndex + i + 1}: ${geoId}`);
      } catch (error) {
        console.error(`Error processing dataset at index ${startIndex + i}:`, error);
        results[i] = null;
      }
    })();

    batchPromises.push(promise);

    // Concurrency control
    if (batchPromises.length >= CONCURRENT_REQUESTS) {
      await Promise.all(batchPromises);
      batchPromises.length = 0;
      await delay(DELAY_BETWEEN_REQUESTS);
    }
  }

  if (batchPromises.length > 0) {
    await Promise.all(batchPromises);
  }

  // Filter out any null results
  return results.filter(Boolean);
}

/**
 * Main function to fetch scRNA-seq/cancer/human datasets from GEO using eSearch + eSummary,
 * parse full text for multi-line overallDesign, pubmed IDs, multiple platform IDs, etc.
 */
async function fetchGeoDatasets() {
  try {
    /**
    const searchTerm = `("scRNA-seq" OR "single-cell RNA-seq" OR "single nucleus RNA-seq" OR "10X Genomics" OR "Smart-seq" OR "Drop-seq")
      AND "Homo sapiens"[Organism]
      AND ("cancer"[All Fields] OR "tumor"[All Fields] OR "carcinoma"[All Fields] OR "neoplasm"[All Fields])
      AND "Expression profiling by high throughput sequencing"[DataSet Type]`;
    */
    const searchTerm = `("single cell" OR "scRNA" OR "snRNA" OR "single-cell" OR "single nucleus" OR "10X" OR "10X Genomics" OR "Smart-seq" OR "Drop-seq")
AND "Homo sapiens"[Organism]
AND (cancer OR tumor OR carcinoma OR neoplasm OR malignancy OR oncogene OR oncology OR "cell line" OR "xenograft" OR "biopsy")
AND gse[Entry Type]`;

    const baseUrl = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
    
    // Step 1: eSearch
    const searchUrl = `${baseUrl}/esearch.fcgi?db=gds&term=${encodeURIComponent(searchTerm)}&retmax=0&usehistory=y${
      NCBI_API_KEY ? `&api_key=${NCBI_API_KEY}` : ''
    }`;
    const searchResponse = await fetch(searchUrl);
    const searchData = await searchResponse.text();
    const searchResult = await parseXMLPromise(searchData);

    const count = parseInt(searchResult.eSearchResult.Count[0], 10);
    const queryKey = searchResult.eSearchResult.QueryKey[0];
    const webEnv = searchResult.eSearchResult.WebEnv[0];

    console.log(`Found ${count} datasets matching criteria`);

    const datasets = [];

    // Step 2: eSummary in batches
    for (let start = 0; start < count; start += BATCH_SIZE) {
      console.log(`\nFetching eSummary for datasets ${start + 1} to ${Math.min(start + BATCH_SIZE, count)}`);

      const fetchUrl = `${baseUrl}/esummary.fcgi?db=gds&query_key=${queryKey}&WebEnv=${webEnv}&retstart=${start}&retmax=${BATCH_SIZE}${
        NCBI_API_KEY ? `&api_key=${NCBI_API_KEY}` : ''
      }`;
      const response = await fetch(fetchUrl);
      const data = await response.text();
      const result = await parseXMLPromise(data);

      if (result.eSummaryResult && result.eSummaryResult.DocSum) {
        const docSumBatch = result.eSummaryResult.DocSum;
        const batchResults = await processBatch(docSumBatch, start);
        datasets.push(...batchResults);
      }

      // Wait between batches
      await delay(DELAY_BETWEEN_REQUESTS);
    }

    // Step 3: Save final results
    const outputPath = 'data/geo_scrna_datasets.json';
    await fs.mkdir('data', { recursive: true });
    await fs.writeFile(outputPath, JSON.stringify(datasets, null, 2));

    // Step 4: Some stats
    const stats = {
      totalDatasets: datasets.length,
      totalSamples: datasets.reduce((sum, ds) => sum + (ds.sampleSize || 0), 0),
      datasetsWithOrganism: datasets.filter(d => d.organism !== null).length,
      datasetsWithExperimentType: datasets.filter(d => d.experimentType !== null).length,
      datasetsWithOverallDesign: datasets.filter(d => d.overallDesign !== null).length,
      datasetsWithPubmedId: datasets.filter(d => d.pubmedId !== null).length,
      datasetsWithMultiplePlatforms: datasets.filter(d => d.platform.ids && d.platform.ids.length > 1).length
    };
    
    console.log('\nDataset Statistics:');
    console.log(`Total Datasets: ${stats.totalDatasets}`);
    console.log(`Total Samples: ${stats.totalSamples.toLocaleString()}`);
    console.log(`Datasets with Organism info: ${stats.datasetsWithOrganism}`);
    console.log(`Datasets with Experiment Type: ${stats.datasetsWithExperimentType}`);
    console.log(`Datasets with Overall Design: ${stats.datasetsWithOverallDesign}`);
    console.log(`Datasets with PubMed ID: ${stats.datasetsWithPubmedId}`);
    console.log(`Datasets with >1 platform: ${stats.datasetsWithMultiplePlatforms}`);
    
    console.log(`\nSuccessfully saved ${datasets.length} datasets to ${outputPath}`);
    
    return datasets;
  } catch (error) {
    console.error('Error fetching GEO datasets:', error);
    throw error;
  }
}

// Execute
fetchGeoDatasets();