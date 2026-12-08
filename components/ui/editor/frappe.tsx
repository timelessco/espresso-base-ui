"use client"

// The document as Frappe's editors keep it: frappe-ui's RichTextKit, and
// Frappe Writer's own blocks over it. `RichTextKit.configure({ format:
// "frappe" })` lays these down in place of the kit's own, each block under
// the name and with the attributes a stored Frappe document carries, so a
// document written in the one opens in the other with nothing lost — a
// stored document is read block by block, and a block the reader does not
// know is dropped.
//
// The toolbars, the grips, the menus and the media chrome are the kit's
// own: the commands they call keep their names here (`setColor`,
// `setHighlight`, `setLineHeight`, `insertImageSlot`...), and what this
// set cannot hold — a toggle, columns, a callout, audio, a raised or
// lowered run — is simply not in the schema, which the menus read.
import {
  Extension,
  Mark,
  mergeAttributes,
  Node,
  type AnyExtension,
  type Editor as TiptapEditor,
} from "@tiptap/core"
import Image from "@tiptap/extension-image"
import { TaskItem, TaskList } from "@tiptap/extension-list"
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table"
import TextAlign from "@tiptap/extension-text-align"
import { FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { ReactNodeViewRenderer } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import Suggestion from "@tiptap/suggestion"

import {
  hue,
  paletteName,
  PEOPLE,
  SMOOTH_SKIP,
  suggestionPopup,
  TableSelectionOverlay,
  type SuggestItem,
} from "./extensions"
import {
  AttachmentView,
  EmbedView,
  ImageView,
  VideoView,
  openEmbedInsertPopup,
  openEmbedSourcePopup,
  openImageInsertPopup,
  openImageSourcePopup,
  openRemoveEmbedModal,
} from "./media"

/* --------------------------------- colours ---------------------------------
 * A Frappe document names its colours: `red`, not a value. The name is
 * written to the page as `var(--prose-color-red)` (a highlight, a cell:
 * `--prose-highlight-red`), which the stylesheet sets for either theme.
 */
const text = (el: HTMLElement, name: string) => el.getAttribute(name) || null
const number = (el: HTMLElement, name: string) => {
  const n = Number(el.getAttribute(name))
  return el.hasAttribute(name) && Number.isFinite(n) ? n : null
}

/* ----------------------------- text and blocks -----------------------------
 * A paragraph's own line height and the room over and under it, a
 * heading's anchor, a link's title, and a run's colour by name — with the
 * kit's commands for a colour, a highlight and the line spacing kept under
 * their names, so the toolbars call them as they always have.
 */
const styled = (
  attr: string,
  property: "lineHeight" | "marginTop" | "marginBottom",
  css: string
) => ({
  default: null,
  parseHTML: (el: HTMLElement) => el.style[property] || null,
  renderHTML: (attrs: Record<string, unknown>) =>
    attrs[attr] ? { style: `${css}: ${String(attrs[attr])}` } : {},
})

export const FrappeText = Extension.create({
  name: "frappeText",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph"],
        attributes: {
          lineHeight: styled("lineHeight", "lineHeight", "line-height"),
          spacingBefore: styled("spacingBefore", "marginTop", "margin-top"),
          spacingAfter: styled("spacingAfter", "marginBottom", "margin-bottom"),
        },
      },
      {
        types: ["heading"],
        attributes: {
          id: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-toc-id") ?? text(el, "id"),
            renderHTML: (attrs) => (attrs.id ? { id: attrs.id as string } : {}),
          },
          "data-toc-id": {
            default: null,
            parseHTML: (el) => text(el, "data-toc-id"),
            renderHTML: (attrs) =>
              attrs["data-toc-id"]
                ? { "data-toc-id": attrs["data-toc-id"] as string }
                : {},
          },
        },
      },
      { types: ["link"], attributes: { title: { default: null } } },
      {
        types: ["textStyle"],
        attributes: {
          color: {
            default: null,
            parseHTML: (el) => paletteName(el.style.color),
            renderHTML: (attrs) => {
              const name = paletteName(attrs.color)
              return name ? { style: `color: var(--prose-color-${name})` } : {}
            },
          },
        },
      },
    ]
  },
  addCommands() {
    return {
      setColor:
        (color) =>
        ({ chain }) => {
          const name = paletteName(color)
          return name
            ? chain().setMark("textStyle", { color: name }).run()
            : false
        },
      unsetColor:
        () =>
        ({ chain }) =>
          chain()
            .setMark("textStyle", { color: null })
            .removeEmptyTextStyle()
            .run(),
      setHighlight:
        (attributes) =>
        ({ commands }) =>
          commands.setMark("namedHighlight", {
            color: paletteName(attributes?.color) ?? "yellow",
          }),
      toggleHighlight:
        (attributes) =>
        ({ commands }) =>
          commands.toggleMark("namedHighlight", {
            color: paletteName(attributes?.color) ?? "yellow",
          }),
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark("namedHighlight"),
      setLineHeight:
        (lineHeight) =>
        ({ commands }) =>
          commands.updateAttributes("paragraph", { lineHeight }),
      unsetLineHeight:
        () =>
        ({ commands }) =>
          commands.resetAttributes("paragraph", "lineHeight"),
    }
  },
})

