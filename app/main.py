from pathlib import Path
import os
import json
import sqlite3
import ipaddress
import secrets
import time
import hmac
import hashlib
from datetime import datetime
from collections import defaultdict, deque

from fastapi import FastAPI, Request, HTTPException, Response
from fastapi.responses import HTMLResponse, JSONResponse
from app.integrations.ixc_sync import initialize_ixc_schema

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DB = DATA / "fixtell.db"
HTML = ROOT / "app" / "templates" / "index.html"
DATA.mkdir(exist_ok=True)

app = FastAPI(title="FIXTELL ESTOQUE", version="0.2.0")

# Sessões mantidas no servidor; reiniciar o FIXTELL encerra as sessões abertas.
SESSIONS = {}
LOGIN_ATTEMPTS = defaultdict(deque)
SESSION_SECONDS = 8 * 60 * 60
COOKIE_NAME = "fixtell_session"
BACKUP_DIR = DATA / "backups"

def create_database_backup(reason: str) -> str:
    """Cria cópia consistente do SQLite antes de operações críticas."""
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    safe_reason = "".join(c for c in str(reason).lower() if c.isalnum() or c in "-_" )[:32] or "critical"
    target = BACKUP_DIR / f"fixtell_{stamp}_{safe_reason}.db"
    source = sqlite3.connect(DB, timeout=30)
    dest = sqlite3.connect(target, timeout=30)
    try:
        source.backup(dest)
        check = dest.execute("PRAGMA integrity_check").fetchone()
        if not check or check[0] != "ok":
            raise RuntimeError("Backup criado, mas a verificação de integridade falhou.")
    except Exception:
        dest.close(); source.close()
        try: target.unlink(missing_ok=True)
        except Exception: pass
        raise
    finally:
        try: dest.close()
        except Exception: pass
        try: source.close()
        except Exception: pass
    # Mantém os 30 backups mais recentes; nunca toca no banco ativo.
    backups = sorted(BACKUP_DIR.glob("fixtell_*.db"), key=lambda x: x.stat().st_mtime, reverse=True)
    for old in backups[30:]:
        try: old.unlink()
        except OSError: pass
    return str(target.name)

def connect():
    """Abre uma conexão SQLite; a configuração persistente é feita na inicialização."""
    return sqlite3.connect(DB, timeout=15)


def initialize_database():
    """Prepara o banco uma única vez por inicialização, sem alterar dados existentes."""
    con = sqlite3.connect(DB, timeout=15)
    try:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("""CREATE TABLE IF NOT EXISTS app_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            payload TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )""")
        con.commit()
    finally:
        con.close()

def _role_default_permissions(role):
    if role == "Administrativo":
        return {"dashboard": True, "products": True, "inventory": True, "movements": True,
                "requests": {"access": True, "create": True, "cancel": True},
                "reports": True, "users": False, "importIXC": {"import": True}}
    if role == "Colaborador":
        return {"dashboard": True, "products": True, "inventory": True, "movements": False,
                "requests": {"access": True, "create": False, "cancel": False},
                "reports": False, "users": False, "importIXC": {"import": False}}
    if role == "Gerencial":
        return {"dashboard": True, "products": False, "inventory": False, "movements": False,
                "requests": False, "reports": True, "users": False, "importIXC": {"import": False}}
    return {}

def migrate_user_permissions():
    """Aplica permissões-base somente a usuários antigos sem configuração; preserva escolhas existentes."""
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        row = con.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        if not row:
            con.commit(); return
        state = json.loads(row[0]); changed = False
        for user in state.get("users", []):
            role = user.get("role")
            if role == "Master":
                if user.get("permissions") != {}:
                    user["permissions"] = {}; changed = True
            elif not user.get("permissions"):
                user["permissions"] = _role_default_permissions(role); changed = True
        if changed:
            con.execute("UPDATE app_state SET payload=?, updated_at=CURRENT_TIMESTAMP WHERE id=1", (json.dumps(state, ensure_ascii=False),))
        con.commit()
    except Exception:
        con.rollback(); raise
    finally:
        con.close()

