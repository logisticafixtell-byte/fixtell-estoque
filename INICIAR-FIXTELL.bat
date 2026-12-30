@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Criando ambiente Python...
  py -3 -m venv .venv
  if errorlevel 1 (
    echo ERRO: Python 3 nao encontrado. Instale Python 3.11 ou superior.
    pause
    exit /b 1
  )
)

echo Instalando/verificando dependencias...
.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 (echo Falha ao instalar dependencias.& pause & exit /b 1)

echo.
echo FIXTELL ESTOQUE - SERVIDOR LOCAL
if exist "certs\fixtell-local.pem" if exist "certs\fixtell-local-key.pem" (
  set "FIXTELL_URL=https://192.168.2.60:8000"
  echo Modo HTTPS local ativado.
  echo Acesso na rede: %FIXTELL_URL%
  echo Certificado raiz para celulares: certs\FIXTELL-CA.pem
  echo.
  start "" "%FIXTELL_URL%"
  .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --ssl-certfile "certs\fixtell-local.pem" --ssl-keyfile "certs\fixtell-local-key.pem"
) else (
  set "FIXTELL_URL=http://192.168.2.60:8000"
  echo AVISO: certificado HTTPS nao encontrado.
  echo Acesso local temporario: http://127.0.0.1:8000
  echo Acesso na rede: %FIXTELL_URL%
  echo Execute CONFIGURAR-HTTPS-LOCAL.ps1 para habilitar a camera nos celulares.
  echo.
  start "" "http://127.0.0.1:8000"
  .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
)
pause
