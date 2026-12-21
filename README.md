# PetPetClub API reference

[Browse the published reference](https://leungyulap19.github.io/AWS_DDD_API_docs/) · [Request headers](headers.html) · [Download OpenAPI](openapi.yaml)

This static site displays the checked-in OpenAPI 3.1 contract (YAML 1.2). Search for an operation or `[PUBLIC]` to browse without sending a request.

## Local preview

Run `python -m http.server 8000 --bind 127.0.0.1` from this directory and open `http://127.0.0.1:8000`. The page loads its YAML parser from a CDN. No API checkout is required to browse.

Choose an operation and fill in its fields to preview HTTP, Shell, Node, Ruby or PHP requests. **Send request contacts the selected API**, even from a local preview. Check the environment before sending; use approved test data. The response examples below the form do not require a live request.

Snippets mask authorization, API key, checkout token and signature headers. URLs, bodies, other headers and responses can still contain private data. A network or CORS error does not prove a write failed. Check its outcome before retrying.

## Repository layout

| Entry | Purpose |
| --- | --- |
| [index.html](index.html), [site.js](site.js), [site.css](site.css) | Browser UI, request previews and responses |
| [headers.html](headers.html), [openapi.yaml](openapi.yaml) | Header reference and downloadable contract |
| `tools/generate/`, `tools/extract/`, `tools/check/` | Local comparison, schema extraction and example checks |
| `generated/` | Ignored drafts, caches and reports; not published |

## Local verification

Use Node.js and the locked dependencies installed in the sibling `AWS_DDD_API` checkout. Run these checks from the reference repository root. They do not contact an API or database. The Python checks also need Python 3 and PyYAML.

### Renderer tests

```sh
node --test site.test.cjs
```

Covers the reference UI, request examples, headers and selected operation contracts.

### Contract check

```sh
python tools/generate/reference.py
```

Compares the published operation set against SAM and literal router entries, then checks references, path parameters, schemas and examples. Inspect the response coverage report separately: unknown shapes are unresolved, even when the command succeeds. This entry point prepares the output directory required by the extractors.

### Review draft

```sh
python tools/generate/reference.py --draft
```

Produces `generated/_draft_openapi.yaml` for comparison, not publication. Review missing operations and removals against the active API. A failed comparison can still leave a draft.

## Release history

The [versioned integration notes](https://github.com/LeungYuLap19/AWS_DDD_API_docs/blob/7a6064007f246099d8ae66bee138a5720a53a881/README.md) preserve earlier deployment references, route changes and verification limits. They do not describe the status of every current environment.