def migrate_legacy_pending_outputs():
    """Aplica uma única vez saídas antigas que ainda estavam aguardando conciliação manual."""
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        row = con.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        if not row:
            con.commit()
            return
        state = json.loads(row[0])
        products = {str(p.get("id")): p for p in state.get("products", [])}
        changed = False
        for movement in state.get("movements", []):
            if movement.get("type") != "Saída" or movement.get("ixcSync") != "Pendente":
                continue
            product = products.get(str(movement.get("productId")))
            if product is not None:
                qty = max(0, int(float(movement.get("qty", 0) or 0)))
                current = max(0, int(float(product.get("ixcBalance", 0) or 0)))
                product["ixcBalance"] = max(0, current - qty)
            movement["ixcSync"] = "Aplicada automaticamente no saldo IXC"
            movement["ixcReconciledAt"] = time.strftime("%d/%m/%Y %H:%M")
            changed = True
        if changed:
            con.execute("UPDATE app_state SET payload=?, updated_at=CURRENT_TIMESTAMP WHERE id=1",
                        (json.dumps(state, ensure_ascii=False),))
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()

@app.on_event("startup")
def startup():
    initialize_database()
    # Infraestrutura de integração IXC: tabelas auxiliares, sem ativar sincronização.
    con = connect()
    try:
        initialize_ixc_schema(con)
    finally:
        con.close()
    migrate_legacy_pending_outputs()
    migrate_user_permissions()

def require_lan(request: Request):
    # Não confia em X-Forwarded-For: o endereço usado é o peer TCP real.
    host = request.client.host if request.client else ""
    try:
        addr = ipaddress.ip_address(host.split("%")[0])
    except ValueError:
        raise HTTPException(status_code=403, detail="Acesso permitido somente pela rede local.")
    if not (addr.is_private or addr.is_loopback or addr.is_link_local):
        raise HTTPException(status_code=403, detail="Acesso permitido somente pela rede local.")

def session_user(request: Request):
    require_lan(request)
    token = request.cookies.get(COOKIE_NAME)
    item = SESSIONS.get(token or "")
    if not item:
        raise HTTPException(status_code=401, detail="Sessão expirada. Entre novamente.")
    user_id, expires = item
    if expires < time.time():
        SESSIONS.pop(token, None)
        raise HTTPException(status_code=401, detail="Sessão expirada. Entre novamente.")
    return user_id

def get_payload():
    con = connect()
    row = con.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
    con.close()
    return row[0] if row else None

def state_for_user(user_id: str):
    """Entrega somente os dados necessários ao perfil autenticado."""
    raw = get_payload()
    if not raw:
        return None
    try:
        state = json.loads(raw)
    except Exception:
        raise HTTPException(status_code=500, detail="Não foi possível ler os dados do FIXTELL.")
    user = next((u for u in state.get("users", []) if str(u.get("id")) == str(user_id)), None)
    if not user:
        raise HTTPException(status_code=401, detail="Usuário não encontrado.")
    if user.get("role") == "Gerencial":
        # Perfil somente leitura: recebe apenas dados agregáveis para o Dashboard.
        safe = json.loads(json.dumps(state, ensure_ascii=False))
        safe["users"] = [{"id": u.get("id"), "name": u.get("name"), "role": u.get("role"), "status": u.get("status")} for u in state.get("users", [])]
        safe["requests"] = [{"id": r.get("id"), "status": r.get("status")} for r in state.get("requests", [])]
        safe["tasks"] = [{"id": t.get("id"), "status": t.get("status")} for t in state.get("tasks", [])]
        safe["movements"] = [{"id": m.get("id"), "date": m.get("date"), "type": m.get("type"), "qty": m.get("qty"), "productId": m.get("productId")} for m in state.get("movements", [])]
        for product in safe.get("products", []):
            product.pop("ixcBalance", None)
            product.pop("cost", None)
            product.pop("price", None)
        return json.dumps(safe, ensure_ascii=False)
    if user.get("role") == "Colaborador":
        # O colaborador recebe apenas o próprio cadastro e nunca recebe saldo IXC.
        safe = json.loads(json.dumps(state, ensure_ascii=False))
        safe["users"] = [{
            "id": user.get("id"), "name": user.get("name"),
            "login": user.get("login"), "role": user.get("role"),
            "status": user.get("status"), "permissions": user.get("permissions", {})
        }]
        for product in safe.get("products", []):
            product.pop("ixcBalance", None)
        safe["requests"] = [r for r in safe.get("requests", []) if str(r.get("assignedUserId")) == str(user_id)]
        return json.dumps(safe, ensure_ascii=False)
    return _public_state(state)


