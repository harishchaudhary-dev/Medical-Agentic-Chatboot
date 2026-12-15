from functools import lru_cache
from pinecone import Pinecone,ServerlessSpec
from openai import OpenAI
from app.config import settings



@lru_cache()

def clients():
    if not settings.pinecone_api_key:
        raise ValueError("PINECONE_API_KEY must be set in the environment variables.")
    return None,Pinecone(api_key=settings.pinecone_api_key)


EMBED_MODEL = 'multilingual-e5-large'   # hosted by Pinecone (free tier), no OpenAI credits needed
EMBED_DIM = 1024


def ensure_index():
    _, pc = clients()
    name = settings.pinecone_index
    if pc.has_index(name):
        desc = pc.describe_index(name)
        if desc.dimension != EMBED_DIM:
            index = pc.Index(name)
            if index.describe_index_stats().total_vector_count > 0:
                raise RuntimeError(f"Index '{name}' has dimension {desc.dimension} and contains data; "
                                   f"use a new PINECONE_INDEX name (needs dimension {EMBED_DIM}).")
            pc.delete_index(name)  # empty index with the wrong size: recreate
    if not pc.has_index(name):
        pc.create_index(name=name, dimension=EMBED_DIM, metric='cosine', spec=ServerlessSpec(cloud='aws', region='us-east-1'))
    return pc.Index(name)


def embed(texts, input_type='passage'):
    _, pc = clients()
    res = pc.inference.embed(model=EMBED_MODEL, inputs=list(texts),
                             parameters={'input_type': input_type, 'truncate': 'END'})
    return [r['values'] for r in res]


def search_kb(query, top_k=5):
    index = ensure_index()
    vector = embed([query], input_type='query')[0]
    result = index.query(vector=vector,top_k=top_k,include_metadata=True)
    return [{'page': m.metadata.get('page'),'text':m.metadata.get('text',''),'score':round(m.score,3), 'source':'Gale Encyclopedia(2002)'} for m in result.matches if m.score >= 0.30]
