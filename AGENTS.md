# Working on Humanoit

For character likeness, fitting and visual review, start with [Humanoit fitting](skills/humanoit-fitting/SKILL.md). Follow the relevant guide for [body](skills/humanoit-body/SKILL.md), [face](skills/humanoit-face/SKILL.md), [hair](skills/humanoit-hair/SKILL.md), [smoothing](skills/humanoit-smoothing/SKILL.md), [hands](skills/humanoit-hands/SKILL.md), [feet](skills/humanoit-feet/SKILL.md), [stylization](skills/humanoit-stylization/SKILL.md), [anime](skills/humanoit-anime/SKILL.md) or [Tripo and scans](skills/humanoit-tripo/SKILL.md). Keep study files private.

Before assigning, creating, fitting, matching, reviewing or packaging any garment, shoe or accessory, read [Humanoit clothing](skills/humanoit-clothing/SKILL.md) and [photographic material review](skills/humanoit-clothing/references/materials.md). Apply the same photographic standard to project pieces and Library work. In [New Human](skills/humanoit-wizard/SKILL.md#project-garments) use project tools only. Show drafts immediately. Request normal approval only after independent critique and personal lead inspection clear every defect on the current version.

## Keep restricted assets out of the repository

For every change, check what will enter Git, the web build and the Companion installer. If redistribution is prohibited or unclear, keep the files out of all three. This applies to models, weights, rigs, textures, datasets and any restricted derivatives, including converted files, previews, test fixtures and data embedded in source. Use synthetic fixtures for tests.

## Add external assets through Companion

Commit the integration code, package metadata and required notices. Let users obtain the actual files on their own machines through **Settings → Integrations → Packages**.

1. Check the publisher’s terms for the intended use and download method. If automated downloads are allowed, fetch directly from an authorized source after the user reviews the terms and chooses **Download**. Otherwise, support local import of a copy the user is authorized to use. If neither path is clear, leave the asset out and flag the issue.
2. Follow [the package catalog](services/package-catalog.mjs). Record the publisher, terms, revision, source, expected byte count and SHA-256. The browser requests a package by ID. Companion controls the source and destination.
3. Reuse [the verified downloader](services/package-download.mjs) and [package store](services/package-store.mjs). Keep downloads, conversion work and installed files in private storage outside the checkout. When a package is missing, guide the user to setup and keep unrelated features available.
4. Update [package setup](docs/packages.md) and [license notices](LICENSES.md). Test missing, invalid and successfully installed packages.

## Before committing

Inspect the staged files and run `npm run packages:audit -- --source-only`. For packaging changes, rebuild the affected artifacts and run `npm run packages:audit` to check them too. Run `npm run licenses:check` when dependencies or notices change. The audit catches known files and patterns. Always review the rights for new inputs separately.