def merge_collaborator_state(submitted: dict, original: dict):
    """Aceita alterações operacionais, mas preserva cadastro oficial e saldos IXC."""
    merged = json.loads(json.dumps(submitted, ensure_ascii=False))
    original_products = {str(p.get("id")): p for p in original.get("products", [])}
    safe_products = []
    for incoming in merged.get("products", []):
        old = original_products.get(str(incoming.get("id")))
        if not old:
            continue
        product = json.loads(json.dumps(old, ensure_ascii=False))
        # Colaborador pode atualizar somente as posições/quantidades físicas.
        if isinstance(incoming.get("loc"), list):
            if incoming.get("loc") != old.get("loc", []):
                product["physicalCounted"] = True
            product["loc"] = incoming["loc"]
        if incoming.get("physicalCounted") is True:
            product["physicalCounted"] = True
        safe_products.append(product)
    merged["products"] = safe_products
    # Usuários, credenciais e seus perfis nunca são alteráveis por colaborador.
    merged["users"] = original.get("users", [])
    return merged

@app.get("/", response_class=HTMLResponse)
def home(request: Request):
    require_lan(request)
    return HTML.read_text(encoding="utf-8")

def _password_hash(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 240000)
    return "pbkdf2$" + salt.hex() + "$" + digest.hex()

def _password_matches(user: dict, password: str) -> bool:
    encoded = user.get("passHash")
    if encoded:
        try:
            scheme, salt_hex, digest_hex = str(encoded).split("$", 2)
            if scheme != "pbkdf2": return False
            digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 240000)
            return hmac.compare_digest(digest.hex(), digest_hex)
        except Exception: return False
    return hmac.compare_digest(str(user.get("pass", "")), password)

def _public_state(state: dict) -> str:
    safe = json.loads(json.dumps(state, ensure_ascii=False))
    for u in safe.get("users", []):
        u.pop("passHash", None); u.pop("pass", None)
    return json.dumps(safe, ensure_ascii=False)

def _permission(user: dict, module: str, action: str = "access") -> bool:
    if user.get("role") == "Master": return True
    perms = user.get("permissions") or {}
    value = perms.get(module, False)
    if isinstance(value, dict): return bool(value.get(action, value.get("access", False)))
    return bool(value)

@app.post("/api/login")
async def login(request: Request, response: Response):
    require_lan(request)
    peer = request.client.host if request.client else "unknown"
    now = time.time()
    attempts = LOGIN_ATTEMPTS[peer]
    while attempts and now - attempts[0] > 60:
        attempts.popleft()
    if len(attempts) >= 10:
        raise HTTPException(status_code=429, detail="Muitas tentativas. Aguarde um minuto.")
    body = await request.json()
    login_value = str(body.get("login", "")).strip().lower()
    password = str(body.get("pass", ""))
    payload = get_payload()
    if not payload:
        raise HTTPException(status_code=503, detail="Banco do FIXTELL ainda não foi inicializado.")
    try:
        state = json.loads(payload)
        users = state.get("users", [])
    except Exception:
        raise HTTPException(status_code=500, detail="Não foi possível ler o cadastro de usuários.")
    user = next((u for u in users if str(u.get("login", "")).lower() == login_value), None)
    valid = user is not None and _password_matches(user, password)
    if not valid or user.get("status") != "Ativo":
        attempts.append(now)
        raise HTTPException(status_code=401, detail="Usuário ou senha inválidos, ou usuário inativo.")
    attempts.clear()
    token = secrets.token_urlsafe(36)
    SESSIONS[token] = (str(user.get("id")), now + SESSION_SECONDS)
    response.set_cookie(
        COOKIE_NAME, token, max_age=SESSION_SECONDS, httponly=True,
        secure=os.getenv("FIXTELL_COOKIE_SECURE", "0") == "1", samesite="strict", path="/"
    )
    # O estado é entregue somente após autenticação bem-sucedida.
    return {"ok": True, "user": {"id": user.get("id"), "name": user.get("name"), "role": user.get("role")}, "mustChangePassword": bool(user.get("mustChangePassword", False)), "payload": None if user.get("mustChangePassword") else state_for_user(str(user.get("id")))}

