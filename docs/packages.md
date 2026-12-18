# Humanoit packages

## Download editor files

On [localhost](http://localhost:5848/editor) or the website, use the [Companion install options](companion.md#first-use) and approve the connection on your computer. In an existing workspace open **Settings → Integrations → Packages → Set up editor files**.

The editor lists the missing components. Review the terms and press **Download** once. It prepares the body first, then the other models, tables, textures, motion, studio hairstyles, photo landmarks, anatomy and lip relief. These files total up to about 473 MB, in addition to the installer and any missing tools. Shared archives count once. Allow additional space for converted files and temporary working files. An existing installation can be much smaller.

Cancel stops the current job. Download again to reuse verified files. Setup checks every required file before reporting completion. Reopen a running workspace to refresh its workers. The [portrait hair generator](companion.md#optional-models-and-solvers) has its own **Download** action because its inputs restrict use to internal noncommercial research. Editing existing strands does not require it.

If an older Companion stopped at **Face model**, **Rig and fitting** or **Standing motion** on Windows, stop it with Ctrl+C. Reload the editor, copy the current PowerShell command, run it and reconnect. Choose **Download** to resume from the verified cache. The restart command from the previous terminal starts the previous release.

Companion resolves tied eyelash coordinates by vertex ID, rounds accumulated bind rotations to nine decimal places and verifies the entire uncompressed face model before compressing it with the same library on all systems. The original, verified face archive still opens. Rig and DNA conversion use the same fixed order for floating-point projections. Publisher inputs retain their original SHA-256 checks.

Standing motion uses a fixed order for composing rotations. Companion verifies the raw clip, compresses it with the bundled encoder and checks all four published output digests. If a local compressor produces different bytes for a new rig, DNA or texture archive, Companion tries the bundled encoder before checking the original digest again. Existing installations are unchanged. If setup still fails, include the exact error, file name and any SHA-256 or Python exit code in a report. Keep local paths and project files private.

### What a new computer still needs

Petite’s authored measurements and clothing designs remain in the source tree. Companion prepares the underlying mesh and rig.

- The install command uses a compatible Node.js if available. Otherwise it downloads and verifies a private runtime under `~/Humanoit/Tools`. If character files are missing, Companion sets up its own Python 3.12 environment with NumPy, SciPy and WebP-enabled Pillow. The shading bake runs in JavaScript without a compiler.
- Automatic character tool setup targets macOS 14 or newer on Apple silicon and Intel, Windows 10 or newer on x64, and Linux x64. The Linux Python wheels require glibc 2.27 or newer. The Node runtime has its own system requirements.
- For materials, handles and hairstyles, Companion downloads the licensed Oodle 2.9.10 decoder from Epic Games after you review the editor terms and choose **Download**. The decoder and models stay in your private store.
- To check the conversion tools offline, use Companion’s Node executable and run `node services/character-tools/setup.mjs --check` from the installed release directory. A deferred decoder is expected before **Download**. Developers can set `HUMANOIT_CHARACTER_PYTHON` and `HUMANOIT_GROOM_OODLE` to absolute paths to a compatible Python interpreter and licensed decoder library before starting Companion.
- `HUMANOIT_EPIC_ROOT` is an explicit developer override to mount a prepared pack directly for testing. The normal Companion launch uses its own folders.

### Verify, import or recover a pack

After `npm ci`, run `npm run packages:check` to verify the active Companion installation or add `-- "/path/to/pack"` to check an individual source. File reads check SHA-256. Settings uses names and sizes for a quick inventory.

Use `npm run packages:import -- "/path/to/pack"` for a complete source pack or `npm run packages:import-parts -- "/path/to/pack"` for an authorized subset. Both copy verified files into a **new** Epic source directory. An optional second argument selects another new destination. They reject linked files and existing destinations. Preserve the original files and notices.

Companion installs to `~/Humanoit/PrivateAssets/Companion/Imported` and `~/Humanoit/PrivateAssets/Companion/Packages`. The latter can be overridden with `HUMANOIT_PACKAGES_ROOT`. The verified input cache is `character-5.9/sources`. Each converter writes to private staging and verifies its results before replacing a group. Close the editor and Companion before moving installed data. The separate portrait hair folder is described in the [Companion guide](companion.md#optional-models-and-solvers).

## File inventory

Studio hairstyles are optional. Companion rounds fitted strand points to half a micrometre before selecting guides and preserves the exact scalp roots. Both previously verified hairstyles still open. If an optional package fails, setup continues with the other approved downloads. Choose **Open editor** once the required files are verified. Retry missing items in **Settings → Integrations → Packages**.

The [publisher manifest](../services/character-pins.json) identifies 161 inputs from the pinned UE 5.9 revision. Eight come directly from GitHub. The rest come from 91 Epic dependency archives. The [conversion catalog](../services/character-catalog.mjs) maps these to 112 required files and two studio hairstyles. The [historical inventory](../services/character/provenance.json) describes how the original character pack was made, including nine decorative previews. Run `node services/character/verify.mjs` to check it against the current inventory.

| Feature | Source and local handling |
| --- | --- |
| Character editor | 112 required files including body and head models, rig, DNA, materials, motion and 16 tables. Nine thumbnails are optional. |
| Skin, Athletic, hairstyles | Epic. Two hairstyles are generated during setup. Nine high-resolution skin maps, one alternate shape and two groom previews are optional prepared files. |
| Soft Porcelain v1 | Optional Humanoit skin, 16.9 MB. Download through **Settings → Integrations → Packages → Humanoit Content Library** and select **Style → Skin → Library**. Gray controls roughness and optionally bump detail. Skin JSON and projects save the selection and controls. Each computer needs the same verified maps. |
| Face, pose and hand landmarks, hair and person segmentation | [Google MediaPipe](../public/licenses/MediaPipe.txt). Direct downloads of 3.76, 9.40, 7.82, 0.78 and 16.37 MB. Inference runs in the browser. The hand, hair and person segmentation models are used only when a photo is dropped on the viewport. |
| Facial anatomy | [BodyParts3D](../public/licenses/BodyParts3D.txt). Fetch 15 pinned surfaces by HTTP range from the dated 20130619 archive, then weld, simplify and compress locally. Without the atlas, use the joint rig. |
| Lip relief | [Lee Perry-Smith scan](../public/licenses/LipScan.txt) via Computer Graphics Archive. Verify the archive and displacement image, then keep a 512 × 256 height field. Without it, the scan layer is smooth. |
| Legacy Momentum | [Meta MHR v1.2.2](../public/body/NOTICE.txt). Prepared rig, ambient occlusion and skin maps. `scripts/body/pack.py` repacks the rig from local licensed inputs. It does not create both studio maps. |
| Stocking detail | Sakura Rabbit’s Stocking Tears project. Weave, folds, tear masks and contact data are local only. Rights review pending. No automatic download. Basic tears work without this package. |
| [After Hours textile detail v1](#after-hours-textile-detail) | Optional local maps for clothing, hats, belts and footwear. The included garment recipes work independently. |
| Photo to 3D hair | [SAFE-Hair setup](companion.md#optional-models-and-solvers) verifies publisher files and builds its own local reference template. **Internal noncommercial research only** with the current inputs. Read the [model and dataset terms](../public/licenses/SAFE-Hair.txt). Do not distribute the USC data or derived template. |
| Cloth, speech, optional motion | Cloth setup fetches pinned NeDO dependencies. Speech requires licensed local models and the matching mapping. Keep additional motion libraries and research rigs private. See [native setup](companion.md). |
| Online generation | Google and Tripo requests send selected inputs to their services. Provider account and usage terms apply. These are separate from local package downloads. |

The [catalog](../services/package-catalog.mjs) describes groups and managed sources. The [file inventory](../services/pack-files.json) pins every prepared path, byte count, group and digest. [Hair inputs](../services/safe-hair-assets.mjs) have their own manifest. The local services expose exact routes only. The browser never supplies a download URL, archive member, shell command or destination. The web worker forwards read requests to the active tab and verifies returned bytes. Its Companion grant stays in the tab. A paired editor is trusted with the listed files and other authorized Companion services. Only use a dedicated origin you trust.

### After Hours textile detail

Open **Settings → Integrations → Packages → External packages → After Hours textile detail** to check this computer. The maps are private outputs of Google Nano Banana from user-supplied material swatches. Only use an authorized local copy. Keep the reference images, maps and previews made with them out of Git, static builds and installers. There is no public download.

With the editor source checkout, run `node scripts/packages.mjs import-textiles /path/to/verified-maps`. The folder must contain `canvas.png`, `crepe.png`, `denim.png`, `flannel.png`, `fleece.png`, `jersey.png`, `leather.png`, `wool.png` and `woven.png` matching the byte counts and SHA-256 digests in [the inventory](../services/pack-files.json). Import checks every file and creates only `Addons/textiles` under the local pack (normally `~/Humanoit/PrivateAssets/Epic`). It refuses to replace an existing set. A Companion using a separate read-only pack can mount the same relative folder.

Save and reopen the workspace after import. Companion serves each verified map only when requested. A missing or invalid map leaves that material’s procedural surface available. Run `npm run packages:check` for a detailed integrity report. On older installations, update Companion to recognize this package.

## Release review

Run `node scripts/qa/package-sources.mjs` to check the editor package and Python wheel URLs. The weekly GitHub Actions workflow makes the same HEAD requests. It checks reachability, available source lengths and anatomy range support. Only the installer verifies the actual file contents.

- **Assets and history.** Run `npm run build:web`, `npm run build`, `npm run licenses:check` and `npm run packages:audit`. The audit checks candidate source, present builds and packaged downloads against known paths, types, hashes and long embedded data. It cannot identify every derivative or certify ownership. Never publish the existing Git history. `npm run packages:snapshot` creates a separate, history-free working-tree copy for review, including new nonignored files. Review that copy and rebuild it before creating any public repository.
- **Code and art.** Review provenance individually for [the body solve](../src/epic/solve.js), [range logic](../src/epic/ranges.js), [lash color](../src/portrait/lash-color.js) and [DNA output](../src/dna/face.js). Review presets, pose fits, garment previews, branding, fixtures and generated outputs separately. The procedural micro-normal and bust renders remain editor resources. Preserve [dependency notices](../LICENSES.md), including NixieFX, AnyHair, fonts and browser runtimes.
- **General use.** For a wider audience, replace the restricted hair inputs or secure permission covering that use. A broadly usable editor without an Epic dependency would also need an independently licensed base, rig, solver, materials and export path, with the corresponding source and derivatives reviewed. Accepting download terms alone cannot establish those rights.


## Humanoit Content Library

**Sora 05** and **Shadow Blonde · Layered Waves** are separate Humanoit downloads. New installs offer both during editor setup. Existing users can open **New content** or **Settings → Integrations → Packages**, then choose **Download** beside either item. Both work with Companion library protocol 1. No project import is needed.

- **Face → Shape → Face presets → Sora 05** applies the editable face, brows, skin, lips, smoothing and neck fit. The editor renders the portrait locally. Lighting is optional. The current hair, clothing and expression stay in place.
- **Hair → Hairstyle → Library → Shadow Blonde · Layered Waves** applies the 20,000-strand cut with its painted roots and saved edits. The package includes a mannequin preview. Applying the style copies the editable source into the project. Existing workspace files and personal styles remain independent.

**Humanoit Starter v3** is included with the editor. Expand it in Packages to see Petite, Neutral, one hand identity, three foot identities and the clothing presets. In **Clothing → Library**, pick a complete look from the [After Hours collection](../src/content/night.js) or add individual garments, shoes and accessories. Wearing a look replaces the clothing stack in a single undoable edit. Six distinct looks share the existing tights and shoes where appropriate. Select Heather’s Slouch knit and adjust **Front tuck** to wear the alternate tuck. New Petite projects still start in Sand. Their IDs, labels and starter outfit live in [the starter catalog](../src/content/starter.js). The editor fits the recipes to the separately installed character. Optional stocking maps keep their own installation and terms.

Hover over an After Hours card or use **Tab** to see a second view. Moving away restores the three-quarter view. The editor prepares the fit and materials while you browse. Only a click or keyboard activation changes the outfit. A new item may show **Fitting…** while the editor fits it to your current body and pose. Automatic cloth settling runs separately.

The [card renderer](../scripts/clothing-cards/render.mjs) photographs the editable patterns on a synthetic dress form with the included materials. It runs without a character or private swatches. From the repository root with Chrome installed, run `node scripts/clothing-cards/render.mjs` for the collection or append IDs such as `boots look-1` for individual cards. Set `CARD_OUTPUT` to a separate directory when reviewing a change.

In **Hands → Shape → Hand identity**, apply Tapered almond to either hand or both. **Include finger pose** also transfers the finger bends, spread and roll. The wrist, arms, lighting and global complexion stay with the current project. **Save current** stores a reusable hand or pair in the browser on this site.

**Open crossed hands study** opens a separate Petite draft with the paired gesture, camera and lighting. Choose a standard view to leave the close-up. The example uses the optional Soft Porcelain skin. The hand controls and nails also work with procedural skin.

In **Feet → Shape → Foot identity**, choose a side or both feet and apply Defined instep, Soft Porcelain or Forefoot contact. Turn off **Include toe pose** to retain the current toe bends and spread. The preset leaves the character’s stance, body, global skin and accessories intact. The foot profile named Soft Porcelain works without the optional skin package. The matching full-body skin is a separate choice in Style → Skin.

**Save current** stores the selected foot or the asymmetric pair in this browser for reuse across projects on the same site. The editor generates thumbnails locally using the installed character. Applying a preset copies its settings into the character, so renaming or deleting the library entry leaves existing projects unchanged.

**Soft Porcelain v1** is the first independent download. Setup shows the extra size and terms before Download. You can also install it individually. A missing skin leaves procedural skin available. Folder users can provide the three matching files under `Addons/skin/porcelain/`. Existing users with a complete character installation skip startup setup. The project bar offers **New content** once per catalog in this browser. Opening Packages dismisses the offer without downloading anything. If **Update Companion** appears, expand **How to update Companion** for the verified installer command. Previously installed files stay in place. The editor checks library support before requesting any new files.

If a project uses a missing skin, **Style → Skin → Open Packages** takes you to the download. The preview uses procedural skin in the meantime. Finishing the download reapplies the saved selection automatically. A material bake requires the selected maps or an explicit switch to Procedural. Retry a cancelled download to reuse already verified maps.

### Create and share accessories

Open **Clothing → Library → New accessory**. The grid shows the full circumference, with the front at the center and the two outside edges meeting at the back. Choose a finger, toe or ankle and one or both sides.

- **Band** adds a continuous ring at the height you click. Use Undo to remove the initial band for an open cuff.
- **Path** connects points in order. Finish with **End path** or **Close loop**. Stroke width controls the width in the flat pattern. Thickness controls the depth of the metal in millimeters.
- **Save to library** creates a local package or adds the design to an existing one and increments its version. Choose a card to wear it, then adjust fit, rotation and finish. **Save variation to library** makes an independent design with the edited settings.

Open **Settings → Integrations → Packages → Accessory packages** to export a collection as `.accessories.json`, import another collection, update it with a higher version, or remove it. Local installations live in this browser on this site. Export a copy before clearing browser storage. The included **Silver jewelry v1** collection can be hidden and restored. The four earlier template IDs still open. Worn pieces carry the design and its original defaults in projects and garment files. Updating or removing a collection leaves them intact.

### Package format and distribution

[Silver jewelry](../src/content/silver-jewelry.json) is a complete source example. [The schema](../src/content/accessories.js) validates both imported collections and embedded project recipes. A `humanoit-accessories-1` collection has a stable ID, a positive integer version, a title and 1–32 designs with IDs unique within the collection. A package can occupy up to 128 KiB. It contains plain data only.

Each design supplies a name, default side, optional digit (omitting it means ankle), fit and finish. Combine full bands with open or closed polyline paths. Coordinates use a mandrel of radius 84. Horizontal distance runs from −84π to 84π and positive vertical distance runs up the axis. Band centers and path vertices use the same coordinates. Optional path lift raises one stroke over another. The editor generates the geometry, follows the skeleton and projects the contact shadow from this pattern. A new attachment region or a different simulation needs an editor implementation.

Local packages need no site or Companion change. For a reviewed catalog release, run `npm run library:accessories -- /path/to/collection.accessories.json`. This validates the file and prints the inventory and catalog entries without installing or uploading anything. Use the exact file bytes at the indicated private pack key. Add the inventory entry to [pack-files.json](../services/pack-files.json) and the catalog entry to [accessory-catalog.json](../services/accessory-catalog.json). Fill in the publisher, license and terms, check ID uniqueness and approve distribution before enabling downloads. Follow the import, verification and release steps below with that package ID. The included silver recipes use the compact normalized export as their pinned file and are excluded from remote publication.

### Maintaining a release

1. Confirm redistribution rights and update notices. Keep source images outside Git, the website build and installer. For Porcelain place only `color.png`, `gray.png` and `normal.png` in `~/Humanoit/PrivateAssets/Epic/Addons/skin/porcelain/`.
2. Pin sizes and SHA-256 in [pack-files.json](../services/pack-files.json). Register a stable ID, version, ordered keys, publisher, terms, dependencies and manifest revision in [content-catalog.mjs](../services/content-catalog.mjs). The revision is the UTF-8 length and SHA-256 of `contentManifest(item)`, joined with a hyphen. Keep old IDs, pins and object keys for existing projects. Mark only cleared entries distributable. A `skin` item with three 2048 × 2048 PNGs ordered color, grayscale, normal automatically supplies the two relief options in the skin selector. Reserve its ID and the same ID with the `-gray` suffix.
3. Run `npm run library:import -- porcelain` for local Companion. Run `npm run library:publish -- porcelain --dry-run` to verify the complete package offline. Neither command publishes anything.
4. For an approved release, `npm run library:publish -- porcelain` uploads only pinned files to the private Railway companion bucket under `library/`, verifies each by reading it back, then publishes the manifest. Release the site with its matching allowlist, and the updated Companion for the initial rollout. The server streams only listed objects from `https://humanoit.dev/library/<sha256>`. Each new catalog still needs a site release. Compatible data additions reuse the same Companion.
5. Companion verifies files on download and on read under its private Packages/Library directory. Downloads are data only. New procedural behavior belongs in the editor. Never add a private reference or third-party model to a Humanoit package.