/** text with a wash of colour behind it, the colour by name */
export const NamedHighlight = Mark.create({
  name: "namedHighlight",
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          paletteName(el.style.backgroundColor) ??
          paletteName(el.getAttribute("data-color")),
        renderHTML: (attrs: Record<string, unknown>) => {
          const name = paletteName(attrs.color)
          return name
            ? { style: `background-color: var(--prose-highlight-${name})` }
            : {}
        },
      },
    }
  },
  parseHTML: () => [{ tag: "mark" }],
  renderHTML: ({ HTMLAttributes }) => ["mark", HTMLAttributes, 0],
})

/** a comment as Frappe Writer once kept them, on the text itself: drawn,
 * and left as it is (a comment today is kept beside the document) */
export const StoredComment = Mark.create({
  name: "comment",
  inclusive: false,
  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el: HTMLElement) => text(el, "data-comment-id"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.commentId ? { "data-comment-id": attrs.commentId } : {},
      },
      resolved: {
        default: false,
        parseHTML: (el: HTMLElement) =>
          el.getAttribute("data-resolved") === "true",
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.resolved ? { "data-resolved": "true" } : {},
      },
    }
  },
  parseHTML: () => [
    {
      tag: "span[data-comment-id]",
      getAttrs: (el) => (el.getAttribute("data-comment-id") ? null : false),
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
})

/* ---------------------------------- tables --------------------------------- */

/** a cell's fill, by the palette's name: written as the wash itself, and
 * as the hue the kit's own cell rules tint for either theme */
const cellColour = {
  backgroundColor: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) =>
      paletteName(el.style.backgroundColor) ??
      paletteName(el.getAttribute("data-bg")),
    renderHTML: (attrs: Record<string, unknown>) => {
      const name = paletteName(attrs.backgroundColor)
      return name
        ? {
            style: `background-color: var(--prose-highlight-${name})`,
            "data-bg": hue(name),
          }
        : {}
    },
  },
}

/** a cell's own attributes, less the alignment the table extension adds
 * and a stored document has no place for */
function storedCell(attrs: Record<string, unknown> | undefined) {
  const stored = { ...attrs }
  delete stored.align
  return stored
}

const FrappeCellColor = Extension.create({
  name: "tableCellColor",
  addCommands() {
    return {
      setCellBackground:
        (name) =>
        ({ chain }) =>
          chain()
            .setCellAttribute("backgroundColor", paletteName(name))
            .run(),
    }
  },
})

/* ---------------------------------- media ---------------------------------- */