@app.get("/api/session")
def restore_session(request: Request):
    """Restaura a sessão autenticada ao recarregar a página, usando o cookie HttpOnly."""
    user_id = session_user(request)
    raw = get_payload()
    if not raw:
        raise HTTPException(status_code=503, detail="Banco do FIXTELL ainda não foi inicializado.")
    state = json.loads(raw)
    user = next((u for u in state.get("users", []) if str(u.get("id")) == str(user_id)), None)
    if not user or user.get("status") != "Ativo":
        raise HTTPException(status_code=401, detail="Usuário não encontrado ou inativo.")
    if user.get("mustChangePassword"):
        return {"ok": True, "mustChangePassword": True, "user": {"id": user.get("id"), "name": user.get("name"), "role": user.get("role")}, "payload": None}
    return {
        "ok": True,
        "user": {"id": user.get("id"), "name": user.get("name"), "role": user.get("role")},
        "payload": state_for_user(str(user_id))
    }

@app.post("/api/logout")
def logout(request: Request, response: Response):
    require_lan(request)
    token = request.cookies.get(COOKIE_NAME)
    if token:
        SESSIONS.pop(token, None)
    response.delete_cookie(COOKIE_NAME, path="/", samesite="strict")
    return {"ok": True}

@app.get("/api/state")
def get_state(request: Request):
    user_id = session_user(request)
    return JSONResponse({"payload": state_for_user(user_id)})

@app.post("/api/state")
async def save_state(request: Request):
    user_id = session_user(request)
    body = await request.json()
    current_raw = get_payload()
    current_state = json.loads(current_raw) if current_raw else {}
    current_actor = _actor(current_state, user_id)
    if current_actor.get("role") == "Gerencial":
        raise HTTPException(status_code=403, detail="Perfil Gerencial possui acesso somente de leitura.")
    payload = body.get("payload")
    if not isinstance(payload, str) or len(payload) > 30_000_000:
        raise HTTPException(status_code=400, detail="Estado inválido ou muito grande.")
    try:
        parsed = json.loads(payload)
        if not isinstance(parsed, dict) or not isinstance(parsed.get("products"), list) or not isinstance(parsed.get("users"), list):
            raise ValueError("Estrutura inválida")
        original_raw = get_payload()
        original = json.loads(original_raw) if original_raw else {}
        # Requisições e movimentações críticas são mantidas pelo servidor.
        if "requests" not in parsed:
            parsed["requests"] = original.get("requests", [])
        if "requests" in original and parsed.get("requests") != original.get("requests"):
            parsed["requests"] = original.get("requests", [])
        current_user = next((u for u in original.get("users", []) if str(u.get("id")) == str(user_id)), None)
        if not current_user:
            raise HTTPException(status_code=401, detail="Usuário não encontrado.")
        if current_user.get("role") == "Colaborador":
            parsed = merge_collaborator_state(parsed, original)
        elif current_user.get("role") != "Master":
            parsed["users"] = original.get("users", [])
            module_keys = {"products": "products", "areas": "inventory", "movements": "movements", "tasks": "requests", "history": "reports"}
            for key, module in module_keys.items():
                if not _permission(current_user, module, "edit") and not _permission(current_user, module, "access"):
                    parsed[key] = original.get(key, parsed.get(key, []))
            parsed["requests"] = original.get("requests", [])
        else:
            old_users = {str(u.get("id")): u for u in original.get("users", [])}
            for u in parsed.get("users", []):
                old = old_users.get(str(u.get("id")))
                # Uma senha enviada pelo formulário Master representa redefinição
                # explícita e deve SEMPRE substituir o hash anterior. Na V1, o hash
                # antigo era restaurado antes da verificação de "pass", fazendo a
                # senha provisória recém-editada ser ignorada.
                # Só redefinir senha quando o formulário Master enviar o marcador
                # explícito passwordReset. O campo pass nunca deve ser interpretado
                # como redefinição em salvamentos gerais do aplicativo.
                reset_requested = bool(u.pop("passwordReset", False))
                submitted_password = u.get("pass")
                if reset_requested:
                    submitted_password = str(submitted_password or "")
                    if not submitted_password.isdigit() or len(submitted_password) < 4:
                        raise HTTPException(status_code=400, detail="A senha provisória deve conter somente números e no mínimo 4 dígitos.")
                    u["passHash"] = _password_hash(submitted_password)
                    u.pop("pass", None)
                    u["mustChangePassword"] = True
                elif old:
                    # Salvamento comum: preservar credencial e estado de primeiro acesso.
                    if old.get("passHash"):
                        u["passHash"] = old["passHash"]
                        u.pop("pass", None)
                    elif old.get("pass") is not None:
                        u["pass"] = old["pass"]
                    u["mustChangePassword"] = old.get("mustChangePassword", False)
                else:
                    raise HTTPException(status_code=400, detail="Novo usuário sem senha provisória. Cadastre novamente.")
        payload = json.dumps(parsed, ensure_ascii=False)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail="Dados do sistema inválidos.")
    con = connect()
    try:
        # Serializa gravações de dispositivos diferentes para evitar escrita simultânea
        # no arquivo SQLite. O servidor continua sendo a única fonte oficial.
        con.execute("BEGIN IMMEDIATE")
        row = con.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
        if not row:
            raise HTTPException(status_code=503, detail="Banco do FIXTELL não inicializado.")
        latest = json.loads(row[0])
        latest_actor = _actor(latest, user_id)
        # Reaplica as regras de perfil sobre o estado mais recente dentro da transação.
        if latest_actor.get("role") == "Colaborador":
            parsed = merge_collaborator_state(parsed, latest)
        elif latest_actor.get("role") != "Master":
            parsed["users"] = latest.get("users", [])
            parsed["requests"] = latest.get("requests", [])
        else:
            latest_users = {str(u.get("id")): u for u in latest.get("users", [])}
            for u in parsed.get("users", []):
                old_user = latest_users.get(str(u.get("id")))
                if old_user:
                    u["passHash"] = old_user.get("passHash", u.get("passHash"))
                    u.pop("pass", None)
                    u["mustChangePassword"] = old_user.get("mustChangePassword", False)
        payload = json.dumps(parsed, ensure_ascii=False)
        con.execute("UPDATE app_state SET payload=?, updated_at=CURRENT_TIMESTAMP WHERE id=1", (payload,))
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()
    return {"ok": True}


