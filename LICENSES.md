# Humanoit licenses

The [MIT License](LICENSE) covers original Humanoit code and documentation, including the editor and Companion. It also covers the three Soft Porcelain v1 texture maps listed below. For these maps, “Software” in the license includes the PNG files. Keep the copyright and permission notices when distributing copies or substantial portions of the code or maps.

Except for the three Soft Porcelain maps, the grant excludes models, data, artwork and media. It also excludes third-party material, branding, private inputs and material pending rights review. Check the terms below for each component you use or distribute, including any assets embedded in an export. See the [editor credits](public/licenses/index.html) for the notices included in the web build.

## Code and runtimes supplied with the editor

| Component and scope | License or notice |
| --- | --- |
| NixieFX controls in `src/app/nixie/` | [NixieFX MIT license](public/licenses/NixieFX.txt) |
| AnyHair solver in `public/hair-solver/`, plus `alembicExport.ts` and `types.ts` in `src/hair-studio/` | [Apache 2.0](public/hair-solver/LICENSE) and [DSH Studio notice](public/hair-solver/NOTICE.txt) |
| MediaPipe Tasks Vision and browser WebAssembly dependencies | [MediaPipe](public/licenses/MediaPipe.txt) and [native dependencies](public/licenses/Native-Web.txt) |
| Scattering in `src/precision/` | [Separable SSS](public/licenses/SeparableSSS.txt) |
| Bundled packages and fonts | [Dependency licenses](public/licenses/Dependencies.txt) |

Companion includes dependency notices in `mcp/Dependencies.txt`, including the MIT and zlib notices for the pako compressor. Archives that bundle Node.js also include `bin/LICENSE`.

## Local inputs

| Package or input | License or notice |
| --- | --- |
| Humanoit Starter v3 | Built-in Humanoit preset code for Petite, Neutral, 32 clothing presets and six After Hours looks. Character data and optional fabric maps remain separate. |
| Silver jewelry v1 | Included procedural accessory recipes and editor previews. The reference photograph and character data are excluded. User-created packages retain their own terms. |
| Sora 05 v1 | Humanoit face controls and appearance maps, including generated lip detail. No reference photographs, preview, project or character mesh. See [content terms](public/licenses/index.html#library). |
| Shadow Blonde · Layered Waves v1 | Humanoit procedural curves, artist edits and mannequin preview. The original strand file was reproduced from authored lock paths without the portrait solver. See [content terms](public/licenses/index.html#library). |
| Soft Porcelain v1 | [MIT License](LICENSE) for `color.png`, `gray.png` and `normal.png` in `Addons/skin/porcelain/`. You may use, modify and redistribute these maps, including commercially and outside Humanoit. The reference photo and character model are excluded. |
| Character models, rig data and textures | [Publisher terms](public/licenses/Unreal-Engine.txt) and [OpenRigLogic license](public/licenses/OpenRigLogic.txt) for the corresponding components. |
| Momentum Human Rig, pose data and studio maps | [Apache 2.0](public/body/LICENSE.txt) and [Meta notice](public/body/NOTICE.txt) |
| Photo hair generation with SAFE-Hair | The [model and reference data licenses](public/licenses/SAFE-Hair.txt) limit this combination to internal noncommercial research. Companion downloads these inputs separately. |
| Face, pose and hand landmark models, hair and person segmentation models | [MediaPipe model sources and notices](public/licenses/MediaPipe.txt) |
| Locally converted facial anatomy | [BodyParts3D, CC BY 4.0](public/licenses/BodyParts3D.txt) · [20130619 archive](https://dbarchive.biosciencedbc.jp/data/bodyparts3d/20130619/) |
| Locally converted mouth-part parser (photo match) | [EasyPortrait licence](public/licenses/EasyPortrait.txt) · [source](https://github.com/hukenovs/easyportrait) |
| Locally converted lip detail | [Infinite 3D Head Scan, CC BY 3.0](public/licenses/LipScan.txt) |
| Local Stocking detail package in `Addons/stockings` and associated behavior | Adapted from Sakura Rabbit’s updated Stocking Tears project. Sources include `Wazi_Normal_Tension.psd`, `Fabric_Linen_Normal.png`, the `Resources/dong` stocking masks, the pull and contour scripts and the tear and fabric shaders. Third-party material. Distribution pending review. |
| Local After Hours textile detail v1 in `Addons/textiles` | Private material maps generated with Google Nano Banana from user-provided fabric samples. [Gemini API terms](https://ai.google.dev/gemini-api/terms) and the source owners’ rights apply. The references, generated images and derivatives have no redistribution clearance and are excluded from the source, web build and Companion installer. |
| MetaHuman Speech models and face mapping | Check the agreement supplied with the local speech package, including [publisher terms](public/licenses/Unreal-Engine.txt) for covered technology. |
| Cloth baking | The separately installed [NeDO Blender integration](https://github.com/Ni-zav/nedo-blender/blob/50feb2ca5fa6e9c20010ca0a78c32f7b3c757720/THIRD_PARTY_NOTICES.md) uses GPL-3.0-or-later and documents Apache-2.0 upstream components. [NeDO-Metal](https://github.com/eDeveloperOZ/NeDO-Metal/blob/6322482fb651c9f0c5016c982587b8d3acc442a2/LICENSE) uses Apache 2.0. |