/** kept in the document while a file is on its way up, never on its page */
const UPLOADING = {
  loading: { default: false, rendered: false, parseHTML: () => false },
  uploadId: { default: null, rendered: false, parseHTML: () => null },
  error: { default: null, rendered: false, parseHTML: () => null },
}
/** where a picture, a video or a frame stands: the middle, unless put aside */
const PLACED = {
  align: {
    default: "center",
    parseHTML: (el: HTMLElement) => el.getAttribute("data-align") ?? "left",
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.align ? { "data-align": attrs.align } : {},
  },
}
const FLOATED = {
  float: {
    default: null,
    parseHTML: (el: HTMLElement) => text(el, "data-float"),
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.float ? { "data-float": attrs.float } : {},
  },
}
const CAPTIONED = {
  caption: {
    default: null,
    parseHTML: (el: HTMLElement) => text(el, "data-caption"),
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.caption ? { "data-caption": attrs.caption } : {},
  },
}
const present = (name: string) => ({
  default: false,
  parseHTML: (el: HTMLElement) => el.hasAttribute(name),
  renderHTML: (attrs: Record<string, unknown>) =>
    attrs[name] ? { [name]: "" } : {},
})

/** a picture, in the line of text — with the kit's own chrome over it */
const FrappeImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...CAPTIONED,
      ...PLACED,
      ...FLOATED,
      ...UPLOADING,
    }
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView)
  },
}).configure({ inline: true })

/** pictures side by side */
const ImageGroup = Node.create({
  name: "imageGroup",
  group: "block",
  content: "image+",
  isolating: true,
  draggable: true,
  addAttributes() {
    return {
      columns: {
        default: 4,
        parseHTML: (el: HTMLElement) =>
          Math.min(4, Math.max(2, number(el, "data-columns") ?? 4)),
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-columns": attrs.columns,
        }),
      },
    }
  },
  parseHTML: () => [{ tag: 'div[data-type="image-group"]' }],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes({ "data-type": "image-group" }, HTMLAttributes),
    0,
  ],
})

const FrappeVideo = Node.create({
  name: "video",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      width: { default: null },
      height: { default: null },
      ...CAPTIONED,
      autoplay: present("autoplay"),
      loop: present("loop"),
      muted: present("muted"),
      ...PLACED,
      ...FLOATED,
      ...UPLOADING,
    }
  },
  parseHTML: () => [{ tag: "video" }],
  renderHTML: ({ HTMLAttributes }) => [
    "video",
    mergeAttributes({ controls: "" }, HTMLAttributes),
  ],
  addNodeView() {
    return ReactNodeViewRenderer(VideoView, {
      stopEvent: ({ event }) =>
        event.target instanceof HTMLVideoElement &&
        !event.type.startsWith("drag"),
    })
  },
})

/** a file put in the text: its name, the link to it */
const FrappeAttachment = Node.create({
  name: "attachment",
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: {
        default: null,
        parseHTML: (el: HTMLElement) => text(el, "href"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.src ? { href: attrs.src } : {},
      },
      fileName: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          text(el, "data-file-name") ?? text(el, "download"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.fileName
            ? { "data-file-name": attrs.fileName, download: attrs.fileName }
            : {},
      },
      fileSize: {
        default: null,
        parseHTML: (el: HTMLElement) => number(el, "data-file-size"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.fileSize != null ? { "data-file-size": attrs.fileSize } : {},
      },
      mimeType: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          text(el, "data-mime-type") ?? text(el, "type"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.mimeType ? { "data-mime-type": attrs.mimeType } : {},
      },
      ...UPLOADING,
    }
  },
  parseHTML: () => [{ tag: "a[data-attachment]", priority: 1100 }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "a",
    mergeAttributes(
      { "data-attachment": "", target: "_blank", rel: "noopener noreferrer" },
      HTMLAttributes
    ),
    (node.attrs.fileName as string | null) || "Attachment",
  ],
  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement
        const { type } = event
        if (type.startsWith("drag") || type === "drop") {
          if (type === "dragstart") event.preventDefault()
          return false
        }
        return !!target.closest?.("a, button")
      },
    })
  },
})

/** what a frame is let do: scripts and its own origin, never the page's */
const SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"

