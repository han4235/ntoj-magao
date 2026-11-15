# -*- coding: utf-8 -*-
from __future__ import print_function
import sys, io, os

path = sys.argv[1]
text = io.open(path, "r", encoding="utf-8").read()
if "location /internal/bind/" in text:
    print("nginx_bind_location=already_present")
    sys.exit(0)

block = (
    "    location /internal/bind/ {\n"
    "        allow 127.0.0.1;\n"
    "        allow 172.17.0.0/16;\n"
    "        deny all;\n"
    "        client_max_body_size 64k;\n"
    "        proxy_pass http://127.0.0.1:19080;\n"
    "        proxy_http_version 1.1;\n"
    "        proxy_set_header Host $host;\n"
    "        proxy_set_header X-Real-IP $remote_addr;\n"
    "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n"
    "        proxy_set_header X-Forwarded-Proto $scheme;\n"
    "        proxy_connect_timeout 2s;\n"
    "        proxy_send_timeout 5s;\n"
    "        proxy_read_timeout 5s;\n"
    "    }\n"
    "\n"
)

idx = text.find("listen 443")
if idx < 0:
    print("no listen 443 server", file=sys.stderr)
    sys.exit(1)
start = text.rfind("server {", 0, idx)
if start < 0:
    print("no server block for 443", file=sys.stderr)
    sys.exit(1)
i = start
depth = 0
end = None
while i < len(text):
    if text[i] == '{':
        depth += 1
    elif text[i] == '}':
        depth -= 1
        if depth == 0:
            end = i
            break
    i += 1
if end is None:
    print("unclosed 443 server", file=sys.stderr)
    sys.exit(1)
server = text[start:end]
needle = "    location / {"
pos = server.rfind(needle)
if pos < 0:
    print("no catch-all location / in 443 server", file=sys.stderr)
    sys.exit(1)
new_server = server[:pos] + block + server[pos:]
new_text = text[:start] + new_server + text[end:]
tmp = path + ".tmp"
io.open(tmp, "w", encoding="utf-8").write(new_text)
os.chmod(tmp, 0o600)
os.rename(tmp, path)
os.chmod(path, 0o600)
print("nginx_bind_location=inserted")
