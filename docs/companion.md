# Humanoit Companion

The website and [local editor](http://localhost:5848/editor) both require Companion to prepare character files on your computer. Companion also runs cloth simulation and 3D hair generation on your GPU when supported. Projects stay in a browser-selected folder. The static server serves the browser app and installer downloads.

## First use

If Humanoit shows **Allow access to Companion**, select **Request access** and then **Allow** in your browser. This lets the editor check for the app on this computer. You can also choose **Show install options** before granting access.

If you missed the prompt or blocked access in Chrome, click the sliders icon beside the site address. Turn on **Apps on device**. If the switch is missing, open **Site settings** and set **Apps on device** to **Allow**. The editor checks again when you return. If access changes while you work, the same instructions appear above the toolbar. You can keep the editor open.

1. In Chrome or Edge, choose **Copy AI instructions** and paste them into an assistant that can run commands on this computer. Or choose **Copy Terminal command** on Mac or **Copy PowerShell command** on Windows, paste it into that app and press Enter. If the browser blocks copying, copy the selected text manually.
2. Leave the installer running. It checks the ZIP against the editor’s SHA-256 digest, sets up Node.js and local tools if needed, and starts Companion. Only run commands from an editor you trust. Use **Show command** to inspect the command first. The editor checks for Companion automatically.
3. Return to the editor. Click **Connect**, allow pop-ups for the trusted site if prompted, verify the exact editor address in the companion window, then select **Allow connection**. The editor resumes the pending operation when its dependencies are ready. The editor needs Companion to display even the default character. The startup dialog stays open until you connect. You can dismiss later prompts without leaving an open workspace.
4. Review the editor file list and click **Download**. The dialog shows the installer size and the maximum editor file download separately. Node.js and Python tools download separately if needed. Companion downloads and verifies the publisher inputs. See [prerequisites](packages.md#what-a-new-computer-still-needs). Choose a Projects folder in **Open** or **Save As**.
5. Use **Check this computer** in Companion settings to test each native service with small samples. Ordinary editing does not run those tests. The first test may compile kernels. The companion remembers successful tests for one minute and failed ones for two seconds. If setup is incomplete, follow the dialog and use **Check again**.
6. With **Remember this connection** enabled, this browser reconnects after refreshes and restarts until you choose **Disconnect** in **Settings → Integrations → Companion**. Disconnect revokes this approval and ends the bundled MCP session. Clearing site data, changing browser profiles or using another editor address requires a new approval. Submitted provider jobs can still finish and incur charges. Press **Ctrl+C** in the terminal to stop Companion for every tab.

### Restart or update

If Companion stops, the editor shows **Start Companion again**. Use either copy button or the restart command printed in the terminal. The command verifies the installed release and starts it without downloading it again. It resumes unfinished tool setup when needed. Leave that terminal open. The editor reconnects automatically with a valid saved approval and never resubmits an interrupted job.

If the requested release is missing, the same command downloads and installs it under `~/Humanoit/Companion/<release>`. It adds no login item. To update a running older version, choose **Show install options**, stop the old process with **Ctrl+C** and run the new command. Approve the connection once if prompted. You can remove unused release folders independently of projects and `~/Humanoit/PrivateAssets`.

### What runs where

| Feature | Execution and requirements |
| --- | --- |
| Editing, project I/O, rendering and cached previews | Browser. The web editor still needs the user's licensed Epic pack and folder permissions. |
| Tailored cloth | On Apple silicon, Slouch knit and Washed hoodie can run the learned NeDO update on Metal with CPU contacts. The other tailored cuts run on CPU. A CPU self-test covers installations without working Metal support. |
| Pattern garments on Apple silicon | Test Metal first. A failed Metal probe triggers a test of the portable CPU solver. |
| Pattern garments on Intel Mac | Unavailable with the pinned [Warp distribution](https://pypi.org/project/warp-lang/1.18.0/#files). Other companion services work independently. |
| Pattern garments on Windows x64 | Try Warp CUDA if a CUDA device is present. Otherwise use Warp CPU if its test succeeds. CUDA accelerates physics while the learned update runs on CPU. AMD and Intel GPUs currently use the CPU path. |
| Voice | Local CPU inference using separately installed speech models and Python dependencies. |
| 3D hair from a portrait | Optional SAFE-Hair setup on macOS 14+ or Windows 10+ x64. Internal noncommercial research only. Inference runs locally with Metal on supported Macs, CUDA on compatible NVIDIA PCs, or CPU. The Mac fitting pass uses the CPU. |
| Nano Banana and Tripo | The companion manages credentials and jobs locally. Generation sends prompts and images to Google or Tripo using the user's account and may cost money. |
| MCP | The local MCP client launches the bundled stdio process using the copied configuration. The assistant may use an external LLM. Review the client's data policy before sharing editor state. |

### Optional models and solvers

**Packages** checks installed files. Choose **Set up editor files** and press **Download** once for every missing component. Progress covers the whole set. See the [package guide](packages.md) for the inventory, local installation paths and restrictions.

**Portrait hair** can be set up in **Settings → Integrations → Companion** or **Hair → Generate**. Connect, review the components and research terms, then choose **Download**. This is a one-time download of about 1.2 GB for the model files and reference inputs, plus Python and platform-specific packages. Allow extra space during installation. No separate Python installation, API key or terminal is required. Keep Companion open. Closing the panel stops status updates until you reopen it. Setup verifies the files, builds a reference head locally and tests the models before enabling **Generate 3D Hair**. If setup fails, retry from the same panel. Verified model files are reused.

Use **Attach reference → Use photo directly** for a fully local solve. **Generate with Nano Banana** is a separate online action. Existing hairstyles and editing brushes work without installing the solver. An older Companion may still connect but lack the setup action. Update it and reconnect.

The optional runtime stays in `~/Library/Application Support/Humanoit/safe-hair` on macOS or `%LOCALAPPDATA%\Humanoit\safe-hair` on Windows. Close Companion before removing that folder to uninstall the optional solver. Project files and saved hairstyles live separately. Developers can set `HUMANOIT_SAFE_HAIR_HOME` to an existing complete runtime root containing `env/.venv`, `assets`, `features` and `model/source`. This override bypasses managed installation.

Review the [SAFE-Hair notices](../public/licenses/SAFE-Hair.txt). The reference head and scalp roots come from Liwen Hu, Chongyang Ma, Linjie Luo and Hao Li, *Single-View Hair Modeling Using a Hairstyle Database* (2015). [USC-HairSalon](https://huliwenkidkid.github.io/liwenhu.github.io/) prohibits redistribution and requires citation and forwarding of public reports or papers to the principal investigator on release. The [SAFE-Hair weights](https://huggingface.co/WANGAndyYucheng/SAFE-Hair) and [face parser](https://huggingface.co/jonathandinu/face-parsing#license-and-citation) have additional terms.

**Cloth** requires a separate setup. Open the installed release directory printed by Companion. On Mac install uv and Xcode Command Line Tools, then run `sh scripts/cloth-bake/setup.sh`. On Windows install Git, uv and Visual Studio Build Tools with Desktop development with C++ and the Windows SDK. Run `node companion/windows/setup.mjs` in an x64 Visual Studio Developer PowerShell. These are developer preview prerequisites. Setup fetches pinned NeDO sources and Python packages and builds a local accelerator. Wait for running cloth jobs to finish before setup.

From source use `npm run setup:cloth` on macOS or `scripts/cloth-bake/setup-windows.ps1` from an x64 Visual Studio Developer PowerShell on Windows. The default solver directory is `~/.local/share/ultrahuman/cloth-bake` on macOS and `%LOCALAPPDATA%\Humanoit\cloth-bake` on Windows. Set `FORMA_NEDO_HOME` consistently for setup and launch to override it. Mac launcher logs are in `~/Library/Logs/Humanoit/Companion.log`.

The probe runs a small solve including collision, fold and stitch constraints. The two cloth services test their devices independently. On Apple silicon the tailored probe also counts learned updates on Metal through MLX. A failed Metal probe triggers a separate CPU test. Missing runtimes leave the authored cut available in the Library. Install the solver to settle loose garments over their lower layers.

In the Clothing inspector, check the fit and device on the garment itself. **Metal + CPU** means the neural update runs on the GPU while integration and contact checks use the CPU. Browser caches distinguish backend results. A saved, authored drape stays portable. Different solvers can yield different folds, and a successful probe does not guarantee that every mesh will settle or be free of clipping.

**Voice** requires `Humanoit/PrivateAssets/Speech` under the user's home directory. Provide `face.bin`, the licensed `epic/Source/MetaHumanSpeech2Face/Private/DataDefs.h` and the audio encoder and animation decoder assets under `epic/data`. Install [the requirements](../scripts/speech/requirements.txt) in `Speech/.venv`. A short silence sample verifies the actual mapping and output. The bundle excludes private models and licensed packs.

**AI services** use **Settings → Integrations → Nano Banana** or **Tripo**. The local settings file is `~/Library/Application Support/Humanoit/api-keys.json` on Mac and `%LOCALAPPDATA%\Humanoit\api-keys.json` on Windows. The file stores credentials as plain JSON under the local account. The settings API returns presence flags and permissions. A new key passes from its input field to the companion. It is never included in a project or the MCP instructions. If a paid request loses its response, check the provider before resubmitting.

**Photo nose matching** is off until you turn it on under **Settings → Integrations → Nano Banana**. When a dropped photo shows a front-facing close-up, the editor renders five candidate noses from the photo's camera for each of nose width, tip size and length. Each set of candidates differs only in that one feature. The editor then asks the model which candidate matches the photo, sending small grayscale crops. It asks twice, with the candidates in two different orders, and keeps an answer only when both picks agree. It makes at most six requests per drop and applies the result inside the same undo step as the rest of the match. Without the permission or a key, the toast says **Nose not fitted** with the reason. The model defaults to `gemini-3.6-flash`; set `FORMA_GEMINI_MATCH_MODEL` to override it.

Without a Gemini key, the comparison can run through the Civitai orchestrator and is billed in Buzz to your Civitai account. Sign in with the `civitai` CLI. Then start the Companion with `HUMANOIT_CIVITAI_CONFIG` set to the CLI's config file (`~/.config/civitai/config.yaml` on Linux, `~/Library/Application Support/civitai/config.yaml` on Mac), or with `HUMANOIT_CIVITAI_TOKEN` set. Setting `HUMANOIT_MATCH_PROVIDER=civitai` forces this route even when a Gemini key is set, and `HUMANOIT_CIVITAI_MATCH_MODEL` overrides the model (default `google/gemini-3.6-flash`). The Companion reads the token for each request and never refreshes it. The CLI's access token lasts about an hour, so run any `civitai` command, such as `civitai whoami`, to renew it. The token never reaches the editor page.

## Shared architecture

The [CLI installer](../companion/install.mjs) and optional native launchers start [one Node entry point](../companion/main.mjs). It reuses the editor's local middleware modules on a narrow set of authenticated routes. The [listener](../companion/server.mjs) binds only to `127.0.0.1:5868`. It exposes read-only access to exact catalogued pack files and accepts empty install requests for named packages. It has no general file, command or project endpoint. The site must run on a dedicated, trusted origin.

The [browser client](../src/platform/web/companion.js) waits for explicit use. An unpaired status request reveals the service identifier, protocol and support for remembering connections. Approval is a separate, non-embeddable loopback window. It validates the requested origin and uses a single-use challenge. The page verifies the popup, its origin and a random nonce. The grant is bound to the exact editor origin. The popup explicitly states when the grant can survive restarts. For a remembered connection, Companion stores the origin and a SHA-256 hash of the token in `~/Humanoit/PrivateAssets/Companion/connections.json`. This browser keeps the encrypted token in the site’s IndexedDB and checks it with Companion before use. Turning off remembering removes both saved records and leaves a temporary session in memory. Temporary sessions end on disconnect, page exit, Companion restart or after twelve hours. URLs and projects never include the grant. Approval grants the trusted editor access to all companion services, including provider settings. It does not authorize an MCP assistant to use them.

Preview workers use a dedicated [message channel](../src/platform/companion.js) to ask the owning tab for cloth jobs. The tab transfers the progress stream and keeps the grant. An automatic cache miss cannot open an installation dialog. [MCP](browser-and-mcp.md) has a separate one-time code and listener on port 5867, 15867 or 25867. The copied instructions include the installed executable and script paths, editor origin, selected port and guide URI. The agent gets only the editor tools exposed by the chosen session.

## Railway releases

Run the release from a trusted maintainer checkout on your own machine. The ordinary `build:web` and `dev` workflows stay self-contained. They never call Railway.

1. Install dependencies with `npm ci`. Run `npm run publish:companion -- --dry-run` to build and audit the release without contacting Railway.
2. The first time on a new computer, sign in with `railway login` and run `railway link --project Humanoit --environment production` in this checkout. The private [Railway bucket](https://docs.railway.com/storage-buckets) is named `companion`. Keep credentials out of files, including local dotenv files.
3. Run `npm run publish:companion`. The script builds for `https://humanoit.dev` and the supported localhost origins, audits the editor and ZIP, then reads credentials from the local Railway CLI into memory. It uploads only the versioned CLI ZIP, checks a fresh download against the local size and SHA-256, and prepares `output/railway/`. Repeating the command verifies an existing object instead of overwriting it. The script never deploys a website or changes DNS.
4. Run `npm run preview:railway` and open [the private preview](http://localhost:5872/editor). It serves the prepared editor on loopback and signs requests for that build’s ZIP. Restart the preview after publishing a new build. To test first use on a Mac with port 5868 free, run `node scripts/qa/companion-command.mjs --railway` in a second terminal.

The ZIP excludes native launchers, model packs, projects and credentials. Node.js and Python tools may add separate downloads. The editor manifest pins the release. A copied command always starts at the editor’s own address and follows at most one HTTPS redirect. The server generates a [five-minute download link](https://docs.railway.com/storage-buckets/uploading-serving) only for that manifest’s ZIP. Do not log or save signed URLs.

### Hosting the prepared editor

For a separately authorized site deployment, use only `output/railway/` as the Docker build context. It contains the Dockerfile, the server with its signer, the public editor files and the manifest. Keep the bucket private. Enable read-only credentials in Railway and reference them in the site service’s runtime variables. Use the bucket’s actual URL style, normally `virtual`.

| Service variable | Railway value |
| --- | --- |
| `AWS_ENDPOINT_URL` | `${{companion.ENDPOINT}}` |
| `AWS_S3_BUCKET_NAME` | `${{companion.BUCKET}}` |
| `AWS_DEFAULT_REGION` | `${{companion.REGION}}` |
| `AWS_S3_URL_STYLE` | `virtual` |
| `AWS_ACCESS_KEY_ID` | `${{companion.READ_ONLY_ACCESS_KEY_ID}}` |
| `AWS_SECRET_ACCESS_KEY` | `${{companion.READ_ONLY_SECRET_ACCESS_KEY}}` |

Keep previous versioned objects while earlier site builds are in use. A rollback uses the earlier site image with its matching manifest. The browser, installer and published source never need a Railway login.

For the official site, see [usage reporting](usage.md) for the persistent volume, dashboard password and launch checks. This configuration belongs to the web service only.

## Build and verify

Run `npm ci`. For a source preview, start `npm run companion` alongside `npm run preview:web` after building the web editor. The default allowed origins are HTTP on localhost or 127.0.0.1 at ports 5848, 5850 and 5872. An extra origin can be specified explicitly with `HUMANOIT_EDITOR_ORIGIN`.

The static site build creates the command-line package automatically. For a hosted build, replace the example origin with the dedicated site's exact HTTPS origin, excluding the path and trailing slash.

```sh
HUMANOIT_EDITOR_ORIGIN=https://editor.example npm run build:web
npm run preview:web
```

The web build stages only approved service files, dependencies and notices. It emits a versioned archive and a manifest under `output/web/companion/`. Serve these with the editor from the same origin. The browser constructs the command locally from its own origin and validated package metadata. The local `npm run dev` build clears any deployment-specific origin.

The separate `npm run build:companion` target still builds optional native launchers with pinned Node runtimes under `output/companion/`. The website does not include these. Set the deployed site's CSP to permit the loopback destinations in [the preview server](../deploy/web.mjs) and keep the approval popup's opener relationship intact.

Run `node --test tests/companion/*.test.mjs`, then `npm run test:packages` and `npm run test:web` sequentially. For the optional Chrome worker and provider tests set `COMPANION_BROWSER=1`. The web test uses isolated folders and needs free loopback port 5868 and an available MCP port. It runs native probes with sample data and does not submit paid jobs.

On macOS with the default local editor running and port 5868 free, run `node scripts/qa/companion-command.mjs`. This test checks the copied command against an independent local build, runs it in a temporary home, approves a test tab and stops at the download review. It then stops Companion, restarts the same release and verifies that the editor reconnects and reloads without a second approval.

To repeat the browser test with a trusted extracted native package, set `HUMANOIT_QA_RUNTIME` to its absolute runtime directory. On Mac this is `Humanoit Companion.app/Contents/Resources/runtime`. On Windows it is the extracted `Humanoit Companion` folder. Run `npm run test:web` from the checkout. The test starts both the service process and MCP server with the shipped Node executable while leaving the desktop launcher closed.

### Public release work

The optional native Mac builds use ad hoc signatures. Complete [Developer ID signing and notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) and test on clean Macs before distributing those launchers. The Windows package is a portable developer build. Verify setup, CPU and CUDA execution on Windows and prepare a signed launcher before a general release. Repeat the approval and download tests on the actual HTTPS origin. Complete the [asset and license review](../LICENSES.md) before publishing.
