# Equicord Plugin

A collection of custom plugins for [Equicord](https://github.com/Equicord/Equicord), a Discord client mod. Each plugin lives in its own folder under the repository root and can be installed individually.

## Plugins

| Plugin | Description |
| --- | --- |
| [GIFBlacklist](gifBlacklist) | Blacklist GIFs, WebP images, Twitter/X media links, and Reddit posts from chat and the GIF picker. Includes default NSFW keyword blocking, custom slug blacklists, and right-click context menu actions. |

## Repository structure

```
Equicord Plugin/
├── <plugin-name>/
│   ├── index.tsx      # Plugin entry point (Equicord plugin API)
│   └── styles.css     # Optional styles
└── README.md
```

## Installing a plugin

1. Clone or download this repository.
2. Copy the plugin's folder (e.g. `gifBlacklist`) into `src/plugins/` in your Equicord source tree.
3. Add the plugin's name (e.g. `"gifBlacklist"`) to the `plugins` list in `src/plugins/index.ts`.
4. Build Equicord as usual — each installed plugin appears under **Settings → Plugins**.

## Contributing

Want to add a plugin to this repository?

1. Create a folder named after the plugin, with an `index.tsx` entry point following the Equicord plugin API.
2. Add a row to the plugins table in this README.
3. Open a pull request.

## License

[GPL-3.0-or-later](https://www.gnu.org/licenses/gpl-3.0.html), matching the Equicord codebase these plugins are built against.