/** another page shown in the document: a video's player, a design, a file */
const Frame = Node.create({
  name: "iframe",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      width: {
        default: null,
        parseHTML: (el: HTMLElement) => number(el, "width"),
      },
      height: {
        default: null,
        parseHTML: (el: HTMLElement) => number(el, "height"),
      },
      aspectRatio: { default: 0.5625, rendered: false, parseHTML: () => null },
      ...PLACED,
      title: { default: null },
      frameborder: {
        default: "0",
        parseHTML: () => "0",
        renderHTML: () => ({ frameborder: "0" }),
      },
      allowfullscreen: {
        default: "true",
        parseHTML: () => "true",
        renderHTML: () => ({ allowfullscreen: "true" }),
      },
      sandbox: {
        default: SANDBOX,
        parseHTML: () => SANDBOX,
        renderHTML: () => ({ sandbox: SANDBOX }),
      },
      interactive: {
        default: false,
        parseHTML: (el: HTMLElement) =>
          el.getAttribute("data-interactive") === "true",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-interactive": attrs.interactive ? "true" : "false",
        }),
      },
    }
  },
  parseHTML: () => [{ tag: "iframe[src]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "iframe",
    mergeAttributes(
      { loading: "lazy", referrerpolicy: "no-referrer-when-downgrade" },
      HTMLAttributes
    ),
  ],
  addNodeView() {
    return ReactNodeViewRenderer(EmbedView)
  },
})

/* --------------------------- the inserts, by card ---------------------------
 * The kit lays an empty slot in the document for a picture or an embed,
 * and fills it from the slot's card. A stored Frappe document has no slot
 * to keep (and one being written with others would show them all the
 * slot), so here the same cards come up at the caret and the picture or
 * the frame goes in once chosen. The commands keep the kit's names.
 */
const mediaFrameOf = (editor: TiptapEditor, pos: number) => {
  const node = editor.state.doc.nodeAt(pos)
  return node?.type.name === "iframe" ? node : null
}

const FrappeInserts = Extension.create({
  name: "frappeInserts",
  addCommands() {
    return {
      insertImageSlot:
        () =>
        ({ editor }) => {
          openImageInsertPopup(editor, (at, image) =>
            editor
              .chain()
              .focus()
              .insertContentAt(at, { type: "image", attrs: image })
              .run()
          )
          return true
        },
      insertImageColumns:
        () =>
        ({ commands }) =>
          commands.insertImageSlot(),
      replaceImage:
        (pos) =>
        ({ editor }) => {
          const node = editor.state.doc.nodeAt(pos)
          if (!node || node.type.name !== "image") return false
          openImageSourcePopup(editor, pos, (at, image) => {
            const live = editor.state.doc.nodeAt(at)
            if (!live || live.type.name !== "image") return
            editor.view.dispatch(
              editor.state.tr.setNodeMarkup(at, undefined, {
                ...live.attrs,
                ...image,
              })
            )
          })
          return true
        },
      insertEmbedSlot:
        () =>
        ({ editor }) => {
          openEmbedInsertPopup(editor, (at, embed) =>
            editor
              .chain()
              .focus()
              .insertContentAt(at, {
                type: "iframe",
                // a frame's shape is kept height over width
                attrs: { src: embed.src, aspectRatio: 1 / embed.aspectRatio },
              })
              .run()
          )
          return true
        },
      replaceEmbed:
        (pos) =>
        ({ editor }) => {
          if (!mediaFrameOf(editor, pos)) return false
          openEmbedSourcePopup(editor, pos, (at, embed) => {
            const live = mediaFrameOf(editor, at)
            if (!live) return
            editor.view.dispatch(
              editor.state.tr.setNodeMarkup(at, undefined, {
                ...live.attrs,
                src: embed.src,
                aspectRatio: 1 / embed.aspectRatio,
              })
            )
          })
          return true
        },
      removeEmbed:
        (pos) =>
        ({ editor }) => {
          if (!mediaFrameOf(editor, pos)) return false
          openRemoveEmbedModal(editor, pos)
          return true
        },
    }
  },
})

/* ----------------------------- mentions and tags --------------------------- */

