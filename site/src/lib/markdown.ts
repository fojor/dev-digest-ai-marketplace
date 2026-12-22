// Renders artifact Markdown to sanitized HTML at build time (docs/specs/catalog-site.md §12, Security).
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { visit } from "unist-util-visit";
import { posix } from "node:path";

export interface MarkdownContext {
  /** `owner/name` of the GitHub repository. */
  repo: string;
  /** Repository-relative directory the Markdown file lives in; relative links resolve against it. */
  baseDir: string;
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Rewrites a relative link or image URL to its GitHub URL; leaves absolute URLs and anchors alone. */
export function rewriteUrl(url: string, ctx: MarkdownContext, kind: "link" | "image"): string {
  if (!url || SCHEME.test(url) || url.startsWith("#") || url.startsWith("//")) return url;
  const m = url.match(/^([^?#]*)(.*)$/)!;
  const target = m[1].startsWith("/") ? m[1].slice(1) : posix.join(ctx.baseDir, m[1]);
  const path = posix.normalize(target).replace(/^\.\/?/, "");
  return kind === "image"
    ? `https://raw.githubusercontent.com/${ctx.repo}/main/${path}`
    : `https://github.com/${ctx.repo}/blob/main/${path}${m[2]}`;
}

function rehypeRewriteUrls(ctx: MarkdownContext) {
  return (tree: any) => {
    visit(tree, "element", (node: any) => {
      // The page has its own h1 and section h2: nest the document's headings under them.
      const level = /^h([1-6])$/.exec(node.tagName);
      if (level) node.tagName = `h${Math.min(6, Number(level[1]) + 2)}`;
      if (node.tagName === "a" && typeof node.properties?.href === "string") {
        node.properties.href = rewriteUrl(node.properties.href, ctx, "link");
      }
      if (node.tagName === "img" && typeof node.properties?.src === "string") {
        node.properties.src = rewriteUrl(node.properties.src, ctx, "image");
      }
    });
  };
}

export async function renderMarkdown(markdown: string, ctx: MarkdownContext): Promise<string> {
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype) // raw HTML in the Markdown is dropped here
    .use(rehypeRewriteUrls, ctx)
    .use(rehypeSanitize) // and anything unsafe that is left is removed here
    .use(rehypeStringify)
    .process(markdown);
  return String(file);
}
