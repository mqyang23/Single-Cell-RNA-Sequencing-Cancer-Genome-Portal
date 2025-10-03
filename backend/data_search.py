from fastapi import APIRouter, Query, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from typing import List, Optional, Dict
from bson import ObjectId
from datetime import datetime, timedelta
import re
import os
from dotenv import load_dotenv
from pathlib import Path

router = APIRouter(prefix="", tags=["data_search"])

env_path = Path(__file__).parent / ".env"
load_dotenv(dotenv_path=env_path)
MONGO_URI = os.getenv("MONGO_URI")
client = AsyncIOMotorClient(MONGO_URI)
db = client["scRNA-DB"]
collection = db["Cancer_datasets"]

def format_dataset(dataset: dict) -> dict:
    if not dataset:
        return {}
    dataset["_id"] = str(dataset["_id"])
    return {
        "_id": dataset["_id"],
        "geoId": dataset.get("geoId", "Unknown"),
        "geoUrl": dataset.get("geoUrl", "No URL available"),
        "title": dataset.get("title", "Untitled"),
        "cancerType": dataset.get("cancerType", "Unknown"),
        "cancerTypeAbbr": dataset.get("cancerTypeAbbr", "Unknown"),
        "primarySite": dataset.get("primarySite", "Unknown"),
        "sampleSize": dataset.get("sampleSize", "N/A"),
        "summary": dataset.get("summary", "No summary available"),
        "publicationDate": dataset.get("publicationDate", "Unknown"),
        "platform": dataset.get("platform", "N/A"),
        "score": dataset.get("score", None)
    }

def build_filter_query(query, cancer_type, primary_site, min_samples, max_samples, time_range):
    filter_query = {}

    if query and len(query) == 24 and all(c in '0123456789abcdefABCDEF' for c in query):
        try:
            filter_query["_id"] = ObjectId(query)
        except:
            filter_query["$or"] = build_text_query(query)
    elif query:
        filter_query["$or"] = build_text_query(query)

    if cancer_type:
        cancer_type_list = cancer_type.split(",")
        filter_query["cancerType"] = {"$in": cancer_type_list}

    if primary_site:
        cleaned_site = re.sub(r"\b(cancer|tumor|carcinoma|neoplasm|malignancy|adenocarcinoma)s?\b", "", primary_site, flags=re.IGNORECASE)
        cleaned_site = cleaned_site.strip()
        filter_query["primarySite"] = {"$regex": cleaned_site, "$options": "i"}

    if min_samples is not None or max_samples is not None:
        sample_filter = {}
        if min_samples is not None:
            sample_filter["$gte"] = min_samples
        if max_samples is not None:
            sample_filter["$lte"] = max_samples
        filter_query["sampleSize"] = sample_filter

    if time_range:
        now = datetime.now()
        if time_range == "week":
            date_filter = now - timedelta(days=7)
        elif time_range == "month":
            date_filter = now - timedelta(days=30)
        elif time_range == "year":
            date_filter = now - timedelta(days=365)
        elif time_range == "3years":
            date_filter = now - timedelta(days=365 * 3)
        elif time_range == "5years":
            date_filter = now - timedelta(days=365 * 5)
        else:
            date_filter = None

        if date_filter:
            filter_query["publicationDate"] = {"$gte": date_filter.strftime("%Y/%m/%d")}

    return filter_query

def build_text_query(query):
    return [
        {"title": {"$regex": query, "$options": "i"}},
        {"summary": {"$regex": query, "$options": "i"}},
        {"cancerType": {"$regex": query, "$options": "i"}},
        {"primarySite": {"$regex": query, "$options": "i"}},
        {"geoId": {"$regex": query, "$options": "i"}}
    ]

@router.get("/ping")
def ping():
    return {"status": "ok"}

@router.get("/datasets", response_model=List[dict])
async def get_datasets(
    query: Optional[str] = Query(None),
    cancer_type: Optional[str] = Query(None),
    primary_site: Optional[str] = Query(None),
    min_samples: Optional[int] = Query(None),
    max_samples: Optional[int] = Query(None),
    time_range: Optional[str] = Query(None),
    sort_by: Optional[str] = Query("score"),
    sort_order: Optional[str] = Query("desc"),
    skip: Optional[int] = Query(0),
    limit: Optional[int] = Query(None)
):
    try:
        filter_query = build_filter_query(query, cancer_type, primary_site, min_samples, max_samples, time_range)
        sort_direction = -1 if sort_order == "desc" else 1
        sort_config = [(sort_by, sort_direction)]

        cursor = collection.find(filter_query).sort(sort_config)
        if skip:
            cursor = cursor.skip(skip)
        if limit is not None:
            cursor = cursor.limit(limit)

        datasets = await cursor.to_list(length=None)
        return [format_dataset(dataset) for dataset in datasets]

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/datasets/count")
async def get_dataset_count(
    query: Optional[str] = Query(None),
    cancer_type: Optional[str] = Query(None),
    primary_site: Optional[str] = Query(None),
    min_samples: Optional[int] = Query(None),
    max_samples: Optional[int] = Query(None),
    time_range: Optional[str] = Query(None)
):
    try:
        filter_query = build_filter_query(query, cancer_type, primary_site, min_samples, max_samples, time_range)
        count = await collection.count_documents(filter_query)
        return {"count": count}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/dataset/{dataset_id}")