@app.post("/api/reset")
async def reset_database(request: Request):
    """Zera a base operacional no servidor e preserva somente o Master autenticado."""
    user_id = session_user(request)
    preview_raw = get_payload()
    preview_state = json.loads(preview_raw) if preview_raw else {}
    preview_actor = _actor(preview_state, user_id)
    if preview_actor.get("role") != "Master":
        raise HTTPException(status_code=403, detail="Apenas o Master pode resetar o sistema.")
    create_database_backup("antes_reset")
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        state = _load_state_tx(con)
        actor = _actor(state, user_id)
        if actor.get("role") != "Master":
            raise HTTPException(status_code=403, detail="Apenas o Master pode resetar o sistema.")
        # Mantém exatamente o usuário Master que confirmou a operação.
        master = next((u for u in state.get("users", []) if str(u.get("id")) == str(user_id)), None)
        if not master:
            raise HTTPException(status_code=404, detail="Usuário Master não encontrado.")
        state["users"] = [master]
        state["products"] = []
        state["areas"] = {}
        state["movements"] = []
        state["tasks"] = []
        state["history"] = []
        state["accuracyMonthlySnapshots"] = []
        state["requests"] = []
        _save_state_tx(con, state)
        con.commit()
        return {"ok": True, "payload": state_for_user(user_id)}
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()