const FrappeMention = Node.create<{
  items: (query: string) => SuggestItem[]
}>({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  addOptions() {
    return {
      items: (query: string) =>
        PEOPLE.filter((person) =>
          person.label.toLowerCase().startsWith(query.toLowerCase())
        ),
    }
  },
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el: HTMLElement) => text(el, "data-id"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.id ? { "data-id": attrs.id } : {},
      },
      label: {
        default: null,
        parseHTML: (el: HTMLElement) => text(el, "data-label"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.label ? { "data-label": attrs.label } : {},
      },
    }
  },
  parseHTML: () => [{ tag: 'span.mention[data-type="mention"]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "span",
    mergeAttributes({ class: "mention", "data-type": "mention" }, HTMLAttributes),
    `@${String(node.attrs.label ?? node.attrs.id ?? "")}`,
  ],
  renderText: ({ node }) =>
    `@${String(node.attrs.label ?? node.attrs.id ?? "")}`,
  addProseMirrorPlugins() {
    return [
      Suggestion<SuggestItem>({
        editor: this.editor,
        char: "@",
        pluginKey: new PluginKey("frappeMention"),
        items: ({ query }) => this.options.items(query),
        command: ({ editor, range, props }) =>
          editor
            .chain()
            .focus()
            .insertContentAt(range, [
              { type: "mention", attrs: { id: props.id, label: props.label } },
              { type: "text", text: " " },
            ])
            .run(),
        render: suggestionPopup,
      }),
    ]
  },
})

/** a tag in the text */
const TagItem = Node.create({
  name: "tagItem",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return {
      tagId: {
        default: null,
        parseHTML: (el: HTMLElement) => text(el, "data-tag-id"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.tagId ? { "data-tag-id": attrs.tagId } : {},
      },
      tagLabel: {
        default: "tag",
        parseHTML: (el: HTMLElement) => text(el, "data-tag-label") ?? "tag",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-tag-label": attrs.tagLabel,
        }),
      },
    }
  },
  parseHTML: () => [{ tag: "span.tag-item" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "span",
    mergeAttributes({ class: "tag-item" }, HTMLAttributes),
    `#${String(node.attrs.tagLabel)}`,
  ],
  renderText: ({ node }) => `#${String(node.attrs.tagLabel)}`,
})

/* ------------------------------- page break -------------------------------- */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    pageBreak: {
      /** where the next page starts, once the document is printed */
      setPageBreak: () => ReturnType
    }
  }
}

const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  parseHTML: () => [{ tag: 'div[data-page-break="true"]' }],
  renderHTML: () => ["div", { "data-page-break": "true" }],
  addCommands() {
    return {
      // the break, and a line after it to go on typing on (the break
      // left selected would be typed over)
      setPageBreak:
        () =>
        ({ commands }) =>
          commands.insertContent([{ type: this.name }, { type: "paragraph" }]),
    }
  },
})

/** a kind Frappe Writer names and never puts in a document: named here
 * too, so the two schemas agree */
const NamedEmbed = Node.create({ name: "embed" })

/* ---------------------------------- tabs -----------------------------------
 * A document's tabs: each a block at the top of the document with its own
 * blocks inside, one shown at a time. A document with none is plain
 * blocks. Which one is shown is the reader's own, not kept in the
 * document; their order is each tab's `order`, not where it sits.
 */
export interface DocumentTab {
  id: string
  label: string
}

const tabsKey = new PluginKey<string | null>("frappeTabs")

/** the tabs of a document, in the order they are shown */
export function tabsOf(editor: TiptapEditor): DocumentTab[] {
  const found: { id: string; label: string; order: number; at: number }[] = []
  editor.state.doc.forEach((node, _offset, at) => {
    if (node.type.name !== "tab" || !node.attrs.id) return
    const order = typeof node.attrs.order === "number" ? node.attrs.order : at
    found.push({
      id: node.attrs.id as string,
      label: (node.attrs.label as string) || "Untitled",
      order,
      at,
    })
  })
  return found
    .sort((a, b) => a.order - b.order || a.at - b.at)
    .map(({ id, label }) => ({ id, label }))
}

/** the tab shown: the one chosen, or the first */
export function shownTab(editor: TiptapEditor): string | undefined {
  const tabs = tabsOf(editor)
  const chosen = tabsKey.getState(editor.state)
  return tabs.find((tab) => tab.id === chosen)?.id ?? tabs[0]?.id
}

