import os
import certifi
from dotenv import load_dotenv

ssl_cert = os.environ.get('SSL_CERT_FILE')
if ssl_cert and not os.path.exists(ssl_cert):
    os.environ['SSL_CERT_FILE'] = certifi.where()
elif not ssl_cert:
    os.environ['SSL_CERT_FILE'] = certifi.where()



load_dotenv()
from pydantic_settings import BaseSettings,SettingsConfigDict

class Setting(BaseSettings):
    # Secrets: set these in .env (OPENAI_API_KEY, PINECONE_API_KEY, TAVILY_API_KEY)
    openai_api_key: str = ''
    pinecone_api_key: str = ''
    tavily_api_key: str = ''
    # Chat LLM (any OpenAI-compatible provider: Groq, Gemini, Ollama...). Falls back to OpenAI.
    llm_api_key: str = ''
    llm_base_url: str = ''
    llm_model: str = ''
    pinecone_index: str = 'medical-agent-demo'
    openai_chat_model: str = 'gpt-4.1-mini'
    openai_embed_model: str = 'text-embedding-3-small'
    openai_vision_model: str = 'gpt-4.1-mini'
    api_token: str = ''
    allowed_origins: str = 'https://localhost:8000,http://127.0.0.1:8000'
    model_config = SettingsConfigDict(env_file='.env', extra='ignore')

    @property
    def chat_api_key(self): return self.llm_api_key or self.openai_api_key
    @property
    def chat_model(self): return self.llm_model or self.openai_chat_model


settings = Setting()