@app.post("/api/users/save")
async def save_user(request: Request):
    """Cadastro/edição de usuários isolado do salvamento geral do estoque."""
    user_id = session_user(request)
    body = await request.json()
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        state = _load_state_tx(con)
        actor = _actor(state, user_id)
        if actor.get("role") != "Master":
            raise HTTPException(status_code=403, detail="Somente Master pode gerenciar usuários.")
        target_id = str(body.get("id") or "")
        name = str(body.get("name") or "").strip()
        login_value = str(body.get("login") or "").strip().lower()
        role = str(body.get("role") or "Colaborador")
        status = str(body.get("status") or "Ativo")
        permissions = body.get("permissions") or {}
        if not name or not login_value or role not in ("Master", "Administrativo", "Colaborador", "Gerencial"):
            raise HTTPException(status_code=400, detail="Nome, login e perfil válido são obrigatórios.")
        if status not in ("Ativo", "Inativo") or not isinstance(permissions, dict):
            raise HTTPException(status_code=400, detail="Status ou permissões inválidos.")
        users = state.setdefault("users", [])
        duplicate = next((u for u in users if str(u.get("login", "")).lower() == login_value and str(u.get("id")) != target_id), None)
        if duplicate:
            raise HTTPException(status_code=409, detail="Já existe um usuário com esse login.")
        target = next((u for u in users if str(u.get("id")) == target_id), None) if target_id else None
        if target_id and not target:
            raise HTTPException(status_code=404, detail="Usuário não encontrado.")
        if target is None:
            target = {"id": "u" + secrets.token_hex(8), "mustChangePassword": True}
            target["passHash"] = _password_hash("1234")
            users.append(target)
        else:
            # Só redefine senha se o Master marcar explicitamente essa opção.
            if body.get("resetPassword"):
                target["passHash"] = _password_hash("1234")
                target.pop("pass", None)
                target["mustChangePassword"] = True
        target.update({"name": name, "login": login_value, "role": role, "status": status})
        if role == "Master":
            target["permissions"] = {}
        else:
            target["permissions"] = permissions
        _save_state_tx(con, state)
        con.commit()
        return {"ok": True, "payload": state_for_user(user_id)}
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()

@app.post("/api/change-password")
async def change_password(request: Request):
    user_id = session_user(request)
    body = await request.json()
    new_password = str(body.get("newPassword", ""))
    confirm = str(body.get("confirmPassword", ""))
    if not new_password.isdigit() or len(new_password) < 4:
        raise HTTPException(status_code=400, detail="A nova senha deve conter somente números e no mínimo 4 dígitos.")
    if new_password != confirm:
        raise HTTPException(status_code=400, detail="As senhas não conferem.")
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        state = _load_state_tx(con)
        user = _actor(state, user_id)
        user["passHash"] = _password_hash(new_password)
        user.pop("pass", None)
        user["mustChangePassword"] = False
        _save_state_tx(con, state); con.commit()
        return {"ok": True, "payload": state_for_user(user_id), "user": {"id": user.get("id"), "name": user.get("name"), "role": user.get("role")}}
    except Exception:
        con.rollback(); raise
    finally: con.close()

@app.post("/api/import-ixc")
async def import_ixc(request: Request):
    user_id = session_user(request)
    body = await request.json()
    rows = body.get("products")
    if not isinstance(rows, list) or len(rows) > 100000:
        raise HTTPException(status_code=400, detail="Lista de produtos inválida.")
    # Backup consistente antes de abrir a transação de escrita em importações em lote.
    preview_raw = get_payload()
    preview_state = json.loads(preview_raw) if preview_raw else {}
    preview_actor = _actor(preview_state, user_id)
    if preview_actor.get("role") != "Master" and not _permission(preview_actor, "importIXC", "import"):
        raise HTTPException(status_code=403, detail="Você não tem permissão para importar planilha IXC.")
    if len(rows) >= 100:
        create_database_backup("antes_importacao_ixc")
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        state = _load_state_tx(con); actor = _actor(state, user_id)
        if actor.get("role") != "Master" and not _permission(actor, "importIXC", "import"):
            raise HTTPException(status_code=403, detail="Você não tem permissão para importar planilha IXC.")
        products = state.setdefault("products", [])
        added = updated = skipped = 0
        for row in rows:
            if not isinstance(row, dict): skipped += 1; continue
            pid = str(row.get("id", "")).strip(); name = str(row.get("name", "")).strip()
            try: balance = float(row.get("ixcBalance", 0))
            except (TypeError, ValueError): skipped += 1; continue
            if not pid or not name or balance < 0: skipped += 1; continue
            existing = next((p for p in products if str(p.get("id", "")).lstrip("0") == pid.lstrip("0")), None)
            if existing:
                existing["ixcBalance"] = balance; updated += 1
            else:
                products.append({"id": pid, "name": name, "unit": str(row.get("unit") or "UN"), "ixcBalance": balance, "barcode": str(row.get("barcode") or ""), "loc": [], "createdByImport": True})
                added += 1
        _save_state_tx(con, state); con.commit()
        return {"ok": True, "added": added, "updated": updated, "skipped": skipped, "payload": state_for_user(user_id)}
    except Exception:
        con.rollback(); raise
    finally: con.close()