async def get_dataset(dataset_id: str):
    try:
        try:
            object_id = ObjectId(dataset_id)
            dataset = await collection.find_one({"_id": object_id})
        except:
            dataset = await collection.find_one({"geoId": dataset_id})

        if not dataset:
            raise HTTPException(status_code=404, detail="Dataset not found")
        return format_dataset(dataset)
    except Exception as e:
        if isinstance(e, HTTPException):
            raise e
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/datasets/statistics")
async def get_filtered_statistics(
    query: Optional[str] = Query(None),
    cancer_type: Optional[str] = Query(None),
    primary_site: Optional[str] = Query(None)
):
    try:
        filter_query = build_filter_query(query, cancer_type, primary_site, None, None, None)

        count = await collection.count_documents(filter_query)

        pipeline_samples = [
            {"$match": filter_query},
            {"$group": {"_id": None, "totalSamples": {"$sum": "$sampleSize"}}}
        ]
        result = await collection.aggregate(pipeline_samples).to_list(length=1)
        total_samples = result[0]["totalSamples"] if result else 0

        pipeline_ct = [
            {"$match": filter_query},
            {"$group": {"_id": "$cancerType", "count": {"$sum": 1}}},
            {"$sort": {"count": -1}},
            {"$limit": 3}
        ]
        top_cancer_types = await collection.aggregate(pipeline_ct).to_list(length=3)

        return {
            "count": count,
            "totalSamples": total_samples,
            "topCancerTypes": [{"cancerType": ct["_id"], "count": ct["count"]} for ct in top_cancer_types]
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/statistics")
async def get_statistics():
    try:
        total_datasets = await collection.count_documents({})

        pipeline_samples = [
            {"$group": {"_id": None, "totalSamples": {"$sum": "$sampleSize"}}}
        ]
        result = await collection.aggregate(pipeline_samples).to_list(length=1)
        total_samples = result[0]["totalSamples"] if result else 0

        thirty_days_ago = (datetime.now() - timedelta(days=30)).strftime("%Y/%m/%d")
        recent_datasets = await collection.count_documents({
            "publicationDate": {"$gte": thirty_days_ago}
        })

        pipeline_ps = [
            {"$match": {"primarySite": {"$exists": True, "$ne": None}}},
            {"$group": {"_id": "$primarySite", "count": {"$sum": 1}}},
            {"$sort": {"count": -1}}
        ]
        primary_site_data = await collection.aggregate(pipeline_ps).to_list(length=None)

        primary_site_distribution = {
            item["_id"]: item["count"]
            for item in primary_site_data if item["_id"]
        }

        return {
            "totalDatasets": total_datasets,
            "totalSamples": total_samples,
            "recentDatasets": recent_datasets,
            "primarySiteDistribution": primary_site_distribution
        }

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/search/suggestions")
async def get_search_suggestions(query: str = Query(...)):
    try:
        suggestions = []
        
        if query:
            regex_pattern = f".*{re.escape(query)}.*"
            
            cancer_types_cursor = collection.find(
                {"cancerType": {"$regex": regex_pattern, "$options": "i"}},
                {"cancerType": 1}
            ).limit(5)
            
            async for doc in cancer_types_cursor:
                cancer_type = doc.get("cancerType")
                if cancer_type and cancer_type not in [s["text"] for s in suggestions]:
                    suggestions.append({"text": cancer_type, "type": "cancerType"})
            
            primary_sites_cursor = collection.find(
                {"primarySite": {"$regex": regex_pattern, "$options": "i"}},
                {"primarySite": 1}
            ).limit(5)
            
            async for doc in primary_sites_cursor:
                primary_site = doc.get("primarySite")
                if primary_site and primary_site not in [s["text"] for s in suggestions]:
                    suggestions.append({"text": primary_site, "type": "primarySite"})
        
        return {"suggestions": suggestions[:10]}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))