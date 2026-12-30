# DINHDUY/dsh-tool-plugins

Plainmark (Markdown) editor: single in-place panel with continuous rendering and Markdown/HTML/PDF export

A pnpm workspace of DeepSeek Harness plugin bundles. Every folder under `plugins/` is an independent bundle package: it carries its own `package.json` (declaring `dsh.bundle.patch`), its `cordis.patch.yml`, and its sources.

## Install a plugin with DeepSeek Harness

Each plugin installs from this repository with the repository URL plus a `#path:` subdirectory spec:

1. Open DeepSeek Harness and go to **Plugins** (the Plugin Manager).
2. Choose **Add plugin** and paste the plugin's install spec:

   - **dsh-plugin-plainmark** v1.0.0 — `github:DINHDUY/dsh-tool-plugins#path:/plugins/dsh-plugin-plainmark`

   The plain repository URL https://github.com/DINHDUY/dsh-tool-plugins lists every plugin; the spec above selects one package inside the workspace.

3. When the install finishes, the plugin's rows are active and it is ready to use.

## Plugins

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
- .gitignore
- LICENSE
- pnpm-workspace.yaml
- README.md

## Working on this workspace

The repository is an official pnpm workspace: run `pnpm install` at the root to link every `plugins/*` package, and `pnpm -C plugins/<name> …` to work on one bundle.

## License

Released under the MIT.

---

Published with the DeepSeek Harness **plugin-publisher-v2** plugin.