@app.get("/api/health")
def health(request: Request):
    require_lan(request)
    return {"status": "ok", "database": DB.name, "network": "LAN"}


# Requisições de saída: operações críticas executadas no servidor e em transação SQLite.
def _load_state_tx(con):
    row = con.execute("SELECT payload FROM app_state WHERE id=1").fetchone()
    if not row:
        raise HTTPException(status_code=503, detail="Banco do FIXTELL não inicializado.")
    try:
        state = json.loads(row[0])
    except Exception:
        raise HTTPException(status_code=500, detail="Estado do FIXTELL inválido.")
    state.setdefault("requests", [])
    state.setdefault("movements", [])
    return state

def _save_state_tx(con, state):
    con.execute("UPDATE app_state SET payload=?, updated_at=CURRENT_TIMESTAMP WHERE id=1", (json.dumps(state, ensure_ascii=False),))

def _actor(state, user_id):
    user = next((u for u in state.get("users", []) if str(u.get("id")) == str(user_id)), None)
    if not user or user.get("status") != "Ativo":
        raise HTTPException(status_code=401, detail="Usuário não encontrado ou inativo.")
    return user

@app.get("/api/requests")
def list_requests(request: Request):
    user_id = session_user(request)
    con = connect()
    try:
        state = _load_state_tx(con)
        actor = _actor(state, user_id)
        if actor.get("role") == "Master" or _permission(actor, "requests", "access"):
            rows = state["requests"]
        else:
            rows = [r for r in state["requests"] if str(r.get("assignedUserId")) == str(user_id)]
        return {"requests": rows}
    finally:
        con.close()

@app.post("/api/requests")
async def create_request(request: Request):
    user_id = session_user(request)
    body = await request.json()
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        state = _load_state_tx(con)
        actor = _actor(state, user_id)
        if actor.get("role") != "Master" and not _permission(actor, "requests", "create"):
            raise HTTPException(status_code=403, detail="Você não tem permissão para criar requisições.")
        product = next((p for p in state.get("products", []) if str(p.get("id")) == str(body.get("productId"))), None)
        assigned = _actor(state, str(body.get("assignedUserId", "")))
        qty = body.get("qty")
        if not product or assigned.get("role") != "Colaborador" or not isinstance(qty, (int, float)) or qty <= 0 or int(qty) != qty:
            raise HTTPException(status_code=400, detail="Produto, colaborador ou quantidade inválidos.")
        rid = "req" + secrets.token_hex(8)
        item = {"id": rid, "createdAt": time.strftime("%d/%m/%Y %H:%M"), "createdById": str(user_id), "createdBy": actor.get("name", ""), "requester": str(body.get("requester", "")).strip()[:160], "productId": str(product.get("id")), "productName": product.get("name", ""), "unit": product.get("unit", "UN"), "qty": int(qty), "assignedUserId": str(assigned.get("id")), "assignedUser": assigned.get("name", ""), "status": "Pendente", "startedAt": None, "startedBy": None, "completedAt": None, "completedBy": None, "cancelledAt": None, "cancelledBy": None}
        if not item["requester"]:
            raise HTTPException(status_code=400, detail="Informe o solicitante.")
        state["requests"].insert(0, item)
        _save_state_tx(con, state)
        con.commit()
        return {"ok": True, "request": item}
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()

