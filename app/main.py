from pathlib import Path
import json, os, sqlite3, secrets, time, hmac
from collections import defaultdict, deque
from fastapi import FastAPI, Request, HTTPException, Response
from fastapi.responses import HTMLResponse, JSONResponse

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DB = DATA / "fixtell.db"
HTML = ROOT / "app" / "templates" / "index.html"
DATA.mkdir(exist_ok=True)
app = FastAPI(title="FIXTELL ESTOQUE - TESTE", version="cloud-test-1.0")
SESSIONS = {}
LOGIN_ATTEMPTS = defaultdict(deque)
SESSION_SECONDS = 4 * 60 * 60
COOKIE_NAME = "fixtell_session"

# Ambiente isolado: somente credenciais de demonstração definidas no painel do Render.
TEST_LOGIN = os.getenv("FIXTELL_TEST_LOGIN", "teste").strip().lower()
TEST_PASSWORD = os.getenv("FIXTELL_TEST_PASSWORD", "")

def connect():
    con = sqlite3.connect(DB, timeout=15)
    con.execute("PRAGMA busy_timeout=15000")
    con.execute("CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)")
    con.commit()
    return con

def blank_payload():
    if not TEST_PASSWORD or len(TEST_PASSWORD) < 16:
        raise RuntimeError("Configure FIXTELL_TEST_PASSWORD com pelo menos 16 caracteres nas Environment Variables do Render.")
    state = {
        "areas": {}, "products": [],
        "users": [{"id":"u_cloud_test","name":"Usuário de Teste","login":TEST_LOGIN,"pass":TEST_PASSWORD,"role":"Master","status":"Ativo"}],
        "movements": [], "tasks": [], "history": []
    }
    return json.dumps(state, ensure_ascii=False)

@app.on_event("startup")
def startup():
    con = connect()
    row = con.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
    if row is None:
        con.execute("INSERT INTO app_state(id,payload) VALUES(1,?)", (blank_payload(),))
        con.commit()
    con.close()

def get_payload():
    con=connect(); row=con.execute("SELECT payload FROM app_state WHERE id=1").fetchone(); con.close()
    return row[0] if row else None

def session_user(request: Request):
    token=request.cookies.get(COOKIE_NAME)
    item=SESSIONS.get(token or "")
    if not item or item[1] < time.time():
        SESSIONS.pop(token or "", None)
        raise HTTPException(status_code=401, detail="Sessão expirada. Entre novamente.")
    return item[0]

@app.get("/", response_class=HTMLResponse)
def home():
    return HTML.read_text(encoding="utf-8")

@app.post("/api/login")
async def login(request: Request, response: Response):
    peer=request.client.host if request.client else "unknown"
    now=time.time(); attempts=LOGIN_ATTEMPTS[peer]
    while attempts and now-attempts[0] > 60: attempts.popleft()
    if len(attempts)>=8: raise HTTPException(status_code=429, detail="Muitas tentativas. Aguarde um minuto.")
    body=await request.json(); login_value=str(body.get("login","")).strip().lower(); password=str(body.get("pass",""))
    try:
        state=json.loads(get_payload() or "{}")
        users=state.get("users",[])
    except Exception:
        raise HTTPException(status_code=500, detail="Não foi possível ler a base de teste.")
    user=next((u for u in users if str(u.get("login","")).lower()==login_value),None)
    stored=str(user.get("pass","")) if user else secrets.token_urlsafe(24)
    valid=user is not None and hmac.compare_digest(stored,password)
    if not valid or user.get("status")!="Ativo":
        attempts.append(now); raise HTTPException(status_code=401, detail="Usuário ou senha inválidos.")
    attempts.clear(); token=secrets.token_urlsafe(36); SESSIONS[token]=(str(user.get("id")),now+SESSION_SECONDS)
    response.set_cookie(COOKIE_NAME,token,max_age=SESSION_SECONDS,httponly=True,secure=True,samesite="lax",path="/")
    return {"ok":True,"user":{"id":user.get("id"),"name":user.get("name"),"role":user.get("role")},"payload":get_payload()}

@app.post("/api/logout")
def logout(request: Request, response: Response):
    token=request.cookies.get(COOKIE_NAME)
    if token: SESSIONS.pop(token,None)
    response.delete_cookie(COOKIE_NAME,path="/",samesite="lax",secure=True)
    return {"ok":True}

@app.get("/api/state")
def get_state(request: Request):
    session_user(request); return JSONResponse({"payload":get_payload()})

@app.post("/api/state")
async def save_state(request: Request):
    session_user(request); body=await request.json(); payload=body.get("payload")
    if not isinstance(payload,str) or len(payload)>30_000_000: raise HTTPException(status_code=400,detail="Estado inválido ou muito grande.")
    try:
        parsed=json.loads(payload)
        if not isinstance(parsed,dict) or not isinstance(parsed.get("products"),list) or not isinstance(parsed.get("users"),list): raise ValueError()
    except Exception: raise HTTPException(status_code=400,detail="Dados do sistema inválidos.")
    con=connect(); con.execute("INSERT INTO app_state(id,payload,updated_at) VALUES(1,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=CURRENT_TIMESTAMP",(payload,)); con.commit(); con.close()
    return {"ok":True}

@app.get("/api/health")
def health(): return {"status":"ok","mode":"isolated-cloud-test","database":"temporary SQLite"}
