#!/usr/bin/env python3
"""Loopback-only bridge from the sandboxed relay to the TPV website's account lookup."""
import base64
import hmac
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

SITE = 'thepropervolume.com'
SITE_ROUTES = {'/lookup': '/api/booth/lookup', '/password': '/api/booth/password'}
ADDRESS = str(ipaddress.ip_address(os.environ['TPV_BOOTH_SITE_LOOKUP_ADDRESS']))
CREDENTIAL = Path(os.environ['CREDENTIALS_DIRECTORY']) / 'lookup.token'
TOKEN = CREDENTIAL.read_text(encoding='ascii').strip()
if not re.fullmatch(r'[A-Za-z0-9_-]{43}', TOKEN) or len(base64.urlsafe_b64decode(TOKEN + '=')) != 32:
    raise ValueError('Invalid lookup credential.')
AUTH = 'Bearer ' + TOKEN
TLS = ssl.create_default_context()
BODY_LIMIT = 512


class WebsiteConnection(http.client.HTTPSConnection):
    def connect(self):
        connection = socket.create_connection((ADDRESS, 443), timeout=self.timeout)
        try:
            self.sock = TLS.wrap_socket(connection, server_hostname=SITE)
        except BaseException:
            connection.close()
            raise


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(3)
        super().setup()

    def log_message(self, _format, *_args):
        pass

    def respond(self, status, value):
        body = json.dumps(value, separators=(',', ':')).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        route = SITE_ROUTES.get(self.path)
        password_route = self.path == '/password'
        if not route or self.headers.get('Host') != '127.0.0.1:8770':
            return self.respond(404, {'error': 'NOT_FOUND'})
        supplied = self.headers.get('Authorization', '')
        if not supplied.isascii() or not hmac.compare_digest(supplied, AUTH):
            return self.respond(401, {'error': 'UNAUTHORIZED'})
        size = self.headers.get('Content-Length', '')
        limit = 2048 if password_route else BODY_LIMIT
        if not size.isascii() or not size.isdecimal() or len(size) > 4 or not 0 < int(size) <= limit:
            return self.respond(400, {'error': 'INVALID_REQUEST'})
        if self.headers.get('Transfer-Encoding') or self.headers.get_content_type() != 'application/json':
            return self.respond(400, {'error': 'INVALID_REQUEST'})
        try:
            body = json.loads(self.rfile.read(int(size)))
            fields = {'email', 'password'} if password_route else {'email'}
            if not isinstance(body, dict) or set(body) != fields or any(not isinstance(value, str) for value in body.values()):
                raise ValueError()
            if password_route and not 0 < len(body['password']) <= 128:
                raise ValueError()
        except (UnicodeError, ValueError, TimeoutError):
            return self.respond(400, {'error': 'INVALID_REQUEST'})
        upstream = WebsiteConnection(SITE, timeout=2.5)
        try:
            upstream.request('POST', route, json.dumps(body).encode(), {
                'Authorization': AUTH, 'Content-Type': 'application/json',
                'Accept': 'application/json', 'User-Agent': 'TPV-Queue-Account/1',
            })
            response = upstream.getresponse()
            if password_route and response.status in (401, 429):
                code = 'INVALID_CREDENTIALS' if response.status == 401 else 'RATE_LIMITED'
                return self.respond(response.status, {'error': code})
            if response.status != 200:
                raise ValueError()
            reply_limit = 1024 if password_route else 256
            reply_body = response.read(reply_limit + 1)
            if len(reply_body) > reply_limit:
                raise ValueError()
            reply = json.loads(reply_body)
            if password_route:
                fields = {'subject', 'email', 'name'}
                if not isinstance(reply, dict) or set(reply) != fields or any(not isinstance(value, str) for value in reply.values()):
                    raise ValueError()
            elif not isinstance(reply, dict) or set(reply) != {'registered'} or type(reply['registered']) is not bool:
                raise ValueError()
        except (OSError, http.client.HTTPException, UnicodeError, ValueError):
            return self.respond(503, {'error': 'UNAVAILABLE'})
        finally:
            upstream.close()
        return self.respond(200, reply)


if __name__ == '__main__':
    HTTPServer(('127.0.0.1', 8770), Handler).serve_forever()
