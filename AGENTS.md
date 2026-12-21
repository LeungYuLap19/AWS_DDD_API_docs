# API reference tasks

[Workspace rules](../AGENTS.md) · [Setup and checks](README.md) · [Site architecture](ARCHITECTURE.md) · [Reference vault](../.dev_docs/Vaults/API_REFERENCE_SYSTEM_VAULT.md)

| Change | Inspect | Verify |
| --- | --- | --- |
| Operations, models or examples | [Contract pipeline](ARCHITECTURE.md#contract-pipeline), [cloud API guide](../AWS_DDD_API/AGENTS.md) and the matching domain vault. Compare SAM, router, validators, services and tests. | [Contract check](README.md#contract-check), then [renderer tests](README.md#renderer-tests). Review the [draft](README.md#review-draft) for route changes. |
| Headers, permissions or credentials | [IAM trust boundaries](../.dev_docs/Vaults/IAM_SYSTEM_VAULT.md#3-identity-account-classes--trust-boundaries), [header guide](headers.html) and the operation’s security and parameter declarations | Both checks above; compare with authorizer and handler enforcement. Use synthetic examples. |
| Browser UI or published assets | [Browser topology](ARCHITECTURE.md#browser-topology) and [preview boundary](../.dev_docs/Vaults/API_REFERENCE_SYSTEM_VAULT.md#preview-and-send) | [Renderer tests](README.md#renderer-tests) and [local preview](README.md#local-preview); inspect the public paths and [Pages exclusions](_config.yml). |

Never use a live request as a rendering test, promote a generated draft wholesale, or publish local reports. Flag unavailable sibling-source checks rather than inferring contracts from historical examples.
