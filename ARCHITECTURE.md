# API reference architecture

The static site and the local contract pipeline share one input, [openapi.yaml](openapi.yaml). The browser has no dependency on the API source tree or local extraction tools.

## Browser topology

```text
index.html + site.css + js-yaml (CDN)
    └─ site.js ← openapi.yaml
         ├─ operation index → forms → request snippets and example responses
         └─ request builder → browser fetch → selected API → response panel
headers.html → standalone integration guide
```

[index.html](index.html) supplies the shell and parser. [site.js](site.js) owns the operation index, selected operation, credentials, input values and response state. The hash identifies an operation; there is no application router or documentation server proxy. [headers.html](headers.html) shares the stylesheet but renders independently.

## Contract pipeline

```text
API template + Lambda routers ─┐
                              ├─ tools/generate/reference.py → comparison and optional draft
published specification ──────┘            ├─ reference and parameter checks
                                           ├─ schema extraction → generated/_schemas.json
                                           │                      ↓
                                           │   site.js + API validators → request example audit
                                           └─ response coverage → generated/_unknown_responses.json
```

The API supplies gateway, router and schema inputs. The specification supplies operation descriptions, IDs, examples, security metadata and overrides. The [coordinator](tools/generate/reference.py) runs the [schema extractor](tools/extract/_extract_schemas.cjs) before the [example audit](tools/check/_audit_request_examples.cjs). The audit uses the generated schema index to locate API validators and compares their results with examples from the browser renderer. The browser never reads generated files.

## Publication boundary

GitHub Pages serves the static assets and specification. [Jekyll configuration](_config.yml) excludes maintenance tools, generated files, agent guidance, architecture and the test harness. A local directory server serves the checkout directly, without that filtering layer.
