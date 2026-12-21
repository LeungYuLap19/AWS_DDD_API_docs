# API reference tasks

[Workspace rules](../AGENTS.md) · [Setup and checks](README.md) · [Site architecture](ARCHITECTURE.md) · [Published contract](openapi.yaml)

| Change | Inspect | Verify |
| --- | --- | --- |
| Operations, models or examples | [Contract pipeline](ARCHITECTURE.md#contract-pipeline) and [comparison tool](tools/generate/reference.py). Compare SAM, router, validators, services and tests via the [cloud API guide](../AWS_DDD_API/AGENTS.md). | [Contract check](README.md#contract-check), then [renderer tests](README.md#renderer-tests). Review the [draft](README.md#review-draft) for route changes. Check bookmarks when changing operation IDs. |
| Headers, permissions or credentials | [Header guide](headers.html) and the operation’s security and parameter declarations. For enforcement, follow the [cloud API guide](../AWS_DDD_API/AGENTS.md#choose-the-system). | Both checks above; compare with authorizer and handler enforcement. Use synthetic examples. |
| Browser UI or published assets | [Browser topology](ARCHITECTURE.md#browser-topology), [renderer](site.js) and [test cases](site.test.cjs) | [Renderer tests](README.md#renderer-tests) and [local preview](README.md#local-preview); inspect the public paths and [Pages exclusions](_config.yml). |

Never use a live request as a rendering test, promote a generated draft wholesale, or publish local reports. Flag unavailable sibling-source checks rather than inferring contracts from historical examples.
