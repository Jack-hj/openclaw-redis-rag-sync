@echo off
setlocal

set REDIS_HOST=127.0.0.1
set REDIS_PORT=6379
rem set REDIS_PASSWORD=your_password_if_enabled

set TRANSFORMERS_CACHE=%~dp0..\models\embedding
set EMBEDDING_MODEL=Xenova/paraphrase-multilingual-MiniLM-L12-v2
set RAG_CHUNK_CHARS=900
set RAG_CHUNK_OVERLAP=150

node "%~dp0..\redis-sync\openclaw-rag-index.js" %*