export function showTab(editor: TiptapEditor, id: string) {
  editor.view.dispatch(
    editor.state.tr
      .setMeta(tabsKey, id)
      .setMeta("addToHistory", false)
      // the blocks change places with no word changed: not slid
      .setMeta(SMOOTH_SKIP, true)
  )
}

const DocumentTabs = Node.create({
  name: "tab",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-tab-id") || null,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.id ? { "data-tab-id": attrs.id } : {},
      },
      label: {
        default: "Untitled",
        parseHTML: (el: HTMLElement) =>
          el.getAttribute("data-tab-label") || "Untitled",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-tab-label": attrs.label,
        }),
      },
      order: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          el.hasAttribute("data-tab-order")
            ? Number(el.getAttribute("data-tab-order"))
            : null,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.order != null ? { "data-tab-order": attrs.order } : {},
      },
    }
  },
  parseHTML: () => [{ tag: "div[data-tab-id]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes), 0],
  addProseMirrorPlugins() {
    return [
      new Plugin<string | null>({
        key: tabsKey,
        state: {
          init: () => null,
          apply: (tr, chosen) =>
            (tr.getMeta(tabsKey) as string | undefined) ?? chosen,
        },
        props: {
          // every tab but the one shown is taken off the page
          decorations(state) {
            const chosen = tabsKey.getState(state)
            const tabs: { id: string; from: number; to: number; order: number }[] =
              []
            state.doc.forEach((node, offset, at) => {
              if (node.type.name !== "tab") return
              const order =
                typeof node.attrs.order === "number" ? node.attrs.order : at
              tabs.push({
                id: node.attrs.id as string,
                from: offset,
                to: offset + node.nodeSize,
                order,
              })
            })
            if (tabs.length < 2) return null
            const shown =
              tabs.find((tab) => tab.id === chosen) ??
              [...tabs].sort((a, b) => a.order - b.order)[0]
            return DecorationSet.create(
              state.doc,
              tabs
                .filter((tab) => tab !== shown)
                .map((tab) =>
                  Decoration.node(tab.from, tab.to, { class: "rte-tab-hidden" })
                )
            )
          },
        },
      }),
    ]
  },
})

/* ----------------------------------- kit ----------------------------------- */

export interface FrappeFormatOptions {
  heading?: { levels: (1 | 2 | 3 | 4 | 5 | 6)[] } | false
  mention?: false | { items: (query: string) => SuggestItem[] }
  /** the editor's own undo: off where the document's state keeps its own
   * (one written with others) */
  undoRedo?: false
  trailingNode?: false
}

/** the document's own pieces, as a stored Frappe document holds them */
export function frappeFormat(options: FrappeFormatOptions): AnyExtension[] {
  return [
    StarterKit.configure({
      heading:
        options.heading === false
          ? false
          : (options.heading ?? { levels: [1, 2, 3, 4, 5, 6] }),
      link: { openOnClick: false, linkOnPaste: false },
      // a line to type on after whatever the document ends with — a tab
      // excepted, which keeps its own inside
      trailingNode:
        options.trailingNode === false
          ? false
          : { node: "paragraph", notAfter: ["tab"] },
      ...(options.undoRedo === false && { undoRedo: false }),
    }),
    TextStyle,
    FontSize,
    FontFamily,
    FrappeText,
    NamedHighlight,
    StoredComment,
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({
      table: { resizable: true, allowTableNodeSelection: true },
      tableCell: false,
      tableHeader: false,
    }),
    TableCell.extend({
      addAttributes() {
        return { ...storedCell(this.parent?.()), ...cellColour }
      },
    }),
    TableHeader.extend({
      addAttributes() {
        return { ...storedCell(this.parent?.()), ...cellColour }
      },
    }),
    FrappeCellColor,
    TableSelectionOverlay,
    FrappeImage,
    ImageGroup,
    FrappeVideo,
    FrappeAttachment,
    Frame,
    FrappeInserts,
    ...(options.mention === false
      ? [FrappeMention.extend({ addProseMirrorPlugins: () => [] })]
      : [
          options.mention
            ? FrappeMention.configure({ items: options.mention.items })
            : FrappeMention,
        ]),
    TagItem,
    PageBreak,
    NamedEmbed,
    DocumentTabs,
  ]
}
