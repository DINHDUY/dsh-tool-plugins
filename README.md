# DINHDUY/dsh-tool-plugins

Publishes one or more local DeepSeek Harness plugin folders to a single GitHub repository laid out as an official pnpm workspace (plugins/<name>/ per bundle), which anyone can install with the repository URL plus a subdirectory spec.

A pnpm workspace of DeepSeek Harness plugin bundles. Every folder under `plugins/` is an independent bundle package: it carries its own `package.json` (declaring `dsh.bundle.patch`), its `cordis.patch.yml`, and its sources.

## Install a plugin with DeepSeek Harness

Each plugin installs from this repository with the repository URL plus a `#path:` subdirectory spec:

1. Open DeepSeek Harness and go to **Plugins** (the Plugin Manager).
2. Choose **Add plugin** and paste the plugin's install spec:

   - **@local/plugin-publisher-v2** v2.0.0 — `github:DINHDUY/dsh-tool-plugins#path:/plugins/plugin-publisher-v2`
   - **dsh-plugin-plainmark** v1.0.0 — `github:DINHDUY/dsh-tool-plugins#path:/plugins/dsh-plugin-plainmark`

   The plain repository URL https://github.com/DINHDUY/dsh-tool-plugins lists every plugin; the spec above selects one package inside the workspace.

3. When the install finishes, the plugin's rows are active and it is ready to use.

## Plugins

### @local/plugin-publisher-v2 v2.0.0

Publishes one or more local DeepSeek Harness plugin folders to a single GitHub repository laid out as an official pnpm workspace (plugins/<name>/ per bundle), which anyone can install with the repository URL plus a subdirectory spec.

- **Directory:** `plugins/plugin-publisher-v2/`
- **Type:** Web panel bundle (Host + Client)
- **Install:** `github:DINHDUY/dsh-tool-plugins#path:/plugins/plugin-publisher-v2`

### dsh-plugin-plainmark v1.0.0

Plainmark (Markdown) editor: single in-place panel with continuous rendering and Markdown/HTML/PDF export

- **Directory:** `plugins/dsh-plugin-plainmark/`
- **Type:** Web panel bundle (Host + Client)
- **Install:** `github:DINHDUY/dsh-tool-plugins#path:/plugins/dsh-plugin-plainmark`

## Workspace layout

- plugins/
  - dsh-plugin-plainmark/
    - locale/
      - en.json
      - zh.json
    - client.js
    - client.katex.js
    - client.mermaid.js
    - cordis.patch.yml
    - icon.svg
    - index.js
    - LICENSE-katex.txt
    - LICENSE-mermaid.txt
    - package.json
  - plugin-publisher-v2/
    - locale/
      - en.json
      - zh.json
    - src/
      - bundle-scan.js
      - config-schema.js
      - github.js
      - publisher.js
      - repo-content.js
      - settings-store.js
    - client.js
    - cordis.patch.yml
    - icon.svg
    - index.js
    - package.json
- .gitignore
- pnpm-workspace.yaml
- README.md

## Working on this workspace

The repository is an official pnpm workspace: run `pnpm install` at the root to link every `plugins/*` package, and `pnpm -C plugins/<name> …` to work on one bundle.

---

Published with the DeepSeek Harness **plugin-publisher-v2** plugin.
