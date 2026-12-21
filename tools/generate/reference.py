"""Compare published HTTP operations to SAM and routers without rewriting the site."""

import argparse
from pathlib import Path
import re
import subprocess
import sys

import yaml


docs = Path(__file__).resolve().parents[2]
api = docs.parent / 'AWS_DDD_API'
generated = docs / 'generated'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--draft', action='store_true', help='Write a review draft under generated/')
args = parser.parse_args()
spec = yaml.load((docs / 'openapi.yaml').read_text(encoding='utf-8'), Loader=getattr(yaml, 'CSafeLoader', yaml.SafeLoader))
template = yaml.load((api / 'template.yaml').read_text(encoding='utf-8'), Loader=yaml.BaseLoader)
gateway = template['Resources']['RestApi']['Properties']['DefinitionBody']
excluded = {
    'GET /smoke', 'POST /preview/payment-reset/hard', 'POST /preview/payment-reset/inspect',
    'GET /pets/{petId}/biometric', 'DELETE /pets/{petId}/biometric',
    'POST /pets/{petId}/biometric/register', 'POST /pets/{petId}/biometric/verify',
}


def operations(document):
    return {f'{method.upper()} {path}' for path, item in document['paths'].items()
            for method in item if method in {'get', 'post', 'put', 'patch', 'delete', 'head'}}


published = operations(spec)
routes = operations(gateway)
routers = set()
for router in (api / 'functions').glob('*/src/router.ts'):
    routers.update(re.findall(r'''['"]((?:GET|POST|PUT|PATCH|DELETE|HEAD) /[^'"]+)['"]\s*:''',
                              router.read_text(encoding='utf-8')))
if not published or not routes or not routers:
    raise SystemExit('Missing spec, gateway or router operations')
missing = routes - excluded - published
unexpected = published - (routes - excluded)
unrouted = (published | missing) - routers
generated.mkdir(exist_ok=True)
if args.draft:
    for route in sorted(missing):
        method, path = route.split(' ', 1)
        spec['paths'].setdefault(path, {})[method.lower()] = {'x-review-required': True}
    draft = generated / '_draft_openapi.yaml'
    if missing:
        draft.write_text(yaml.dump(spec, Dumper=getattr(yaml, 'CSafeDumper', yaml.SafeDumper), sort_keys=False,
                                   allow_unicode=True, version=(1, 2)), encoding='utf-8')
    else:
        draft.write_bytes((docs / 'openapi.yaml').read_bytes())
    if yaml.load(draft.read_text(encoding='utf-8'), Loader=getattr(yaml, 'CSafeLoader', yaml.SafeLoader)) != spec:
        raise SystemExit('Draft round-trip changed contract data')
    print('Review only:', draft)
if missing or unexpected or unrouted or excluded - routes:
    raise SystemExit(f'Missing: {sorted(missing)}; unexpected: {sorted(unexpected)}; '
                     f'not in routers: {sorted(unrouted)}; stale exclusions: {sorted(excluded - routes)}')
print(f'{len(published)} published operations; {len(excluded)} explicit exclusions', flush=True)
for script in ('check/_check_openapi.cjs', 'extract/_extract_schemas.cjs', 'check/_audit_request_examples.cjs'):
    subprocess.run(['node', docs / 'tools' / script], cwd=docs, check=True)
subprocess.run([sys.executable, docs / 'tools/check/_audit_response_coverage.py'], cwd=docs, check=True)
