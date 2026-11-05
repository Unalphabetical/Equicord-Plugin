/*
 * Equicord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { findGroupChildrenByChildId, NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { Menu, MessageStore, showToast, useState } from "@webpack/common";

const DEFAULT_NSFW_WORDS = [
    "nsfw", "sex", "porn", "hentai", "nude", "naked", "sexy", "lewd",
    "uncensored", "xxx", "erotica", "adult", "pussy", "dick", "breast",
    "boobs", "ass", "vaginal", "anal", "orgasm", "clitoris", "vulva",
    "masturbate", "fetish", "bdsm", "kink", "erotic", "boob", "breasts", "tits", "penis"
];

const MEDIA_EXT_REGEX = /\.(?:gif|mp4|webm|png|jpe?g|webp)$/i;
const URL_REGEX = /https?:\/\/[^\s<]+/gi;
const URL_SHAPE_REGEX = /^https?:\/\//i;
const EMOJI_ALT_REGEX = /^:[\w_]+:$/;
const DISCORD_INTERNAL_MEDIA_REGEX = /\/(?:emojis|stickers)\/|media\.discordapp\.net\/emojis|cdn\.discordapp\.com\/(?:emojis|stickers)/i;
const TARGET_DOMAINS_REGEX = /(?:tenor|giphy|klipy|fxtwitter|vxtwitter|fixupx|twittpr|twitter|x|twimg|reddit|redd\.it|vxreddit|rxddit|fxreddit)\.com|redd\.it/i;
const CLEAN_PATH_PARTS = new Set(["view", "media", "gifs", "giphy.gif", "tenor.gif", "klipy.gif", "tweet_video", "external", "https", "http"]);

interface BlacklistCache {
    initialized: boolean;
    customRaw: string;
    blockDefault: boolean;
    compiledRegex: RegExp | null;
    rawList: string[];
    slugSet: Set<string>;
}

const blacklistCache: BlacklistCache = {
    initialized: false,
    customRaw: "",
    blockDefault: true,
    compiledRegex: null,
    rawList: [],
    slugSet: new Set()
};

let blacklistVersion = 0;

function updateBlacklistCache(): BlacklistCache {
    const currentCustom = settings.store.customBlacklist || "";
    const currentDefault = settings.store.blockDefaultNsfw;

    if (
        blacklistCache.initialized &&
        blacklistCache.customRaw === currentCustom &&
        blacklistCache.blockDefault === currentDefault
    ) {
        return blacklistCache;
    }

    const list: string[] = [];
    if (currentDefault) {
        list.push(...DEFAULT_NSFW_WORDS);
    }

    if (currentCustom) {
        const custom = currentCustom
            .split(",")
            .map(w => w.trim().toLowerCase())
            .filter(Boolean);
        list.push(...custom);
    }

    const slugSet = new Set<string>();
    for (const item of list) {
        const slug = getSlugFromUrl(item) || item;
        if (slug) slugSet.add(slug.toLowerCase());
    }

    blacklistCache.initialized = true;
    blacklistCache.customRaw = currentCustom;
    blacklistCache.blockDefault = currentDefault;
    blacklistCache.rawList = list;
    blacklistCache.slugSet = slugSet;

    if (list.length === 0) {
        blacklistCache.compiledRegex = null;
    } else {
        const escaped = list.map(item => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        blacklistCache.compiledRegex = new RegExp(`\\b(?:${escaped.join("|")})\\b`, "i");
    }

    blacklistVersion++;
    return blacklistCache;
}

function isTargetMedia(url?: string, contentType?: string, embedType?: string): boolean {
    if (embedType === "gifv") return true;
    if (!url) return false;

    if (DISCORD_INTERNAL_MEDIA_REGEX.test(url)) return false;

    if (contentType === "image/gif" || contentType === "image/webp") return true;

    const lowerUrl = url.toLowerCase();
    if (lowerUrl.includes(".gif") || lowerUrl.includes(".webp") || lowerUrl.includes("format=gif") || lowerUrl.includes("format=webp")) {
        return true;
    }

    return TARGET_DOMAINS_REGEX.test(lowerUrl);
}

const slugCache = new Map<string, string>();
const SLUG_CACHE_MAX = 2000;

function getSlugFromUrl(urlStr: string): string {
    if (!urlStr) return "";

    const cached = slugCache.get(urlStr);
    if (cached !== undefined) return cached;

    const slug = computeSlugFromUrl(urlStr);

    if (slugCache.size >= SLUG_CACHE_MAX) {
        slugCache.delete(slugCache.keys().next().value);
    }
    slugCache.set(urlStr, slug);

    return slug;
}

function computeSlugFromUrl(urlStr: string): string {
    try {
        let url = new URL(urlStr);
        let lowerHost = url.hostname.toLowerCase();

        if (lowerHost.includes("discordapp.net") || lowerHost.includes("discordapp.com")) {
            const rawPath = url.pathname + url.search;
            const targetUrlMatch = rawPath.match(/https?:\/\/.+/i) || rawPath.match(/https?\/.+/i);
            if (targetUrlMatch) {
                let targetUrl = targetUrlMatch[0];
                if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
                    targetUrl = targetUrl.replace(/^https?\/+/i, "https://");
                }
                return getSlugFromUrl(targetUrl);
            }
        }

        const decoded = decodeURIComponent(url.pathname);
        const parts = decoded.split("/").filter(Boolean);

        if (/twitter|x\.com|twimg|fixupx|twittpr/i.test(lowerHost)) {
            const statusIdx = parts.indexOf("status");
            if (statusIdx !== -1 && parts[statusIdx + 1]) {
                return parts[statusIdx + 1].split("?")[0].split("#")[0].toLowerCase();
            }
            if (parts.length > 0) {
                return parts[parts.length - 1].replace(MEDIA_EXT_REGEX, "").toLowerCase();
            }
        }

        if (/reddit|redd\.it|vxreddit|rxddit|fxreddit/i.test(lowerHost)) {
            const commentsIdx = parts.indexOf("comments");
            if (commentsIdx !== -1 && parts[commentsIdx + 1]) {
                return parts[commentsIdx + 1].split("?")[0].split("#")[0].toLowerCase();
            }
            if (parts.length > 0) {
                return parts[parts.length - 1].replace(MEDIA_EXT_REGEX, "").toLowerCase();
            }
        }

        const cleanParts = parts.filter(p => !CLEAN_PATH_PARTS.has(p.toLowerCase()));

        const slugPart = cleanParts.find(p => p.includes("-") || p.includes("_"));
        if (slugPart) {
            return slugPart
                .replace(MEDIA_EXT_REGEX, "")
                .replace(/-gif(-\d+)?$/i, "")
                .toLowerCase();
        }

        if (cleanParts.length > 0) {
            return cleanParts[cleanParts.length - 1].replace(MEDIA_EXT_REGEX, "").toLowerCase();
        }
    } catch {}
    return "";
}

function isTextBlacklisted(text?: string): boolean {
    if (!text) return false;
    const { compiledRegex, slugSet } = updateBlacklistCache();
    if (!compiledRegex && slugSet.size === 0) return false;

    const cleanedText = text.toLowerCase();

    if (compiledRegex && compiledRegex.test(cleanedText)) return true;

    if (slugSet.size === 0) return false;

    if (!URL_SHAPE_REGEX.test(cleanedText)) return false;

    const urlMatches = cleanedText.match(URL_REGEX);
    if (urlMatches) {
        for (const urlStr of urlMatches) {
            if (isTargetMedia(urlStr)) {
                const slug = getSlugFromUrl(urlStr);
                if (slug && slugSet.has(slug)) return true;
            }
        }
        return false;
    }

    const directSlug = getSlugFromUrl(cleanedText);
    return !!directSlug && slugSet.has(directSlug);
}

function blacklistGif(props: any) {
    const url = props.original || props.src || props.url;
    if (!url) return;

    const slugsToAdd: string[] = [];
    const slug = getSlugFromUrl(url);
    if (slug) slugsToAdd.push(slug);

    if (props.message?.content) {
        const urlMatches = props.message.content.match(URL_REGEX);
        if (urlMatches) {
            for (const u of urlMatches) {
                const s = getSlugFromUrl(u);
                if (s && !slugsToAdd.includes(s)) slugsToAdd.push(s);
            }
        }
    }

    if (slugsToAdd.length === 0) {
        showToast({ text: "Failed to extract GIF identifier.", variant: "critical" });
        return;
    }

    const currentList = settings.store.customBlacklist || "";
    const listSet = new Set(currentList.split(",").map(w => w.trim()).filter(Boolean));

    let addedCount = 0;
    for (const s of slugsToAdd) {
        if (!listSet.has(s)) {
            listSet.add(s);
            addedCount++;
        }
    }

    if (addedCount === 0) {
        showToast({ text: `"${slugsToAdd.join(", ")}" already blacklisted.`, variant: "success" });
        return;
    }

    settings.store.customBlacklist = Array.from(listSet).join(", ");
    MessageStore?.emitChange?.();
    showToast({ text: `Blacklisted: ${slugsToAdd.join(", ")}`, variant: "success" });
}

function unblacklistGif(url: string) {
    const slug = getSlugFromUrl(url);
    if (!slug) return;

    const currentList = settings.store.customBlacklist || "";
    const filteredArray = currentList
        .split(",")
        .map(w => w.trim())
        .filter(w => Boolean(w) && w !== slug);

    settings.store.customBlacklist = filteredArray.join(", ");
    MessageStore?.emitChange?.();
    showToast({ text: `Unblacklisted GIF: "${slug}"`, variant: "success" });
}

export function BlacklistedGifsViewer() {
    const [input, setInput] = useState("");
    const [keywords, setKeywords] = useState<string[]>(() => {
        return (settings.store.customBlacklist || "")
            .split(",")
            .map(w => w.trim())
            .filter(Boolean);
    });

    const syncKeywordsFromStore = () => {
        const fromStore = (settings.store.customBlacklist || "")
            .split(",")
            .map(w => w.trim())
            .filter(Boolean);

        if (fromStore.join(",") !== keywords.join(",")) {
            setKeywords(fromStore);
        }
    };

    const updateBlacklist = (newKeywords: string[]) => {
        settings.store.customBlacklist = newKeywords.join(", ");
        setKeywords(newKeywords);
        MessageStore?.emitChange?.();
    };

    const handleAdd = () => {
        const trimmed = input.trim().toLowerCase();
        if (!trimmed) return;
        const extracted = getSlugFromUrl(trimmed) || trimmed;
        if (keywords.includes(extracted)) {
            showToast({ text: `"${extracted}" is already blacklisted.`, variant: "success" });
            return;
        }

        updateBlacklist([...keywords, extracted]);
        setInput("");
        showToast({ text: `Added "${extracted}" to blacklist.`, variant: "success" });
    };

    const handleRemove = (word: string) => {
        updateBlacklist(keywords.filter(w => w !== word));
        showToast({ text: `Removed "${word}" from blacklist.`, variant: "success" });
    };

    return (
        <div className="vc-gif-blacklist-settings-panel" onMouseEnter={syncKeywordsFromStore}>
            <div className="vc-gif-blacklist-settings-title">
                Manage Custom Blacklisted Keywords & Slugs
            </div>
            {keywords.length === 0 ? (
                <div className="vc-gif-blacklist-settings-empty">
                    No custom blacklisted GIFs yet. Add keywords below or right-click any GIF to blacklist it.
                </div>
            ) : (
                <div className="vc-gif-blacklist-settings-chips">
                    {keywords.map(word => (
                        <div key={word} className="vc-gif-blacklist-settings-chip">
                            <span className="vc-gif-blacklist-settings-chip-text">{word}</span>
                            <button
                                className="vc-gif-blacklist-settings-chip-remove"
                                onClick={() => handleRemove(word)}
                            >
                                ✕
                            </button>
                        </div>
                    ))}
                </div>
            )}
            <div className="vc-gif-blacklist-settings-input-container">
                <input
                    type="text"
                    className="vc-gif-blacklist-settings-input"
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    placeholder="Enter GIF slug or keyword (e.g. funny-dancing-cat)"
                    onKeyDown={e => {
                        if (e.key === "Enter") handleAdd();
                    }}
                />
                <button
                    className="vc-gif-blacklist-settings-add-btn"
                    onClick={handleAdd}
                >
                    Add
                </button>
            </div>
        </div>
    );
}

const settings = definePluginSettings({
    blockDefaultNsfw: {
        type: OptionType.BOOLEAN,
        displayName: "Block Default NSFW",
        description: "Block common NSFW/suggestive keywords by default",
        default: true
    },
    placeholderInsteadOfHide: {
        type: OptionType.BOOLEAN,
        description: "Show a placeholder instead of hiding the GIF completely",
        default: false
    },
    customBlacklist: {
        type: OptionType.STRING,
        description: "Custom blacklist keywords (comma-separated raw text)",
        default: "",
        hidden: true
    },
    blacklistViewer: {
        type: OptionType.COMPONENT,
        component: BlacklistedGifsViewer
    }
});

function GifWrapper({ element, props, plugin }: { element: any; props: any; plugin: any; }) {
    if (plugin.shouldBlockGif(props)) {
        if (settings.store.placeholderInsteadOfHide) {
            return (
                <div className="vc-gif-blacklist-placeholder">
                    Blocked GIF
                </div>
            );
        }
        return <div className="vc-gif-blacklist-hidden-media" style={{ display: "none" }} />;
    }

    return element;
}

function hasBlacklistMenuItem(children: any[], slug?: string): boolean {
    if (!Array.isArray(children)) return false;
    for (const child of children) {
        if (!child) continue;
        const id = child.props?.id ?? child.id;
        if (typeof id === "string" && id.startsWith("vc-gif-blacklist-")) {
            return true;
        }
        if (child.props?.children) {
            const sub = Array.isArray(child.props.children) ? child.props.children : [child.props.children];
            if (hasBlacklistMenuItem(sub, slug)) return true;
        }
    }
    return false;
}

// 1. Message Context Menu Patch
const messageContextMenuPatch: NavContextMenuPatchCallback = (children, props) => {
    if (hasBlacklistMenuItem(children)) return;

    const mediaUrls: string[] = [];
    const clickedUrl = props?.itemHref ?? props?.itemSrc ?? props?.src;

    if (clickedUrl && isTargetMedia(clickedUrl)) {
        mediaUrls.push(clickedUrl);
    }

    const message = props?.message;
    if (message) {
        if (message.attachments) {
            for (const att of message.attachments) {
                if (att.url && isTargetMedia(att.url, att.content_type) && !mediaUrls.includes(att.url)) {
                    mediaUrls.push(att.url);
                }
            }
        }
        if (message.embeds) {
            for (const emb of message.embeds) {
                if (emb.url && isTargetMedia(emb.url, undefined, emb.type) && !mediaUrls.includes(emb.url)) {
                    mediaUrls.push(emb.url);
                }
            }
        }
    }

    if (mediaUrls.length === 0) return;

    const slugMap = new Map<string, string>();
    for (const url of mediaUrls) {
        const slug = getSlugFromUrl(url);
        if (slug && !slugMap.has(slug)) {
            slugMap.set(slug, url);
        }
    }

    if (slugMap.size === 0) return;

    // If the user right-clicked a specific image/link, prioritize that singular clicked media slug
    if (clickedUrl) {
        const clickedSlug = getSlugFromUrl(clickedUrl);
        if (clickedSlug && slugMap.has(clickedSlug)) {
            const targetUrl = slugMap.get(clickedSlug)!;
            slugMap.clear();
            slugMap.set(clickedSlug, targetUrl);
        }
    }

    // Filter out raw media CDN filenames (e.g. twimg, redd.it) if a canonical post/status ID slug is present
    if (slugMap.size > 1) {
        const hasCanonicalPostId = Array.from(slugMap.values()).some(url => url.includes("/status/") || url.includes("/comments/"));
        if (hasCanonicalPostId) {
            for (const [slug, url] of slugMap.entries()) {
                if (!url.includes("/status/") && !url.includes("/comments/")) {
                    slugMap.delete(slug);
                }
            }
        }
    }

    const { slugSet } = blacklistCache;
    const group = findGroupChildrenByChildId("copy-link", children) ??
                  findGroupChildrenByChildId("copy-native-link", children);

    if (group && hasBlacklistMenuItem(group)) return;

    const newMenuItems: any[] = [];
    for (const [slug, url] of slugMap.entries()) {
        const isBlocked = slugSet.has(slug);
        const label = slugMap.size > 1
            ? (isBlocked ? `Unblacklist GIF "${slug}"` : `Blacklist GIF "${slug}"`)
            : (isBlocked ? "Unblacklist GIF" : "Blacklist GIF");

        newMenuItems.push(
            <Menu.MenuItem
                id={`vc-gif-blacklist-msg-item-${slug}`}
                label={label}
                action={() => {
                    if (isBlocked) {
                        unblacklistGif(url);
                    } else {
                        blacklistGif({ src: url });
                    }
                }}
            />
        );
    }

    if (newMenuItems.length === 0) return;

    if (group) {
        group.push(...newMenuItems);
    } else {
        children.push(
            <Menu.MenuGroup key="vc-gif-blacklist-msg-group">
                {newMenuItems}
            </Menu.MenuGroup>
        );
    }
};

// 2. Image Context Menu Patch
const imageContextMenuPatch: NavContextMenuPatchCallback = (children, props) => {
    if (hasBlacklistMenuItem(children)) return;

    const src = props?.src ?? props?.itemSrc;
    if (!src || !isTargetMedia(src)) return;

    const slug = getSlugFromUrl(src);
    if (!slug) return;

    const group = findGroupChildrenByChildId("copy-native-link", children);
    if (group && hasBlacklistMenuItem(group)) return;

    const isBlocked = blacklistCache.slugSet.has(slug);

    const menuItem = (
        <Menu.MenuItem
            id={`vc-gif-blacklist-image-item-${slug}`}
            label={isBlocked ? "Unblacklist GIF" : "Blacklist GIF"}
            action={() => {
                if (isBlocked) {
                    unblacklistGif(src);
                } else {
                    blacklistGif({ src });
                }
            }}
        />
    );

    if (group) {
        group.push(menuItem);
    } else {
        children.push(
            <Menu.MenuGroup key="vc-gif-blacklist-image-group">
                {menuItem}
            </Menu.MenuGroup>
        );
    }
};

// 3. Attachment Context Menu Patch
const attachmentLinkContextMenuPatch: NavContextMenuPatchCallback = (children, props) => {
    if (hasBlacklistMenuItem(children)) return;

    const url = props?.attachmentUrl;
    if (!url || !isTargetMedia(url)) return;

    const slug = getSlugFromUrl(url);
    if (!slug) return;

    const group = findGroupChildrenByChildId("copy-link", children) ??
                  findGroupChildrenByChildId("copy-native-link", children);
    if (group && hasBlacklistMenuItem(group)) return;

    const isBlocked = blacklistCache.slugSet.has(slug);

    const menuItem = (
        <Menu.MenuItem
            id={`vc-gif-blacklist-attachment-item-${slug}`}
            label={isBlocked ? "Unblacklist GIF" : "Blacklist GIF"}
            action={() => {
                if (isBlocked) {
                    unblacklistGif(url);
                } else {
                    blacklistGif({ src: url });
                }
            }}
        />
    );

    if (group) {
        group.push(menuItem);
    } else {
        children.push(
            <Menu.MenuGroup key="vc-gif-blacklist-attachment-group">
                {menuItem}
            </Menu.MenuGroup>
        );
    }
};

// 4. GIF Picker Context Menu
function gifPickerContextMenu(instance: any) {
    const item = instance?.props?.item;
    const src = item?.src || item?.url;
    if (!src) return;

    const slug = getSlugFromUrl(src);
    if (!slug) return;

    const isBlocked = blacklistCache.slugSet.has(slug);

    return (
        <Menu.MenuGroup key="gif-blacklist-picker-group">
            <Menu.MenuItem
                id="vc-gif-blacklist-picker-item"
                label={isBlocked ? "Unblacklist GIF" : "Blacklist GIF"}
                action={() => {
                    if (isBlocked) {
                        unblacklistGif(src);
                    } else {
                        blacklistGif({ src });
                    }
                }}
            />
        </Menu.MenuGroup>
    );
}

const messageDecisionCache = new WeakMap<object, { version: number; hidden: boolean; }>();
const embedDecisionCache = new WeakMap<object, { version: number; blocked: boolean; }>();
const attachmentDecisionCache = new WeakMap<object, { version: number; blocked: boolean; }>();

const gifDecisionCache = new Map<string, { version: number; blocked: boolean; }>();
const GIF_CACHE_MAX = 2000;

export default definePlugin({
    name: "GIFBlacklist",
    description: "Allows you to blacklist GIFs, WebP images, Twitter/X media links, and Reddit posts from showing up in chat and the GIF picker.",
    authors: [Devs.Randy0051],
    tags: ["Media", "Privacy", "Chat"],
    settings,

    patches: [
        {
            find: "`forum-post-action-bar-",
            replacement: [
                {
                    match: /(?<=\);)(let \i=null,\i=\[\],\i=(\i))/,
                    replace: "$2=$self.filterMessageStream($2);$1"
                }
            ]
        },
        {
            find: "renderEmbeds(",
            replacement: {
                match: /(renderEmbeds\((\i)\){)(.+?embeds\.map\(\((\i),\i\)?=>{)/,
                replace: (_, rest1, message, rest2, embed) =>
                    `${rest1}const blacklistMessage=${message};${rest2}if($self.shouldBlockEmbed(${embed}))return $self.renderPlaceholderEmbed();`
            }
        },
        {
            find: "}renderStickersAccessories(",
            replacement: [
                {
                    match: /renderAttachments\(\i\){.+?{attachments:(\i).+?;/,
                    replace: (m, attachments) => `${m}${attachments}=$self.filterAttachments(${attachments});`
                }
            ]
        },
        {
            find: ".modalContext})};",
            replacement: {
                match: /return\s*(.{0,10}\.jsx.{0,70}isWindowFocused[^{}]*\}\))/,
                replace: "return $self.wrapGif($1, e)"
            }
        },
        {
            find: "#{intl::GIF}",
            replacement: [
                {
                    match: /alt:(\i)=(\i\.\i\.string\(\i\.\i#{intl::GIF}\))(?=,[^}]*\}=(\i))([\s\S]+?return\s*)(.{0,10}\.jsx.{0,300}isWindowFocused[^{}]*\}\))/,
                    replace: "alt_$$:$1=$self.altify($3)||$2$4$self.wrapGif($5, $3)"
                }
            ]
        }
    ],

    contextMenus: {
        "message": messageContextMenuPatch,
        "image-context": imageContextMenuPatch,
        "attachment-link-context": attachmentLinkContextMenuPatch
    },

    gifPickerContextMenu,

    filterMessageStream(channelStream: any[]) {
        if (!channelStream || settings.store.placeholderInsteadOfHide) return channelStream;

        return channelStream.filter(item => {
            if (!item) return true;

            const message = item.content ?? item.message;
            if (message && typeof message === "object" && this.shouldHideMessage(message)) {
                return false;
            }

            if (item.type === "MESSAGE_GROUP_BLOCKED" || item.type === "MESSAGE_GROUP_IGNORED") {
                if (Array.isArray(item.content)) {
                    item.content = item.content.filter((subItem: any) => {
                        const subMsg = subItem?.content ?? subItem?.message ?? subItem;
                        return !subMsg || !this.shouldHideMessage(subMsg);
                    });
                    return item.content.length > 0;
                }
            }
            return true;
        });
    },

    shouldHideMessage(message: any): boolean {
        if (!message || typeof message !== "object") return false;
        updateBlacklistCache();

        const cached = messageDecisionCache.get(message);
        if (cached && cached.version === blacklistVersion) return cached.hidden;

        const hidden = this.computeShouldHideMessage(message);
        messageDecisionCache.set(message, { version: blacklistVersion, hidden });
        return hidden;
    },

    computeShouldHideMessage(message: any): boolean {
        // 1. Message text content
        if (message.content) {
            const urlMatches = message.content.match(URL_REGEX);
            if (urlMatches) {
                for (const urlStr of urlMatches) {
                    if (isTargetMedia(urlStr) && isTextBlacklisted(urlStr)) {
                        return true;
                    }
                }
            }
        }

        // 2. Attachments
        if (message.attachments) {
            for (const att of message.attachments) {
                const attUrls = [att.url, att.proxy_url].filter(Boolean);
                if (attUrls.some(u => isTargetMedia(u, att.content_type))) {
                    const shouldBlock = attUrls.some(u => isTextBlacklisted(u)) ||
                                        isTextBlacklisted(att.filename) ||
                                        isTextBlacklisted(att.description);
                    if (shouldBlock) return true;
                }
            }
        }

        // 3. Embeds
        if (message.embeds) {
            for (const emb of message.embeds) {
                const urls = [
                    emb.url,
                    emb.image?.url,
                    emb.image?.proxyURL,
                    emb.video?.url,
                    emb.video?.proxyURL,
                    emb.thumbnail?.url,
                    emb.thumbnail?.proxyURL
                ].filter(Boolean);

                const isTarget = emb.type === "gifv" || urls.some(u => isTargetMedia(u, undefined, emb.type));
                if (isTarget) {
                    const shouldBlock = urls.some(u => isTextBlacklisted(u)) ||
                                        isTextBlacklisted(emb.title) ||
                                        isTextBlacklisted(emb.description) ||
                                        isTextBlacklisted(emb.author?.name) ||
                                        isTextBlacklisted(emb.provider?.name);
                    if (shouldBlock) return true;
                }
            }
        }

        return false;
    },

    shouldBlockEmbed(embed: any): boolean {
        if (!embed || typeof embed !== "object") return false;
        updateBlacklistCache();

        const cached = embedDecisionCache.get(embed);
        if (cached && cached.version === blacklistVersion) return cached.blocked;

        const blocked = this.computeShouldBlockEmbed(embed);
        embedDecisionCache.set(embed, { version: blacklistVersion, blocked });
        return blocked;
    },

    computeShouldBlockEmbed(embed: any): boolean {
        const urls = [
            embed.url,
            embed.image?.url,
            embed.image?.proxyURL,
            embed.video?.url,
            embed.video?.proxyURL,
            embed.thumbnail?.url,
            embed.thumbnail?.proxyURL
        ].filter(Boolean);

        const isTarget = embed.type === "gifv" || urls.some(u => isTargetMedia(u, undefined, embed.type));
        if (!isTarget) return false;

        return urls.some(u => isTextBlacklisted(u)) ||
               isTextBlacklisted(embed.title) ||
               isTextBlacklisted(embed.description);
    },

    shouldBlockGif(props: any): boolean {
        if (!props) return false;
        const url = props.original || props.src;
        if (!url || !isTargetMedia(url)) return false;

        const { alt } = props;
        if (typeof alt === "string" && EMOJI_ALT_REGEX.test(alt)) return false;

        updateBlacklistCache();

        const cacheKey = `${url}\u0000${typeof alt === "string" ? alt : ""}`;
        const cached = gifDecisionCache.get(cacheKey);
        if (cached && cached.version === blacklistVersion) return cached.blocked;

        const blocked = isTextBlacklisted(url) || (typeof alt === "string" && !alt.startsWith(":") && isTextBlacklisted(alt));

        if (gifDecisionCache.size >= GIF_CACHE_MAX) {
            gifDecisionCache.delete(gifDecisionCache.keys().next().value);
        }
        gifDecisionCache.set(cacheKey, { version: blacklistVersion, blocked });

        return blocked;
    },

    filterAttachments(attachments: any[]) {
        if (!attachments) return attachments;
        updateBlacklistCache();

        return attachments.filter(attachment => {
            if (!isTargetMedia(attachment.url, attachment.content_type)) return true;

            const cached = attachmentDecisionCache.get(attachment);
            if (cached && cached.version === blacklistVersion) return !cached.blocked;

            const blocked = isTextBlacklisted(attachment.url) ||
                                isTextBlacklisted(attachment.filename) ||
                                isTextBlacklisted(attachment.description);
            attachmentDecisionCache.set(attachment, { version: blacklistVersion, blocked });
            return !blocked;
        });
    },

    altify(props: any) {
        props.alt ??= "GIF";
        if (props.alt !== "GIF") return props.alt;

        let url: string = props.original || props.src;
        try {
            url = decodeURI(url);
        } catch { }

        let name = url
            .slice(url.lastIndexOf("/") + 1)
            .replace(/\d/g, "")
            .replace(/.gif$/, "")
            .split(/[,\-_ ]+/g)
            .slice(0, 20)
            .join(" ");

        if (name.length > 300) {
            name = name.slice(0, 300) + "...";
        }

        if (name) props.alt += ` - ${name}`;
        return props.alt;
    },

    wrapGif(element: any, props: any) {
        return <GifWrapper element={element} props={props} plugin={this} />;
    },

    renderPlaceholderEmbed() {
        if (settings.store.placeholderInsteadOfHide) {
            return (
                <div className="vc-gif-blacklist-placeholder">
                    Blocked GIF
                </div>
            );
        }
        return <div className="vc-gif-blacklist-hidden-media" style={{ display: "none" }} />;
    }
});