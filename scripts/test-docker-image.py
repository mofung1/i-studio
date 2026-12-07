#!/usr/bin/env python3
"""Exercise a Docker image in a disposable Compose project, without paid AI calls."""

import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import secrets
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import zlib

ROOT = Path(__file__).resolve().parents[1]
MAX_UPLOAD_BYTES = 10 << 20


def api_request(base, path, payload=None, token=None, method=None, content_type='application/json'):
    headers = {}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    data = None
    if payload is not None:
        headers['Content-Type'] = content_type
        data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as response:
        return response.status, response.headers, response.read()


def max_size_test_png():
    def chunk(kind, data):
        body = kind + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body))

    pixels = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0))
              + chunk(b'IDAT', zlib.compress(b'\x00\x10\x30\x50')))
    end = chunk(b'IEND', b'')
    # Multipart framing takes this valid 10 MiB image above Next's default proxy limit.
    name = b'Comment\x00'
    padding = MAX_UPLOAD_BYTES - len(pixels) - len(end) - len(name) - 12
    return pixels + chunk(b'tEXt', name + b'a' * padding) + end


def verify_customer_api(base):
    """Create synthetic records only in the caller's disposable test installation."""
    credentials = {'username': 'smoke_' + secrets.token_hex(4), 'password': secrets.token_hex(12)}
    created = json.loads(api_request(base, '/v1/auth/register', credentials)[2])
    login = json.loads(api_request(base, '/v1/auth/login', credentials)[2])
    token = login['accessToken']
    assert login['user']['id'] == created['user']['id']

    def customer(path, payload=None, method=None):
        return json.loads(api_request(base, path, payload, token=token, method=method)[2])

    account = customer('/v1/auth/me')
    assert account['authenticated'] and account['user']['id'] == login['user']['id']
    assert isinstance(customer('/v1/generation/capabilities')['imageEndpoints'], list)
    assert customer('/v1/generation/tasks?limit=1')['tasks'] == []

    asset = max_size_test_png()
    boundary = 'istudio-smoke-' + secrets.token_hex(6)
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="smoke.png"\r\n'
            'Content-Type: image/png\r\n\r\n').encode() + asset + f'\r\n--{boundary}--\r\n'.encode()
    status, _, uploaded = api_request(base, '/v1/assets', body, token=token,
                                      content_type=f'multipart/form-data; boundary={boundary}')
    assert status == 201
    asset_id = json.loads(uploaded)['asset']['id']
    items = customer('/v1/library/assets?kind=uploads')['assets']
    assert len(items) == 1 and items[0]['id'] == asset_id and items[0]['sizeBytes'] == len(asset)
    assert api_request(base, items[0]['contentPath'], token=token)[2] == asset
    assert customer('/v1/library/assets', {'ids': [asset_id], 'favorite': True}, method='PATCH')['updated'] == 1
    assert customer('/v1/library/assets?kind=uploads&favorite=true')['assets'][0]['id'] == asset_id

    for kind, config in [('prompt', {}), ('preset', {'mode': 'general', 'count': 1})]:
        item = customer('/v1/personal/prompts', {
            'kind': kind, 'title': 'Smoke test', 'prompt': 'A blue square', 'config': config,
        })['item']
        assert customer(f'/v1/personal/prompts?kind={kind}')['items'][0]['id'] == item['id']

    canvas = customer('/v1/canvases', {'name': 'Smoke canvas'})['canvas']
    assert customer('/v1/canvases')['canvases'][0]['id'] == canvas['id']
    assert customer(f'/v1/canvases/{canvas["id"]}')['canvas']['name'] == canvas['name']
    return token


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', default='istudio:local')
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    catalog = json.loads((ROOT / 'server/seed/inspiration-catalog.json').read_text())
    project = 'istudio-smoke-' + secrets.token_hex(4)
    with tempfile.TemporaryDirectory(prefix='istudio-smoke-') as temporary:
        composefile = Path(temporary) / 'compose.yml'
        exported = subprocess.check_output(['docker', 'run', '--rm', args.image, 'compose'], text=True)
        assert exported == (ROOT / 'compose.yml').read_text(), 'Image has an outdated Compose file'
        composefile.write_text(exported)
        generated = subprocess.check_output(['docker', 'run', '--rm', args.image, 'setup', args.image], text=True)
        setup = dict(line.split('=', 1) for line in generated.splitlines() if '=' in line)
        assert setup['ISTUDIO_IMAGE'] == args.image
        assert len(setup['POSTGRES_PASSWORD']) == 64 and len(setup['ADMIN_PASSWORD']) == 48
        envfile = Path(temporary) / '.env'
        password, admin_password = setup['POSTGRES_PASSWORD'], setup['ADMIN_PASSWORD']
        envfile.write_text(f'ISTUDIO_IMAGE={args.image}\nWEB_PORT=0\nBIND_ADDRESS=127.0.0.1\n'
                           f'POSTGRES_PASSWORD={password}\nADMIN_USERNAME=admin\nADMIN_PASSWORD={admin_password}\n')
        envfile.chmod(0o600)
        compose = ['docker', 'compose', '-p', project, '--env-file', str(envfile), '-f', str(composefile)]

        def run(*command, check=True):
            result = subprocess.run([*compose, *command], text=True, capture_output=True, cwd=ROOT)
            if check and result.returncode:
                raise RuntimeError('Compose command failed: ' + ' '.join(command) + '\n' + result.stderr)
            return result.stdout.strip()

        def sql(query):
            return run('exec', '-T', 'postgres', 'psql', '-XqAt', '-U', 'istudio', '-d', 'istudio',
                       '-v', 'ON_ERROR_STOP=1', '-c', query)

        try:
            run('up', '-d', '--wait', '--wait-timeout', '180', '--pull', 'missing')
            port = run('port', 'app', '8080').rsplit(':', 1)[1]
            base = 'http://127.0.0.1:' + port

            def request(path, payload=None, token=None):
                return api_request(base, path, payload, token=token)

            pages = ['/', '/studio', '/inspiration', '/robots.txt', '/sitemap.xml']
            for path in pages:
                assert request(path)[0] == 200, path
            with urllib.request.urlopen(base + '/home', timeout=20) as response:
                assert response.geturl() == base + '/studio?mode=general', 'Legacy home redirect target'
                assert response.status == 200, response.status
                assert b'class="workbench-page"' in response.read(), 'Workbench HTML is missing'
            _, admin_headers, admin_html = request('/admin/login')
            assert b'id="root"' in admin_html, 'Standalone admin was not served'
            assert admin_headers.get('Cache-Control') == 'no-cache'
            for path in ['/admin', '/admin/', '/admin/operations', '/admin/models?page=2',
                         '/admin/inspiration/categories', '/admin/submissions?id=example']:
                assert request(path)[2] == admin_html, f'{path} must load the same admin application'
            try:
                request('/admin/assets/missing-entry.js')
            except urllib.error.HTTPError as error:
                assert error.code == 404, error.code
            else:
                raise AssertionError('A missing admin bundle must return 404')
            admin_assets = re.findall(rb'(?:src|href)="(/admin/assets/[^"]+)"', admin_html)
            assert any(asset.endswith(b'.js') for asset in admin_assets)
            assert any(asset.endswith(b'.css') for asset in admin_assets)
            for asset in admin_assets:
                _, asset_headers, asset_content = request(asset.decode('ascii'))
                assert 'immutable' in asset_headers.get('Cache-Control', '')
                assert asset_content != admin_html, asset
            assert b'Disallow: /' in request('/robots.txt')[2]
            assert request('/v1/health')[0] == 200
            credentials = {'username': 'admin', 'password': admin_password}
            login = json.loads(request('/v1/admin/auth/login', credentials)[2])
            token = login['accessToken']
            assert request('/v1/admin/auth/me', token=token)[0] == 200

            expected = {p['id']: p for p in catalog['prompts'] if p['enabled']}
            first = json.loads(request('/v1/inspiration/prompts?pageSize=60')[2])
            records = list(first['prompts'])
            for page in range(2, (first['total'] + 59) // 60 + 1):
                records += json.loads(request(f'/v1/inspiration/prompts?pageSize=60&page={page}')[2])['prompts']
            assert first['total'] == len(expected)
            assert {p['id'] for p in records} == set(expected)
            for record in records:
                item = expected[record['id']]
                for field in ('title', 'category', 'prompt', 'source'):
                    assert record[field] == item[field], (record['id'], field)
            files = {f['key']: f for f in catalog['files']}

            def verify_cover(record):
                item = expected[record['id']]
                if not item['image_key']:
                    assert not record['imageUrl']
                    return 0
                status, headers, data = request(record['imageUrl'])
                file = files[item['image_key']]
                assert status == 200 and headers.get_content_type().startswith('image/')
                assert len(data) == file['bytes'] and hashlib.sha256(data).hexdigest() == file['sha256']
                return 1

            with concurrent.futures.ThreadPoolExecutor(max_workers=6) as executor:
                covers = sum(executor.map(verify_cover, records))
            private = json.loads(sql("SELECT jsonb_build_object('users',(SELECT count(*) FROM users),"
                "'administrators',(SELECT count(*) FROM admin_users),'assets',(SELECT count(*) FROM assets),"
                "'generationTasks',(SELECT count(*) FROM generation_tasks),'aiEndpoints',(SELECT count(*) FROM ai_endpoints));"))
            assert private == {'users': 0, 'administrators': 1, 'assets': 0, 'generationTasks': 0, 'aiEndpoints': 0}
            customer_token = verify_customer_api(base)
            key_hash = run('exec', '-T', 'app', 'node', '-e',
                "const f=require('fs'),c=require('crypto');process.stdout.write(c.createHash('sha256').update(f.readFileSync('/data/uploads/.auth/signing.key')).digest('hex'))")

            changed, deleted = sorted(expected)[:2]
            # IDs come from our versioned catalog, and SQL string data is escaped explicitly.
            quote = lambda value: "'" + value.replace("'", "''") + "'"
            sql('UPDATE inspiration_prompts SET title=\'smoke custom title\' WHERE id=' + quote(changed) + ';'
                'DELETE FROM inspiration_prompts WHERE id=' + quote(deleted) + ';')
            run('up', '-d', '--force-recreate', '--no-deps', '--wait', '--wait-timeout', '120', 'app')
            # Host port 0 gets a new mapping after recreation.
            base = 'http://127.0.0.1:' + run('port', 'app', '8080').rsplit(':', 1)[1]
            assert sql('SELECT title FROM inspiration_prompts WHERE id=' + quote(changed)) == 'smoke custom title'
            assert sql('SELECT count(*) FROM inspiration_prompts WHERE id=' + quote(deleted)) == '0'
            assert sql('SELECT count(*) FROM installation_seeds') == '1'
            assert run('exec', '-T', 'app', 'node', '-e',
                "const f=require('fs'),c=require('crypto');process.stdout.write(c.createHash('sha256').update(f.readFileSync('/data/uploads/.auth/signing.key')).digest('hex'))") == key_hash
            assert request('/v1/admin/auth/me', token=token)[0] == 200
            assert json.loads(request('/v1/auth/me', token=customer_token)[2])['authenticated']
            assert len(json.loads(request('/v1/library/assets?kind=uploads', token=customer_token)[2])['assets']) == 1

            # A lost API must restart the entire application, not leave a healthy-looking web process.
            container = run('ps', '-q', 'app')
            old_restarts = int(subprocess.check_output(['docker', 'inspect', '--format', '{{.RestartCount}}', container], text=True))
            run('exec', '-T', 'app', 'node', '-e',
                "const f=require('fs');for(const p of f.readdirSync('/proc')){if(!/^\\d+$/.test(p))continue;try{const s=f.readFileSync('/proc/'+p+'/cmdline','utf8');if(s.split('\\0')[0]==='istudio-server'){process.kill(Number(p),'SIGKILL');break}}catch{}}", check=False)
            recovered = False
            for _ in range(45):
                time.sleep(1)
                state = json.loads(subprocess.check_output(['docker', 'inspect', '--format', '{{json .State}}', container], text=True))
                restarts = int(subprocess.check_output(['docker', 'inspect', '--format', '{{.RestartCount}}', container], text=True))
                if restarts > old_restarts and state.get('Health', {}).get('Status') == 'healthy':
                    recovered = True
                    break
            assert recovered, 'Application did not recover after the API exited'
            base = 'http://127.0.0.1:' + run('port', 'app', '8080').rsplit(':', 1)[1]
            assert request('/v1/health')[0] == 200
            image = json.loads(subprocess.check_output(['docker', 'image', 'inspect', args.image], text=True))[0]
            report = {'image': args.image, 'imageId': image['Id'], 'architecture': image['Architecture'],
                      'imageBytes': image['Size'], 'pagesVerified': pages, 'publicPrompts': len(records),
                      'publicCovers': covers, 'freshPrivateData': private, 'editedAndDeletedPromptsPreserved': True,
                      'customerApiVerified': True, 'uploadedImageBytes': MAX_UPLOAD_BYTES,
                      'signingKeyAndLoginSurviveRecreation': True, 'apiFailureRestartsApplication': True}
            if args.report:
                args.report.parent.mkdir(parents=True, exist_ok=True)
                args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
            print(json.dumps(report, ensure_ascii=False))
        except Exception:
            print(run('logs', '--tail', '30', 'app', check=False))
            raise
        finally:
            # This uniquely named project's volumes contain only the synthetic data created above.
            run('down', '--volumes', '--remove-orphans', check=False)


if __name__ == '__main__':
    main()
