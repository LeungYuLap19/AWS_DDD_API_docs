# API reference maintenance

Keep [README.md](README.md) reader-facing. In the multi-repo workspace, follow [root instructions](../AGENTS.md) and read the relevant vault and [API architecture](../AWS_DDD_API/ARCHITECTURE.md) first. For new-system design or prior test evidence, use the matching row in the [migration guide](../.dev_docs/Todo-docs/db-migration/AGENTS.md). In a standalone checkout, report any unavailable source checks rather than inferring behavior.

## Choose the change

- **Operation contract:** edit [openapi.yaml](openapi.yaml). Verify the method and path against [SAM](../AWS_DDD_API/template.yaml) and the owning Lambda router. Check inputs, responses, errors and permission alternatives against validators, services and tests. Keep proposed or unverified behavior separate from the published contract.
- **Credentials or headers:** compare [headers.html](headers.html), OpenAPI security requirements, authorizer and handler checks. Distinguish identity, acting context, permission and resource access. Use synthetic examples only.
- **Reference UI:** inspect [index.html](index.html), [site.js](site.js), [site.css](site.css) and [site.test.cjs](site.test.cjs). Keep public paths stable. Check rendering without sending live requests.

## Verify locally

Run from this repository. Use Node with the sibling API checkout's locked dependencies installed, plus Python 3 and PyYAML. No network, database, deployment or sibling Markdown is needed for the commands.

1. `node --test site.test.cjs` checks the site renderer. Keep the public paths and header links stable.
2. `python tools/generate/reference.py` compares published methods/paths with SAM and literal router entries. Review the explicit preview, smoke and deferred exclusions when SAM changes. It checks local references, path parameters and request examples, extracts schemas and validates rendered examples against the API. Inspect the response coverage report separately: unknown shapes are findings, not a passing response-contract test.
3. Add `--draft` to write `generated/_draft_openapi.yaml` for review. The published spec supplies all descriptions, IDs, headers, examples and overrides. Missing gateway operations get a review marker and a failing check, not invented contracts. Removed operations require explicit review. Review semantic changes against services and validators before editing the published file. No automatic publication.

[Extraction](tools/extract/) reads API sources. [Checks](tools/check/) are called by the [draft/check entry](tools/generate/reference.py). Only ignored `generated/` holds drafts, caches and reports. Use the entry point first; standalone extractors require the output directory. The retired ledger-based builder and handwritten inputs are preserved in the [workspace archive](../.dev_docs/Archived/aws-ddd-api/db-migration/2026-12-21/README.md). The ledger records test history, not current scope.

Publish only the site assets, OpenAPI and reader documentation. Jekyll excludes maintenance files via [configuration](_config.yml); other publishers must apply the same boundary. Never publish local payloads, secrets or reports.
