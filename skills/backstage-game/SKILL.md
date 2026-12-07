---
name: backstage-game
description: Build a Godot game feature from a game design document through independent design review, pinned engine and plugin selection, a prototype, a playable vertical slice, owner approval, implementation, real engine measurements, headless tests, and export validation. Use for Godot projects (project.godot or GDScript) — never for ordinary web or API work.
---

# Build a Godot game feature

## When to use

Designing, prototyping, or implementing gameplay, physics, terrain, voxel worlds, VFX, characters, game AI, game UI, audio, multiplayer, or a release export in a Godot project (`backstage profiles detect` reports `godot`). Game providers load only for these projects; a web or API project never gets them. Delegate plain API, database, UI, security, and test work inside a game to the matching Backstage workflow in the same task. Trailers and cinematics go to `backstage-creative-media`.

## Procedure

1. Route first: `backstage route "<request>"` picks the profile, stages, and review; `backstage workflows plan` shows the shared lifecycle before anything runs.
2. Start a design-gated task: `backstage workflows start game --scope "<feature or slice>" --criteria "<playable acceptance criterion>"`.
3. Write the game design document: genre and mechanics loop, player journeys and progression, target platforms and hardware, input and accessibility (remapping, subtitles, colour-blind safe cues, reduced motion), performance budget (default 60 FPS, adjusted by genre and target device; frame time, memory, and load time), art direction, scope, and the vertical slice. Use `backstage research` for sourced research when needed.
4. Get an independent design review of the document and architecture (scenes, systems, state, events, resource lifecycle, save data) through the Elephant-Goldfish workflow: a fresh-context reviewer, recorded with `backstage review record`. A review in the same session is not independent.
5. Select the engine version and providers. Check each with `backstage registry inspect <id>`, record the pinned engine, plugins, and export templates in a plugin lock and compatibility manifest, and check the OS, architecture, renderer, and export matrix and every asset license:

   | Provider | Use when | Caution |
   |---|---|---|
   | `godot` | Default game stack: scenes, scripts, rendering, editor, export | Verify the engine version and its export templates |
   | `jolt-physics` | Rigid bodies, collisions, 3D simulation | Godot 4.4+ has Jolt built in; use it, test joint and capability differences, add no duplicate plugin by default |
   | `terrain3d` | Heightmap terrain, large editable landscapes, terrain LOD | Needs Godot 4.6 or later |
   | `godot-voxel` | Caves, destructible terrain, chunked procedural worlds | Main edition needs a custom Godot build; the GDExtension edition (4.4.1+) is newer and less tested |
   | `effekseer`, `effekseer-godot4` | Complex real-time VFX when built-in particles are not enough | Effekseer master is a development branch, not a production build; the Godot plugin also needs its submodule revision |
   | `lemo-opuscar` | Intros, trailers, cinematic concepts | Media assets only; never a substitute for real-time game code |

   Terrain3D and Voxel Tools model different worlds. A hybrid world needs a deliberate compatibility spike, never both installed by default. Use Godot's built-in navigation, animation, and profiling where they are enough; evaluate optional tools (GUT or GdUnit4, RenderDoc, Tracy, Blender, and others) only after that check, and install none of them by default.
6. Build a prototype scene and the core mechanics, then the world, physics, VFX, and asset work the slice needs, with fixed seeds and recorded input for repeatable comparison.
7. Assemble the playable vertical slice. Run it natively. Never promise a web export before an export has been built and run: native extensions (GDExtension plugins such as Terrain3D) may not export to the web, so offer a native playable preview instead.
8. Put the approval packet in the task's preview directory (`backstage preview create --task <id> --title "<slice>" --template component --apply`, then add the design document, plugin lock, captures, and measurements). Show the owner the digest from `backstage workflows status <id>` and stop. The owner approves in their own terminal with `backstage workflows approve <id>`.
9. After approval, implement the full feature, then measure in the engine on the target devices: frame time, draw calls, memory, physics time, streaming, and load time. Run headless tests (`godot --headless`), smoke scenes, save and load, and gameplay tests with fixed seeds and inputs, and build and smoke-test each target export.
10. Get an independent implementation review, then complete with evidence.

## Gates and approvals

Mandatory `design` mode binds approval to the digest of every file in the preview directory; any change to the packet invalidates the approval. Report real engine measurements only, never example or estimated metrics, and state that the engine is not fully deterministic when you compare runs. Simulated player personas (`backstage simulation`, only when offered) are hypotheses; balance and behavior are validated through deterministic gameplay tests and human playtests. Asset, music, and font licenses must be verified before export.

## Evidence and exit criteria

Game design document, plugin lock and compatibility manifest, approved prototype or slice digest, scene and asset graph, license and attribution manifest, gameplay and headless test results, engine measurements against the budget on named hardware, and export evidence for each target platform (or a stated reason a target was not built).

## Upstream and local fallback

- Pinned upstream reference: `backstage registry inspect godot` (upstream content stays in its source repository). Providers: `backstage registry inspect jolt-physics`, `terrain3d`, `godot-voxel`, `effekseer`, `effekseer-godot4`.
- Local fallback: Write the design document, plugin lock, and test plan offline; operator-installed Godot runs the headless tests and exports. Without an installed engine, report every measurement and export as not run.