@app.post("/api/requests/{request_id}/action")
async def request_action(request_id: str, request: Request):
    user_id = session_user(request)
    body = await request.json()
    action = str(body.get("action", ""))
    con = connect()
    try:
        con.execute("BEGIN IMMEDIATE")
        state = _load_state_tx(con)
        actor = _actor(state, user_id)
        item = next((r for r in state["requests"] if r.get("id") == request_id), None)
        if not item:
            raise HTTPException(status_code=404, detail="Requisição não encontrada.")
        is_admin = actor.get("role") in ("Master", "Administrativo")
        if action in ("start", "complete") and actor.get("role") != "Master" and (is_admin or str(item.get("assignedUserId")) != str(user_id)):
            raise HTTPException(status_code=403, detail="Somente o colaborador designado ou o Master pode executar esta etapa.")
        if action == "start":
            if item.get("status") != "Pendente":
                raise HTTPException(status_code=409, detail="Esta requisição não está mais pendente.")
            item.update(status="Em separação", startedAt=time.strftime("%d/%m/%Y %H:%M"), startedBy=actor.get("name", ""))
        elif action == "complete":
            if item.get("status") != "Em separação":
                raise HTTPException(status_code=409, detail="Inicie a separação antes de concluir.")
            product = next((p for p in state.get("products", []) if str(p.get("id")) == str(item.get("productId"))), None)
            if not product:
                raise HTTPException(status_code=404, detail="Produto não encontrado.")
            physical_counted = product.get("physicalCounted") is True
            qty_requested = int(item.get("qty", 0))
            ixc_available = max(0, int(float(product.get("ixcBalance", 0) or 0)))
            if ixc_available < qty_requested:
                raise HTTPException(status_code=409, detail=f"Saldo IXC insuficiente. Disponível: {ixc_available}.")
            if physical_counted:
                unassigned = max(0, int(float(product.get("unassignedPhysicalQty", 0) or 0)))
                available = sum(max(0, int(float(loc.get("qty", 0) or 0))) for loc in product.get("loc", [])) + unassigned
                if available < qty_requested:
                    raise HTTPException(status_code=409, detail=f"Saldo físico insuficiente. Disponível: {available}. Produto já marcado como conferido.")
                # A divergência entre os saldos não bloqueia a saída: ambos são reduzidos pela mesma quantidade.
                product["ixcBalance"] = ixc_available - qty_requested
                remaining = qty_requested
                for loc in product.get("loc", []):
                    take = min(remaining, max(0, int(float(loc.get("qty", 0) or 0))))
                    if take:
                        loc["qty"] = int(loc.get("qty", 0)) - take
                        loc["date"] = time.strftime("%d/%m/%Y %H:%M")
                        loc["by"] = actor.get("name", "")
                        remaining -= take
                    if not remaining:
                        break
                product["loc"] = [loc for loc in product.get("loc", []) if int(float(loc.get("qty", 0) or 0)) > 0]
                if remaining > 0:
                    product["unassignedPhysicalQty"] = max(0, unassigned - remaining)
                fulfillment_source = "Saldo IXC e físico"
            else:
                # Sem conferência física: reduz somente o IXC e preserva endereços/quantidades físicas.
                product["ixcBalance"] = ixc_available - qty_requested
                fulfillment_source = "Somente saldo IXC (produto ainda não conferido)"
            completed_at = time.strftime("%d/%m/%Y %H:%M")
            item.update(status="Concluída", completedAt=completed_at, completedBy=actor.get("name", ""), fulfillmentSource=fulfillment_source)
            state["movements"].insert(0, {"id": "m" + secrets.token_hex(8), "date": completed_at, "type": "Saída", "productId": product["id"], "productName": product.get("name", ""), "unit": product.get("unit", "UN"), "qty": qty_requested, "route": "Requisição → Saída", "user": actor.get("name", ""), "requestId": item["id"], "requester": item.get("requester", ""), "fulfillmentSource": fulfillment_source, "ixcSync": "Aplicada automaticamente no saldo IXC"})
        elif action == "cancel":
            if actor.get("role") != "Master" and not _permission(actor, "requests", "cancel"):
                raise HTTPException(status_code=403, detail="Você não tem permissão para cancelar requisições.")
            if item.get("status") == "Concluída":
                raise HTTPException(status_code=409, detail="Requisição concluída não pode ser cancelada.")
            if item.get("status") == "Cancelada":
                raise HTTPException(status_code=409, detail="Requisição já cancelada.")
            item.update(status="Cancelada", cancelledAt=time.strftime("%d/%m/%Y %H:%M"), cancelledBy=actor.get("name", ""))
        else:
            raise HTTPException(status_code=400, detail="Ação inválida.")
        _save_state_tx(con, state)
        con.commit()
        return {"ok": True, "request": item, "payload": json.dumps(state, ensure_ascii=False)}
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()
