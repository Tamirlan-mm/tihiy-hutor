@echo off
rem Тихий хутор: запускает локальный сервер и открывает игру в браузере.
cd /d "%~dp0"
start "" http://127.0.0.1:5199/
python -m http.server 5199 --bind 127.0.0.1
